/* clothes.js: custom shirts, hoodies, bags and caps.

   A clothing design is a product like any other, with `clothing` filled in (see
   normalizeClothing() below), so it can be sold, packed for a fair and counted
   in the totals. Every shirt colour + size it comes in is one of its variants:
   { id, name: 'Black, M', hex, blank: id of the blank, size: 'M' }.

   Blanks are the empty shirts at home, in Library/blanks.json. As with the
   filament rolls, that file keeps what was bought or counted, and each finished
   shirt in product.json remembers which blank it took. So on hand = moves -
   finished shirts since the first move. A size without moves is not counted. */
'use strict';

const GARMENTS = { tshirt: 'T-shirt', longsleeve: 'Long sleeve', hoodie: 'Hoodie or sweater', tank: 'Tank top', tote: 'Bag', cap: 'Cap or hat' };
const SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'Kids XS', 'Kids S', 'Kids M', 'Kids L', 'Kids XL', 'One size'];
const METHODS = { vinyl: 'Heat transfer vinyl', dtf: 'DTF transfer', sublimation: 'Sublimation', screen: 'Screen print', embroidery: 'Embroidery', company: 'Printed by a company', other: 'Something else' };
const BLANK_MOVES = { bought: 'Bought', count: 'Counted', spoiled: 'Spoiled', gone: 'Used by a deleted design' };

/* 2XL and bigger often cost more, to buy and to sell. */
const isBig = size => /^([2-9]|1\d)XL$/i.test(size) || /^X{2,}L$/i.test(size);
const sizeOrder = (a, b) => ((SIZES.indexOf(a) + 1 || 99) - (SIZES.indexOf(b) + 1 || 99)) || a.localeCompare(b, undefined, { numeric: true });

/* ==================== Blanks: the empty shirts ==================== */

const Blanks = {
  get: id => Library.blanks.stock.find(b => b.id === id),
  name: b => [b.name || GARMENTS[b.garment], b.color].filter(Boolean).join(', '),
  sorted: () => Library.blanks.stock.toSorted((a, b) => Blanks.name(a).localeCompare(Blanks.name(b), undefined, { numeric: true })),

  /* What one costs, or null when that is not filled in. */
  cost(blank, size) { return blank ? (isBig(size) ? blank.bigCost ?? blank.cost : blank.cost) : null; },

  /* The blank that a finished shirt takes: { id, size }, or null. */
  of(data, variant) {
    const v = data.clothing && data.variants.find(x => x.id === variant);
    return v?.blank ? { id: v.blank, size: v.size } : null;
  },

  /* How many shirts of one product took this blank since it is counted. */
  _since: (item, size) => item.moves.find(m => m.size === size)?.at,
  usedBy(product, item, size) {
    const since = this._since(item, size);
    return since ? product.data.history.reduce((sum, h) => sum + (h.blank?.id === item.id && h.blank.size === size && h.at > since ? h.qty : 0), 0) : 0;
  },

  /* One blank with the numbers of every size. left: null = not counted. */
  row(item) {
    const clothes = Library.products.filter(p => p.data.clothing);
    const sizes = item.sizes.map(size => {
      const counted = Boolean(this._since(item, size));
      const raw = item.moves.reduce((sum, m) => sum + (m.size === size ? m.qty : 0), 0) - clothes.reduce((sum, p) => sum + this.usedBy(p, item, size), 0);
      return { size, raw, left: counted ? Math.max(0, raw) : null, cost: this.cost(item, size), isLow: counted && raw < (item.low ?? Library.blanks.low) };
    });
    return { item, sizes, left: sizes.reduce((sum, s) => sum + (s.left ?? 0), 0), counted: sizes.some(s => s.left !== null), over: sizes.some(s => s.left !== null && s.raw < 0), isLow: sizes.some(s => s.isLow) };
  },
  all() { return this.sorted().map(item => this.row(item)); },
  left(id, size) { const item = this.get(id); return item ? this.row(item).sizes.find(s => s.size === size)?.left ?? null : null; },

  /* Blanks that are missing to make a list of [product data, variant, items]:
     [{ item, size, qty }]. Only for sizes that are counted. */
  missingFor(list) {
    const need = new Map();
    for (const [data, variant, items] of list) {
      const blank = this.of(data, variant);
      if (!blank || items <= 0) continue;
      const key = blank.id + '|' + blank.size;
      need.set(key, { ...blank, qty: (need.get(key)?.qty ?? 0) + items });
    }
    return [...need.values()].map(n => ({ item: this.get(n.id), size: n.size, left: this.left(n.id, n.size), qty: n.qty }))
      .filter(n => n.item && n.left !== null && n.qty > n.left).map(n => ({ ...n, qty: n.qty - n.left }));
  },
  shortText: list => list.map(m => `${m.qty} × ${Blanks.name(m.item)}, ${m.size}`).join('; '),

  /* ---------- Changing ---------- */

  /* moves: [{ id of the blank, size, qty, kind, note }] */
  add(moves) {
    const at = new Date().toISOString();
    const list = moves.map(m => ({ blank: m.id, move: { id: newId(), at, size: m.size, qty: m.qty, kind: m.kind, note: m.note ?? '' } }));
    return list.length ? Library.changeBlanks(blanks => {
      for (const { blank, move } of list) blanks.stock.find(b => b.id === blank)?.moves.push({ ...move });
    }) : Promise.resolve();
  },
  /* A deleted design takes its history along. What it used has to stay used. */
  bookBeforeDelete(product) {
    return this.add(Library.blanks.stock.flatMap(item => item.sizes.map(size => ({ id: item.id, size, qty: -this.usedBy(product, item, size), kind: 'gone', note: product.data.name }))).filter(m => m.qty));
  },
  /* "id|size" of everything that is running low, to see what changed. */
  lowNow() { return new Map(this.all().flatMap(r => r.sizes.filter(s => s.isLow).map(s => [r.item.id + '|' + s.size, `${this.name(r.item)}, ${s.size} is running low: ${s.left} left`]))); },
};

/* blanks.json -> data of the right shape. low: warn below this many of a size;
   bigCost: for 2XL and bigger, null = the same as the others. */
function normalizeBlanks(raw) {
  if (!Array.isArray(raw?.stock)) throw new Error('not a list of blanks');
  const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
  const seen = new Set();
  return {
    low: toNumber(raw.low) ?? 3,
    stock: raw.stock.filter(b => b && text(b.id) && !seen.has(text(b.id)) && seen.add(text(b.id))).map(b => ({
      id: text(b.id), name: text(b.name), garment: Object.hasOwn(GARMENTS, b.garment) ? b.garment : 'tshirt', color: text(b.color),
      hex: /^#[0-9a-f]{6}$/i.test(b.hex) ? b.hex : '#ffffff', cost: toNumber(b.cost), bigCost: toNumber(b.bigCost), low: toNumber(b.low),
      sizes: [...new Set((Array.isArray(b.sizes) ? b.sizes : []).map(text).filter(Boolean))].sort(sizeOrder),
      moves: (Array.isArray(b.moves) ? b.moves : []).filter(m => m && Number.isInteger(m.qty) && text(m.size) && !Number.isNaN(Date.parse(m.at)))
        .map(m => ({ id: text(m.id) || newId(), at: new Date(m.at).toISOString(), size: text(m.size), qty: m.qty, kind: text(m.kind), note: text(m.note) }))
        .sort((a, b) => a.at.localeCompare(b.at)),
    })),
  };
}

