/* fairs.js: craft fairs. What to pack, what was sold there, what came home,
   and whether the day made money after the booth fee.
   How a fair is stored is explained at normalizeFairs() in library.js.
   Sales belong to a fair through their `fair` id. */
'use strict';

/* ==================== Sums ==================== */

const Fairs = {
  get: id => Library.fairs.find(f => f.id === id),
  today: () => toLocalInput(new Date()).slice(0, 10), // like 2026-12-30
  lastDay: fair => fair.endDate || fair.date,
  isOn: (fair, day = Fairs.today()) => fair.date <= day && day <= Fairs.lastDay(fair),
  newestFirst: () => Library.fairs.toSorted((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name)),

  status(fair) {
    if (fair.closed) return 'Finished';
    if (this.isOn(fair)) return 'Today';
    return fair.date > this.today() ? 'Coming up' : 'To finish';
  },
  dates(fair) {
    const show = day => new Date(day + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
    return show(fair.date) + (fair.endDate ? ' to ' + show(fair.endDate) : '');
  },

  /* All sale lines of a fair, with the product they belong to. */
  lines: fair => Library.products.flatMap(p => p.data.sales.filter(s => s.fair === fair.id).map(s => ({ ...s, product: p }))),

  /* Like Costs.salesTotals, plus: spent = booth fee and other costs of the
     day, net = the profit after those. */
  totals(fair, lines = this.lines(fair)) {
    const t = Costs.salesTotals(lines);
    const spent = fair.boothFee + fair.otherCosts;
    const net = t.profit - spent;
    return { ...t, spent, net, perHour: fair.hours ? net / fair.hours : null };
  },
  /* What fairs cost that began since `start` (a Date, or nothing for ever). */
  spentSince(start) {
    const from = start ? toLocalInput(start).slice(0, 10) : '';
    return Library.fairs.filter(f => f.date >= from && f.date <= this.today()).reduce((sum, f) => sum + f.boothFee + f.otherCosts, 0);
  },

  /* The packing list with everything known about each line.
       left  = brought - sold here +/- what the count afterwards showed
       short = still to be made, because there is not enough in stock */
  rows(fair, productId = null) {
    return fair.pack.filter(row => productId === null || row.product === productId).map(row => {
      const product = Library.get(row.product);
      if (!product) return null; // the product was deleted
      const { data } = product;
      const mine = x => x.fair === fair.id && x.variant === row.variant;
      const sold = data.sales.filter(mine).reduce((sum, s) => sum + s.items, 0);
      const corrected = data.adjustments.filter(mine).reduce((sum, a) => sum + a.items, 0);
      const stock = Costs.stock(data);
      const onHand = (row.variant ? stock.byVariant.find(v => v.id === row.variant)?.onHand ?? 0 : stock.onHand) - Orders.kept(row.product, row.variant || null);
      const left = Math.max(0, row.qty - sold + corrected);
      return { ...row, product, sold, onHand, left, hex: data.variants.find(v => v.id === row.variant)?.hex ?? '',
        name: data.name, colour: variantName(data, row.variant), short: Math.max(0, left - onHand) };
    }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.colour.localeCompare(b.colour));
  },

  /* How many of a product are left on the table, or null when it is not on
     the packing list. Without `variant`: all colours together. */
  left(fair, productId, variant = null) {
    const rows = this.rows(fair, productId);
    if (!rows.length) return null;
    if (variant === null) return rows.reduce((sum, r) => sum + r.left, 0);
    return rows.find(r => r.variant === variant)?.left ?? 0;
  },

  /* Sales on the days of the fair, at its kind of place, that belong to no
     fair: someone forgot to choose the fair on the Sell screen. */
  loose(fair) {
    return Library.products.flatMap(p => p.data.sales).filter(s => !this.get(s.fair) && s.channel === fair.channel && this.isOn(fair, toLocalInput(new Date(s.at)).slice(0, 10)));
  },

  /* The fair before this one that has something to copy from. */
  previous(fair) {
    return this.newestFirst().find(f => f.id !== fair.id && f.date <= fair.date && (f.pack.length || this.lines(f).length));
  },

  /* "$35.00 more profit pays for the day" */
  verdict(t) {
    if (t.net >= -0.004) return t.spent ? 'The costs of the day are paid.' : '';
    return `${formatMoney(-t.net, Library.settings.currency)} more profit pays for the day.`;
  },
};

/* ==================== Screens ==================== */

const amount = n => `<td class="${n < -0.004 ? 'loss' : 'gain'}">${money(n)}</td>`;

Object.assign(Views, {

  fairs() {
    const list = Fairs.newestFirst();
    return `
      <div class="page-head"><h1>Fairs</h1><button class="btn primary big" data-act="newFair">+ New fair</button></div>
      ${!list.length ? `<div class="empty">${this.heart()}<h2>No fairs yet</h2>
        <p>Add a fair to make a packing list, sell from it, and see what you earned after the booth fee.</p></div>` : `
      <section class="panel scroll-x"><table class="data">
        <thead><tr><th>Fair</th><th></th><th>Items sold</th><th>Income</th><th>Booth and other</th><th>Profit</th><th>Per hour</th></tr></thead>
        ${list.map(f => {
          const t = Fairs.totals(f);
          const started = t.items || f.closed;
          const status = Fairs.status(f);
          return `<tr><th><a href="#/fair/${encodeURIComponent(f.id)}">${esc(f.name)}</a><br><small>${esc(Fairs.dates(f))}</small></th>
            <td><span class="tag ${status === 'Today' ? 'now' : ''}">${status}</span></td>
            <td>${t.items || '–'}</td><td>${started ? money(t.income) : '–'}</td><td>${t.spent ? money(t.spent) : '–'}</td>
            ${started ? amount(t.net) : '<td>–</td>'}${started && t.perHour !== null ? amount(t.perHour) : '<td>–</td>'}</tr>`;
        }).join('')}</table></section>`}`;
  },

  fair(fair) {
    const lines = Fairs.lines(fair);
    const t = Fairs.totals(fair, lines);
    const loose = fair.closed ? 0 : new Set(Fairs.loose(fair).map(s => s.sale)).size;
    const tile = (label, value, note = '') => `<div class="tile"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
    const sold = Library.products.map(p => ({ p, t: Costs.salesTotals(lines.filter(l => l.product === p)) })).filter(r => r.t.items).sort((a, b) => b.t.items - a.t.items);
    return `
      <div class="page-head"><h1>${esc(fair.name)}</h1>
        ${fair.closed ? '<button class="btn" data-act="reopenFair">Open again</button>' : '<button class="btn primary big" data-act="sellAtFair">Sell at this fair</button><button class="btn big" data-act="finishFair">Finish fair…</button>'}
        <button class="btn ${fair.closed ? '' : 'big'}" data-act="editFair">Edit</button>
        <button class="btn danger ${fair.closed ? '' : 'big'}" data-act="deleteFair">Delete</button>
      </div>
      <p class="fair-when">${esc([Fairs.dates(fair), fair.channel].filter(Boolean).join(', '))} <span class="tag no-print ${Fairs.status(fair) === 'Today' ? 'now' : ''}">${Fairs.status(fair)}</span></p>
      ${loose ? `<div class="notice no-print">${loose} sale${loose === 1 ? '' : 's'} on ${fair.endDate ? 'these days' : 'this day'} ${loose === 1 ? 'is' : 'are'} not part of a fair.
        <button class="btn small" data-act="linkSales">Add to this fair</button></div>` : ''}
      <div class="tiles">
        ${tile('Income', money(t.income), `${t.items} item${t.items === 1 ? '' : 's'} sold`)}
        ${tile('Booth and other', money(t.spent), `${money(fair.boothFee)} booth, ${money(fair.otherCosts)} other`)}
        ${tile('Profit', `<span class="${t.net < -0.004 ? 'loss' : 'gain'}">${money(t.net)}</span>`,
          [t.perHour !== null && t.items ? `${money(t.perHour)} per hour.` : '', esc(Fairs.verdict(t)), t.unknown ? `Without ${t.unknown} item${t.unknown === 1 ? '' : 's'} of unknown cost.` : ''].filter(Boolean).join(' '))}
      </div>
      <section class="panel" id="packing">${this.packing(fair)}</section>
      ${sold.length ? `<section class="panel scroll-x no-print"><h2>Sold here</h2><table class="data">
        <thead><tr><th>Product</th><th>Items</th><th>Income</th><th>Fees</th><th>Cost to make</th><th>Profit</th></tr></thead>
        ${sold.map(({ p, t: s }) => `<tr><th><a href="#/p/${encodeURIComponent(p.id)}">${esc(p.data.name)}</a></th><td>${s.items}</td><td>${money(s.income)}</td><td>${money(s.fees)}</td>
          ${s.unknown === s.items ? '<td>–</td><td>–</td>' : `<td>${money(s.cost)}</td>${amount(s.profit)}`}</tr>`).join('')}</table></section>` : ''}`;
  },

  packing(fair) {
    const rows = Fairs.rows(fair);
    const started = Fairs.lines(fair).length > 0 || fair.closed;
    return `
      <div class="panel-head"><h2>Packing list</h2>
        <span class="no-print">${fair.closed ? '' : `<button class="btn ${rows.length ? '' : 'primary'}" data-act="choosePack">${rows.length ? 'Change list' : 'Choose what to bring'}</button>`}
          ${rows.length ? '<button class="btn" data-act="printPack">Print</button>' : ''}</span></div>
      ${!rows.length ? '<p class="muted">Nothing on the list.</p>' : `
      <p class="muted" id="packNote">${esc(this.packNote(fair, rows))}</p>
      <table class="rows pack">
        <thead><tr><th>${fair.closed ? '' : 'Packed'}</th><th>Product</th><th>${fair.closed ? 'Brought' : 'Bring'}</th><th class="${started ? '' : 'no-print'}">${started ? 'Sold' : 'In stock'}</th>${started ? `<th>${fair.closed ? 'Came home' : 'Left'}</th>` : ''}</tr></thead>
        ${rows.map(r => `<tr data-product="${esc(r.product.id)}" data-variant="${esc(r.variant)}">
          <td>${fair.closed ? '' : `<input type="checkbox" data-packed aria-label="${esc(r.name)} is packed" ${r.packed ? 'checked' : ''}>`}</td>
          <th>${r.variant ? swatch([r.hex]) : ''}${esc(r.name)}${r.colour ? ` <small>${esc(r.colour)}</small>` : ''} <span data-short>${this.shortNote(r)}</span></th>
          <td>${fair.closed ? r.qty : `<input type="number" min="1" step="1" data-pack-qty aria-label="How many ${esc(r.name)} to bring" value="${r.qty}">`}</td>
          <td class="${started ? '' : 'no-print'}">${started ? r.sold : r.onHand}</td>${started ? `<td>${r.left}</td>` : ''}</tr>`).join('')}
      </table>`}`;
  },

  shortNote: r => (r.short ? `<em class="check">make ${r.short} more</em>` : ''),

  /* "3 of 8 packed. Still to make: 6 items, about 4 h of printing, 180 g." */
  packNote(fair, rows = Fairs.rows(fair)) {
    const items = rows.reduce((sum, r) => sum + r.qty, 0);
    if (fair.closed) return `${items} items brought, ${rows.reduce((sum, r) => sum + r.sold, 0)} of them sold.`;
    const add = value => rows.reduce((sum, r) => sum + r.short * value(r.product.data), 0);
    const short = add(() => 1);
    const minutes = add(d => d.minutesPerItem);
    const missing = Rolls.missingFor(rows.filter(r => r.short).map(r => [r.product.data, r.short]));
    const grams = add(d => Costs.gramsPerItem(d));
    const blanks = Blanks.missingFor(rows.map(r => [r.product.data, r.variant, r.short]));
    const shirts = rows.some(r => r.short && r.product.data.clothing);
    return `${items} items. ${rows.filter(r => r.packed).length} of ${rows.length} packed.` + (short
      ? ` Still to make: ${[`${short} item${short === 1 ? '' : 's'}`, minutes ? `about ${formatMinutes(minutes)} of ${shirts ? 'work' : 'printing'}` : '', grams || !shirts ? `${formatGrams(grams)} of filament` : ''].filter(Boolean).join(', ')}.` : '')
      + (missing.length ? ` Not enough filament on your rolls: ${missing.map(m => `${formatGrams(m.grams)} more ${Rolls.name(m.entry)}`).join(', ')}.` : '')
      + (blanks.length ? ` Not enough blanks: ${Blanks.shortText(blanks)}.` : '');
  },

  /* The bar on the Sell screen while selling at a fair. */
  fairBar() {
    const fair = Fairs.get(sellState.fair);
    if (!fair) return '';
    const t = Fairs.totals(fair);
    return `<div class="notice fair-bar"><span><strong>${esc(fair.name)}</strong> ${money(t.income)} from ${t.items} item${t.items === 1 ? '' : 's'}.
      ${esc(Fairs.verdict(t))}${t.net > 0.004 ? ` ${money(t.net)} profit so far.` : ''}${saleTime(fair).late ? ` Sales you add now get the date of the fair.` : ''}</span>
      <a class="btn small" href="#/fair/${encodeURIComponent(fair.id)}">Open fair</a></div>`;
  },
});

/* ==================== Used by the Sell screen ==================== */

/* Choose where the next sales belong. On the day of a fair that is the fair,
   until the user picks something else. A choice lasts for one day. */
function settleSellPlace() {
  const today = Fairs.today();
  if (sellState.day !== today) Object.assign(sellState, { day: today, fair: null });
  if (sellState.fair && (!Fairs.get(sellState.fair) || Fairs.get(sellState.fair).closed)) sellState.fair = null;
  if (sellState.fair === null) sellState.fair = Library.fairs.find(f => !f.closed && Fairs.isOn(f))?.id ?? '';
  const { channels } = Library.settings;
  const fair = Fairs.get(sellState.fair);
  if (fair) sellState.channel = fair.channel;
  else if (!channels.some(c => c.name === sellState.channel)) sellState.channel = channels[0]?.name ?? '';
}

/* When a sale happened. Writing up a fair afterwards keeps the date right. */
function saleTime(fair) {
  const late = Boolean(fair) && Fairs.lastDay(fair) < Fairs.today();
  return { late, at: (late ? new Date(Fairs.lastDay(fair) + 'T12:00') : new Date()).toISOString() };
}

/* ==================== Boxes and buttons ==================== */

const thisFair = () => Fairs.get(current.id);
function drawFair() {
  const scroll = window.scrollY;
  const fair = current.name === 'fair' && thisFair();
  if (fair) view.innerHTML = Views.fair(fair);
  window.scrollTo(0, scroll);
}

/* Change one fair. `edit` may run twice, see Library.changeFairs(). */
const changeFair = (id, edit) => Library.changeFairs(list => { const fair = list.find(f => f.id === id); if (fair) edit(fair); });

/* Returns true when the box belonged to the packing list. */
function fairInput(target) {
  if (!target.matches('[data-packed], [data-pack-qty]')) return false;
  const row = target.closest('tr');
  const { product, variant } = row.dataset;
  const change = {};
  if (target.matches('[data-packed]')) change.packed = target.checked;
  else {
    change.qty = Math.floor(Number(target.value));
    if (!(change.qty > 0)) return true; // still typing
  }
  const fair = thisFair();
  const saved = changeFair(fair.id, f => { const line = f.pack.find(l => l.product === product && l.variant === variant); if (line) Object.assign(line, change); });
  // Only the texts, so that the box keeps the cursor.
  const rows = Fairs.rows(thisFair());
  $('#packNote').textContent = Views.packNote(thisFair(), rows);
  $('[data-short]', row).innerHTML = Views.shortNote(rows.find(r => r.product.id === product && r.variant === variant));
  attempt(() => saved.catch(error => { drawFair(); throw error; }));
  return true;
}

/* Pop-up for a new or existing fair. Returns its id, or null. */
async function askFair(fair) {
  const f = fair ?? { name: '', date: Fairs.today(), endDate: '', channel: Library.settings.channels[0]?.name ?? '', boothFee: 0, otherCosts: 0, hours: 0 };
  const places = [...new Set([...Library.settings.channels.map(c => c.name), f.channel])].filter(Boolean);
  const { currency } = Library.settings;
  const { value, form: answers } = await ask({
    title: fair ? 'Edit fair' : 'New fair',
    body: `
      <label>Name<input name="name" value="${esc(f.name)}" required autocomplete="off" placeholder="Spring market"></label>
      <div class="two">
        <label>Date<input name="date" type="date" value="${esc(f.date)}" required></label>
        <label>Last day (if longer)<input name="endDate" type="date" value="${esc(f.endDate)}"></label>
        <label>Booth fee (${esc(currency)})<input name="boothFee" type="number" min="0" step="any" value="${f.boothFee || ''}" placeholder="0"></label>
        <label>Other costs (${esc(currency)})<input name="otherCosts" type="number" min="0" step="any" value="${f.otherCosts || ''}" placeholder="Parking, food"></label>
        <label>Your hours (optional)<input name="hours" type="number" min="0" step="any" value="${f.hours || ''}"></label>
        <label>Selling fees as for<select name="channel">${places.map(c => `<option ${c === f.channel ? 'selected' : ''}>${esc(c)}</option>`).join('') || '<option value="">No fees</option>'}</select></label>
      </div>`,
    buttons: [{ label: 'Cancel', value: false }, { label: fair ? 'Save' : 'Add fair', value: true, kind: 'primary' }],
  });
  if (!value) return null;
  const get = name => String(answers.get(name) ?? '').trim();
  const [date, endDate] = [get('date'), get('endDate')].filter(Boolean).sort();
  const changes = { name: get('name') || 'Fair', date, endDate: endDate && endDate !== date ? endDate : '', channel: get('channel'),
    boothFee: toNumber(get('boothFee')) ?? 0, otherCosts: toNumber(get('otherCosts')) ?? 0, hours: toNumber(get('hours')) ?? 0 };
  const id = fair?.id ?? newId();
  await Library.changeFairs(list => {
    const found = list.find(x => x.id === id);
    if (found) Object.assign(found, changes);
    else if (!fair) list.push({ id, ...changes, pack: [], closed: false });
  });
  return id;
}

/* Pop-up with every product and colour, to fill in how many to bring. */
async function askPack(fair) {
  const before = Fairs.previous(fair);
  const soldBefore = before ? Fairs.lines(before) : [];
  const lines = Library.products.filter(p => !p.data.clothing?.oneOff || fair.pack.some(r => r.product === p.id)).toSorted((a, b) => a.data.name.localeCompare(b.data.name, undefined, { numeric: true })).flatMap(p => {
    const stock = Costs.stock(p.data);
    const kinds = p.data.variants.length ? stock.byVariant : [{ id: '', name: '', onHand: stock.onHand }];
    // Something on the list whose colour is gone stays visible.
    const extra = fair.pack.filter(r => r.product === p.id && !kinds.some(k => k.id === r.variant)).map(r => ({ id: r.variant, name: variantName(p.data, r.variant), onHand: 0 }));
    return [...kinds, ...extra].map(k => ({
      product: p.id, variant: k.id, name: p.data.name, colour: k.name, hex: k.hex, onHand: k.onHand - Orders.kept(p.id, k.id || null),
      qty: fair.pack.find(r => r.product === p.id && r.variant === k.id)?.qty ?? 0,
      last: before?.pack.find(r => r.product === p.id && r.variant === k.id)?.qty ?? 0,
      sold: soldBefore.filter(s => s.product === p && s.variant === k.id).reduce((sum, s) => sum + s.items, 0),
    }));
  });
  const answer = ask({
    title: 'What do you bring?',
    body: `
      <div class="pack-fill"><button type="button" class="btn small" data-fill="onHand">All my stock</button>
        ${before?.pack.length ? `<button type="button" class="btn small" data-fill="last">Same as ${esc(before.name)}</button>` : ''}
        <button type="button" class="btn small" data-fill="none">Clear</button></div>
      <label><span class="sr">Search</span><input type="search" id="packSearch" placeholder="Search products"></label>
      <div class="pack-choose"><table class="rows">${lines.map((l, i) => `<tr>
        <th>${l.variant ? swatch([l.hex]) : ''}${esc(l.name)}${l.colour ? `, ${esc(l.colour)}` : ''}<br><small>${l.onHand} in stock${l.sold ? `, sold ${l.sold} at ${esc(before.name)}` : ''}</small></th>
        <td><input type="number" min="0" step="1" name="q${i}" value="${l.qty || ''}" placeholder="0" aria-label="${esc(`${l.name} ${l.colour}`)}"></td></tr>`).join('')}</table></div>`,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Save list', value: true, kind: 'primary' }],
  });
  const dialog = $('#dialog');
  $$('[data-fill]', dialog).forEach(b => b.addEventListener('click', () => lines.forEach((l, i) => {
    $(`[name=q${i}]`, dialog).value = Math.max(0, l[b.dataset.fill] ?? 0) || '';
  })));
  $('#packSearch').addEventListener('input', event => {
    const words = event.target.value.toLowerCase().split(/\s+/).filter(Boolean);
    $$('.pack-choose tr', dialog).forEach((row, i) => { row.hidden = !words.every(w => `${lines[i].name} ${lines[i].colour}`.toLowerCase().includes(w)); });
  });
  $('#packSearch').addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
  const { value, form: answers } = await answer;
  if (!value) return;
  const wanted = lines.map((l, i) => ({ product: l.product, variant: l.variant, qty: Math.floor(Number(answers.get('q' + i))) || 0 })).filter(l => l.qty > 0);
  await changeFair(fair.id, f => {
    // A line that did not change keeps its tick.
    f.pack = wanted.map(l => ({ ...l, packed: f.pack.some(r => r.product === l.product && r.variant === l.variant && r.qty === l.qty && r.packed) }));
  });
}

const fairActions = {
  newFair: async () => { const id = await askFair(null); if (id) location.hash = '#/fair/' + encodeURIComponent(id); },
  editFair: async () => { if (await askFair(thisFair())) drawFair(); },
  deleteFair: async () => {
    const fair = thisFair();
    const { value } = await ask({ title: `Delete "${fair.name}"?`, body: '<p>The packing list and the booth fee are deleted. What you sold there stays under Sales.</p>',
      buttons: [{ label: 'Keep it', value: false }, { label: 'Delete fair', value: true, kind: 'danger' }] });
    if (!value) return;
    await Library.changeFairs(list => list.filter(f => f.id !== fair.id));
    location.hash = '#/fairs';
  },
  sellAtFair: () => { Object.assign(sellState, { fair: thisFair().id, day: Fairs.today() }); location.hash = '#/sell'; },
  choosePack: async () => {
    if (!Library.products.length) throw new Error('Add a product first.');
    await askPack(thisFair());
    drawFair();
  },
  printPack: () => window.print(),
  linkSales: async () => {
    const fair = thisFair();
    await Library.linkSales(Fairs.loose(fair).map(s => s.id), fair.id);
    drawFair();
  },

  /* Count what came home. A difference corrects the stock. The correction
     carries the id of the fair, so counting again only adds what changed. */
  finishFair: async () => {
    const fair = thisFair();
    const rows = Fairs.rows(fair);
    const { value, form: answers } = await ask({
      title: `Finish ${fair.name}`,
      body: rows.length ? `<p>Count what came home. If it is not what the app expects, your stock is corrected.</p>
        <div class="pack-choose"><table class="rows">${rows.map((r, i) => `<tr><th>${r.variant ? swatch([r.hex]) : ''}${esc(r.name)}${r.colour ? `, ${esc(r.colour)}` : ''}<br><small>${r.qty} brought, ${r.sold} sold</small></th>
          <td><input type="number" min="0" step="1" required name="q${i}" value="${r.left}" aria-label="${esc(`${r.name} ${r.colour}`)} came home"></td></tr>`).join('')}</table></div>`
        : '<p>There is no packing list, so there is nothing to count.</p>',
      buttons: [{ label: 'Cancel', value: false }, { label: 'Finish fair', value: true, kind: 'primary' }],
    });
    if (!value) return;
    const wrong = rows.map((r, i) => ({ ...r, difference: Math.floor(Number(answers.get('q' + i))) - r.left })).filter(r => r.difference);
    await Promise.all(wrong.map(r => Library.adjustStock(r.product, r.difference, `Counted after ${fair.name}`, r.variant, fair.id)));
    await changeFair(fair.id, f => { f.closed = true; });
    drawFair();
    toast(wrong.length ? `Finished. Stock corrected for ${wrong.length} line${wrong.length === 1 ? '' : 's'}` : 'Finished');
  },
  reopenFair: async () => { await changeFair(thisFair().id, f => { f.closed = false; }); drawFair(); },
};
