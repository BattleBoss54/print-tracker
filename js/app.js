/* app.js: starts the app, switches screens and handles every button.
   Addresses: #/  #/new  #/p/<id>  #/edit/<id>  #/sell  #/fairs  #/fair/<id>
   #/clothes  #/new-clothes  #/blanks  #/blank/<id>  #/orders  #/order/<id>
   #/sales  #/dashboard  #/rolls  #/roll/<id>  #/filaments  #/settings. The Sell and Sales screens are
   in sales.js, fairs in fairs.js, filament rolls in rolls.js,
   clothing in clothes.js, orders in orders.js. */
'use strict';

const view = $('#view');
const catalogSearch = { text: '', check: false };
const filter = { text: '', filament: '', sort: 'name' };
let viewer = null;       // the open 3D viewer, if any
let current = { name: 'start' };  // the screen being shown
let form = null;         // { product, files: [File], removed: Set, dirty } while a form is open
let lastRead = 0;        // when the Library was last read from disk

/* ==================== Screens ==================== */

function route() {
  if (!Library.root) return;
  const [, name = '', id = ''] = location.hash.split('/');
  const next = { name: name || 'list', id: decodeURIComponent(id), hash: location.hash || '#/' };

  // Leaving a form with unsaved changes: go back and ask first.
  if (form?.dirty && next.hash !== current.hash) {
    history.replaceState(null, '', current.hash);
    ask({ title: 'Leave without saving?', body: '<p>Your changes on this page will be lost.</p>',
      buttons: [{ label: 'Keep editing', value: false }, { label: 'Leave', value: true, kind: 'danger' }] })
      .then(({ value }) => { if (value) { form = null; location.hash = next.hash; } });
    return;
  }

  viewer?.destroy();
  viewer = null;
  form = null;
  current = next;
  const product = Library.get(next.id);
  if ((next.name === 'p' || next.name === 'edit') && !product) { location.hash = '#/'; return; }
  if (next.name === 'fair' && !Fairs.get(next.id)) { location.hash = '#/fairs'; return; }
  const blank = next.name === 'blank' && Blanks.get(next.id);
  if (next.name === 'blank' && !blank) { location.hash = '#/blanks'; return; }
  if (next.name === 'order' && !Orders.get(next.id)) { location.hash = '#/orders'; return; }
  const roll = next.name === 'roll' && Library.rolls.stock.find(i => i.filamentId === next.id);
  if (next.name === 'roll' && !roll) { location.hash = '#/rolls'; return; }

  if (next.name === 'p') { view.innerHTML = Views.detail(product); if (!product.data.clothing) showModel(product); }
  else if (next.name === 'new-clothes' || (next.name === 'edit' && product.data.clothing)) openClothesForm(product ?? null);
  else if (next.name === 'clothes') view.innerHTML = Views.clothes();
  else if (next.name === 'blanks') view.innerHTML = Views.blanks();
  else if (blank) view.innerHTML = Views.blank(blank);
  else if (next.name === 'orders') view.innerHTML = Views.orders();
  else if (next.name === 'order') view.innerHTML = Views.order(Orders.get(next.id));
  else if (next.name === 'new') openForm(null);
  else if (next.name === 'edit') openForm(product);
  else if (next.name === 'dashboard') view.innerHTML = Views.dashboard();
  else if (next.name === 'sell') view.innerHTML = Views.sell();
  else if (next.name === 'fairs') view.innerHTML = Views.fairs();
  else if (next.name === 'fair') view.innerHTML = Views.fair(Fairs.get(next.id));
  else if (next.name === 'rolls') view.innerHTML = Views.rolls();
  else if (roll) view.innerHTML = Views.roll(roll);
  else if (next.name === 'sales') view.innerHTML = Views.sales();
  else if (next.name === 'filaments') {
    const wanted = Catalog.get(next.id);
    if (wanted) Object.assign(catalogSearch, { text: [wanted.line, wanted.color].join(' '), check: false });
    view.innerHTML = Views.filaments(catalogSearch);
    if (wanted) attempt(async () => { if (await editFilament(wanted.id)) redrawCatalog(); });
  }
  else if (next.name === 'settings') { view.innerHTML = Views.settings(); form = { dirty: false }; }
  else view.innerHTML = Views.list(filter);

  const tab = ['sell', 'fairs', 'sales', 'dashboard', 'filaments', 'settings', 'clothes', 'orders'].includes(next.name) ? next.name
    : { fair: 'fairs', rolls: 'filaments', roll: 'filaments', 'new-clothes': 'clothes', blanks: 'clothes', blank: 'clothes', order: 'orders' }[next.name] ?? (product?.data.clothing ? 'clothes' : 'list');
  $('#nav [data-nav=clothes]').hidden = !Library.settings.clothing;
  drawOrderCount();
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.nav === tab));
  document.title = (product || next.name === 'fair' ? (product?.data ?? Fairs.get(next.id)).name + ' · ' : next.name === 'order' ? Orders.get(next.id).customer + ' · ' : '') + 'Layer List';
  window.scrollTo(0, 0);
  Guide.clear();
  Guide.update();
  Guide.point();
}
window.addEventListener('hashchange', route);