/* The `clothing` part of a product, null for a 3D print.
   picture: 'design' = thumbnail.png is the artwork, shown on a drawn shirt;
   'photo' = it is a photo of the real thing. bigExtra: added to the price of
   2XL and bigger. oneOff: made for one order, so it is not on the Sell screen.
   prints: what is put on it, and what that costs for one shirt. calc: the
   numbers from "Work it out", to open that again. */
function normalizeClothing(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
  return {
    garment: Object.hasOwn(GARMENTS, raw.garment) ? raw.garment : 'tshirt',
    picture: raw.picture === 'photo' ? 'photo' : 'design',
    bigExtra: toNumber(raw.bigExtra) ?? 0,
    oneOff: raw.oneOff === true,
    prints: (Array.isArray(raw.prints) ? raw.prints : []).filter(p => p && typeof p === 'object').map((p, i) => ({
      id: text(p.id) || `print-${i + 1}`, place: text(p.place), method: Object.hasOwn(METHODS, p.method) ? p.method : 'other', cost: toNumber(p.cost),
      calc: p.calc && typeof p.calc === 'object' ? Object.fromEntries(['sheet', 'prints', 'setup', 'shirts', 'extra'].map(k => [k, toNumber(p.calc[k])])) : null,
    })),
  };
}

/* ==================== Sums ==================== */

const Clothes = {
  list: () => Library.products.filter(p => p.data.clothing),

  /* The shirts a design comes on: [{ id, name, hex, garment, blank, sizes, variants }].
     A blank that is not in this Library (someone else's design) stays visible. */
  groups(data) {
    const groups = new Map();
    for (const v of data.variants) {
      const blank = Blanks.get(v.blank);
      if (!groups.has(v.blank)) groups.set(v.blank, { id: v.blank, blank, name: blank ? Blanks.name(blank) : v.name.replace(/, [^,]*$/, ''), hex: blank?.hex ?? (v.hex || '#ffffff'), garment: blank?.garment ?? data.clothing.garment, variants: [] });
      groups.get(v.blank).variants.push(v);
    }
    return [...groups.values()].map(g => ({ ...g, variants: g.variants.toSorted((a, b) => sizeOrder(a.size, b.size)) })).map(g => ({ ...g, sizes: g.variants.map(v => v.size) }));
  },

  extra: (data, variant) => (data.clothing && isBig(data.variants.find(v => v.id === variant)?.size ?? '') ? data.clothing.bigExtra : 0),

  /* Like Costs.perItem(), for one variant, or the average of all of them.
     `shirt` is null when the cost of a blank is missing. */
  perItem(data, variant) {
    const wanted = data.variants.filter(v => !variant || v.id === variant);
    const costs = wanted.map(v => Blanks.cost(Blanks.get(v.blank), v.size));
    const shirt = !costs.length || costs.includes(null) ? null : costs.reduce((sum, c) => sum + c, 0) / costs.length;
    const unknown = data.clothing.prints.some(p => p.cost === null);
    const prints = unknown ? null : data.clothing.prints.reduce((sum, p) => sum + p.cost, 0);
    const other = data.materials.reduce((sum, m) => sum + m.costEach * m.qty, 0);
    const calculated = shirt === null || prints === null ? null : shirt + prints + other;
    const overridden = data.materialCostOverride !== null;
    const perItem = overridden ? data.materialCostOverride : calculated;
    const { price } = data.prices.retail;
    const asked = price === null ? null : price + (variant ? this.extra(data, variant) : 0);
    const range = calculated === null || overridden ? null : [Math.min(...costs), Math.max(...costs)].map(c => c - shirt + calculated);
    return { filaments: [], missing: perItem === null ? [{ clothing: true }] : [], filament: 0, shirt, prints, other, calculated, overridden, material: perItem, electricity: 0, perItem, range,
      prices: asked === null ? [] : [{ ...PRICE_OPTIONS[0], price: asked, qty: 1, cost: perItem, profit: perItem === null ? null : asked - perItem }] };
  },

  /* Everything that was made, each at the cost of its own size. */
  totalCost(data, settings) {
    let total = 0;
    for (const h of data.history) {
      const { perItem } = Costs.perItem(data, settings, data.variants.some(v => v.id === h.variant) ? h.variant : undefined);
      if (perItem === null) return null;
      total += perItem * h.qty;
    }
    return total;
  },

  /* "Black, M". With two kinds of shirt in the same colour: "Hoodie, Black, M". */
  variant(blank, size, all) {
    const twice = all.some(b => b.id !== blank.id && b.color.toLowerCase() === blank.color.toLowerCase());
    return { name: [twice || !blank.color ? blank.name || GARMENTS[blank.garment] : '', blank.color, size].filter(Boolean).join(', '), hex: blank.hex, blank: blank.id, size, filamentId: '' };
  },

  /* Make sure a design has these { blank, size }, and return the ids of their
     variants. An order can ask for a size that was not on the list yet. */
  async ensure(product, wanted) {
    const find = w => product.data.variants.find(v => v.blank === w.blank && v.size === w.size);
    const fresh = wanted.filter(w => !find(w)).map(w => {
      const all = [...new Set([...product.data.variants.map(v => v.blank), ...wanted.map(x => x.blank)])].map(id => Blanks.get(id)).filter(Boolean);
      return { id: newId(), ...this.variant(Blanks.get(w.blank), w.size, all) };
    });
    if (fresh.length) await Library.change(product, data => { data.variants.push(...structuredClone(fresh.filter(f => !data.variants.some(v => v.id === f.id)))); });
    return wanted.map(w => find(w).id);
  },

  /* Cost of one print, from the numbers in the "Work it out" pop-up. */
  calc(c) {
    const part = (amount, over) => (amount ? amount / Math.max(1, over || 1) : 0);
    return Math.round((part(c.sheet, c.prints) + part(c.setup, c.shirts) + (c.extra ?? 0)) * 1000) / 1000;
  },
};

/* ==================== Drawings ==================== */

const BODY = { // on a field of 200 x 200; the design goes in `at`: x, y, width, height
  tshirt: { at: [68, 62, 64, 84], d: 'M70 24 40 36 10 74 36 96 50 84V178Q100 186 150 178V84L164 96 190 74 160 36 130 24Q100 48 70 24Z', lines: 'M66 27Q100 60 134 27M50 84V100M150 84V100' },
  tank: { at: [70, 74, 60, 76], d: 'M64 22Q66 62 46 82V178Q100 186 154 178V82Q134 62 136 22H118Q116 60 100 60 84 60 82 22Z', lines: '' },
  longsleeve: { at: [70, 62, 60, 84], d: 'M70 24 42 36Q28 60 14 156L38 161 54 92V178Q100 186 146 178V92L162 161 186 156Q172 60 158 36L130 24Q100 48 70 24Z', lines: 'M66 27Q100 60 134 27M15 148 39 153M185 148 161 153' },
  hoodie: { at: [72, 72, 56, 52], d: 'M68 30 42 40Q28 62 14 158L38 163 54 94V180Q100 186 146 180V94L162 163 186 158Q172 62 158 40L132 30Q126 8 100 8 74 8 68 30Z', lines: 'M68 30Q76 62 100 64 124 62 132 30M76 32Q100 52 124 32M92 62V80M108 62V80M74 136H126L136 166H64ZM54 172H146' },
  tote: { at: [66, 86, 68, 74], d: 'M44 68H156L162 182H38Z', lines: 'M72 68Q70 16 100 16 130 16 128 68M80 68Q80 26 100 26 120 26 120 68M43 78H157' },
  cap: { at: [74, 62, 52, 44], d: 'M36 122Q34 50 100 48 166 50 164 122 182 128 186 142 100 116 14 142 18 128 36 122Z', lines: 'M36 122Q100 100 164 122M100 48V42' },
};

