/* library.js: everything that reads or writes the Library folder.

   Library/
     settings.json            electricity, currency
     filaments.json           filament catalogue: colours, weights, prices
     fairs.json               craft fairs with their packing lists
     rolls.json               filament rolls you have, see rolls.js
     Desk hook/               one folder per product
       product.json           all details plus the history of finished items
       desk-hook.stl          one or more 3D files (STL, 3MF, STEP)
       thumbnail.png          picture made by the app

   A loaded product looks like this:
     { id, folder, dir, data, modelNames, thumbUrl, pending }
   where `data` is the content of product.json. */
'use strict';

const PRODUCT_FILE = 'product.json';
const SETTINGS_FILE = 'settings.json';
const CATALOG_FILE = 'filaments.json';
const FAIRS_FILE = 'fairs.json';
const THUMB_FILE = 'thumbnail.png';
// File types copied out of an imported .zip. Anything else is left behind.
const IMPORT_TYPES = /\.(stl|3mf|step|stp|gcode|png|jpe?g|txt|md|pdf)$/i;

const DEFAULT_SETTINGS = {
  // name: what comes after paypal.me/  code: like CAD, '' = the account's own.
  paypal: { name: '', code: '', percent: 0, fixed: 0 },
  // on: show "Paid by card". percent and fixed: the fee for a credit card.
  // Debit fees of 0 mean that debit costs the same as credit.
  card: { on: false, percent: 0, fixed: 0, debitPercent: 0, debitFixed: 0 },
  currency: '$',
  electricityPerHour: null,
  guide: null, // the welcome guide, see guide.js
  clothing: true, // show the Clothing area
  // Where things are sold. Fees start at 0: they differ and change too often.
  channels: ['Craft fair', 'Online', 'Wholesale'].map(name => ({ name, percent: 0, fixed: 0 })),
};