/* Update the numbers of one product without redrawing the whole screen. */
function refreshProduct(product) {
  const focused = document.activeElement?.dataset?.act;
  const inCard = document.activeElement?.closest?.('[data-id]')?.dataset.id;
  if (['list', 'clothes'].includes(current.name)) {
    const card = $$('.card').find(c => c.dataset.id === product.id);
    if (card) card.outerHTML = Views.card(product);
  } else if (current.name === 'p' && current.id === product.id) {
    $('#live').innerHTML = Views.detailLive(product);
    $('#history').innerHTML = Views.history(product);
  }
  // Keep the keyboard on the same button after redrawing it.
  if (focused && inCard === product.id) $$(`[data-act="${focused}"]`).find(b => b.closest('[data-id]')?.dataset.id === inCard)?.focus();
}
Library.onChange = refreshProduct;

/* The counter jumps a little when it changes, so that a tap is felt. */
function bump(product) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  $$('.counter').find(c => c.dataset.id === product.id)?.querySelector('.count strong')
    .animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
}

/* Run something that may fail, and show the reason if it does. */
async function attempt(action) {
  try { return await action(); }
  catch (error) {
    if (error.name === 'AbortError') return; // the user closed a file picker
    console.error(error);
    const lost = error.name === 'NotAllowedError' ? 'The browser no longer has permission to use the folder. Reload this page.' : error.message;
    toast(lost, 'error');
  }
}

/* ==================== Opening the Library ==================== */

async function startLibrary(handle) {
  view.innerHTML = Views.loading();
  try {
    const note = await Library.open(handle);
    Guide.wasDone = null;
    await Guide.start();
    // Not being able to remember the folder is no reason to stop.
    await Library.remember(Library.root).catch(error => console.warn('Folder not remembered:', error));
    if (note) toast(note);
  } catch (error) {
    Library.root = null;
    await showStart();
    throw error;
  }
  lastRead = Date.now();
  $('#nav').hidden = $('#libraryInfo').hidden = false;
  $('#libraryName').textContent = Library.root.name;
  route();
  makeMissingThumbnails();
}

async function showStart() {
  const handle = await Library.remembered().catch(() => null);
  $('#nav').hidden = $('#libraryInfo').hidden = true;
  view.innerHTML = Views.start(handle?.name);
  return handle;
}

async function chooseLibrary() {
  const handle = await window.showDirectoryPicker({ id: 'print-library', mode: 'readwrite' });
  form = null;
  await startLibrary(handle);
}

async function reopenLibrary() {
  const handle = await Library.remembered();
  if (await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
    throw new Error('The app needs permission to use the Library folder.');
  }
  await startLibrary(handle);
}

async function rereadLibrary() {
  await Library.reload();
  lastRead = Date.now();
  if (!form) route();
  makeMissingThumbnails();
}

// Coming back to this window: pick up what others changed in the meantime.
document.addEventListener('visibilitychange', () => {
  const quiet = ['list', 'clothes', 'blanks', 'blank', 'orders', 'order', 'fairs', 'rolls', 'roll', 'sales', 'dashboard', 'filaments'].includes(current.name) && !$('#dialog').open;
  if (!document.hidden && Library.root && quiet && Date.now() - lastRead > 60000) attempt(rereadLibrary);
});

window.addEventListener('beforeunload', event => {
  if (form?.dirty || cart.length || Library.hasUnsaved()) event.preventDefault();
});

/* ==================== 3D model and thumbnails ==================== */

/* The filament line that a part of a 3D file is made of:
   1. what the user chose, 2. the line whose part name is the name of this part,
   3. or the name of the file, 4. the filament number from Bambu Studio,
   5. the first line. Returns { line, chosen }. */