Object.assign(Views, {

  /* A drawn shirt in a colour, with the design on it if there is one. */
  shirt(garment, hex, picture = '') {
    const { d, lines, at: [x, y, w, h] } = BODY[garment] ?? BODY.tshirt;
    const dark = [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) < 250;
    return `<svg class="shirt" viewBox="0 0 200 200" aria-hidden="true"><path d="${d}" fill="${esc(hex)}" stroke="${dark ? '#8d8580' : '#4a342b'}" stroke-opacity="${dark ? 1 : 0.55}" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="${lines}" fill="none" stroke="${dark ? '#fff' : '#4a342b'}" stroke-opacity=".38" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      ${picture ? `<image href="${esc(picture)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMin meet"/>` : ''}</svg>`;
  },
  /* The picture of a design: its photo, or the artwork on a shirt. */
  shirtPicture(product, group = Clothes.groups(product.data)[0]) {
    const { clothing } = product.data;
    if (clothing.picture === 'photo' && product.thumbUrl) return `<img src="${product.thumbUrl}" alt="">`;
    return this.shirt(group?.garment ?? clothing.garment, group?.hex ?? '#ffffff', product.thumbUrl ?? '');
  },

  clothesTabs: on => `<div class="periods" role="group" aria-label="Clothing">
    ${[['clothes', 'My designs'], ['blanks', 'Blanks']].map(([name, label]) => `<a class="btn ${name === on ? 'on' : ''}" href="#/${name}" ${name === on ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</div>`,

  /* ---------- Designs ---------- */

  clothes() {
    const byName = (a, b) => a.data.name.localeCompare(b.data.name, undefined, { numeric: true });
    const all = Clothes.list().sort(byName);
    const [usual, once] = [all.filter(p => !p.data.clothing.oneOff), all.filter(p => p.data.clothing.oneOff)];
    return `
      <div class="page-head"><h1>Clothing</h1>${this.clothesTabs('clothes')}
        <button class="btn primary" data-act="newClothes">+ New design</button></div>
      ${this.blanksNotice()}
      ${!all.length ? `<div class="empty"><div class="shirt-row">${this.shirt('tshirt', '#df7f92')}${this.shirt('hoodie', '#4a342b')}${this.shirt('tote', '#f5e8d0')}</div>
        <h2>What do you put on a shirt?</h2>
        <p>Add a design, and pick the shirts it comes on. You see what each size costs you and what it earns. Then sell it like everything else you make.</p>
        <button class="btn primary big" data-act="newClothes">+ Add my first design</button></div>` : ''}
      ${usual.length ? `<div class="grid">${usual.map(p => this.card(p)).join('')}</div>` : ''}
      ${once.length ? `<h2 class="between">Made for one order</h2><div class="grid">${once.map(p => this.card(p)).join('')}</div>` : ''}`;
  },

  clothesCard(product) {
    const { data } = product;
    const s = Costs.summary(product, Library.settings);
    const groups = Clothes.groups(data);
    return `
      <article class="card" data-id="${esc(product.id)}">
        <a class="card-link" href="#/p/${encodeURIComponent(product.id)}">
          ${this.thumb(product)}
          <h2>${esc(data.name)}</h2>
          <p class="filaments">${!groups.length ? 'No shirt chosen yet' : groups.length < 3
            ? groups.map(g => `<span class="filament">${swatch([g.hex])}${esc(g.name)}</span>`).join('')
            : groups.map(g => `<span title="${esc(g.name)}">${swatch([g.hex])}<span class="sr">${esc(g.name)}</span></span>`).join('') + `${groups.length} shirts`}</p>
          <p class="stock-line">${this.stockText(s)}</p>
        </a>
        <dl class="facts">
          <div><dt>Cost per item</dt><dd>${s.cost.perItem === null ? '–' : money(s.cost.perItem)}</dd><small>${s.cost.perItem === null ? this.clothesMissing(product, s.cost) : this.costRange(s.cost)}</small></div>
          ${s.cost.prices.map(o => `<div><dt>Price</dt><dd>${money(o.price)}</dd><small>${o.profit === null ? '' : money(o.profit) + ' profit'}</small></div>`).join('')}
        </dl>
        ${this.counter(product, s.done.all)}
      </article>`;
  },

  costRange: c => (c.range && c.range[1] - c.range[0] > 0.004 ? `${money(c.range[0])} to ${money(c.range[1])} by size` : ''),

  /* What to fill in before the cost is known, with a link to it. */
  clothesMissing(product, cost) {
    const blank = product.data.variants.map(v => Blanks.get(v.blank)).find(b => b && b.cost === null);
    if (cost.shirt === null && blank) return `<a href="#/blank/${encodeURIComponent(blank.id)}">Set the price of the blank</a>`;
    return `<a href="#/edit/${encodeURIComponent(product.id)}">${cost.shirt === null ? 'Pick a shirt' : 'Set the cost of the print'}</a>`;
  },

  clothesDetail(product) {
    const { data } = product;
    const groups = Clothes.groups(data);
    return `
      <div class="page-head">
        <a class="btn" href="#/clothes">Back</a>
        <h1>${esc(data.name)}</h1>
        <button class="btn" data-act="edit">Edit</button>
        <button class="btn" data-act="export">Export .zip</button>
        <button class="btn danger" data-act="delete">Delete</button>
      </div>
      <div class="detail">
        <div class="stack"><section class="panel viewer-panel">
          <div class="shirt-view" id="shirtView">${this.shirtPicture(product)}</div>
          ${groups.length > 1 && !(data.clothing.picture === 'photo' && product.thumbUrl) ? `<div class="viewer-tools">${groups.map((g, i) => `<button class="btn brush ${i ? '' : 'on'}" data-act="shirtColour" data-blank="${esc(g.id)}">${swatch([g.hex])}${esc(g.name)}</button>`).join('')}</div>` : ''}
        </section>
        <section class="panel">
          <h2>About this design</h2>
          <table class="rows">
            ${data.clothing.prints.map(p => `<tr><th>${esc(p.place || 'Print')}</th><td>${METHODS[p.method]}</td></tr>`).join('')}
            <tr><th>Comes on</th><td>${groups.map(g => `${esc(g.name)}: ${esc(g.sizes.join(', '))}`).join('<br>') || 'No shirt chosen yet'}</td></tr>
            ${data.minutesPerItem ? `<tr><th>Time for one</th><td>${formatMinutes(data.minutesPerItem)}</td></tr>` : ''}
          </table>
          ${data.notes ? `<h3>Notes</h3><p class="notes">${esc(data.notes)}</p>` : ''}
        </section>
        <section class="panel" id="history">${this.history(product)}</section></div>
        <section class="panel" id="live">${this.clothesLive(product)}</section>
      </div>`;
  },

  /* The part of the page that changes with every + and − click. */
  clothesLive(product) {
    const { data } = product;
    const s = Costs.summary(product, Library.settings);
    const c = s.cost;
    const off = c.overridden ? 'replaced' : '';
    const sizes = [...new Set(data.variants.map(v => v.size))].sort(sizeOrder).map(size => {
      const costs = data.variants.filter(v => v.size === size).map(v => Costs.perItem(data, Library.settings, v.id));
      const dearest = costs.some(x => x.perItem === null) ? costs.find(x => x.perItem === null) : costs.reduce((a, b) => (b.perItem > a.perItem ? b : a));
      return { size, ...dearest };
    });
    return `
      ${this.counter(product, s.done.all)}
      <dl class="facts three">
        <div><dt>Today</dt><dd>${s.done.today}</dd></div><div><dt>This week</dt><dd>${s.done.week}</dd></div><div><dt>This month</dt><dd>${s.done.month}</dd></div>
      </dl>
      ${this.stockPanel(product, s)}
      <h2>Cost</h2>
      <table class="rows costs">
        <tr class="${off}"><th>Shirt <small>${data.variants.length > 1 ? 'on average' : ''}</small></th><td>${c.shirt === null ? this.clothesMissing(product, c) : money(c.shirt)}</td></tr>
        ${data.clothing.prints.map(p => `<tr class="${off}"><th>${esc(p.place || 'Print')} <small>${METHODS[p.method]}</small></th><td>${p.cost === null ? this.clothesMissing(product, { shirt: 0 }) : money(p.cost)}</td></tr>`).join('')}
        ${data.materials.filter(m => m.name || m.costEach).map(m => `<tr class="${off}"><th>${esc(m.name || 'Material')} <small>${m.qty} × ${money(m.costEach)}</small></th><td>${money(m.costEach * m.qty)}</td></tr>`).join('')}
        ${c.overridden ? `<tr><th>Cost, set by hand</th><td>${money(c.material)}</td></tr>` : ''}
        <tr class="sum"><th>Cost per item</th><td>${money(c.perItem)}</td></tr>
        <tr class="sum"><th>Total for all ${s.done.all} done</th><td>${money(s.totalCost)}</td></tr>
      </table>
      ${c.prices.length && sizes.length ? `<h2 class="prices-title">Prices</h2><table class="data prices"><thead><tr><th></th><th>Price</th><th>Costs you</th><th>Profit</th></tr></thead>
        ${sizes.map(x => `<tr><th>${esc(x.size)}</th><td>${money(x.prices[0].price)}</td><td>${money(x.perItem)}</td><td class="${x.prices[0].profit < 0 ? 'loss' : 'gain'}">${money(x.prices[0].profit)}</td></tr>`).join('')}</table>` : ''}`;
  },

  /* Stock as a table: a row for every shirt, a column for every size. */
  sizeTable(product, stock) {
    const { data } = product;
    const groups = Clothes.groups(data);
    const sizes = [...new Set(data.variants.map(v => v.size))].sort(sizeOrder);
    const onHand = new Map(stock.byVariant.map(r => [r.id, r.onHand]));
    return `<div class="scroll-x"><table class="data size-table"><thead><tr><th>In stock</th>${sizes.map(s => `<th>${esc(s)}</th>`).join('')}</tr></thead>
      ${groups.map(g => `<tr><th>${swatch([g.hex])}${esc(g.name)}</th>${sizes.map(s => { const v = g.variants.find(x => x.size === s); const n = onHand.get(v?.id) ?? 0; return `<td class="${n < 0 ? 'loss' : n ? '' : 'nothing'}">${v ? n : ''}</td>`; }).join('')}</tr>`).join('')}</table></div>`;
  },

  /* ---------- New / edit design ---------- */

  clothesForm(product) {
    const data = product ? product.data : normalizeProduct({ name: 'x', clothing: { prints: [{ place: 'Front', method: 'dtf' }] } });
    const { clothing } = data;
    const currency = esc(Library.settings.currency);
    const number = (label, name, value, extra = '') => `<label>${label}<input name="${name}" type="number" min="0" step="any" inputmode="decimal" autocomplete="off" value="${esc(value ?? '')}" ${extra}></label>`;
    return `
      <form id="clothesForm" class="form" novalidate>
        <div class="page-head">
          <h1>${product ? 'Edit ' + esc(data.name) : 'New design'}</h1>
          <button type="button" class="btn big" data-act="cancelForm">Cancel</button>
          <button type="submit" class="btn primary big">Save design</button>
        </div>
        ${product ? '' : '<p class="muted form-hint">Only the name is needed. You can add the rest later.</p>'}
        <div class="form-columns">
          <div>
            <section class="panel"><h2>Design</h2>
              <label>Name<input name="name" value="${esc(product ? data.name : '')}" required maxlength="120" autocomplete="off"></label>
              <div class="picture-form"><div id="formPicture" class="thumb"></div>
                <div><label class="drop">Choose a picture, or drop it here<input type="file" id="pictureInput" accept="image/png,image/jpeg,image/webp"></label>
                  <label class="choice"><input type="radio" name="picture" value="design" ${clothing.picture === 'design' ? 'checked' : ''}> It is the design: show it on a shirt</label>
                  <label class="choice"><input type="radio" name="picture" value="photo" ${clothing.picture === 'photo' ? 'checked' : ''}> It is a photo of the shirt</label>
                  <button type="button" class="btn small" data-act="removePicture">Remove picture</button></div></div>
            </section>
            <section class="panel"><h2>Shirts it comes on</h2>
              <p class="muted">Pick a blank shirt and tick the sizes you make. Add a line for each colour.</p>
              <div id="shirtRows">${Clothes.groups(data).map(g => this.shirtRow(g.id, g.sizes, g.name)).join('')}</div>
              <button type="button" class="btn" data-act="addShirtRow">+ Add a shirt</button>
            </section>
            <section class="panel"><h2>Notes</h2><label><span class="sr">Notes</span><textarea name="notes" rows="4" placeholder="Press at 150 °C for 15 seconds">${esc(data.notes)}</textarea></label></section>
          </div>
          <div>
            <section class="panel"><h2>What you put on it</h2>
              <p class="muted">One line for each print. The cost is for one shirt.</p>
              <table class="materials prints"><thead><tr><th>Where</th><th>How</th><th>Cost (${currency})</th><th></th></tr></thead>
                <tbody id="printRows">${clothing.prints.map(p => this.printRow(p)).join('')}</tbody></table>
              <button type="button" class="btn" data-act="addPrint">+ Add a print</button>
              <datalist id="placeList"><option value="Front"><option value="Back"><option value="Left chest"><option value="Sleeve"></datalist>
            </section>
            <section class="panel"><h2>Other materials</h2>
              <p class="muted">Labels, bags, tissue paper and other extras for one shirt.</p>
              <table class="materials"><thead><tr><th>Name</th><th>Cost each (${currency})</th><th>Qty per item</th><th></th></tr></thead>
                <tbody id="materialRows">${data.materials.map(m => this.materialRow(m)).join('')}</tbody></table>
              <button type="button" class="btn" data-act="addMaterial">+ Add material</button>
            </section>
            <section class="panel"><h2>Price you charge</h2>
              <div class="two">${number(`Price (${currency})`, 'price', data.prices.retail.price)}${number(`Extra for 2XL and bigger (${currency})`, 'bigExtra', clothing.bigExtra || '', 'placeholder="0"')}</div>
            </section>
            <section class="panel"><h2>What it costs you</h2>
              <div class="two">${number('Minutes to make one (optional)', 'minutes', +data.minutesPerItem.toFixed(2) || '')}${number(`Cost, set by hand (${currency}, optional)`, 'override', data.materialCostOverride, 'placeholder="Calculated"')}</div>
              <div id="costPreview"></div>
            </section>
          </div>
        </div>
      </form>`;
  },

  /* One blank of the design, with a box to tick for every size. */
  shirtRow(id = '', ticked = null, name = '') {
    const blank = Blanks.get(id);
    return `<div class="shirt-pick" data-old="${blank ? '' : esc(id)}">
      <div class="shirt-pick-top">${blank ? this.shirt(blank.garment, blank.hex) : ''}
        <select data-blank aria-label="Blank shirt">${id && !blank ? `<option value="">${esc(name)} (not in your blanks)</option>` : blank ? '' : '<option value="">Choose a blank shirt</option>'}
          ${Blanks.sorted().map(b => `<option value="${esc(b.id)}" ${b.id === id ? 'selected' : ''}>${esc(Blanks.name(b))}</option>`).join('')}<option value="new">+ New blank shirt…</option></select>
        <button type="button" class="btn small" data-act="removeShirtRow" aria-label="Remove this shirt">✕</button></div>
      ${blank ? `<div class="size-ticks">${[...new Set([...blank.sizes, ...(ticked ?? [])])].sort(sizeOrder).map(s => `<label class="size-tick"><input type="checkbox" value="${esc(s)}" ${!ticked || ticked.includes(s) ? 'checked' : ''}>${esc(s)}</label>`).join('')}</div>` : ''}
    </div>`;
  },

  printRow: (p = { id: newId(), place: '', method: 'dtf', cost: null, calc: null }) => `
    <tr data-print="${esc(p.id)}" data-calc="${esc(JSON.stringify(p.calc))}">
      <td><input data-w="place" aria-label="Where on the shirt" value="${esc(p.place)}" list="placeList" autocomplete="off" placeholder="Front"></td>
      <td><select data-w="method" aria-label="How it is made">${Object.entries(METHODS).map(([key, label]) => `<option value="${key}" ${key === p.method ? 'selected' : ''}>${label}</option>`).join('')}</select></td>
      <td><div class="calc-cell"><input data-w="cost" aria-label="Cost for one shirt" type="number" min="0" step="any" value="${esc(p.cost ?? '')}"><button type="button" class="btn small" data-act="calcPrint">Work it out…</button></div></td>
      <td><button type="button" class="btn small" data-act="removeMaterial" aria-label="Remove print">✕</button></td>
    </tr>`,

  clothesPreview(data) {
    const c = Costs.perItem(data, Library.settings);
    const rows = [['Shirt' + (data.variants.length > 1 ? ', on average' : ''), c.shirt], ['Prints', c.prints], ['Other materials', c.other]];
    return `<table class="rows costs">${rows.map(([k, v]) => `<tr class="${c.overridden ? 'replaced' : ''}"><th>${k}</th><td>${v === null ? 'not known yet' : money(v)}</td></tr>`).join('')}
      <tr class="sum"><th>Cost per item${this.costRange(c) ? ` <small>${this.costRange(c)}</small>` : ''}</th><td>${money(c.perItem)}</td></tr></table>${this.priceTable(c)}`;
  },

  /* ---------- Blanks ---------- */

  blanks() {
    const all = Blanks.all();
    const counted = all.filter(r => r.counted);
    const sum = pick => all.reduce((total, r) => total + r.sizes.reduce((n, s) => n + pick(s), 0), 0);
    const low = sum(s => (s.isLow ? 1 : 0));
    const tile = (label, value, note = '') => `<div class="tile"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
    return `
      <div class="page-head"><h1>Clothing</h1>${this.clothesTabs('blanks')}
        ${counted.length ? '<button class="btn" data-act="blanksCsv">Export CSV</button>' : ''}
        <button class="btn primary" data-act="newBlank">+ New blank</button></div>
      ${this.toBuyNotice()}
      ${!all.length ? `<div class="empty"><div class="shirt-row">${this.shirt('tshirt', '#ffffff')}${this.shirt('tshirt', '#c9d6e4')}${this.shirt('tshirt', '#2b2b2b')}</div>
        <h2>Which blank shirts do you use?</h2><p>Add each shirt and colour once, with what you pay for it. Count what you have, and every shirt you finish takes one off.</p>
        <button class="btn primary big" data-act="newBlank">+ Add a blank shirt</button></div>` : `
      ${counted.length ? `<div class="tiles">
        ${tile('On hand', sum(s => s.left ?? 0).toLocaleString(), `in ${counted.length} colour${counted.length === 1 ? '' : 's'}`)}
        ${tile('Worth', money(sum(s => (s.left ?? 0) * (s.cost ?? 0))), all.some(r => r.counted && r.item.cost === null) ? 'without blanks that have no price' : '')}
        ${tile('Running low', low, low ? `size${low === 1 ? '' : 's'} to buy` : 'nothing to buy')}</div>` : ''}
      <div class="blank-grid">${all.map(r => this.blankCard(r)).join('')}</div>`}`;
  },

  blankCard: r => `
    <article class="roll" data-blank-id="${esc(r.item.id)}">
      <a class="roll-link" href="#/blank/${encodeURIComponent(r.item.id)}">${Views.shirt(r.item.garment, r.item.hex)}
        <div><h2>${esc(r.item.color || GARMENTS[r.item.garment])}</h2><p class="muted">${esc([r.item.name || GARMENTS[r.item.garment], r.item.cost === null ? 'no price yet' : formatMoney(r.item.cost, Library.settings.currency)].join(', '))}</p>
          <p class="roll-amount">${r.counted ? `${r.left} left` : 'Not counted'}</p></div></a>
      ${Views.sizeChips(r)}
      <div class="roll-buttons"><button class="btn small" data-act="boughtBlanks">+ Bought…</button><button class="btn small" data-act="countBlanks">Count…</button><button class="btn small" data-act="spoiledBlank">Spoiled…</button></div>
    </article>`,

  sizeChips: r => `<ul class="size-chips">${r.sizes.map(s => `<li class="${s.isLow ? 'low' : ''}"><span>${esc(s.size)}</span><b>${s.left ?? '–'}</b>${s.isLow ? '<span class="sr">running low</span>' : ''}</li>`).join('')}</ul>`,

  blank(item) {
    const r = Blanks.row(item);
    const used = Clothes.list().map(p => ({ p, sizes: p.data.variants.filter(v => v.blank === item.id).map(v => v.size).sort(sizeOrder), made: item.sizes.reduce((sum, s) => sum + Blanks.usedBy(p, item, s), 0) })).filter(x => x.sizes.length || x.made);
    return `
      <div class="page-head"><a class="btn" href="#/blanks">Back</a><h1>${esc(Blanks.name(item))}</h1>
        <button class="btn" data-act="copyBlank">Same shirt, other colour</button><button class="btn" data-act="editBlank">Edit</button><button class="btn danger" data-act="deleteBlank">Delete</button></div>
      <section class="panel roll-top" data-blank-id="${esc(item.id)}">${this.shirt(item.garment, item.hex)}
        <div><p class="roll-amount">${r.counted ? `${r.left} left` : 'Not counted'}</p>
          <p class="muted">${item.cost === null ? 'No price yet. Choose Edit to fill it in.' : `${money(item.cost)} each${item.bigCost === null ? '' : `, ${money(item.bigCost)} for 2XL and bigger`}.`} ${r.counted ? `You get a warning below ${item.low ?? Library.blanks.low} of a size.` : 'Press Count if you want to track how many you have.'}</p>
          ${this.sizeChips(r)}
          ${r.over ? '<p class="loss">You made more than you had blanks for. Count them to put it right.</p>' : ''}
          <div class="roll-buttons"><button class="btn primary" data-act="boughtBlanks">+ Bought…</button><button class="btn" data-act="countBlanks">Count…</button><button class="btn" data-act="spoiledBlank">Spoiled…</button></div></div></section>
      ${used.length ? `<section class="panel"><h2>Designs on this shirt</h2><table class="rows">${used.map(x => `<tr><th><a href="#/p/${encodeURIComponent(x.p.id)}">${esc(x.p.data.name)}</a><br><small>${esc(x.sizes.join(', '))}</small></th><td>${x.made ? `${x.made} made since you count them` : ''}</td></tr>`).join('')}</table></section>` : ''}
      ${item.moves.length ? `<section class="panel"><h2>Added and taken off by hand</h2><table class="rows roll-moves">${item.moves.toReversed().map(m => `<tr><th>${esc(formatDateTime(m.at))}<br><small>${esc([BLANK_MOVES[m.kind] ?? m.kind, m.note].filter(Boolean).join(': '))}</small></th>
        <td>${esc(m.size)}</td><td>${m.qty < 0 ? '−' : '+'}${Math.abs(m.qty)}</td><td><button class="btn small" data-act="removeBlankMove" data-move="${esc(m.id)}">Remove</button></td></tr>`).join('')}</table></section>` : ''}`;
  },

  /* On the Clothing and Dashboard screens, when something runs low. */
  blanksNotice() {
    const low = Blanks.all().filter(r => r.isLow);
    return low.length ? `<div class="notice warn">Blanks running low: ${low.map(r => `${esc(Blanks.name(r.item))} (${r.sizes.filter(s => s.isLow).map(s => `${esc(s.size)}: ${s.left}`).join(', ')})`).join('; ')}. <a href="#/blanks">See my blanks</a></div>` : '';
  },
});