const Library = {
  root: null,         // handle of the Library folder
  products: [],
  settings: structuredClone(DEFAULT_SETTINGS),
  fairs: [],          // see normalizeFairs()
  rolls: { low: 200, stock: [] }, // see rolls.js
  blanks: { low: 3, stock: [] },  // see clothes.js
  orders: [],         // see orders.js
  // Files that hold one list. waiting: changes that are not on disk yet.
  _lists: {
    fairs: { file: FAIRS_FILE, waiting: 0, saving: null, empty: () => [], wrap: fairs => ({ fairs }), normalize: raw => normalizeFairs(raw) },
    rolls: { file: 'rolls.json', waiting: 0, saving: null, empty: () => ({ low: 200, stock: [] }), wrap: rolls => rolls, normalize: raw => normalizeRolls(raw) },
    blanks: { file: 'blanks.json', waiting: 0, saving: null, empty: () => ({ low: 3, stock: [] }), wrap: blanks => blanks, normalize: raw => normalizeBlanks(raw) },
    orders: { file: 'orders.json', waiting: 0, saving: null, empty: () => [], wrap: orders => ({ orders }), normalize: raw => normalizeOrders(raw) },
  },
  problems: [],       // folders that could not be read
  onChange: () => {}, // app.js sets this: called when a product was saved

  /* ---------- Remembering the folder between visits (IndexedDB) ---------- */

  async _db(mode, action) {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('print-tracker', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('handles');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('handles', mode);
        const request = action(tx.objectStore('handles'));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  },
  remember(handle) { return this._db('readwrite', store => store.put(handle, 'library')); },
  remembered() { return this._db('readonly', store => store.get('library')); },

  /* ---------- Opening ---------- */

  /* Use the folder the user picked. Returns a note to show, or ''. */
  async open(handle) {
    let note = '';
    if (await this._exists(handle, PRODUCT_FILE)) {
      throw new Error(`"${handle.name}" is a single product. Pick the Library folder that contains it.`);
    }
    // Picked the app's own folder? Then use a "Library" folder inside it.
    if (await this._exists(handle, 'index.html')) {
      handle = await handle.getDirectoryHandle('Library', { create: true });
      note = 'Using the "Library" folder inside the app folder.';
    }
    this.root = handle;
    await this.reload();
    return note;
  },

  async _exists(dir, fileName) {
    try { await dir.getFileHandle(fileName); return true; }
    catch (error) { if (error.name === 'NotFoundError') return false; throw error; }
  },

  /* Read the whole Library from disk. */
  async reload() {
    await this.flushAll();
    const problems = [];
    const products = [];

    let settings = structuredClone(DEFAULT_SETTINGS);
    let oldPrices = [];
    try {
      const raw = JSON.parse(await this._readText(this.root, SETTINGS_FILE));
      settings = normalizeSettings(raw);
      // The first version kept prices per kg in settings.json.
      oldPrices = (Array.isArray(raw.filaments) ? raw.filaments : []).filter(f => f?.type && toNumber(f.pricePerKg) !== null)
        .map(f => ({ line: f.type, color: f.color, price: f.pricePerKg, weightGrams: 1000, note: 'From your earlier settings' }));
    } catch (error) {
      if (error.name !== 'NotFoundError') problems.push(`${SETTINGS_FILE}: could not be read, so default settings are in use`);
    }

    try {
      Catalog.use(JSON.parse(await this._readText(this.root, CATALOG_FILE)));
    } catch (error) {
      const start = { ...DEFAULT_CATALOG, filaments: [...DEFAULT_CATALOG.filaments, ...oldPrices] };
      Catalog.use(start);
      if (error.name !== 'NotFoundError') problems.push(`${CATALOG_FILE}: could not be read, so the standard catalogue is in use`);
      // First time: put a copy in the Library so that it can be changed.
      else await this._writeJson(this.root, CATALOG_FILE, { ...Catalog.about, filaments: Catalog.entries }).catch(() => {});
    }

    const lists = {};
    for (const [name, list] of Object.entries(this._lists)) {
      try { lists[name] = await this._readList(name); }
      catch { lists[name] = list.empty(); problems.push(`${list.file}: could not be read, so nothing from it is shown`); }
    }

    const folders = [];
    for await (const entry of this.root.values()) {
      if (entry.kind === 'directory' && !entry.name.startsWith('.')) folders.push(entry);
    }
    await Promise.all(folders.map(async dir => {
      try {
        products.push(await this._loadProduct(dir));
      } catch (error) {
        // A folder without product.json is simply not a product.
        if (error.name !== 'NotFoundError') problems.push(`${dir.name}: ${error.message}`);
      }
    }));

    // Two folders with the same id (someone copied a folder by hand in
    // Explorer): give the second one an id of its own for this session.
    const seen = new Set();
    products.sort((a, b) => a.folder.localeCompare(b.folder));
    for (const p of products) {
      if (seen.has(p.id)) p.id = `${p.id}-${p.folder}`;
      seen.add(p.id);
    }

    for (const old of this.products) if (old.thumbUrl) URL.revokeObjectURL(old.thumbUrl);
    Object.assign(this, { products, settings, problems, ...lists });
  },

  async _loadProduct(dir) {
    const text = await this._readText(dir, PRODUCT_FILE);
    let data;
    try { data = normalizeProduct(JSON.parse(text)); }
    catch { throw new Error(`${PRODUCT_FILE} is damaged`); }
    const product = { id: data.id, folder: dir.name, dir, data, modelNames: [], thumbUrl: null, pending: [], saving: null };
    await this._scanFiles(product);
    return product;
  },

  /* List the 3D files and load the thumbnail. Files that someone copied into
     the folder by hand are picked up here too. */
  async _scanFiles(product) {
    const models = [];
    let thumb = null;
    for await (const entry of product.dir.values()) {
      if (entry.kind !== 'file') continue;
      if (isModel(entry.name)) models.push(entry.name);
      if (entry.name === THUMB_FILE) thumb = await entry.getFile();
    }
    // The first one is used for the thumbnail. STL opens fastest, STEP slowest.
    const speed = name => MODEL_TYPES.findIndex(type => name.toLowerCase().endsWith(type));
    product.modelNames = models.sort((a, b) => speed(a) - speed(b) || a.localeCompare(b));
    if (product.thumbUrl) URL.revokeObjectURL(product.thumbUrl);
    product.thumbUrl = thumb ? URL.createObjectURL(thumb) : null;
  },

  get(id) { return this.products.find(p => p.id === id); },

  /* ---------- Reading and writing files ---------- */

  async _readText(dir, name) {
    return (await (await dir.getFileHandle(name)).getFile()).text();
  },
  async readFile(product, name) {
    return (await product.dir.getFileHandle(name)).getFile();
  },
  /* The browser writes to a temporary file first and swaps it in on close(),
     so a crash halfway cannot leave a half-written file. */
  async _write(dir, name, content) {
    const writer = await (await dir.getFileHandle(name, { create: true })).createWritable();
    try {
      await writer.write(content);
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
  },
  _writeJson(dir, name, value) { return this._write(dir, name, JSON.stringify(value, null, 2)); },

  /* ---------- Changing a product ----------
     change(product, edit): `edit` is a function that modifies product data.
     It runs at once on the copy on screen, then again on a FRESH copy of
     product.json before saving, so items another person logged in the
     meantime are kept. Fast clicks are bundled into one save. */

  change(product, edit) {
    edit(product.data);
    product.pending.push(edit);
    product.saving ??= this._save(product).finally(() => { product.saving = null; });
    return product.saving;
  },

  async _save(product) {
    try {
      while (product.pending.length) {
        const edits = product.pending.slice();
        let fresh;
        try { fresh = normalizeProduct(JSON.parse(await this._readText(product.dir, PRODUCT_FILE))); }
        catch (error) { throw new Error(`Could not read ${product.folder}/${PRODUCT_FILE} (${error.message})`); }
        edits.forEach(edit => edit(fresh));
        fresh.updatedAt = new Date().toISOString();
        await this._writeJson(product.dir, PRODUCT_FILE, fresh);
        product.pending.splice(0, edits.length);
        // Clicks made while saving still have to show on screen.
        product.data = structuredClone(fresh);
        product.pending.forEach(edit => edit(product.data));
      }
      this.onChange(product);
    } catch (error) {
      // Nothing was saved: go back to what is really on disk.
      product.pending = [];
      try { product.data = normalizeProduct(JSON.parse(await this._readText(product.dir, PRODUCT_FILE))); } catch { /* unreadable too */ }
      this.onChange(product);
      throw error;
    }
  },

  hasUnsaved() { return Object.values(this._lists).some(l => l.waiting) || this.products.some(p => p.saving); },
  async flushAll() { await Promise.allSettled([...Object.values(this._lists).map(l => l.saving), ...this.products.map(p => p.saving)]); },

  /* ---------- Finished items ---------- */

  addDone(product, qty = 1, when = new Date(), variant = '') {
    // `used`: filament for one item, for the rolls. See rolls.js. `blank`: the
    // shirt it was made on, see clothes.js.
    const entry = { id: newId(), at: when.toISOString(), qty, variant, used: Rolls.use(product.data, variant), blank: Blanks.of(product.data, variant) };
    return this.change(product, data => {
      data.history.push({ ...entry });
      data.history.sort((a, b) => a.at.localeCompare(b.at));
    });
  },
  /* The minus button takes back the most recent finished item. */
  removeLastDone(product) {
    const last = product.data.history.at(-1);
    if (!last) return Promise.resolve();
    return this.change(product, data => {
      const entry = data.history.find(h => h.id === last.id);
      if (entry && --entry.qty <= 0) data.history = data.history.filter(h => h !== entry);
    });
  },
  removeEntry(product, entryId) {
    return this.change(product, data => { data.history = data.history.filter(h => h.id !== entryId); });
  },

  /* ---------- Stock and sales ----------
     A sale can hold several products. Each product keeps its own lines, and
     lines of one sale share the same `sale` id. */

  addSaleLines(product, lines) {
    return this.change(product, data => { data.sales.push(...structuredClone(lines)); data.sales.sort((a, b) => a.at.localeCompare(b.at)); });
  },
  removeSale(saleId) {
    const involved = this.products.filter(p => p.data.sales.some(s => s.sale === saleId));
    return Promise.all(involved.map(p => this.change(p, data => { data.sales = data.sales.filter(s => s.sale !== saleId); })));
  },
  /* items: + for found, - for given away, broken or lost. */
  adjustStock(product, items, reason, variant = '', fair = '') {
    const entry = { id: newId(), at: new Date().toISOString(), items, reason, variant, fair };
    return this.change(product, data => { data.adjustments.push({ ...entry }); });
  },
  removeAdjustment(product, id) {
    return this.change(product, data => { data.adjustments = data.adjustments.filter(a => a.id !== id); });
  },

  /* ---------- Fairs ----------
     `edit` changes the list of fairs, or returns a new one. As with products
     it runs at once on what is on screen, and again on a fresh copy of the
     file, so it must give the same result twice. Saves wait for each other. */

  changeFairs(edit) { return this._changeList('fairs', edit); },
  /* The same for the filament rolls. `edit` gets { low, stock }. */
  changeRolls(edit) { return this._changeList('rolls', edit); },
  changeBlanks(edit) { return this._changeList('blanks', edit); },
  changeOrders(edit) { return this._changeList('orders', edit); },

  _changeList(name, edit) {
    const list = this._lists[name];
    this[name] = edit(this[name]) ?? this[name];
    list.waiting++;
    const save = async () => {
      try {
        const fresh = await this._readList(name);
        const changed = edit(fresh) ?? fresh;
        await this._writeJson(this.root, list.file, { app: 'print-tracker', version: 1, ...list.wrap(changed) });
        if (list.waiting === 1) this[name] = changed;
      } catch (error) {
        // Not saved: go back to what is really on disk.
        if (list.waiting === 1) this[name] = await this._readList(name).catch(() => list.empty());
        throw error;
      } finally { list.waiting--; }
    };
    list.saving = (list.saving ?? Promise.resolve()).catch(() => {}).then(save);
    return list.saving;
  },
  async _readList(name) {
    const list = this._lists[name];
    try { return list.normalize(JSON.parse(await this._readText(this.root, list.file))); }
    catch (error) {
      if (error.name === 'NotFoundError') return list.empty();
      throw new Error(`${list.file} in the Library is damaged. Fix or remove it, then press Refresh.`);
    }
  },
  /* Put sale lines (by id) under a fair. */
  linkSales(lineIds, fair) {
    const ids = new Set(lineIds);
    const involved = this.products.filter(p => p.data.sales.some(s => ids.has(s.id)));
    return Promise.all(involved.map(p => this.change(p, data => { for (const s of data.sales) if (ids.has(s.id)) s.fair = fair; })));
  },

  /* ---------- Creating, files, deleting ---------- */

  async _newFolder(name) {
    const base = safeFileName(name);
    for (let n = 1; ; n++) {
      const folder = n === 1 ? base : `${base} (${n})`;
      try { await this.root.getDirectoryHandle(folder); }
      catch (error) {
        if (error.name === 'NotFoundError') return this.root.getDirectoryHandle(folder, { create: true });
        if (error.name !== 'TypeMismatchError') throw error; // a file has that name: try the next one
      }
    }
  },

  async create(data) {
    data = normalizeProduct({ ...data, id: newId(), createdAt: new Date().toISOString() });
    const dir = await this._newFolder(data.name);
    await this._writeJson(dir, PRODUCT_FILE, data);
    const product = await this._loadProduct(dir);
    this.products.push(product);
    return product;
  },

  /* files: [{ name, content }]. A file with an existing name is replaced. */
  async saveFiles(product, files) {
    for (const file of files) {
      const dot = file.name.lastIndexOf('.');
      const name = safeFileName(file.name.slice(0, dot), 'model') + file.name.slice(dot).toLowerCase();
      await this._write(product.dir, name, file.content);
    }
    await this._scanFiles(product);
  },
  async deleteFile(product, name) {
    await product.dir.removeEntry(name);
    await this._scanFiles(product);
  },
  async deleteProduct(product) {
    await product.saving?.catch(() => {});
    await this.root.removeEntry(product.folder, { recursive: true });
    if (product.thumbUrl) URL.revokeObjectURL(product.thumbUrl);
    this.products = this.products.filter(p => p !== product);
  },

  async saveSettings(settings) {
    settings = normalizeSettings(settings);
    await this._writeJson(this.root, SETTINGS_FILE, settings);
    this.settings = settings;
  },

  /* `edit` changes the list of entries. Works on a fresh copy of the file, so
     changes by someone else are kept. */
  async changeCatalog(edit) {
    let fresh;
    try { fresh = normalizeCatalog(JSON.parse(await this._readText(this.root, CATALOG_FILE))); }
    catch (error) {
      if (error.name !== 'NotFoundError') throw new Error(`${CATALOG_FILE} in the Library is damaged. Fix or remove it, then press Refresh.`);
      fresh = normalizeCatalog(structuredClone(DEFAULT_CATALOG));
    }
    fresh.filaments = edit(fresh.filaments) ?? fresh.filaments;
    await this._writeJson(this.root, CATALOG_FILE, fresh);
    Catalog.use(fresh);
  },

  /* ---------- Export and import as .zip ---------- */

  async exportZip(product) {
    await product.saving;
    const files = [];
    for await (const entry of product.dir.values()) {
      if (entry.kind !== 'file' || entry.name.endsWith('.crswap')) continue;
      const data = new Uint8Array(await (await entry.getFile()).arrayBuffer());
      files.push({ name: `${product.folder}/${entry.name}`, data });
    }
    return Zip.create(files);
  },

  /* Find the products inside a .zip (one product, or a whole zipped Library).
     Returns [{ data, files: [{ name, content }], skipped: [names] }] */
  async readZip(file) {
    const entries = await Zip.read(file);
    const found = [];
    for (const entry of entries) {
      const folder = entry.name.slice(0, entry.name.lastIndexOf('/') + 1);
      if (entry.name !== folder + PRODUCT_FILE) continue;
      const item = { data: normalizeProduct(JSON.parse(new TextDecoder().decode(entry.data))), files: [], skipped: [] };
      for (const other of entries) {
        const name = other.name.slice(folder.length);
        if (other === entry || !other.name.startsWith(folder) || name.includes('/')) continue;
        if (IMPORT_TYPES.test(name)) item.files.push({ name, content: other.data });
        else item.skipped.push(name);
      }
      found.push(item);
    }
    if (!found.length) throw new Error('No product.json found in this .zip.');
    return found;
  },

  async importProduct({ data, files }, keepHistory) {
    const product = await this.create(keepHistory ? { ...data, history: data.history.map(h => ({ ...h, used: {}, blank: null })) } : // made with someone else's rolls
      { ...data, history: [], sales: [], adjustments: [] });
    await this.saveFiles(product, files);
    return product;
  },
};

/* ---------- Making sure loaded data has the right shape ----------
   Files may be old, edited by hand or come from someone else, so every field
   is checked here. To add a new field to products, add it here and to the
   form in views.js. */

function normalizeProduct(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not a product');
  const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  const print = raw.print || {};
  const list = value => (Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : []);
  // Version 1 had one filament per product: turn that into a list of one.
  const filaments = Array.isArray(raw.filaments) ? list(raw.filaments)
    : [{ type: print.filamentType, color: print.filamentColor, grams: raw.gramsPerItem }];
  return {
    app: 'print-tracker',
    version: 2,
    id: text(raw.id) || newId(),
    name: text(raw.name).trim() || 'Unnamed product',
    notes: text(raw.notes),
    example: raw.example === true, // one of the toys from examples.js
    clothing: normalizeClothing(raw.clothing), // null for a 3D print, see clothes.js
    print: {
      printer: text(print.printer),
      layerHeight: text(print.layerHeight),
      infill: text(print.infill),
      supports: text(print.supports),
      plate: text(print.plate),
    },
    // One line per filament. `filamentId` points to the catalogue; type, colour
    // and hex are copied so the product still makes sense in another Library.
    // `part` is optional; when it matches the name of a 3D file, that model
    // is shown in this line's colour.
    filaments: filaments.map((f, i) => ({
      id: text(f.id) || `line-${i + 1}`, part: text(f.part).trim(), filamentId: text(f.filamentId), type: text(f.type).trim(), color: text(f.color).trim(),
      hex: (Array.isArray(f.hex) ? f.hex : []).map(text).filter(h => /^#[0-9a-f]{6}$/i.test(h)), grams: toNumber(f.grams) ?? 0,
    })).filter(f => f.part || f.type || f.color || f.grams),
    // Which part of which file is made of which filament line (its id). Parts
    // that are not listed get their colour from partLine() in app.js.
    partColors: list(raw.partColors).map(c => ({ file: text(c.file), part: text(c.part), line: text(c.line) })).filter(c => c.file && c.part && c.line),
    // The angle chosen with "Use this view as thumbnail", or null.
    thumbView: isAngle(raw.thumbView) ? { file: text(raw.thumbView.file), eye: raw.thumbView.eye.map(Number), target: raw.thumbView.target.map(Number) } : null,
    minutesPerItem: toNumber(raw.minutesPerItem) ?? 0,
    // Extra parts: magnets, screws, paint, packaging...
    materials: list(raw.materials).map(m => ({
      name: text(m.name), costEach: toNumber(m.costEach) ?? 0, qty: toNumber(m.qty) ?? 0,
    })),
    materialCostOverride: toNumber(raw.materialCostOverride), // null = calculate it
    // { retail: { price, qty }, kidsPack: { price, qty } }, see PRICE_OPTIONS in
    // costs.js. A price of null = not sold that way. (`sellPrice` is the old name.)
    prices: Object.fromEntries(PRICE_OPTIONS.map(({ key, pack }) => [key, {
      price: toNumber(raw.prices ? raw.prices[key]?.price : key === 'retail' ? raw.sellPrice : null),
      qty: pack ? Math.max(1, Math.floor(toNumber(raw.prices?.[key]?.qty) ?? 1)) : 1,
    }])),
    history: list(raw.history)
      .filter(h => !Number.isNaN(Date.parse(h.at)) && Math.floor(h.qty) > 0)
      .map(h => ({ id: text(h.id) || newId(), at: new Date(h.at).toISOString(), qty: Math.floor(h.qty), variant: text(h.variant), used: gramsPerFilament(h.used), blank: h.blank && text(h.blank.id) ? { id: text(h.blank.id), size: text(h.blank.size) } : null }))
      .sort((a, b) => a.at.localeCompare(b.at)),
    // Colours or versions that are counted and sold separately. filamentId: when
    // this colour is printed in another filament than the first line. A variant ''
    // in the lists below means: not said which one. blank, size: only for clothing.
    variants: list(raw.variants).map((v, i) => ({ id: text(v.id) || `variant-${i + 1}`, name: text(v.name).trim(), hex: /^#[0-9a-f]{6}$/i.test(v.hex) ? v.hex : '', filamentId: text(v.filamentId), ...(raw.clothing ? { blank: text(v.blank), size: text(v.size) } : {}) })).filter(v => v.name),
    // One line per product in a sale. price is for one pack (or one item);
    // fee and cost are for the whole line and stay as they were on that day.
    // cost: null = the cost was not known.
    sales: list(raw.sales)
      .filter(s => !Number.isNaN(Date.parse(s.at)) && Math.floor(s.qty) > 0 && Math.floor(s.items) > 0)
      .map(s => ({
        id: text(s.id) || newId(), sale: text(s.sale) || newId(), at: new Date(s.at).toISOString(), option: text(s.option), variant: text(s.variant),
        qty: Math.floor(s.qty), items: Math.floor(s.items), price: toNumber(s.price) ?? 0, fee: toNumber(s.fee) ?? 0, cost: toNumber(s.cost), channel: text(s.channel), payment: text(s.payment), fair: text(s.fair),
      }))
      .sort((a, b) => a.at.localeCompare(b.at)),
    // Items that left or came back without a sale.
    adjustments: list(raw.adjustments)
      .filter(a => !Number.isNaN(Date.parse(a.at)) && Number.isInteger(a.items) && a.items !== 0)
      .map(a => ({ id: text(a.id) || newId(), at: new Date(a.at).toISOString(), items: a.items, reason: text(a.reason), variant: text(a.variant), fair: text(a.fair) })),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

/* { id of catalogue entry: grams }, or null for items that did not note it. */
function gramsPerFilament(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return Object.fromEntries(Object.entries(raw).filter(([, grams]) => toNumber(grams) !== null).map(([id, grams]) => [id, Number(grams)]));
}

const isAngle = view => [view?.eye, view?.target].every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite));

/* A fair. Dates are like 2026-12-30; endDate is '' for a fair of one day.
   channel: the place in the settings whose selling fees count.
   pack: how many of each product (and variant) to bring. Money made is not
   stored here: it is added up from the sales that carry the id of the fair. */
function normalizeFairs(raw) {
  if (!Array.isArray(raw?.fairs)) throw new Error('not a list of fairs');
  const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  const day = value => (/^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : '');
  return raw.fairs.filter(f => f && day(f.date)).map(f => {
    const seen = new Set();
    return {
      id: text(f.id) || newId(), name: text(f.name).trim() || 'Fair', date: f.date, endDate: day(f.endDate) > f.date ? f.endDate : '', channel: text(f.channel),
      boothFee: toNumber(f.boothFee) ?? 0, otherCosts: toNumber(f.otherCosts) ?? 0, hours: toNumber(f.hours) ?? 0, closed: Boolean(f.closed),
      pack: (Array.isArray(f.pack) ? f.pack : []).map(r => ({ product: text(r?.product), variant: text(r?.variant), qty: Math.floor(toNumber(r?.qty) ?? 0), packed: Boolean(r?.packed) }))
        .filter(r => r.product && r.qty > 0 && !seen.has(`${r.product} ${r.variant}`) && seen.add(`${r.product} ${r.variant}`)),
    };
  });
}

/* "https://paypal.me/MyShop", "paypal.com/paypalme/MyShop" or "@MyShop" ->
   "MyShop". '' for an empty box, null when it cannot be a PayPal.Me name. */
function payPalName(text) {
  const name = String(text ?? '').trim().replace(/^(https?:\/\/)?(www\.)?(paypal\.me|paypal\.com\/paypalme)\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
  return name === '' || /^[a-z0-9]{1,40}$/i.test(name) ? name : null;
}

function normalizeChannels(raw) {
  if (!Array.isArray(raw)) return structuredClone(DEFAULT_SETTINGS.channels); // settings from before sales existed
  const seen = new Set();
  return raw.map(c => ({ name: String(c?.name ?? '').trim(), percent: Math.min(100, toNumber(c?.percent) ?? 0), fixed: toNumber(c?.fixed) ?? 0 }))
    .filter(c => c.name && !seen.has(c.name.toLowerCase()) && seen.add(c.name.toLowerCase()));
}

function normalizeSettings(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('not settings');
  const percent = value => Math.min(100, toNumber(value) ?? 0);
  return {
    currency: String(raw.currency ?? '$').slice(0, 5) || '$',
    electricityPerHour: toNumber(raw.electricityPerHour),
    guide: typeof raw.guide === 'boolean' ? raw.guide : null,
    clothing: raw.clothing !== false,
    channels: normalizeChannels(raw.channels),
    paypal: {
      name: payPalName(raw.paypal?.name) ?? '', code: /^[a-z]{3}$/i.test(raw.paypal?.code) ? raw.paypal.code.toUpperCase() : '',
      percent: percent(raw.paypal?.percent), fixed: toNumber(raw.paypal?.fixed) ?? 0,
    },
    card: {
      on: raw.card?.on === true, percent: percent(raw.card?.percent), fixed: toNumber(raw.card?.fixed) ?? 0,
      debitPercent: percent(raw.card?.debitPercent), debitFixed: toNumber(raw.card?.debitFixed) ?? 0,
    },
  };
}