function partLine(data, fileName, part) {
  const plain = text => modelStem(text).toLowerCase().trim();
  const named = name => name && data.filaments.find(f => f.part && plain(f.part) === plain(name));
  const choice = data.partColors.find(c => c.file === fileName && c.part === part.key);
  const chosen = choice && data.filaments.find(f => f.id === choice.line);
  return {
    chosen: Boolean(chosen),
    line: chosen ?? named(part.name) ?? named(fileName) ?? data.filaments[(part.filament ?? 1) - 1] ?? data.filaments[0],
  };
}

/* Returns the function that tells the viewer the colour of each part. */
const partColor = (data, fileName) => part => {
  const { line } = partLine(data, fileName, part);
  return line ? Catalog.find(line)?.hex[0] ?? line.hex[0] ?? line.color : '';
};

async function showModel(product, name = product.modelNames[0]) {
  if (!name) return;
  const box = $('#viewer');
  viewer?.destroy();
  viewer = null;
  $('#modelSize').textContent = '';
  $('#paint').innerHTML = '';
  brush = null;
  box.innerHTML = `<p class="muted">Loading ${esc(name)}…${/\.(step|stp)$/i.test(name) ? ' STEP files can take a while.' : ''}</p>`;
  try {
    const opened = await Viewer.open(box, await Library.readFile(product, name),
      partColor(product.data, name), part => paintPart(Library.get(current.id), part.key));
    // The user may have moved on while the model was loading.
    if (!box.isConnected || $('#modelSelect')?.value !== name) { opened.destroy(); return; }
    viewer = opened;
    viewer.file = name;
    drawPaint(product);
    $('#modelSize').textContent = ['x', 'y', 'z'].map(axis => +viewer.size[axis].toFixed(1)).join(' × ') + ' mm';
  } catch (error) {
    console.error(error);
    if (box.isConnected && $('#modelSelect')?.value === name) box.innerHTML = `<p class="muted">${esc(error.message)}</p>`;
  }
}

async function makeThumbnail(product) {
  const { thumbView } = product.data;
  const angle = thumbView && product.modelNames.includes(thumbView.file) ? thumbView : null;
  const name = angle?.file ?? product.modelNames[0];
  if (!name) return;
  const picture = await Viewer.thumbnail(await Library.readFile(product, name), partColor(product.data, name), angle);
  await Library.saveFiles(product, [{ name: THUMB_FILE, content: picture }]);
}

/* ==================== Colouring the parts ==================== */

let brush = null;          // id of the filament line in hand, or null
let thumbTimer = null;

function drawPaint(product) {
  const list = $('.part-list')?.scrollTop ?? 0;
  const parts = viewer.parts.map(part => ({ ...part, ...partLine(product.data, viewer.file, part) }));
  $('#paint').innerHTML = Views.paint(product, parts, brush);
  if ($('.part-list')) $('.part-list').scrollTop = list;
  $('#viewer').classList.toggle('painting', Boolean(brush));
}

/* Give parts the filament in hand. Without one, only point the part out. */
function paintPart(product, key) {
  if (!viewer || !product) return;
  if (!brush) {
    viewer.highlight(key);
    const button = $$('[data-act=paintPart]').find(b => b.dataset.key === key);
    $$('[data-act=paintPart]').forEach(b => b.classList.toggle('on', b === button));
    if (button) $('.part-list').scrollTop = button.offsetTop - 60;
    return;
  }
  attempt(() => setPartColors(product, [key], brush));
}

/* line: id of a filament line, or null to go back to automatic. */
async function setPartColors(product, keys, line) {
  const { file } = viewer;
  const saved = Library.change(product, data => {
    data.partColors = data.partColors.filter(c => c.file !== file || !keys.includes(c.part));
    if (line) data.partColors.push(...keys.map(part => ({ file, part, line })));
  });
  viewer.highlight(null);
  viewer.paint(partColor(product.data, file));
  drawPaint(product);
  $$('[data-act=paintPart]').find(b => b.dataset.key === keys[0])?.focus({ preventScroll: true });
  await saved;
  // The picture on the card follows, once the clicking has stopped.
  if (file !== (product.data.thumbView?.file ?? product.modelNames[0])) return;
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(() => attempt(async () => {
    if (!Library.products.includes(product)) return;
    await makeThumbnail(product);
    refreshProduct(product);
  }), 1200);
}

/* Pictures made before version 1.6 were smaller and had a grey background.
   They are made again. The size (480 x 360) is at the start of a PNG file; the
   colour of the corner tells them apart from a picture that someone put there. */