/* ==================== Pop-ups ==================== */

/* Ask which shirt and size: the id of a variant, or null. */
async function askSize(product, title, note) {
  let picked = null;
  const answer = ask({
    title, body: `<p class="muted">${esc(product.data.name)}</p>${Clothes.groups(product.data).map(g => `<div class="size-pick"><h3>${swatch([g.hex])}${esc(g.name)}</h3>
      <div>${g.variants.map(v => `<button type="button" class="btn" data-variant="${esc(v.id)}"><b>${esc(v.size)}</b><small>${esc(note(v))}</small></button>`).join('')}</div></div>`).join('')}`,
    buttons: [{ label: 'Cancel', value: false }],
  });
  $$('#dialog [data-variant]').forEach(b => b.addEventListener('click', () => { picked = b.dataset.variant; $('#dialog').close(); }));
  await answer;
  return picked;
}

/* Ask for a number for every size. groups: [{ id, name, hex, sizes }]; `value`
   and `note` get (group, size); `more`: blanks that can be added to the list.
   Returns [{ blank, size, qty }] with qty null for an empty box, or null. */
async function askSizes({ title, intro = '', groups, value = () => '', note = () => '', more = [], after = '', button }) {
  const row = g => `<fieldset class="size-row"><legend>${swatch([g.hex])}${esc(g.name)}</legend>${g.sizes.map(s => `<label>${esc(s)}<input type="number" min="0" step="1" inputmode="numeric" data-size="${esc(s)}" data-blank="${esc(g.id)}" value="${esc(value(g, s))}" placeholder="0">${note(g, s) ? `<small>${esc(note(g, s))}</small>` : ''}</label>`).join('')}</fieldset>`;
  const answer = ask({
    title, body: `${intro}<div class="size-rows">${groups.map(row).join('')}</div>
      ${more.length ? `<label>${groups.length ? 'Another shirt' : 'Which shirt?'}<select id="moreShirts"><option value="">Choose…</option>${more.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}</select></label>` : ''}${after}`,
    buttons: [{ label: 'Cancel', value: false }, { label: button, value: true, kind: 'primary' }],
  });
  $('#moreShirts')?.addEventListener('change', event => {
    const group = more.find(g => g.id === event.target.value);
    if (!group) return;
    event.target.selectedOptions[0].remove();
    event.target.value = '';
    $('#dialog .size-rows').insertAdjacentHTML('beforeend', row(group));
    $('#dialog .size-row:last-child input').focus();
  });
  const { value: yes, form: answers } = await answer;
  if (!yes) return null;
  const list = $$('#dialog [data-size]').map(box => ({ blank: box.dataset.blank, size: box.dataset.size, qty: toNumber(box.value) === null ? null : Math.floor(toNumber(box.value)) }));
  return Object.assign(list, { answers });
}
const blankGroup = b => ({ id: b.id, name: Blanks.name(b), hex: b.hex, sizes: b.sizes });

