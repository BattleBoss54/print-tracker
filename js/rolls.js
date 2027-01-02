/* rolls.js: the filament rolls you have at home.

   Library/rolls.json keeps, per filament, everything that was added or taken
   off by hand (rolls bought, weighed, failed prints). What finished items used
   is not written there: each finished item in product.json remembers how many
   grams of which filament it took. So on hand = moves - used by finished items
   since the first move.

   A refill and a roll with a spool are the same filament. They are counted
   together: same brand, line and colour. */
'use strict';

const MOVES = { bought: 'Bought', count: 'Weighed or counted', used: 'Used', gone: 'Used by a deleted product' };

const Rolls = {
  key: e => [e.brand, e.line, e.color].join('|').toLowerCase(),
  /* The catalogue entry of a stock line, or the copy it kept of it. */
  entry(item) {
    return Catalog.get(item.filamentId) ?? Catalog.entries.find(e => this.key(e) === this.key(item)) ?? { ...item, id: item.filamentId, form: '', price: null, weightGrams: 1000 };
  },
  find(entry) { return entry && Library.rolls.stock.find(i => this.key(this.entry(i)) === this.key(entry)); },

  /* What one finished item takes: { id of catalogue entry: grams }. A colour
     you sell can have a filament of its own: it replaces the first line. */
  use(data, variant = '') {
    const own = Catalog.get(data.variants.find(v => v.id === variant)?.filamentId);
    const used = {};
    data.filaments.forEach((line, i) => {
      const entry = (i === 0 && own) || Catalog.find(line);
      if (entry && line.grams) used[entry.id] = (used[entry.id] ?? 0) + line.grams;
    });
    return used;
  },

  /* Grams that finished items of one product used since each filament is
     being tracked. Returns a Map: stock line -> grams. */
  usedBy(product) {
    const used = new Map();
    const lines = new Map(); // catalogue id -> stock line
    const lineOf = id => {
      if (!lines.has(id)) lines.set(id, Catalog.get(id) ? this.find(Catalog.get(id)) : Library.rolls.stock.find(i => i.filamentId === id));
      return lines.get(id);
    };
    for (const h of product.data.history) {
      // Items from before version 1.7 did not remember it: use the recipe.
      for (const [id, grams] of Object.entries(h.used ?? this.use(product.data, h.variant))) {
        const item = lineOf(id);
        if (item?.moves.length && h.at > item.moves[0].at) used.set(item, (used.get(item) ?? 0) + grams * h.qty);
      }
    }
    return used;
  },

  /* Every filament you track, with how much there is. */
  all() {
    const used = new Map();
    for (const p of Library.products) for (const [item, grams] of this.usedBy(p)) used.set(item, (used.get(item) ?? 0) + grams);
    return Library.rolls.stock.map(item => {
      const entry = this.entry(item);
      const raw = item.moves.reduce((sum, m) => sum + m.grams, 0) - (used.get(item) ?? 0);
      const grams = Math.max(0, Math.round(raw * 10) / 10);
      const weight = entry.weightGrams;
      const full = Math.floor((grams + 0.5) / weight);
      const open = Math.max(0, grams - full * weight);
      const low = item.low ?? Library.rolls.low;
      const perGram = Catalog.perGram(entry);
      return { item, entry, grams, raw, over: raw < -1, weight, full, open: open < 1 ? 0 : open, low, isLow: grams < low, worth: perGram === null ? null : perGram * grams };
    }).sort((a, b) => b.isLow - a.isLow || Catalog.label(a.entry).localeCompare(Catalog.label(b.entry), undefined, { numeric: true }));
  },

  /* "2 full rolls + 340 g" */
  amount: r => [r.full ? `${r.full} full roll${r.full === 1 ? '' : 's'}` : '', r.open ? formatGrams(r.open) : ''].filter(Boolean).join(' + ') || 'None left',
  name: e => [e.line, e.color || 'every colour'].join(', '),

  /* How many more of a product the rolls are enough for: { items, short } where
     short is the filament that runs out first. null = nothing is tracked. */
  enoughFor(data, all = this.all()) {
    const need = Object.entries(this.use(data)).map(([id, grams]) => ({ grams, roll: all.find(r => this.key(r.entry) === this.key(Catalog.get(id))) })).filter(n => n.roll);
    if (!need.length) return null;
    const [first] = need.map(n => ({ items: Math.floor((n.roll.grams + 1e-6) / n.grams), short: n.roll.entry })).sort((a, b) => a.items - b.items);
    return first;
  },

  /* Filament that is missing for a list of [product data, number of items]:
     [{ entry, grams }]. Only for filaments that are tracked. */
  missingFor(list, all = this.all()) {
    const need = new Map();
    for (const [data, items] of list) for (const [id, grams] of Object.entries(this.use(data))) {
      const roll = all.find(r => this.key(r.entry) === this.key(Catalog.get(id)));
      if (roll) need.set(roll, (need.get(roll) ?? 0) + grams * items);
    }
    return [...need].filter(([roll, grams]) => grams > roll.grams + 0.5).map(([roll, grams]) => ({ entry: roll.entry, grams: grams - roll.grams }));
  },

  /* ---------- Changing ---------- */

  /* moves: [{ entry, grams, kind, note }] */
  add(moves) {
    const at = new Date().toISOString();
    const list = moves.map(m => ({ ...m, move: { id: newId(), at, grams: Math.round(m.grams * 10) / 10, kind: m.kind, note: m.note ?? '' } }));
    return Library.changeRolls(rolls => {
      for (const { entry, move } of list) {
        let item = rolls.stock.find(i => this.key(this.entry(i)) === this.key(entry));
        if (!item) rolls.stock.push(item = { filamentId: entry.id, brand: entry.brand, line: entry.line, color: entry.color, hex: [...entry.hex], low: null, spool: null, moves: [] });
        item.moves.push({ ...move });
      }
    });
  },
  /* Change the settings of one stock line. */
  change(item, edit) {
    const { filamentId } = item;
    return Library.changeRolls(rolls => { const found = rolls.stock.find(i => i.filamentId === filamentId); if (found) edit(found); });
  },

  /* A deleted product takes its history along. What it used has to stay used. */
  bookBeforeDelete(product) {
    const used = [...this.usedBy(product)].filter(([, grams]) => grams > 0);
    return used.length ? this.add(used.map(([item, grams]) => ({ entry: this.entry(item), grams: -grams, kind: 'gone', note: product.data.name }))) : Promise.resolve();
  },

  /* Run something that uses filament, and say which rolls (or blank
     shirts) became low by it. */
  async watch(action) {
    const before = new Set(this.all().filter(r => r.isLow).map(r => r.item.filamentId));
    const blanksBefore = Blanks.lowNow();
    const result = await action();
    for (const r of this.all().filter(x => x.isLow && !before.has(x.item.filamentId))) toast(`${this.name(r.entry)} is running low: ${formatGrams(r.grams)} left`);
    for (const [key, text] of Blanks.lowNow()) if (!blanksBefore.has(key)) toast(text);
    return result;
  },
};