async function isOldPicture(product) {
  const file = await Library.readFile(product, THUMB_FILE).catch(() => null);
  if (!file) return false;
  const start = new DataView(await file.slice(16, 24).arrayBuffer());
  if (start.byteLength < 8 || start.getUint32(0) !== 480 || start.getUint32(4) !== 360) return false;
  const pen = new OffscreenCanvas(1, 1).getContext('2d');
  pen.drawImage(await createImageBitmap(file), 0, 0);
  const corner = pen.getImageData(0, 0, 1, 1).data;
  return [233, 238, 244, 255].every((value, i) => Math.abs(corner[i] - value) < 3);
}

/* 3D files that were copied into the Library by hand get a picture too. */
async function makeMissingThumbnails() {
  for (const product of Library.products.slice()) {
    if (!product.modelNames.length || product.thumbFailed || (product.thumbUrl && !await isOldPicture(product))) continue;
    try {
      await makeThumbnail(product);
      if (Library.get(product.id) === product) refreshProduct(product);
    } catch (error) {
      product.thumbFailed = true;
      console.warn('No thumbnail for', product.folder, error);
    }
  }
}

/* ==================== Product form ==================== */

function openForm(product) {
  view.innerHTML = Views.form(product);
  form = { product, files: [], removed: new Set(), dirty: false };
  drawModelList();
  updateForm();
  if (!product) $('[name=name]').focus();
}

/* Read the whole form into product data. */
function readForm() {
  const value = name => $(`#productForm [name="${name}"]`).value.trim();
  return {
    name: value('name'),
    notes: value('notes'),
    print: Object.fromEntries(['printer', 'layerHeight', 'infill', 'supports', 'plate'].map(k => [k, value(k)])),
    filaments: $$('#filamentLines tr').map(row => {
      const cell = name => $(`[data-l=${name}]`, row).value.trim();
      const entry = Catalog.get($('[data-pick]', row).dataset.id);
      // Not in the catalogue: keep what the product already said.
      const { type, color, hex } = entry ? { type: entry.line, color: entry.color, hex: entry.hex } : JSON.parse(row.dataset.old);
      return { id: row.dataset.line, part: cell('part'), filamentId: entry?.id ?? '', type, color, hex, grams: toNumber(cell('grams')) ?? 0 };
    }).filter(f => f.part || f.type || f.color || f.grams),
    minutesPerItem: (toNumber(value('hours')) ?? 0) * 60 + (toNumber(value('minutes')) ?? 0),
    materials: $$('#materialRows tr').map(row => ({
      name: $('[data-m=name]', row).value.trim(),
      costEach: toNumber($('[data-m=costEach]', row).value) ?? 0,
      qty: toNumber($('[data-m=qty]', row).value) ?? 0,
    })).filter(m => m.name || m.costEach),
    variants: $$('#variantRows tr').map(row => ({
      id: row.dataset.variant, name: $('[data-v=name]', row).value.trim(), hex: $('[data-v=hex]', row).value, filamentId: $('[data-pick]', row).dataset.id,
    })).filter(v => v.name),
    materialCostOverride: toNumber(value('override')),
    prices: Object.fromEntries(PRICE_OPTIONS.map(({ key, pack }) => [key, {
      price: toNumber(value('price-' + key)),
      qty: pack ? Math.max(1, Math.floor(toNumber(value('qty-' + key)) ?? 1)) : 1,
    }])),
  };
}

/* Keep the cost preview up to date. */
function updateForm() {
  const data = readForm();
  $('#costPreview').innerHTML = Views.costPreview(data, Library.settings);
}

function drawModelList() {
  const kept = (form.product?.modelNames ?? []).filter(n => !form.removed.has(n) && !form.files.some(f => f.name.toLowerCase() === n.toLowerCase()));
  const item = (name, note) => `<li><span>${esc(name)}</span><small>${note}</small>
    <button type="button" class="btn small" data-act="removeModel" data-name="${esc(name)}">Remove</button></li>`;
  $('#modelList').innerHTML = kept.map(n => item(n, '')).join('') + form.files.map(f =>
    item(f.name, form.product?.modelNames.some(n => n.toLowerCase() === f.name.toLowerCase()) ? 'replaces the old version' : 'new')).join('');
  // Suggest the file names as part names in the filament list.
  $('#partList').innerHTML = [...kept, ...form.files.map(f => f.name)].map(n => `<option value="${esc(modelStem(n))}">`).join('');
}

function attachModels(files) {
  const good = [...files].filter(f => isModel(f.name));
  if (good.length < files.length) toast('Only STL, 3MF and STEP files can be attached.', 'error');
  for (const file of good) {
    form.files = form.files.filter(f => f.name.toLowerCase() !== file.name.toLowerCase());
    form.files.push(file);
    form.removed.delete(file.name);
  }
  if (good.length) form.dirty = true;
  drawModelList();
}

