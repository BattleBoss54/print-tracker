/* views.js: builds the HTML of every screen.
   These functions only return HTML text; what the buttons do is in app.js
   (look for the matching data-act="..." name). */
'use strict';

const money = amount => esc(formatMoney(amount, Library.settings.currency));

// From the bottom up, as a printer does it.
const HEART_LAYERS = ['M11.6 21.5h.8', 'M8.6 18.5h6.8', 'M5.6 15.5h12.8', 'M3.3 12.5h17.4', 'M2.5 9.5h19', 'M3.2 6.5h7.3M13.5 6.5h7.3', 'M5.3 3.5H8M16 3.5h2.7'];

const Views = {

  /* The sign of the program: a heart made of printed layers. It is printed
     layer by layer when it appears. The small one is in index.html. */
  heart: () => `<svg class="heart big" viewBox="0 0 24 25" aria-hidden="true">${HEART_LAYERS.map((d, i) => `<path d="${d}" style="--n: ${i}"/>`).join('')}</svg>`,

  /* A soft background in the colour of the product: its first filament that
     is a real colour, not black, white or grey. */
  tint(data) {
    const hex = data.filaments.flatMap(f => { const found = Catalog.find(f)?.hex ?? []; return found.length ? found : f.hex; })
      .find(h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return Math.max(...c) - Math.min(...c) > 45; });
    return hex ? `style="--tint: ${esc(hex)}"` : '';
  },

  /* ---------- Start screens ---------- */

  unsupported: () => `
    <section class="start">
      <h1>Please open this in Chrome or Edge</h1>
      <p>Layer List saves straight into a folder on your computer. This browser does not allow that.
      ${location.protocol === 'file:' ? 'Right-click <strong>index.html</strong>, choose <strong>Open with</strong>, and pick Google Chrome or Microsoft Edge.'
        : 'Open this page in Google Chrome or Microsoft Edge, on a computer.'}</p>
    </section>`,

  start: (rememberedName) => `
    <section class="start">
      ${Views.heart()}
      <h1>${rememberedName ? 'Welcome back' : 'Welcome to Layer List'}</h1>
      ${rememberedName ? `
        <p>The browser asks for your permission to use the folder each time. If it offers
        <strong>Allow on every visit</strong>, pick that to skip this step.</p>
        <button class="btn primary big" data-act="reopen">Open "${esc(rememberedName)}"</button>
        <button class="btn big" data-act="choose">Choose a different folder</button>` : `
        <p>It keeps track of what you print, what it costs you, and what you earn.</p>
        <p>First, choose where to keep it all. Make a new empty folder and pick that, or pick a
        Library you already have. You only have to do this once.</p>
        <button class="btn primary big" data-act="choose">Choose Library folder</button>`}
    </section>`,

  loading: () => '<section class="start"><p class="muted">Reading the Library…</p></section>',

  problems: () => Library.problems.length ? `
    <div class="notice warn"><strong>Some files could not be read.</strong> They were left as they are.
      <ul>${Library.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : '',

  /* ---------- Product list ---------- */

  list(filter) {
    // Every type and every type + colour in use. The value is a filamentKey.
    const inUse = new Map();
    const prints = Library.products.filter(p => !p.data.clothing); // clothing has its own screen
    for (const f of Library.products.flatMap(p => p.data.filaments).filter(f => f.type)) {
      inUse.set(filamentKey(f.type), `${f.type}, all colours`);
      if (f.color) inUse.set(filamentKey(f.type, f.color), filamentName(f));
    }
    const filaments = [...inUse].sort(([a], [b]) => a.localeCompare(b));
    const sorts = [['name', 'Name'], ['made', 'Most made'], ['cost', 'Highest cost'], ['cheap', 'Lowest cost']];
    if (!prints.length && !Library.products.length) return this.problems() + this.welcome();
    return `
      ${this.problems()}
      ${this.guide()}
      ${this.examplesNote()}
      <div class="toolbar">
        <button class="btn primary big" data-act="new">+ New product</button>
        <button class="btn big" data-act="import">Import .zip</button>
        <button class="btn big" data-act="csv">Export CSV</button>
        <div class="toolbar-filters">
          <label>Search<input type="search" id="search" value="${esc(filter.text)}" placeholder="Name, colour, printer…"></label>
          <label>Filament<select id="filamentFilter"><option value="">All</option>
            ${filaments.map(([key, label]) => `<option value="${esc(key)}" ${key === filter.filament ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
          <label>Sort by<select id="sort">
            ${sorts.map(([v, l]) => `<option value="${v}" ${v === filter.sort ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>
      </div>
      <div id="grid" class="grid">${prints.length ? this.grid(filter) : '<div class="empty"><h2>No 3D prints yet</h2><p>Your shirts are under <a href="#/clothes">Clothing</a>.</p></div>'}</div>`;
  },

  /* The cards that match the search, in the chosen order. */
  grid(filter) {
    const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = Library.products.filter(({ data }) => {
      if (data.clothing) return false;
      const text = [data.name, data.notes, ...Object.values(data.print), ...data.filaments.flatMap(f => [f.part, f.type, f.color]), ...data.materials.map(m => m.name)].join(' ').toLowerCase();
      return words.every(w => text.includes(w)) && (!filter.filament
        || data.filaments.some(f => [filamentKey(f.type), filamentKey(f.type, f.color)].includes(filter.filament)));
    });
    const byName = (a, b) => a.data.name.localeCompare(b.data.name, undefined, { numeric: true });
    const cost = p => Costs.perItem(p.data, Library.settings).perItem;
    const made = p => Costs.counts(p.data.history).all;
    // Products without a known cost go last in both cost orders.
    const byCost = sign => (a, b) => {
      const [x, y] = [cost(a), cost(b)];
      if (x === null || y === null) return (x === null) - (y === null) || byName(a, b);
      return sign * (x - y) || byName(a, b);
    };
    const order = { name: byName, made: (a, b) => made(b) - made(a) || byName(a, b), cost: byCost(-1), cheap: byCost(1) };
    matches.sort(order[filter.sort] || byName);
    return matches.map(p => this.card(p)).join('')
      || '<div class="empty"><h2>Nothing matches</h2><p>Try a different search or filament.</p></div>';
  },

  card(product) {
    const { data } = product;
    if (data.clothing) return this.clothesCard(product);
    const s = Costs.summary(product, Library.settings);
    // The same filament used for two parts is named once.
    const filaments = [...new Map(data.filaments.map(f => [filamentKey(f.type, f.color), f])).values()];
    return `
      <article class="card" data-id="${esc(product.id)}">
        <a class="card-link" href="#/p/${encodeURIComponent(product.id)}">
          ${this.thumb(product)}
          <h2>${esc(data.name)}</h2>
          <p class="filaments">${!filaments.length ? 'Filament not set' : filaments.length < 3
            ? filaments.map(f => `<span class="filament">${this.lineSwatch(f)}${esc(filamentName(f))}</span>`).join('')
            : filaments.map(f => `<span title="${esc(filamentName(f))}">${this.lineSwatch(f)}<span class="sr">${esc(filamentName(f))}</span></span>`).join('') + `${filaments.length} filaments`}</p>
          ${data.example ? '<p class="example-tag">Example</p>' : ''}
          <p class="stock-line">${this.stockText(s)}</p>
        </a>
        <dl class="facts">
          <div><dt>Filament used</dt><dd>${formatGrams(s.grams)}</dd><small>${formatGrams(Costs.gramsPerItem(data))} each</small></div>
          <div><dt>Cost per item</dt><dd>${s.cost.perItem === null ? '–' : money(s.cost.perItem)}</dd>
            <small>${s.cost.perItem === null ? this.priceMissing(s.cost.missing[0], product) : money(s.totalCost) + ' total'}</small></div>
          ${s.cost.prices.map(o => `<div><dt>${this.priceLabel(o)}</dt><dd>${money(o.price)}</dd>
            <small>${o.profit === null ? '' : money(o.profit) + ' profit'}</small></div>`).join('')}
        </dl>
        ${this.counter(product, s.done.all)}
      </article>`;
  },

  stockText: s => `<strong class="${s.stock.onHand < 0 ? 'loss' : ''}">${s.stock.onHand.toLocaleString()}</strong> in stock${s.sales.items ? `, ${s.sales.items.toLocaleString()} sold` : ''}`,

  thumb: product => product.data.clothing ? `<div class="thumb shirt-thumb">${Views.shirtPicture(product)}</div>` : product.thumbUrl
    ? `<div class="thumb" ${Views.tint(product.data)}><img src="${product.thumbUrl}" alt=""></div>`
    : `<div class="thumb none" ${Views.tint(product.data)}>${product.modelNames.length ? 'Preview not made yet' : 'No 3D file'}</div>`,

  priceLabel: o => o.label + (o.pack ? ` of ${o.qty}` : ''),

  /* The colour from the catalogue, else the one saved with the product. */
  lineSwatch: line => {
    const hex = Catalog.find(line)?.hex ?? [];
    return swatch(hex.length ? hex : line.hex.length ? line.hex : line.color);
  },

  priceMissing: (line, product) => (line.entry
    ? `<a href="#/filaments/${encodeURIComponent(line.entry.id)}">Set the price</a>`
    : `<a href="#/edit/${encodeURIComponent(product.id)}">Pick a filament</a>`),

  counter: (product, done) => `
    <div class="counter" data-id="${esc(product.id)}">
      <button class="count-btn minus" data-act="minus" aria-label="Take back one finished ${esc(product.data.name)}" ${done ? '' : 'disabled'}>−</button>
      <div class="count"><strong>${done.toLocaleString()}</strong><span>Done</span></div>
      <button class="count-btn plus" data-act="plus" aria-label="Add one finished ${esc(product.data.name)}">+</button>
    </div>`,

  /* ---------- One product ---------- */

  detail(product) {
    const { data } = product;
    if (data.clothing) return this.clothesDetail(product);
    const settingsRows = [
      ['Printer', data.print.printer],
      ['Layer height', data.print.layerHeight], ['Infill', data.print.infill], ['Supports', data.print.supports], ['Plate', data.print.plate],
      ['Filament per item', formatGrams(Costs.gramsPerItem(data))], ['Print time per item', formatMinutes(data.minutesPerItem)],
    ].filter(([, value]) => value && value !== '–');
    return `
      <div class="page-head">
        <a class="btn" href="#/">Back</a>
        <h1>${esc(data.name)}</h1>
        <button class="btn" data-act="edit">Edit</button>
        <button class="btn" data-act="export">Export .zip</button>
        <button class="btn danger" data-act="delete">Delete</button>
      </div>
      <div class="detail">
        <section class="panel viewer-panel">
          <div id="viewer" class="viewer" ${this.tint(data)}><p class="muted">${product.modelNames.length ? 'Loading 3D model…' : 'No 3D file yet. Choose Edit to attach one.'}</p></div>
          ${product.modelNames.length ? `
          <div class="viewer-tools">
            <select id="modelSelect" aria-label="3D file">${product.modelNames.map(n => `<option>${esc(n)}</option>`).join('')}</select>
            <span id="modelSize" class="muted"></span>
            <button class="btn small" data-act="resetView">Reset view</button>
            <button class="btn small" data-act="snapshot">Use this view as thumbnail</button>
          </div>
          <div id="paint" class="paint"></div>` : ''}
        </section>
        <section class="panel" id="live">${this.detailLive(product)}</section>
        <section class="panel">
          <h2>Print settings</h2>
          <table class="rows">${settingsRows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('')}</table>
          ${data.notes ? `<h3>Notes</h3><p class="notes">${esc(data.notes)}</p>` : ''}
        </section>
        <section class="panel" id="history">${this.history(product)}</section>
      </div>`;
  },

  /* Choose which part of the 3D file is made of which filament.
     parts: [{ key, name, line, chosen }], brush: id of the filament in hand. */
  paint(product, parts, brush) {
    const { filaments } = product.data;
    if (!filaments.length) return '<p class="muted">To colour the parts, choose Edit and add the filaments this product uses.</p>';
    const inHand = filaments.find(f => f.id === brush);
    const name = f => (f.part ? f.part + ': ' : '') + filamentName(f);
    return `
      <h2>Colour the parts</h2>
      <p class="muted" id="paintHelp">${inHand ? `Now click every part made of <strong>${esc(name(inHand))}</strong>, in the model or in the list.`
        : `Choose a filament, then click the parts made of it.${filaments.length === 1 ? ' Choose Edit to add more filaments to this product.' : ''}`}</p>
      <div class="brushes" role="group" aria-label="Filament">
        ${filaments.map(f => `<button class="btn brush ${f.id === brush ? 'on' : ''}" data-act="brush" data-line="${esc(f.id)}" aria-pressed="${f.id === brush}">${this.lineSwatch(f)}${esc(name(f))}</button>`).join('')}
      </div>
      <ul class="part-list">
        ${parts.map(p => `<li><button data-act="paintPart" data-key="${esc(p.key)}">${p.line ? this.lineSwatch(p.line) : swatch([])}<span>${esc(p.name)}</span>
          <small>${p.line ? esc(filamentName(p.line)) : ''}${p.chosen ? '' : ' (automatic)'}</small></button></li>`).join('')}
      </ul>
      <div class="paint-actions">
        ${inHand ? `<button class="btn small" data-act="paintAll">Use it for all parts</button><button class="btn small" data-act="brush">Done</button>` : ''}
        ${parts.some(p => p.chosen) ? '<button class="btn small" data-act="paintReset">Back to automatic</button>' : ''}
      </div>`;
  },

  /* The part of the page that changes with every + and − click. */
  detailLive(product) {
    const { data } = product;
    if (data.clothing) return this.clothesLive(product);
    const s = Costs.summary(product, Library.settings);
    const c = s.cost;
    const parts = data.materials.filter(m => m.name || m.costEach);
    return `
      ${this.counter(product, s.done.all)}
      <dl class="facts three">
        <div><dt>Today</dt><dd>${s.done.today}</dd></div>
        <div><dt>This week</dt><dd>${s.done.week}</dd></div>
        <div><dt>This month</dt><dd>${s.done.month}</dd></div>
      </dl>
      ${this.stockPanel(product, s)}
      <h2>Cost</h2>
      <table class="rows costs">
        ${c.filaments.map(f => `<tr class="${c.overridden ? 'replaced' : ''}"><th>${this.lineSwatch(f)}${esc((f.part ? f.part + ': ' : '') + filamentName(f))}
            <small>${formatGrams(f.grams)}${f.perGram === null ? '' : ` at ${this.perGram(f.perGram)}`}</small>${f.entry?.check ? ' <em class="check">check price</em>' : ''}</th>
          <td>${f.cost === null ? this.priceMissing(f, product) : money(f.cost)}</td></tr>`).join('')}
        ${parts.map(m => `<tr class="${c.overridden ? 'replaced' : ''}"><th>${esc(m.name || 'Material')} <small>${m.qty} × ${money(m.costEach)}</small></th>
          <td>${money(m.costEach * m.qty)}</td></tr>`).join('')}
        ${c.overridden ? `<tr><th>Material cost, set by hand</th><td>${money(c.material)}</td></tr>` : ''}
        ${c.electricity ? `<tr><th>Electricity <small>${formatMinutes(data.minutesPerItem)}</small></th><td>${money(c.electricity)}</td></tr>` : ''}
        <tr class="sum"><th>Cost per item</th><td>${money(c.perItem)}</td></tr>
        <tr class="sum"><th>Total for all ${s.done.all} done <small>${formatGrams(s.grams)} filament</small></th><td>${money(s.totalCost)}</td></tr>
      </table>
      ${this.priceTable(c)}`;
  },

  perGram: amount => `${esc(Library.settings.currency)}${amount.toFixed(4).replace(/0{1,2}$/, '')}/g`,

  /* Price, cost and profit of every way the product is sold. */
  priceTable: c => (c.prices.length ? `
    <h2 class="prices-title">Prices</h2>
    <table class="data prices">
      <thead><tr><th></th><th>Price</th><th>Costs you</th><th>Profit</th></tr></thead>
      ${c.prices.map(o => `<tr><th>${Views.priceLabel(o)}</th><td>${money(o.price)}</td><td>${money(o.cost)}</td>
        <td class="${o.profit < 0 ? 'loss' : 'gain'}">${money(o.profit)}</td></tr>`).join('')}
    </table>` : ''),

  history(product) {
    const entries = product.data.history.toReversed();
    return `
      <div class="panel-head"><h2>History</h2><button class="btn small" data-act="logMany">Log several…</button></div>
      ${entries.length ? `<div class="history-scroll"><table class="rows history">
        ${entries.map(h => `<tr><th>${esc(formatDateTime(h.at))}${h.variant ? ` <small>${esc(variantName(product.data, h.variant))}</small>` : ''}</th><td>+${h.qty}</td>
          <td><button class="btn small" data-act="removeEntry" data-entry="${esc(h.id)}" aria-label="Remove this entry">Remove</button></td></tr>`).join('')}
      </table></div>` : '<p class="muted">Nothing logged yet. Press + each time you finish an item.</p>'}`;
  },

  /* ---------- New / edit form ---------- */

  form(product) {
    const data = product ? product.data : normalizeProduct({ name: 'x' });
    const field = (label, name, value, extra = '') =>
      `<label>${label}<input name="${name}" value="${esc(value)}" autocomplete="off" ${extra}></label>`;
    const number = (label, name, value, extra = '') => field(label, name, value ?? '', `type="number" min="0" step="any" inputmode="decimal" ${extra}`);
    const currency = esc(Library.settings.currency);
    // Suggest what was typed for other products.
    const known = key => [...new Set(Library.products.map(p => p.data.print[key]).filter(Boolean))].sort();
    const options = (id, values) => `<datalist id="${id}">${values.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    return `
      <form id="productForm" class="form" novalidate>
        <div class="page-head">
          <h1>${product ? 'Edit ' + esc(data.name) : 'New product'}</h1>
          <button type="button" class="btn big" data-act="cancelForm">Cancel</button>
          <button type="submit" class="btn primary big">Save product</button>
        </div>
        ${product ? '' : '<p class="muted form-hint">Only the name is needed. You can add the rest later.</p>'}
        <div class="form-columns">
          <div>
            <section class="panel">
              <h2>Product</h2>
              ${field('Name', 'name', product ? data.name : '', 'required maxlength="120"')}
              <div class="two">
                <fieldset class="time"><legend>Print time per item</legend>
                  <input name="hours" aria-label="Hours" type="number" min="0" step="any" value="${Math.floor(data.minutesPerItem / 60) || ''}"><span>h</span>
                  <input name="minutes" aria-label="Minutes" type="number" min="0" step="any" value="${+(data.minutesPerItem % 60).toFixed(2) || ''}"><span>min</span>
                </fieldset>
              </div>
            </section>
            <section class="panel">
              <h2>Filaments</h2>
              <p class="muted">One line per colour or part. Grams are for one item. Type in the filament box to search.</p>
              <table class="materials filaments">
                <thead><tr><th>Part (optional)</th><th>Filament</th><th>Grams</th><th></th></tr></thead>
                <tbody id="filamentLines">${(data.filaments.length ? data.filaments : [undefined]).map(f => this.filamentLine(f)).join('')}</tbody>
              </table>
              <button type="button" class="btn" data-act="addFilamentLine">+ Add filament</button>
              <datalist id="partList"></datalist>
            </section>
            <section class="panel">
              <h2>Colours you sell</h2>
              <p class="muted">Optional. Add one line for each colour or version that you count separately, like Black, Rainbow or Glow. Pick a filament when a colour is printed in another one than the first line above.</p>
              <table class="materials variants"><tbody id="variantRows">${data.variants.map(v => this.variantRow(v)).join('')}</tbody></table>
              <button type="button" class="btn" data-act="addVariant">+ Add colour</button>
            </section>
            <section class="panel">
              <h2>3D files</h2>
              <ul id="modelList" class="files"></ul>
              <label class="drop" id="drop">Choose STL, 3MF or STEP files, or drop them here
                <input type="file" id="modelInput" accept="${MODEL_TYPES.join()}" multiple></label>
            </section>
            <section class="panel">
              <h2>Print settings</h2>
              <div class="two">
                ${field('Printer', 'printer', data.print.printer, 'list="printerList"')}
                ${field('Plate', 'plate', data.print.plate, 'list="plateList" placeholder="Textured PEI"')}
                ${field('Layer height', 'layerHeight', data.print.layerHeight, 'placeholder="0.2 mm"')}
                ${field('Infill', 'infill', data.print.infill, 'placeholder="15% gyroid"')}
                ${field('Supports', 'supports', data.print.supports, 'placeholder="None"')}
              </div>
              <label>Notes<textarea name="notes" rows="4">${esc(data.notes)}</textarea></label>
              ${options('printerList', known('printer'))}${options('plateList', known('plate'))}
            </section>
          </div>
          <div>
            <section class="panel">
              <h2>Other materials</h2>
              <p class="muted">Magnets, screws, paint, packaging and other extras for one item.</p>
              <table class="materials">
                <thead><tr><th>Name</th><th>Cost each (${currency})</th><th>Qty per item</th><th></th></tr></thead>
                <tbody id="materialRows">${data.materials.map(m => this.materialRow(m)).join('')}</tbody>
              </table>
              <button type="button" class="btn" data-act="addMaterial">+ Add material</button>
            </section>
            <section class="panel">
              <h2>Prices you charge</h2>
              <p class="muted">Leave a price empty if you don't sell it that way.</p>
              ${PRICE_OPTIONS.map(o => `<div class="two">
                ${number(`${o.label} price (${currency})`, 'price-' + o.key, data.prices[o.key].price)}
                ${o.pack ? field(`Items in one ${o.label.toLowerCase()}`, 'qty-' + o.key, data.prices[o.key].qty, 'type="number" min="1" step="1"') : ''}
              </div>`).join('')}
            </section>
            <section class="panel">
              <h2>What it costs you</h2>
              ${number(`Material cost per item, set by hand (${currency}, optional)`, 'override', data.materialCostOverride, 'placeholder="Calculated"')}
              <p class="hint">Replaces filament + other materials. Electricity is still added.</p>
              <div id="costPreview"></div>
            </section>
          </div>
        </div>
      </form>`;
  },

  /* One filament of the product. The box is a searchable list: see catalog.js. */
  filamentLine(f = { id: newId(), part: '', type: '', color: '', hex: [], grams: '' }) {
    const entry = f.type || f.color ? Catalog.find(f) : null;
    const label = entry ? Catalog.label(entry) : f.type || f.color ? `${filamentName(f)} (not in the catalogue)` : '';
    return `
    <tr data-line="${esc(f.id)}" data-old="${esc(JSON.stringify({ type: f.type, color: f.color, hex: f.hex }))}">
      <td><input data-l="part" aria-label="Part" value="${esc(f.part)}" list="partList" autocomplete="off"></td>
      <td class="pick-cell"><span>${label ? this.lineSwatch(f) : swatch([])}</span>
        <input data-pick aria-label="Filament" role="combobox" aria-controls="pickerList" aria-expanded="false" aria-autocomplete="list" autocomplete="off" spellcheck="false"
          placeholder="Search: basic black" value="${esc(label)}" data-label="${esc(label)}" data-id="${esc(entry?.id ?? '')}"></td>
      <td><input data-l="grams" aria-label="Grams per item" type="number" min="0" step="any" value="${esc(f.grams || '')}"></td>
      <td><button type="button" class="btn small" data-act="removeMaterial" aria-label="Remove filament">✕</button></td>
    </tr>`;
  },

  variantRow: (v = { id: newId(), name: '', hex: '' }) => `
    <tr data-variant="${esc(v.id)}">
      <td><input type="color" data-v="hex" aria-label="Colour sample" value="${esc(v.hex || '#5aa9a2')}"></td>
      <td><input data-v="name" aria-label="Colour name" value="${esc(v.name)}" autocomplete="off" placeholder="Rainbow"></td>
      <td class="pick-cell"><span>${swatch(Catalog.get(v.filamentId)?.hex ?? [])}</span><input data-pick data-optional data-id="${esc(v.filamentId ?? "")}" data-label="${esc(Catalog.get(v.filamentId) ? Catalog.label(Catalog.get(v.filamentId)) : "")}" role="combobox" aria-expanded="false" aria-controls="pickerList" aria-label="Printed in" value="${esc(Catalog.get(v.filamentId) ? Catalog.label(Catalog.get(v.filamentId)) : "")}" autocomplete="off" placeholder="Same filament"></td>
      <td><button type="button" class="btn small" data-act="removeMaterial" aria-label="Remove colour">✕</button></td>
    </tr>`,

  materialRow: (m = { name: '', costEach: '', qty: 1 }) => `
    <tr>
      <td><input data-m="name" aria-label="Material name" value="${esc(m.name)}" autocomplete="off"></td>
      <td><input data-m="costEach" aria-label="Cost each" type="number" min="0" step="any" value="${esc(m.costEach)}"></td>
      <td><input data-m="qty" aria-label="Quantity per item" type="number" min="0" step="any" value="${esc(m.qty)}"></td>
      <td><button type="button" class="btn small" data-act="removeMaterial" aria-label="Remove material">✕</button></td>
    </tr>`,

  costPreview(data, settings) {
    const c = Costs.perItem(data, settings);
    const rows = [
      ...c.filaments.map(f => [this.lineSwatch(f) + esc((f.part ? f.part + ': ' : '') + filamentName(f)), f.cost === null ? 'price missing' : money(f.cost), c.overridden]),
      ['Other materials', money(c.other), c.overridden],
      ...(c.overridden ? [['Set by hand', money(c.material)]] : []),
      ...(c.electricity ? [['Electricity', money(c.electricity)]] : []),
    ];
    return `<table class="rows costs">
      ${rows.map(([k, v, off]) => `<tr class="${off ? 'replaced' : ''}"><th>${k}</th><td>${v}</td></tr>`).join('')}
      <tr class="sum"><th>Cost per item</th><td>${money(c.perItem)}</td></tr>
    </table>${this.priceTable(c)}`;
  },

  /* ---------- Dashboard ---------- */

  dashboard() {
    const t = Costs.overall(Library.products, Library.settings);
    const sold = Costs.salesTotals(Library.products.flatMap(p => p.data.sales));
    const rows = Library.products
      .map(p => ({ p, s: Costs.summary(p, Library.settings) }))
      .sort((a, b) => b.s.done.all - a.s.done.all || a.p.data.name.localeCompare(b.p.data.name));
    const tile = (label, value, note = '') => `<div class="tile"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
    return `
      <div class="page-head"><h1>Dashboard</h1><button class="btn big" data-act="csv">Export CSV</button></div>
      ${this.ordersNotice()}${this.lowNotice()}${this.blanksNotice()}
      ${t.unpriced.length ? `<div class="notice warn">Total cost leaves out ${t.unpriced.length === 1 ? 'a product' : t.unpriced.length + ' products'} without a known cost:
        ${t.unpriced.map(p => `<a href="#/p/${encodeURIComponent(p.id)}">${esc(p.data.name)}</a>`).join(', ')}</div>` : ''}
      <div class="tiles">
        ${tile('Items made', t.items.toLocaleString(), `${Library.products.length} product${Library.products.length === 1 ? '' : 's'}`)}
        ${tile('Filament used', formatGrams(t.grams), t.minutes ? formatMinutes(t.minutes) + ' printing' : '')}
        ${tile('Cost of everything made', money(t.cost), '')}
      </div>
      <div class="tiles">
        ${tile('Made today', t.today.toLocaleString(), 'items')}${tile('Made this week', t.week.toLocaleString(), 'items')}${tile('Made this month', t.month.toLocaleString(), 'items')}
      </div>
      <div class="tiles">
        ${tile('In stock', t.onHand.toLocaleString(), 'items')}${tile('Sold', sold.items.toLocaleString(), money(sold.income) + ' income')}${tile('Profit from sales', money(sold.profit - Fairs.spentSince()), `${Fairs.spentSince() ? `after ${money(Fairs.spentSince())} for fairs. ` : ''}<a href="#/sales">See all sales</a>`)}
      </div>
      <section class="panel scroll-x">
        <h2>By product</h2>
        <table class="data">
          <thead><tr><th>Product</th><th>Done</th><th>Today</th><th>Week</th><th>Month</th><th>Filament</th><th>Cost each</th><th>Total cost</th><th>In stock</th><th>Sold</th><th>Profit</th></tr></thead>
          <tbody>${rows.map(({ p, s }) => `<tr>
            <th><a href="#/p/${encodeURIComponent(p.id)}">${esc(p.data.name)}</a></th>
            <td>${s.done.all}</td><td>${s.done.today}</td><td>${s.done.week}</td><td>${s.done.month}</td>
            <td>${p.data.clothing ? '–' : formatGrams(s.grams)}</td><td>${money(s.cost.perItem)}</td><td>${money(s.totalCost)}</td>
            <td>${s.stock.onHand}</td><td>${s.sales.items}</td><td>${s.sales.items > s.sales.unknown ? money(s.sales.profit) : '–'}</td></tr>`).join('')
            || '<tr><td colspan="11" class="muted">No products yet.</td></tr>'}</tbody>
        </table>
      </section>
      ${t.byFilament.size ? `<section class="panel"><h2>Filament used by colour</h2>
        <table class="rows costs">${[...t.byFilament.values()].sort((a, b) => b.grams - a.grams)
          .map(f => `<tr><th>${this.lineSwatch(f)}${esc(filamentName(f))}</th><td>${formatGrams(f.grams)}</td></tr>`).join('')}</table></section>` : ''}`;
  },

  /* ---------- Settings ---------- */

  settings() {
    const s = Library.settings;
    return `
      <form id="settingsForm" class="form narrow" novalidate>
        <div class="page-head"><h1>Settings</h1><button type="submit" class="btn primary big">Save settings</button></div>
        <p class="muted">Saved in the Library folder, so everyone who uses this Library shares them.
          Filament prices are on the <a href="#/filaments">Filaments</a> page.</p>
        <section class="panel two">
          <label>Electricity cost per printing hour (optional)<input name="electricity" type="number" min="0" step="any" value="${esc(s.electricityPerHour ?? '')}"></label>
          <label>Currency symbol<input name="currency" maxlength="5" value="${esc(s.currency)}"></label>
          <label class="choice"><input type="checkbox" name="clothing" ${s.clothing ? 'checked' : ''}> Show the Clothing area</label>
        </section>
        <section class="panel">
          <h2>Where you sell</h2>
          <p class="muted">Fill in what each place charges you for a sale, and it comes off your profit.</p>
          <table class="materials channels"><thead><tr><th>Name</th><th>Fee (%)</th><th>Plus per sale (${esc(s.currency)})</th><th></th></tr></thead>
            <tbody id="channelRows">${s.channels.map(c => this.channelRow(c)).join('')}</tbody></table>
          <button type="button" class="btn" data-act="addChannel">+ Add place</button>
        </section>
        <section class="panel">
          <h2>Cards</h2>
          <p class="muted">For your own card reader, or a phone app that takes cards, like Square. You type the total in there, and record the sale here.</p>
          <label class="choice"><input type="checkbox" name="cardOn" ${s.card.on ? 'checked' : ''}> Show a "Paid by card" button on the Sell screen</label>
          <div class="two">
            <label>Credit card fee (%)<input name="cardPercent" type="number" min="0" max="100" step="any" value="${esc(s.card.percent || '')}" placeholder="0"></label>
            <label>Plus per payment (${esc(s.currency)})<input name="cardFixed" type="number" min="0" step="any" value="${esc(s.card.fixed || '')}" placeholder="0"></label>
            <label>Debit card fee (%)<input name="cardDebitPercent" type="number" min="0" max="100" step="any" value="${esc(s.card.debitPercent || '')}" placeholder="0"></label>
            <label>Plus per payment (${esc(s.currency)})<input name="cardDebitFixed" type="number" min="0" step="any" value="${esc(s.card.debitFixed || '')}" placeholder="0"></label>
          </div>
          <p class="hint">Leave debit empty if it costs you the same as credit. Square in Canada asked 2.5% for credit, and 0.75% plus 0.07 for debit, on December 31, 2026. Look up your own, because it can change.
            These fees only count for sales paid by card, so leave them out of "Where you sell".</p>
        </section>
        <section class="panel">
          <h2>PayPal</h2>
          <p class="muted">Lets a customer scan a code on the Sell screen and pay you the exact total. You need your own
            <a href="https://www.paypal.com/paypalme/" target="_blank" rel="noopener">PayPal.Me link</a>. An email address does not work here.</p>
          <div class="two">
            <label>PayPal.Me link or name<input name="paypalName" value="${esc(s.paypal.name)}" placeholder="paypal.me/YourShop" autocomplete="off" spellcheck="false"></label>
            <label>Currency code (optional)<input name="paypalCode" value="${esc(s.paypal.code)}" maxlength="3" pattern="[A-Za-z]{3}" title="Three letters, like CAD" placeholder="CAD" autocomplete="off"></label>
            <label>PayPal fee (%)<input name="paypalPercent" type="number" min="0" max="100" step="any" value="${esc(s.paypal.percent || '')}" placeholder="0"></label>
            <label>Plus per payment (${esc(s.currency)})<input name="paypalFixed" type="number" min="0" step="any" value="${esc(s.paypal.fixed || '')}" placeholder="0"></label>
          </div>
          <p class="hint">The fee only counts for sales paid with PayPal. Look up yours at PayPal, because it can change.</p>
          ${s.paypal.name ? '<button type="button" class="btn" data-act="paypalSign">Save a sign to print</button>' : ''}
        </section>
      </form>
      <section class="panel form narrow">
        <h2>Library folder</h2>
        <p>Currently using <strong>${esc(Library.root.name)}</strong>.</p>
        <button class="btn" data-act="choose">Choose a different folder</button>
      </section>
      ${this.guideSettings()}
      <section class="panel form narrow">
        <h2>About</h2>
        <p>Layer List is free, from PixelLoom. More tools for makers:
          <a href="https://pixelloom.ca" target="_blank" rel="noopener">pixelloom.ca</a></p>
        <p class="muted">Your products, prices and sales stay in your own Library folder. Nothing is sent to us.</p>
      </section>`;
  },

  channelRow: (c = { name: '', percent: '', fixed: '' }) => `
    <tr>
      <td><input data-c="name" aria-label="Name" value="${esc(c.name)}" autocomplete="off"></td>
      <td><input data-c="percent" aria-label="Fee in percent" type="number" min="0" max="100" step="any" value="${esc(c.percent || '')}" placeholder="0"></td>
      <td><input data-c="fixed" aria-label="Fixed fee per sale" type="number" min="0" step="any" value="${esc(c.fixed || '')}" placeholder="0"></td>
      <td><button type="button" class="btn small" data-act="removeRow" aria-label="Remove place">✕</button></td>
    </tr>`,

  /* ---------- Filament catalogue ---------- */

  filaments(search) {
    const { checkedOn, sources = [] } = Catalog.about;
    const safeLink = url => (/^https:\/\//.test(url) ? url : '#/filaments');
    return `
      <div class="page-head"><h1>Filaments</h1>${this.filamentTabs('filaments')}<button class="btn primary" data-act="addFilament">+ Add filament</button></div>
      <p class="muted">Saved in the Library, so everyone who uses it shares these prices. A new price counts for all totals, including items you already made.
        ${checkedOn ? `The Bambu Lab entries were checked on ${esc(checkedOn)}: price for one spool, before bulk discounts and tax.` : ''}
        ${sources.map((s, i) => `<a href="${esc(safeLink(String(s?.url)))}" target="_blank" rel="noopener">Source ${i + 1}</a>`).join(' ')}</p>
      <div class="toolbar">
        <div class="toolbar-filters left">
          <label>Search<input type="search" id="catalogSearch" value="${esc(search.text)}" placeholder="matte green, 10101, refill…"></label>
          <label class="tick"><input type="checkbox" id="catalogCheck" ${search.check ? 'checked' : ''}> Only prices to check (${Catalog.entries.filter(e => e.check).length})</label>
        </div>
      </div>
      <div id="catalog">${this.catalogTable(search)}</div>`;
  },

  catalogTable(search) {
    const found = new Set(Catalog.search(search.text).filter(e => !search.check || e.check));
    const groups = Catalog.sort().map(([line, entries]) => [line, entries.filter(e => found.has(e))]).filter(([, entries]) => entries.length);
    return groups.map(([line, entries]) => `
      <section class="panel">
        <h2>${esc(line)} <small>${entries.length}</small></h2>
        <table class="data catalog">
          <thead><tr><th>Colour</th><th>Code</th><th>Sold as</th><th>Weight</th><th>Price</th><th>Per gram</th><th></th></tr></thead>
          ${entries.map(e => `<tr>
            <th>${swatch(e.hex)}${esc(e.color || 'Every colour')}${e.brand && e.brand !== 'Bambu Lab' ? ` <small>${esc(e.brand)}</small>` : ''}${e.note ? `<br><small>${esc(e.note)}</small>` : ''}</th>
            <td>${esc(e.code)}</td><td>${esc(e.form)}</td><td>${formatGrams(e.weightGrams)}</td>
            <td>${e.check ? '<em class="check">check</em> ' : ''}${money(e.price)}</td>
            <td>${Catalog.perGram(e) === null ? '–' : this.perGram(Catalog.perGram(e))}</td>
            <td><button class="btn small" data-act="editFilament" data-entry="${esc(e.id)}" aria-label="Edit ${esc(Catalog.label(e))}">Edit</button></td></tr>`).join('')}
        </table>
      </section>`).join('') || '<div class="empty"><h2>Nothing matches</h2><p>Try a different search, or add the filament yourself.</p></div>';
  },

  /* The fields of the pop-up to add or change a filament. */
  filamentFields(e, others) {
    const field = (label, name, value, extra = '') => `<label>${label}<input name="${name}" value="${esc(value ?? '')}" autocomplete="off" ${extra}></label>`;
    const currency = esc(Library.settings.currency);
    return `
      <div class="two">
        ${field('Line or type', 'line', e.line, 'required list="lineList" placeholder="PLA Basic"')}
        ${field('Colour', 'color', e.color, 'placeholder="Leave empty for every colour"')}
        ${field('Brand', 'brand', e.brand)}
        ${field('Sold as', 'form', e.form, 'list="formList" placeholder="With spool"')}
        ${field(`Price (${currency})`, 'price', e.price, 'type="number" min="0" step="any"')}
        ${field('Filament weight (grams)', 'weightGrams', e.weightGrams, 'type="number" min="1" step="any" required')}
        ${field('Hex colours', 'hex', e.hex.join(', '), 'placeholder="#FF6A13" pattern="\\s*(#[0-9A-Fa-f]{6}\\s*,?\\s*)*" title="Like #FF6A13. Separate several with commas."')}
        ${field('Code', 'code', e.code)}
      </div>
      ${field('Note', 'note', e.note)}
      <label class="choice"><input type="checkbox" name="check" ${e.check && e.price !== null ? 'checked' : ''}> Mark this price as "check"</label>
      ${others ? `<label class="choice"><input type="checkbox" name="all"> Use this price for all ${others + 1} ${esc([e.line, e.form.toLowerCase()].filter(Boolean).join(', '))} entries</label>` : ''}
      <datalist id="lineList">${Catalog.sort().map(([line]) => `<option value="${esc(line)}">`).join('')}</datalist>
      <datalist id="formList"><option value="Refill"><option value="With spool"></datalist>`;
  },
};