/* rolls.json -> data of the right shape. low: warn below this many grams;
   spool: weight of the empty spool, to subtract when weighing. */
function normalizeRolls(raw) {
  if (!Array.isArray(raw?.stock)) throw new Error('not a list of rolls');
  const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  const seen = new Set();
  return {
    low: toNumber(raw.low) ?? 200,
    stock: raw.stock.filter(i => i && text(i.filamentId) && !seen.has(i.filamentId) && seen.add(i.filamentId)).map(i => ({
      filamentId: text(i.filamentId), brand: text(i.brand), line: text(i.line), color: text(i.color),
      hex: (Array.isArray(i.hex) ? i.hex : []).map(text).filter(h => /^#[0-9a-f]{6}$/i.test(h)),
      low: toNumber(i.low), spool: toNumber(i.spool),
      moves: (Array.isArray(i.moves) ? i.moves : []).filter(m => m && Number.isFinite(m.grams) && !Number.isNaN(Date.parse(m.at)))
        .map(m => ({ id: text(m.id) || newId(), at: new Date(m.at).toISOString(), grams: m.grams, kind: text(m.kind), note: text(m.note) }))
        .sort((a, b) => a.at.localeCompare(b.at)),
    })),
  };
}

/* ==================== Screens ==================== */

Object.assign(Views, {

  filamentTabs: on => `<div class="periods" role="group" aria-label="Filaments">
    ${[['rolls', 'My rolls'], ['filaments', 'All filaments']].map(([name, label]) => `<a class="btn ${name === on ? 'on' : ''}" href="#/${name}" ${name === on ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</div>`,

  /* A roll seen from the front. `part`: how much of it is left, 0 to 1. */
  spool(hex, part) {
    const wide = Math.sqrt(40 ** 2 + Math.min(1, Math.max(0, part)) * (92 ** 2 - 40 ** 2)); // the same area for every gram
    const colour = hex.length > 1 ? `linear-gradient(90deg, ${hex.join(', ')})` : hex[0] ?? '#cdb998';
    return `<span class="spool" aria-hidden="true">${part > 0 ? `<i style="width: ${wide.toFixed(1)}%; background: ${esc(colour)}"></i>` : ''}</span>`;
  },

  rolls() {
    const all = Rolls.all();
    const low = all.filter(r => r.isLow);
    const worth = all.reduce((sum, r) => sum + (r.worth ?? 0), 0);
    const rolls = all.reduce((sum, r) => sum + r.full + (r.open ? 1 : 0), 0);
    const price = low.reduce((sum, r) => sum + (r.entry.price ?? 0), 0);
    const tile = (label, value, note = '') => `<div class="tile"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
    return `
      <div class="page-head"><h1>Filaments</h1>${this.filamentTabs('rolls')}
        ${all.length ? '<button class="btn" data-act="rollsCsv">Export CSV</button><button class="btn" data-act="countRolls">Count my rolls</button>' : ''}
        <button class="btn primary" data-act="addRolls">+ Add rolls</button></div>
      ${!all.length ? `<div class="empty">${this.spool(['#df7f92'], 0.7)}<h2>How many rolls do you have?</h2>
        <p>Count them once. After that, every item you finish takes off the filament it used, and you get a warning when a colour runs low.</p>
        <button class="btn primary big" data-act="countRolls">Count my rolls</button></div>` : `
      <div class="tiles">
        ${tile('On hand', `${rolls} roll${rolls === 1 ? '' : 's'}`, `${formatGrams(all.reduce((sum, r) => sum + r.grams, 0))} of filament, ${all.length} colour${all.length === 1 ? '' : 's'}`)}
        ${tile('Worth', money(worth), all.some(r => r.worth === null) ? 'without filaments that have no price' : '')}
        ${tile('Running low', low.length, low.length ? `about ${money(price)} for one new roll of each` : 'nothing to buy')}
      </div>
      <div class="roll-grid">${all.map(r => this.rollCard(r)).join('')}</div>`}`;
  },

  rollCard: r => `
    <article class="roll" data-roll="${esc(r.item.filamentId)}">
      <a class="roll-link" href="#/roll/${encodeURIComponent(r.item.filamentId)}">
        ${Views.spool(r.entry.hex, r.open ? r.open / r.weight : r.full ? 1 : 0)}
        <div><h2>${esc(r.entry.color || 'Every colour')}</h2><p class="muted">${esc([r.entry.brand === 'Bambu Lab' ? '' : r.entry.brand, r.entry.line].filter(Boolean).join(' '))}</p>
          <p class="roll-amount">${Rolls.amount(r)}</p>
          ${r.full ? `<div class="full-rolls">${Views.spool(r.entry.hex, 1).repeat(Math.min(r.full, 8))}</div>` : ''}
          ${r.isLow ? `<em class="check">${r.grams ? 'running low' : 'buy more'}</em>` : ''}</div>
      </a>
      <div class="roll-buttons"><button class="btn small" data-act="boughtRoll" aria-label="Add one roll of ${esc(Rolls.name(r.entry))}">+ Roll</button><button class="btn small" data-act="weighRoll">Weigh…</button><button class="btn small" data-act="useRoll">Failed print…</button></div>
    </article>`,

  roll(item) {
    const r = Rolls.all().find(x => x.item === item);
    const products = Library.products.map(p => ({ p, each: Rolls.use(p.data), used: Rolls.usedBy(p).get(item) ?? 0 }))
      .map(x => ({ ...x, each: Object.entries(x.each).filter(([id]) => Rolls.key(Catalog.get(id)) === Rolls.key(r.entry)).reduce((sum, [, g]) => sum + g, 0) })).filter(x => x.each || x.used).sort((a, b) => b.used - a.used);
    return `
      <div class="page-head"><a class="btn" href="#/rolls">Back</a><h1>${esc(Rolls.name(r.entry))}</h1>
        <button class="btn" data-act="rollSettings">Settings…</button><button class="btn danger" data-act="forgetRoll">Stop tracking</button></div>
      <section class="panel roll-top" data-roll="${esc(item.filamentId)}">
        ${this.spool(r.entry.hex, r.open ? r.open / r.weight : r.full ? 1 : 0)}
        <div><p class="roll-amount">${Rolls.amount(r)}</p>
          <p class="muted">${formatGrams(r.grams)} in all${r.worth ? `, worth ${money(r.worth)}` : ''}. You get a warning below ${formatGrams(r.low)}.</p>
          ${r.over ? '<p class="loss">More was used than you had. Weigh the roll to put it right.</p>' : ''}
          <div class="roll-buttons"><button class="btn primary" data-act="boughtRoll">+ Roll</button><button class="btn" data-act="weighRoll">Weigh…</button><button class="btn" data-act="useRoll">Failed print…</button></div></div>
      </section>
      ${products.length ? `<section class="panel scroll-x"><h2>What uses it</h2><table class="data"><thead><tr><th>Product</th><th>Each</th><th>Used since you count it</th><th>Enough for</th></tr></thead>
        ${products.map(x => `<tr><th><a href="#/p/${encodeURIComponent(x.p.id)}">${esc(x.p.data.name)}</a></th><td>${x.each ? formatGrams(x.each) : '–'}</td><td>${x.used ? formatGrams(x.used) : '–'}</td>
          <td>${x.each ? `${Math.floor((r.grams + 1e-6) / x.each)} more` : '–'}</td></tr>`).join('')}</table></section>` : ''}
      <section class="panel"><h2>Added and taken off by hand</h2><table class="rows roll-moves">
        ${item.moves.toReversed().map((m, i) => `<tr><th>${esc(formatDateTime(m.at))}<br><small>${esc([MOVES[m.kind] ?? m.kind, m.note].filter(Boolean).join(': '))}</small></th>
          <td>${m.grams < 0 ? '−' : '+'}${formatGrams(Math.abs(m.grams))}</td>
          <td>${i === item.moves.length - 1 ? '' : `<button class="btn small" data-act="removeMove" data-move="${esc(m.id)}">Remove</button>`}</td></tr>`).join('')}</table></section>`;
  },

  /* On the page of a product, under its stock. */
  enoughText(data) {
    const enough = Rolls.enoughFor(data);
    return enough ? `<p class="hint enough">Your rolls are enough for <strong>${enough.items}</strong> more. ${esc(Rolls.name(enough.short))} runs out first.</p>` : '';
  },

  /* On the dashboard, when something runs low. */
  lowNotice() {
    const low = Rolls.all().filter(r => r.isLow);
    return low.length ? `<div class="notice warn">Running low: ${low.map(r => `${esc(Rolls.name(r.entry))} (${r.grams ? formatGrams(r.grams) : 'none left'})`).join(', ')}. <a href="#/rolls">See my rolls</a></div>` : '';
  },
});

/* ==================== Buttons ==================== */

const rollItem = button => {
  const id = button.closest('[data-roll]')?.dataset.roll ?? current.id;
  return Rolls.all().find(r => r.item.filamentId === id);
};
function drawRolls() {
  const scroll = window.scrollY;
  if (current.name === 'rolls') view.innerHTML = Views.rolls();
  const item = current.name === 'roll' && Library.rolls.stock.find(i => i.filamentId === current.id);
  if (item) view.innerHTML = Views.roll(item);
  window.scrollTo(0, scroll);
}
const whole = value => Math.max(0, Math.floor(Number(value) || 0));

const rollActions = {
  boughtRoll: async (product, button) => {
    const r = rollItem(button);
    await Rolls.add([{ entry: r.entry, grams: r.weight, kind: 'bought' }]);
    drawRolls();
    toast(`Added a roll of ${Rolls.name(r.entry)}`);
  },

  weighRoll: async (product, button) => {
    const r = rollItem(button);
    const { value, form: answers } = await ask({
      title: `How much ${r.entry.color || r.entry.line} is left?`,
      body: `<label>Full rolls<input type="number" name="full" min="0" step="1" value="${r.full}" required></label>
        <div class="two"><label>Opened roll on the scale (g)<input type="number" name="scale" min="0" step="any" value="${r.open ? +(r.open + (r.item.spool ?? 0)).toFixed(1) : ''}" placeholder="0"></label>
        <label>Minus the empty spool (g)<input type="number" name="spool" min="0" step="any" value="${r.item.spool ?? ''}" placeholder="0"></label></div>
        <p class="hint">Weigh an empty spool once and fill it in here. The app remembers it for this filament.</p>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, kind: 'primary' }],
    });
    if (!value) return;
    const [scale, spool] = [toNumber(answers.get('scale')), toNumber(answers.get('spool'))];
    if (scale && spool && scale < spool) throw new Error('The roll cannot weigh less than its empty spool.');
    const now = whole(answers.get('full')) * r.weight + (scale ? scale - (spool ?? 0) : 0);
    if (Math.abs(now - r.raw) > 0.05) await Rolls.add([{ entry: r.entry, grams: now - r.raw, kind: 'count' }]);
    if (spool !== r.item.spool) await Rolls.change(r.item, i => { i.spool = spool; });
    drawRolls();
  },

  useRoll: async (product, button) => {
    const r = rollItem(button);
    const { value, form: answers } = await ask({
      title: 'Take filament off',
      body: `<p class="muted">${esc(Rolls.name(r.entry))}, ${Rolls.amount(r)}</p>
        <label>Grams<input type="number" name="grams" min="0.1" step="any" required></label>
        <label>What for?<select name="why"><option>Failed print</option><option>Test print</option><option>Purge and waste</option><option>Something else</option></select></label>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Take off', value: true, kind: 'primary' }],
    });
    if (!value) return;
    await Rolls.watch(() => Rolls.add([{ entry: r.entry, grams: -toNumber(answers.get('grams')), kind: 'used', note: answers.get('why') }]));
    drawRolls();
  },

  addRolls: async () => {
    const answer = ask({
      title: 'Add rolls',
      body: `<label for="rollPick">Filament</label>
        <div class="pick-cell"><span>${swatch([])}</span><input id="rollPick" data-pick data-no-add data-id="" data-label="" role="combobox" aria-expanded="false" aria-controls="pickerList" autocomplete="off" placeholder="Search, like hot pink" required></div>
        <p class="hint pick-hint">Not in the list? Add it under <a href="#/filaments">All filaments</a> first.</p>
        <div class="two"><label>Full rolls<input type="number" name="full" min="0" step="1" value="1" required></label>
        <label>Opened roll, grams left<input type="number" name="open" min="0" step="any" placeholder="0"></label></div>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Add', value: true, kind: 'primary' }],
    });
    const box = $('#rollPick');
    setTimeout(() => Picker.open(box)); // after the click that opened this pop-up
    box.addEventListener('input', event => { if (event.isTrusted) { Picker.open(box); Picker.draw(box.value); } });
    $('.pick-hint a').addEventListener('click', () => $('#dialog').close());
    const { value, form: answers } = await answer;
    const entry = Catalog.get(box.dataset.id);
    if (!value) return;
    if (!entry) throw new Error('Choose a filament from the list.');
    const grams = whole(answers.get('full')) * entry.weightGrams + (toNumber(answers.get('open')) ?? 0);
    if (!grams) throw new Error('Fill in how many rolls you have.');
    await Rolls.add([{ entry, grams, kind: 'bought' }]);
    drawRolls();
    toast(`Added ${Rolls.name(entry)}`);
  },

  /* Everything you track and everything your products are made of. */
  countRolls: async () => {
    const all = Rolls.all();
    const list = all.map(r => ({ entry: r.entry, r }));
    for (const line of Library.products.flatMap(p => [...p.data.filaments, ...p.data.variants.filter(v => v.filamentId).map(v => ({ filamentId: v.filamentId, type: '', color: '' }))])) {
      const entry = Catalog.find(line);
      if (entry && !list.some(x => Rolls.key(x.entry) === Rolls.key(entry))) list.push({ entry, r: null });
    }
    if (!list.length) return rollActions.addRolls();
    const { value, form: answers } = await ask({
      title: 'Count my rolls',
      body: `<p class="muted">Leave a filament empty if you don't want to track it.</p>
        <div class="pack-choose"><table class="rows count-rolls"><thead><tr><th></th><th>Full rolls</th><th>Opened, g left</th></tr></thead>${list.map(({ entry, r }, i) => `<tr>
          <th>${swatch(entry.hex)}${esc(entry.color || 'Every colour')}<br><small>${esc(entry.line)}</small></th>
          <td><input type="number" min="0" step="1" name="f${i}" value="${r ? r.full : ''}" aria-label="Full rolls of ${esc(Rolls.name(entry))}"></td>
          <td><input type="number" min="0" step="any" name="o${i}" value="${r ? +r.open.toFixed(1) : ''}" aria-label="Grams left of ${esc(Rolls.name(entry))}"></td></tr>`).join('')}</table></div>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, kind: 'primary' }],
    });
    if (!value) return undefined;
    const moves = list.map(({ entry, r }, i) => {
      const [full, open] = [toNumber(answers.get('f' + i)), toNumber(answers.get('o' + i))];
      if (full === null && open === null) return null;
      const now = whole(full) * entry.weightGrams + (open ?? 0);
      const before = r ? r.raw : 0;
      return !r || Math.abs(now - before) > 0.05 ? { entry, grams: now - before, kind: 'count' } : null;
    }).filter(Boolean);
    if (moves.length) await Rolls.add(moves);
    drawRolls();
    return undefined;
  },

  rollSettings: async (product, button) => {
    const r = rollItem(button);
    const { value, form: answers } = await ask({
      title: Rolls.name(r.entry),
      body: `<label>Warn me below (grams)<input type="number" name="low" min="0" step="any" value="${r.item.low ?? ''}" placeholder="${Library.rolls.low}"></label>
        <label class="choice"><input type="checkbox" name="all"> Use this for all my filaments</label>
        <label>An empty spool weighs (grams)<input type="number" name="spool" min="0" step="any" value="${r.item.spool ?? ''}"></label>
        <p class="hint">The weight and price of a full roll are under <a href="#/filaments/${encodeURIComponent(r.entry.id)}">All filaments</a>.</p>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, kind: 'primary' }],
    });
    if (!value) return;
    const [low, spool] = [toNumber(answers.get('low')), toNumber(answers.get('spool'))];
    await Rolls.change(r.item, i => { i.low = answers.has('all') ? null : low; i.spool = spool; });
    if (answers.has('all') && low !== null) await Library.changeRolls(rolls => { rolls.low = low; for (const i of rolls.stock) i.low = null; });
    drawRolls();
  },
  forgetRoll: async (product, button) => {
    const r = rollItem(button);
    const { value } = await ask({ title: 'Stop tracking this filament?', body: `<p>${esc(Rolls.name(r.entry))} is removed from your rolls. It stays in the list of all filaments.</p>`,
      buttons: [{ label: 'Keep it', value: false }, { label: 'Stop tracking', value: true, kind: 'danger' }] });
    if (!value) return;
    const { filamentId } = r.item;
    await Library.changeRolls(rolls => { rolls.stock = rolls.stock.filter(i => i.filamentId !== filamentId); });
    location.hash = '#/rolls';
  },
  removeMove: async (product, button) => {
    const { move } = button.dataset;
    await Rolls.change(rollItem(button).item, i => { i.moves = i.moves.filter(m => m.id !== move); });
    drawRolls();
  },
  rollsCsv: () => {
    const rows = [['Brand', 'Line', 'Colour', 'Full rolls', 'Opened roll (g)', 'Total (g)', 'Worth', 'Running low'],
      ...Rolls.all().map(r => [r.entry.brand, r.entry.line, r.entry.color, r.full, Math.round(r.open), Math.round(r.grams), r.worth === null ? '' : r.worth.toFixed(2), r.isLow ? 'yes' : ''])];
    downloadBlob(new Blob([Costs.toCsv(rows)], { type: 'text/csv;charset=utf-8' }), `Layer List rolls ${toLocalInput(new Date()).slice(0, 10)}.csv`);
  },
};