/* Number boxes with text or a negative number read as empty, so point them out. */
function formIsValid(root) {
  const bad = $$('input', root).find(input => !input.closest('[hidden]') && !input.checkValidity());
  if (bad) { bad.reportValidity(); bad.focus(); }
  return !bad;
}

async function saveProduct() {
  const state = form;
  if (state.busy || !formIsValid($('#productForm'))) return;
  const input = readForm();
  if (!input.name) { $('[name=name]').focus(); toast('Give the product a name.', 'error'); return; }
  state.busy = true;
  $('#productForm [type=submit]').disabled = true;
  try {

    let { product } = state;
    // Everything that decides what the thumbnail looks like.
    const pictured = () => JSON.stringify([product?.modelNames[0], product?.data.filaments.map(f => [f.id, f.part, f.type, f.color]), product?.data.thumbView]);
    const oldPicture = pictured();
    const gone = [...state.removed].map(name => name.toLowerCase());
    const changed = [...gone, ...state.files.map(f => f.name.toLowerCase())];
    if (product) await Library.change(product, data => {
      Object.assign(data, structuredClone(input));
      data.partColors = data.partColors.filter(c => !gone.includes(c.file.toLowerCase()) && input.filaments.some(f => f.id === c.line));
      if (data.thumbView && changed.includes(data.thumbView.file.toLowerCase())) data.thumbView = null;
    });
    else product = state.product = await Library.create(input); // remembered, so a retry does not add a second one

    for (const name of state.removed) await Library.deleteFile(product, name);
    state.removed.clear();
    await Library.saveFiles(product, state.files.map(f => ({ name: f.name, content: f })));

    // Only redo the picture when the model or its colour changed.
    const modelChanged = state.files.length || oldPicture !== pictured() || !product.thumbUrl;
    if (!product.modelNames.length) {
      if (product.thumbUrl) await Library.deleteFile(product, THUMB_FILE);
    } else if (modelChanged) {
      await makeThumbnail(product).catch(error => toast('Saved, but no thumbnail: ' + error.message, 'error'));
    }
    form = null;
    toast(`Saved ${product.data.name}`);
    location.hash = '#/p/' + encodeURIComponent(product.id);
  } finally {
    state.busy = false;
    const button = $('#productForm [type=submit]');
    if (button) button.disabled = false;
  }
}

async function saveSettings() {
  if (!formIsValid($('#settingsForm'))) return;
  if (payPalName($('[name=paypalName]').value) === null) {
    $('[name=paypalName]').focus();
    throw new Error('That is not a PayPal.Me name. It has only letters and numbers, like paypal.me/YourShop.');
  }
  await Library.saveSettings({
    ...Library.settings,
    currency: $('[name=currency]').value.trim(),
    electricityPerHour: $('[name=electricity]').value,
    channels: $$('#channelRows tr').map(row => ({ name: $('[data-c=name]', row).value, percent: $('[data-c=percent]', row).value, fixed: $('[data-c=fixed]', row).value })),
    paypal: Object.fromEntries(['Name', 'Code', 'Percent', 'Fixed'].map(k => [k.toLowerCase(), $(`[name=paypal${k}]`).value])),
    clothing: $('[name=clothing]').checked,
    card: { on: $('[name=cardOn]').checked, percent: $('[name=cardPercent]').value, fixed: $('[name=cardFixed]').value, debitPercent: $('[name=cardDebitPercent]').value, debitFixed: $('[name=cardDebitFixed]').value },
  });
  view.innerHTML = Views.settings(); // shows what was really saved
  $('#nav [data-nav=clothes]').hidden = !Library.settings.clothing;
  form.dirty = false;
  toast('Settings saved');
}

/* ==================== Filament catalogue ==================== */

/* Pop-up to change an entry, or to add one when `id` is null.
   Returns the saved entry, or undefined when cancelled or deleted. */