/* Pop-up for a blank. `start`: what to fill in for a new one. Returns its id. */
async function editBlank(item, start = {}) {
  const b = item ?? { name: '', garment: 'tshirt', color: '', hex: '#ffffff', cost: null, bigCost: null, low: null, sizes: ['S', 'M', 'L', 'XL', '2XL'], ...start };
  const currency = esc(Library.settings.currency);
  const known = [...new Set(Library.blanks.stock.map(x => x.name).filter(Boolean))];
  const answer = ask({
    title: item ? 'Edit blank' : 'New blank shirt',
    body: `<div class="two">
        <label>Kind<select name="garment">${Object.entries(GARMENTS).map(([key, label]) => `<option value="${key}" ${key === b.garment ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>Brand or style<input name="name" value="${esc(b.name)}" list="blankNames" autocomplete="off" placeholder="Gildan 5000"></label>
        <label>Colour<input name="color" value="${esc(b.color)}" autocomplete="off" placeholder="Black" required></label>
        <label>Shown as<input type="color" name="hex" value="${esc(b.hex)}"></label>
        <label>You pay for one (${currency})<input name="cost" type="number" min="0" step="any" value="${esc(b.cost ?? '')}"></label>
        <label>2XL and bigger (${currency})<input name="bigCost" type="number" min="0" step="any" value="${esc(b.bigCost ?? '')}" placeholder="the same"></label></div>
      <fieldset class="size-ticks"><legend>Sizes</legend>${SIZES.map(s => `<label class="size-tick"><input type="checkbox" name="size" value="${s}" ${b.sizes.includes(s) ? 'checked' : ''}>${s}</label>`).join('')}</fieldset>
      <div class="two"><label>Other sizes<input name="others" value="${esc(b.sizes.filter(s => !SIZES.includes(s)).join(', '))}" autocomplete="off" placeholder="12 months, 2T"></label>
        <label>Warn me below<input name="low" type="number" min="0" step="1" value="${esc(b.low ?? '')}" placeholder="${Library.blanks.low}"></label></div>
      <p class="hint">Does a company print the shirts for you? Fill in what you pay them for a finished shirt, and leave the cost of the print at 0.</p>
      <datalist id="blankNames">${known.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`,
    buttons: [{ label: 'Cancel', value: false }, { label: item ? 'Save' : 'Add blank', value: true, kind: 'primary' }],
  });
  const dialog = $('#dialog');
  // A colour that the browser knows by name fills in the sample.
  $('[name=color]', dialog).addEventListener('input', event => {
    const pen = document.createElement('canvas').getContext('2d');
    const name = cssColor(event.target.value);
    if (name) { pen.fillStyle = name; $('[name=hex]', dialog).value = pen.fillStyle; }
  });
  $('[name=garment]', dialog).addEventListener('change', event => {
    const one = ['tote', 'cap'].includes(event.target.value);
    $$('[name=size]', dialog).forEach(box => { box.checked = one ? box.value === 'One size' : ['S', 'M', 'L', 'XL', '2XL'].includes(box.value); });
  });
  const { value, form: answers } = await answer;
  if (!value) return null;
  const read = name => String(answers.get(name) ?? '').trim();
  const sizes = [...new Set([...answers.getAll('size'), ...read('others').split(',').map(s => s.trim()).filter(Boolean)])].sort(sizeOrder);
  if (!sizes.length) throw new Error('Choose at least one size.');
  const change = { name: read('name'), garment: read('garment'), color: read('color'), hex: read('hex'), cost: toNumber(read('cost')), bigCost: toNumber(read('bigCost')), low: toNumber(read('low')), sizes };
  if (Library.blanks.stock.some(x => x.id !== item?.id && Blanks.name(x).toLowerCase() === Blanks.name(change).toLowerCase())) throw new Error(`You already have ${Blanks.name(change)}.`);
  const id = item?.id ?? newId();
  await Library.changeBlanks(blanks => {
    const found = blanks.stock.find(x => x.id === id);
    if (found) Object.assign(found, change, { sizes: [...change.sizes] });
    else if (!item) blanks.stock.push({ id, ...change, sizes: [...change.sizes], moves: [] });
  });
  return id;
}

/* ==================== The form ==================== */

function openClothesForm(product) {
  view.innerHTML = Views.clothesForm(product);
  form = { product, clothes: true, picture: null, removePicture: false, dirty: false, pictureUrl: product?.thumbUrl ?? '' };
  if (!product && !Library.blanks.stock.length) $('#shirtRows').innerHTML = '<p class="muted" id="noBlanks">You have no blank shirts yet. Press the button to add the first one.</p>';
  updateClothesForm();
  if (!product) $('[name=name]').focus();
}

function readClothes() {
  const value = name => $(`#clothesForm [name="${name}"]`).value.trim();
  const old = form.product?.data;
  const rows = $$('.shirt-pick').map(row => ({ old: row.dataset.old, blank: Blanks.get($('[data-blank]', row).value), sizes: $$('.size-tick input:checked', row).map(box => box.value) }));
  const blanks = rows.map(r => r.blank).filter(Boolean);
  const variants = rows.flatMap(r => {
    if (!r.blank) return old && r.old ? old.variants.filter(v => v.blank === r.old) : [];
    return r.sizes.map(size => ({ id: old?.variants.find(v => v.blank === r.blank.id && v.size === size)?.id ?? `${r.blank.id}/${size}`, ...Clothes.variant(r.blank, size, blanks) }));
  });
  return {
    name: value('name'), notes: value('notes'), filaments: [],
    minutesPerItem: toNumber(value('minutes')) ?? 0,
    materials: $$('#materialRows tr').map(row => ({ name: $('[data-m=name]', row).value.trim(), costEach: toNumber($('[data-m=costEach]', row).value) ?? 0, qty: toNumber($('[data-m=qty]', row).value) ?? 0 })).filter(m => m.name || m.costEach),
    variants: [...new Map(variants.map(v => [v.id, v])).values()], // the same shirt twice counts once
    materialCostOverride: toNumber(value('override')),
    prices: { ...(old?.prices ?? normalizeProduct({}).prices), retail: { price: toNumber(value('price')), qty: 1 } },
    clothing: {
      garment: blanks[0]?.garment ?? old?.clothing.garment ?? 'tshirt', picture: $('#clothesForm [name=picture]:checked').value, bigExtra: toNumber(value('bigExtra')) ?? 0, oneOff: old?.clothing.oneOff ?? false,
      prints: $$('#printRows tr').map(row => ({ id: row.dataset.print, place: $('[data-w=place]', row).value.trim(), method: $('[data-w=method]', row).value, cost: toNumber($('[data-w=cost]', row).value), calc: JSON.parse(row.dataset.calc) })),
    },
  };
}

function updateClothesForm() {
  const data = readClothes();
  $('#costPreview').innerHTML = Views.clothesPreview(data);
  $('#formPicture').innerHTML = Views.shirtPicture({ data, thumbUrl: form.pictureUrl });
  $('[data-act=removePicture]').hidden = !form.pictureUrl;
}

/* The part of a picture that is not see-through: [x, y, width, height]. */
function visiblePart(image) {
  const scale = Math.min(1, 400 / Math.max(image.width, image.height)); // small is good enough to look
  const [w, h] = [Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))];
  const pen = new OffscreenCanvas(w, h).getContext('2d');
  pen.drawImage(image, 0, 0, w, h);
  const { data } = pen.getImageData(0, 0, w, h);
  let [left, top, right, bottom] = [w, h, -1, -1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] < 12) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) throw new Error('This picture is completely see-through.');
  const x = Math.max(0, (left - 1) / scale);
  const y = Math.max(0, (top - 1) / scale);
  return [x, y, Math.min(image.width - x, (right - left + 3) / scale), Math.min(image.height - y, (bottom - top + 3) / scale)];
}