async function editFilament(id, start = {}) {
  const entry = Catalog.get(id) ?? { line: '', color: '', brand: '', form: 'With spool', code: '', note: '', hex: [], price: null, weightGrams: 1000, check: false, sourceUrl: '', ...start };
  const sameKind = e => e.id !== entry.id && e.line === entry.line && e.form === entry.form && e.brand === entry.brand;
  const others = id ? Catalog.entries.filter(sameKind).length : 0;
  const { value, form: fields } = await ask({
    title: id ? 'Edit filament' : 'Add filament',
    body: Views.filamentFields(entry, others),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: 'save', kind: 'primary' }, ...(id ? [{ label: 'Delete', value: 'delete', kind: 'danger' }] : [])],
  });
  if (!value) return undefined;
  if (value === 'delete') {
    const used = Library.products.filter(p => p.data.filaments.some(f => f.filamentId === id));
    const { value: sure } = await ask({ title: `Delete ${Catalog.label(entry)}?`,
      body: used.length ? `<p>Used by: ${used.map(p => esc(p.data.name)).join(', ')}. Those products will need another filament to work out their cost.</p>` : '<p>It is removed from the catalogue.</p>',
      buttons: [{ label: 'Keep it', value: false }, { label: 'Delete', value: true, kind: 'danger' }] });
    if (!sure) return undefined;
    await Library.changeCatalog(list => list.filter(e => e.id !== id));
    toast('Deleted ' + Catalog.label(entry));
    redrawCatalog();
    return undefined;
  }
  const read = name => String(fields.get(name) ?? '').trim();
  const price = toNumber(read('price'));
  const changed = {
    ...entry, id: id ?? newId(),
    ...Object.fromEntries(['line', 'color', 'brand', 'form', 'code', 'note'].map(name => [name, read(name)])),
    hex: read('hex').match(/#[0-9a-f]{6}/gi) ?? [], weightGrams: toNumber(read('weightGrams')) || 1000,
    price, check: price === null || fields.has('check'),
  };
  const today = toLocalInput(new Date()).slice(0, 10);
  if (price !== entry.price || (entry.check && !changed.check)) changed.checkedOn = today;
  await Library.changeCatalog(list => {
    const at = list.findIndex(e => e.id === changed.id);
    if (at >= 0) list[at] = changed; else list.push(changed);
    if (fields.has('all')) for (const e of list) if (sameKind(e)) Object.assign(e, { price, check: changed.check, checkedOn: today });
  });
  toast('Saved ' + Catalog.label(changed));
  return Catalog.get(changed.id);
}

function redrawCatalog() {
  if (current.name !== 'filaments') return;
  const scroll = window.scrollY;
  view.innerHTML = Views.filaments(catalogSearch);
  window.scrollTo(0, scroll);
}

/* ==================== Import ==================== */

async function importZip(file) {
  const found = await Library.readZip(file);
  const done = found.reduce((sum, f) => sum + Costs.counts(f.data.history).all, 0);
  const names = new Set(Library.products.map(p => p.data.name.toLowerCase()));
  const twice = found.filter(f => names.has(f.data.name.toLowerCase()));
  const { value, form: answers } = await ask({
    title: found.length === 1 ? `Import "${found[0].data.name}"?` : `Import ${found.length} products?`,
    body: `
      ${twice.length ? `<p>You already have ${twice.length === 1 ? `"${esc(twice[0].data.name)}"` : `${twice.length} of these`}. The import is added as a separate copy, and yours stays as it is.</p>` : ''}
      ${done ? `<label class="choice"><input type="radio" name="history" value="keep" checked> Keep the history (${done} done)</label>
                <label class="choice"><input type="radio" name="history" value="zero"> Start the counter at 0</label>` : ''}`,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Import', value: true, kind: 'primary' }],
  });
  if (!value) return;
  let product;
  for (const item of found) {
    if (twice.includes(item)) item.data.name += ' (copy)';
    product = await Library.importProduct(item, answers.get('history') !== 'zero');
  }
  const skipped = found.flatMap(f => f.skipped);
  toast(`Imported ${found.length === 1 ? found[0].data.name : found.length + ' products'}` + (skipped.length ? `. Left out: ${skipped.join(', ')}` : ''));
  if (found.length === 1) location.hash = '#/p/' + encodeURIComponent(product.id); else route();
  makeMissingThumbnails();
}

/* ==================== Buttons ====================
   A button with data-act="name" runs actions.name(product, button).
   `product` is the one the button belongs to, if any. */

const actions = {
  ...salesActions,
  ...fairActions,
  ...rollActions,
  ...guideActions,
  ...clothesActions,
  ...orderActions,
  choose: () => chooseLibrary(),
  reopen: () => reopenLibrary(),
  new: () => { location.hash = '#/new'; },
  import: () => $('#importInput').click(),
  csv: () => {
    const name = `Layer List totals ${toLocalInput(new Date()).slice(0, 10)}.csv`;
    downloadBlob(new Blob([Costs.csv(Library.products, Library.settings)], { type: 'text/csv;charset=utf-8' }), name);
  },

  plus: async product => {
    const variant = await askVariant(product, 'Which colour did you finish?');
    if (variant === null) return;
    await Rolls.watch(() => {
      const saved = Library.addDone(product, 1, new Date(), variant);
      refreshProduct(product);
      bump(product);
      return saved;
    });
  },
  minus: async product => {
    const last = product.data.history.at(-1);
    if (product.data.clothing && last?.variant) toast(`Took back ${variantName(product.data, last.variant)}`);
    const saved = Library.removeLastDone(product);
    refreshProduct(product);
    bump(product);
    await saved;
  },
  removeEntry: (product, button) => {
    const saved = Library.removeEntry(product, button.dataset.entry);
    refreshProduct(product);
    return saved;
  },
  logMany: async product => {
    const now = toLocalInput(new Date());
    if (product.data.clothing && product.data.variants.length) {
      const groups = Clothes.groups(product.data);
      const list = await askSizes({ title: 'Log several items', intro: `<p class="muted">${esc(product.data.name)}</p>`, groups, button: 'Add to history',
        note: (g, s) => blanksLeft(product.data, g.variants.find(v => v.size === s).id),
        after: `<label>Finished at<input type="datetime-local" name="when" value="${now}" required></label>` });
      if (!list) return;
      const typed = list.answers.get('when');
      const at = typed === now ? new Date() : new Date(typed);
      if (Number.isNaN(at.getTime()) || !list.some(l => l.qty)) throw new Error('Fill in a number of 1 or more and a date.');
      await Rolls.watch(() => Promise.all(list.filter(l => l.qty).map(l => Library.addDone(product, l.qty, at, product.data.variants.find(v => v.blank === l.blank && v.size === l.size).id))));
      return;
    }
    const { value, form: answers } = await ask({
      title: 'Log several items',
      body: `<label>How many?<input type="number" name="qty" min="1" step="1" value="10" required></label>
             ${variantSelect(product)}
             <label>Finished at<input type="datetime-local" name="when" value="${now}" required></label>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Add to history', value: true, kind: 'primary' }],
    });
    const qty = Math.floor(Number(answers.get('qty')));
    // The box has no seconds. Left as it was, it means this very moment.
    const when = answers.get('when') === now ? new Date() : new Date(answers.get('when'));
    if (!value) return;
    if (!(qty > 0) || Number.isNaN(when.getTime())) throw new Error('Fill in a number of 1 or more and a date.');
    await Rolls.watch(() => Library.addDone(product, qty, when, answers.get('variant') ?? ''));
  },

  edit: product => { location.hash = '#/edit/' + encodeURIComponent(product.id); },
  export: async product => downloadBlob(await Library.exportZip(product), product.folder + '.zip'),
  delete: async product => {
    const waiting = Orders.active().filter(o => o.lines.some(l => l.product === product.id));
    const { value } = await ask({
      title: `Delete "${product.data.name}"?`,
      body: `${waiting.length ? `<p class="loss">It is on the order of ${waiting.map(o => esc(o.customer)).join(', ')}.</p>` : ''}<p>This removes its folder from the Library, with ${product.data.clothing ? 'the picture' : 'the 3D files'}, the history and its sales. The app cannot undo this.</p>`,
      buttons: [{ label: 'Keep it', value: false }, { label: 'Delete product', value: true, kind: 'danger' }],
    });
    if (!value) return;
    const home = product.data.clothing ? '#/clothes' : '#/';
    await Rolls.bookBeforeDelete(product);
    await Blanks.bookBeforeDelete(product);
    await Library.deleteProduct(product);
    toast('Deleted ' + product.data.name);
    location.hash = home;
  },
  resetView: () => viewer?.reset(),
  brush: (product, button) => {
    brush = button.dataset.line && button.dataset.line !== brush ? button.dataset.line : null;
    viewer.highlight(null);
    drawPaint(product);
    if (brush) $$('[data-act=brush]').find(b => b.dataset.line === brush)?.focus({ preventScroll: true });
  },
  paintPart: (product, button) => paintPart(product, button.dataset.key),
  paintAll: product => setPartColors(product, viewer.parts.map(p => p.key), brush),
  paintReset: product => setPartColors(product, viewer.parts.map(p => p.key), null),
  snapshot: async product => {
    if (!viewer) return;
    const thumbView = { file: viewer.file, ...viewer.angle() };
    await Library.saveFiles(product, [{ name: THUMB_FILE, content: await viewer.snapshot() }]);
    // Remembered, so that the picture keeps this angle when a colour changes.
    await Library.change(product, data => { data.thumbView = thumbView; });
    toast('Thumbnail updated');
  },

  cancelForm: () => { location.hash = form.product ? '#/p/' + encodeURIComponent(form.product.id) : form.clothes ? '#/clothes' : '#/'; },
  addFilamentLine: () => {
    $('#filamentLines').insertAdjacentHTML('beforeend', Views.filamentLine());
    $('#filamentLines tr:last-child input').focus();
  },
  addVariant: () => {
    $('#variantRows').insertAdjacentHTML('beforeend', Views.variantRow());
    $('#variantRows tr:last-child [data-v=name]').focus();
  },
  addChannel: () => {
    $('#channelRows').insertAdjacentHTML('beforeend', Views.channelRow());
    $('#channelRows tr:last-child input').focus();
  },
  removeRow: (product, button) => { button.closest('tr').remove(); form.dirty = true; },
  addMaterial: () => {
    $('#materialRows').insertAdjacentHTML('beforeend', Views.materialRow());
    $('#materialRows tr:last-child input').focus();
  },
  removeMaterial: (product, button) => { button.closest('tr').remove(); form.dirty = true; if (form.clothes) updateClothesForm(); else updateForm(); },
  removeModel: (product, button) => {
    const { name } = button.dataset;
    if (form.files.some(f => f.name === name)) form.files = form.files.filter(f => f.name !== name);
    else form.removed.add(name);
    form.dirty = true;
    drawModelList();
  },
  addFilament: async () => { if (await editFilament(null)) redrawCatalog(); },
  editFilament: async (product, button) => { if (await editFilament(button.dataset.entry)) redrawCatalog(); },
};

view.addEventListener('click', event => {
  const button = event.target.closest('[data-act]');
  if (!button) return;
  const id = button.closest('[data-id]')?.dataset.id ?? current.id;
  attempt(async () => {
    await actions[button.dataset.act](Library.get(id), button);
    if (Library.root) Guide.update();
  });
});

view.addEventListener('submit', event => {
  event.preventDefault();
  if (event.target.id === 'productForm') attempt(saveProduct);
  if (event.target.id === 'clothesForm') attempt(saveClothes);
  if (event.target.id === 'settingsForm') attempt(saveSettings);
});

view.addEventListener('input', event => {
  const { id, value } = event.target;
  if (id === 'search') { filter.text = value; $('#grid').innerHTML = Views.grid(filter); }
  else if (id === 'filamentFilter') { filter.filament = value; $('#grid').innerHTML = Views.grid(filter); }
  else if (id === 'sort') { filter.sort = value; $('#grid').innerHTML = Views.grid(filter); }
  else if (id === 'catalogSearch') { catalogSearch.text = value; $('#catalog').innerHTML = Views.catalogTable(catalogSearch); }
  else if (id === 'catalogCheck') { catalogSearch.check = event.target.checked; $('#catalog').innerHTML = Views.catalogTable(catalogSearch); }
  // Typing in the filament box is a search, not a change; `isTrusted` is false
  // for the event that the picker sends after a choice.
  else if (event.target.matches('[data-pick]') && event.isTrusted) { Picker.open(event.target); Picker.draw(value); }
  else if (salesInput(event.target) || fairInput(event.target) || clothesInput(event.target)) { /* handled in sales.js, fairs.js and clothes.js */ }
  else if (id === 'modelSelect') showModel(Library.get(current.id), value);
  else if (id === 'modelInput') { attachModels(event.target.files); event.target.value = ''; }
  else if (form) { form.dirty = true; if ($('#productForm')) updateForm(); if (form.clothes) updateClothesForm(); }
});

/* Drag and drop of 3D files onto the form. */
for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, event => {
    event.preventDefault(); // otherwise the browser would open the file
    if (type === 'drop' && $('#productForm') && event.dataTransfer.files.length) attachModels(event.dataTransfer.files);
    if (type === 'drop' && form?.clothes && event.dataTransfer.files.length) attempt(() => choosePicture(event.dataTransfer.files[0]));
  });
}

$('#refreshBtn').addEventListener('click', () => attempt(async () => { await rereadLibrary(); toast('Up to date'); }));
$('#importInput').addEventListener('change', event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (file) attempt(() => importZip(file));
});

/* ==================== Start ==================== */

attempt(async () => {
  if (!window.showDirectoryPicker) { view.innerHTML = Views.unsupported(); return; }
  // No click needed when the browser still has permission from last time.
  const handle = await Library.remembered().catch(() => null);
  if (handle && await handle.queryPermission({ mode: 'readwrite' }) === 'granted') await startLibrary(handle);
  else await showStart();
});