/* Cut off empty edges, so that the design fills its place on the shirt, and
   keep the picture small enough to stay quick: 1000 pixels is plenty. */
async function choosePicture(file) {
  if (!file) return;
  const image = await createImageBitmap(file).catch(() => { throw new Error('That file is not a picture. Use a PNG, JPG or WebP file.'); });
  const [x, y, width, height] = visiblePart(image);
  const scale = Math.min(1, 1000 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  canvas.getContext('2d').drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
  form.picture = await canvas.convertToBlob({ type: 'image/png' });
  form.removePicture = false;
  form.pictureUrl = URL.createObjectURL(form.picture);
  form.dirty = true;
  updateClothesForm();
}

async function saveClothes() {
  const state = form;
  if (state.busy || !formIsValid($('#clothesForm'))) return;
  const input = readClothes();
  if (!input.name) { $('[name=name]').focus(); toast('Give the design a name.', 'error'); return; }
  state.busy = true;
  $('#clothesForm [type=submit]').disabled = true;
  try {
    let { product } = state;
    if (product) await Library.change(product, data => { Object.assign(data, structuredClone(input)); });
    else product = state.product = await Library.create(input);
    if (state.picture) await Library.saveFiles(product, [{ name: THUMB_FILE, content: state.picture }]);
    else if (state.removePicture && product.thumbUrl) await Library.deleteFile(product, THUMB_FILE);
    form = null;
    toast(`Saved ${product.data.name}`);
    location.hash = '#/p/' + encodeURIComponent(product.id);
  } finally {
    state.busy = false;
    const button = $('#clothesForm [type=submit]');
    if (button) button.disabled = false;
  }
}

/* Boxes on the form. Returns true when it was one of them. */
function clothesInput(target) {
  if (target.id === 'pictureInput') { const [file] = target.files; target.value = ''; attempt(() => choosePicture(file)); return true; }
  if (!target.matches('.shirt-pick [data-blank]')) return false;
  const row = target.closest('.shirt-pick');
  const show = id => { row.outerHTML = Views.shirtRow(id); form.dirty = true; updateClothesForm(); };
  if (target.value !== 'new') { show(target.value); return true; }
  attempt(async () => {
    const id = await editBlank(null).catch(error => { show(''); throw error; });
    if (row.isConnected) show(id ?? '');
  });
  return true;
}

/* ==================== Buttons ==================== */

const blankOf = button => Blanks.get(button.closest('[data-blank-id]')?.dataset.blankId ?? current.id);
function drawBlanks() {
  const scroll = window.scrollY;
  if (current.name === 'blanks') view.innerHTML = Views.blanks();
  const item = current.name === 'blank' && Blanks.get(current.id);
  if (item) view.innerHTML = Views.blank(item);
  window.scrollTo(0, scroll);
}

const clothesActions = {
  newClothes: () => { location.hash = '#/new-clothes'; },
  shirtColour: (product, button) => {
    $('#shirtView').innerHTML = Views.shirtPicture(product, Clothes.groups(product.data).find(g => g.id === button.dataset.blank));
    $$('[data-act=shirtColour]').forEach(b => b.classList.toggle('on', b === button));
  },

  addShirtRow: async () => {
    let id = '';
    if (!Library.blanks.stock.length) { id = await editBlank(null); if (!id) return; }
    $('#noBlanks')?.remove();
    $('#shirtRows').insertAdjacentHTML('beforeend', Views.shirtRow(id));
    form.dirty = true;
    updateClothesForm();
    $('#shirtRows .shirt-pick:last-child select').focus();
  },
  removeShirtRow: (product, button) => { button.closest('.shirt-pick').remove(); form.dirty = true; updateClothesForm(); },
  removePicture: () => { Object.assign(form, { picture: null, removePicture: true, pictureUrl: '', dirty: true }); updateClothesForm(); },
  addPrint: () => { $('#printRows').insertAdjacentHTML('beforeend', Views.printRow()); $('#printRows tr:last-child input').focus(); updateClothesForm(); },

  /* Cost of one print, out of the price of a sheet and one-time costs. */
  calcPrint: async (product, button) => {
    const row = button.closest('tr');
    const c = JSON.parse(row.dataset.calc) ?? { sheet: null, prints: null, setup: null, shirts: null, extra: null };
    const currency = esc(Library.settings.currency);
    const box = (label, name, hint = '') => `<label>${label}<input name="${name}" type="number" min="0" step="any" value="${esc(c[name] ?? '')}" placeholder="${hint}"></label>`;
    const answer = ask({
      title: 'What does one print cost?',
      body: `<div class="two calc">${box(`A sheet, roll or order costs (${currency})`, 'sheet')}${box('You get this many prints out of it', 'prints', '1')}
          ${box(`One-time cost (${currency})`, 'setup', 'Screens, digitizing')}${box('Spread over this many shirts', 'shirts', '1')}
          ${box(`Ink, thread and other per print (${currency})`, 'extra')}<p class="calc-sum">One print: <strong></strong></p></div>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Use this cost', value: true, kind: 'primary' }],
    });
    const fields = $('#dialog form');
    const read = () => Object.fromEntries(['sheet', 'prints', 'setup', 'shirts', 'extra'].map(k => [k, toNumber(fields.elements[k].value)]));
    const show = () => { $('.calc-sum strong', fields).textContent = formatMoney(Clothes.calc(read()), Library.settings.currency); };
    fields.addEventListener('input', show);
    show();
    const { value } = await answer;
    if (!value) return;
    row.dataset.calc = JSON.stringify(read());
    $('[data-w=cost]', row).value = Clothes.calc(read());
    form.dirty = true;
    updateClothesForm();
  },

  /* ---------- Blanks ---------- */

  newBlank: async () => {
    const id = await editBlank(null);
    if (!id) return;
    drawBlanks();
    await clothesActions._count(Blanks.get(id), `How many ${Blanks.name(Blanks.get(id))} do you have?`);
  },
  copyBlank: async (product, button) => {
    const { name, garment, cost, bigCost, low, sizes } = blankOf(button);
    const id = await editBlank(null, { name, garment, cost, bigCost, low, sizes });
    if (id) location.hash = '#/blank/' + encodeURIComponent(id);
  },
  editBlank: async (product, button) => { if (await editBlank(blankOf(button))) drawBlanks(); },
  deleteBlank: async (product, button) => {
    const item = blankOf(button);
    const used = Clothes.list().filter(p => p.data.variants.some(v => v.blank === item.id));
    const { value } = await ask({ title: `Delete ${Blanks.name(item)}?`,
      body: used.length ? `<p>Used by: ${used.map(p => esc(p.data.name)).join(', ')}. Without it, the app does not know what those shirts cost.</p>` : '<p>It is removed from your blanks.</p>',
      buttons: [{ label: 'Keep it', value: false }, { label: 'Delete', value: true, kind: 'danger' }] });
    if (!value) return;
    await Library.changeBlanks(blanks => { blanks.stock = blanks.stock.filter(b => b.id !== item.id); });
    location.hash = '#/blanks';
  },
  boughtBlanks: async (product, button) => {
    const item = blankOf(button);
    const list = await askSizes({ title: `How many ${Blanks.name(item)} did you buy?`, groups: [blankGroup(item)], note: (g, s) => { const left = Blanks.left(item.id, s); return left === null ? '' : `${left} left`; }, button: 'Add them' });
    if (!list) return;
    const moves = list.filter(l => l.qty).map(l => ({ id: item.id, size: l.size, qty: l.qty, kind: 'bought' }));
    if (!moves.length) return;
    await Blanks.add(moves);
    drawBlanks();
    toast(`Added ${moves.reduce((sum, m) => sum + m.qty, 0)} × ${Blanks.name(item)}`);
  },
  countBlanks: (product, button) => clothesActions._count(blankOf(button), `Count ${Blanks.name(blankOf(button))}`),
  _count: async (item, title) => {
    const row = Blanks.row(item);
    const of = size => row.sizes.find(s => s.size === size);
    const list = await askSizes({ title, intro: '<p class="muted">Leave a size empty if you don\'t want to track it.</p>', groups: [blankGroup(item)], value: (g, s) => of(s).left ?? '', button: 'Save' });
    if (!list) return;
    await Blanks.add(list.filter(l => l.qty !== null && (of(l.size).left === null || l.qty !== of(l.size).raw)).map(l => ({ id: item.id, size: l.size, qty: l.qty - (of(l.size).left === null ? 0 : of(l.size).raw), kind: 'count' })));
    drawBlanks();
  },
  spoiledBlank: async (product, button) => {
    const item = blankOf(button);
    const list = await askSizes({ title: 'Take spoiled shirts off', intro: '<p class="muted">Pressed crooked, wrong size, a stain: shirts you can\'t sell.</p>', groups: [blankGroup(item)], button: 'Take off' });
    const moves = (list ?? []).filter(l => l.qty).map(l => ({ id: item.id, size: l.size, qty: -l.qty, kind: 'spoiled' }));
    const uncounted = moves.find(m => Blanks.left(item.id, m.size) === null);
    if (uncounted) throw new Error(`Count size ${uncounted.size} first. The app doesn't know how many you have.`);
    await Rolls.watch(() => Blanks.add(moves));
    drawBlanks();
  },
  removeBlankMove: async (product, button) => {
    const { move } = button.dataset;
    const { id } = blankOf(button);
    await Library.changeBlanks(blanks => { const b = blanks.stock.find(x => x.id === id); if (b) b.moves = b.moves.filter(m => m.id !== move); });
    drawBlanks();
  },
  blanksCsv: () => {
    const rows = [['Kind', 'Brand or style', 'Colour', 'Size', 'Left', 'Cost each', 'Worth', 'Running low'],
      ...Blanks.all().flatMap(r => r.sizes.filter(s => s.left !== null).map(s => [GARMENTS[r.item.garment], r.item.name, r.item.color, s.size, s.left, s.cost === null ? '' : s.cost.toFixed(2), s.cost === null ? '' : (s.cost * s.left).toFixed(2), s.isLow ? 'yes' : '']))];
    downloadBlob(new Blob([Costs.toCsv(rows)], { type: 'text/csv;charset=utf-8' }), `Layer List blanks ${toLocalInput(new Date()).slice(0, 10)}.csv`);
  },
};
