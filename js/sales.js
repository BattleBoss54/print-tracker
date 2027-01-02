/* sales.js: stock, the Sell screen and the Sales screen.
   How a sale is stored is explained at normalizeProduct() in library.js. */
'use strict';

/* What is in the hand-basket right now: { id, product (id), option, variant,
   qty, price }. Kept until it is recorded or cleared. */
let cart = [];
/* fair: id of the fair where the sales are made, '' for none, null to let the
   app choose. all: also show products that are not on its packing list. */
const sellState = { channel: null, fair: null, day: '', all: false, cash: '', search: '' };
const salesState = { period: 'month' };

const PERIODS = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['all', 'All time']];
const REASONS = ['Given away', 'Broken or lost', 'Kept for display'];

const variantName = (data, id) => (id ? data.variants.find(v => v.id === id)?.name ?? (data.clothing ? 'Removed size' : 'Removed colour') : '');
const optionOf = key => PRICE_OPTIONS.find(o => o.key === key) ?? { key, label: 'Other' };
const packSize = (data, option) => data.prices[option]?.qty ?? 1;

/* Ask which colour. '' = this product has none, null = cancelled. */
async function askVariant(product, title) {
  const { variants } = product.data;
  if (!variants.length) return '';
  const stock = new Map(Costs.stock(product.data).byVariant.map(r => [r.id, r.onHand]));
  // At a fair, what counts is what is left on the table.
  const fair = current.name === 'sell' && Fairs.get(sellState.fair);
  const atFair = fair && Fairs.left(fair, product.id) !== null;
  const note = v => (product.data.clothing && current.name !== 'sell' ? blanksLeft(product.data, v.id) : atFair ? `${Fairs.left(fair, product.id, v.id)} left here` : `${stock.get(v.id) ?? 0} in stock`);
  if (product.data.clothing) return askSize(product, title.replace('colour', 'one'), note);
  const { value } = await ask({
    title, body: `<p class="muted">${esc(product.data.name)}</p>`,
    buttons: [{ label: 'Cancel', value: false }, ...variants.map(v => ({ label: `${v.name} (${note(v)})`, value: v.id, kind: 'big' }))],
  });
  return value || null;
}

const blanksLeft = (data, variant) => {
  const blank = Blanks.of(data, variant);
  const left = blank ? Blanks.left(blank.id, blank.size) : null;
  return left === null ? '' : `${left} blank${left === 1 ? '' : 's'}`;
};

const variantSelect = product => (product.data.variants.length ? `<label>${product.data.clothing ? 'Shirt and size' : 'Colour'}<select name="variant">
  ${product.data.variants.map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('')}<option value="">Not set</option></select></label>` : '');

/* ==================== Screens ==================== */

Object.assign(Views, {

  /* On the product page: what is on hand, per colour. */
  stockPanel(product, s) {
    const { stock, sales } = s;
    const corrections = product.data.adjustments;
    return `
      <div class="panel-head stock-head"><h2>Stock</h2>
        <span><button class="btn small" data-act="adjustStock">Correct stock…</button></span></div>
      ${product.data.clothing && product.data.variants.length ? this.sizeTable(product, stock) : ''}
      <table class="rows costs">
        ${stock.byVariant.filter(v => !product.data.clothing || !v.id).map(v => `<tr><th>${v.id ? swatch([v.hex]) : swatch([])}${esc(v.name)} <small>${v.made} made, ${v.sold} sold</small></th>
          <td class="${v.onHand < 0 ? 'loss' : ''}">${v.onHand}</td></tr>`).join('')}
        <tr class="sum"><th>In stock <small>${stock.made} made, ${stock.sold} sold${stock.other ? `, ${stock.other > 0 ? '+' : '−'}${Math.abs(stock.other)} corrected` : ''}</small></th>
          <td class="${stock.onHand < 0 ? 'loss' : ''}">${stock.onHand}</td></tr>
        ${sales.items ? `<tr><th>Income from sales <small>after ${money(sales.fees)} in fees</small></th><td>${money(sales.income - sales.fees)}</td></tr>
        <tr class="${sales.profit < 0 ? 'loss' : 'gain'}"><th>Profit from sales${sales.unknown ? ` <small>without ${sales.unknown} of unknown cost</small>` : ''}</th><td>${money(sales.profit)}</td></tr>` : ''}
      </table>
      ${this.enoughText(product.data)}
      ${stock.onHand < 0 ? '<p class="hint loss">More sold than made. Log the missing ones with + or correct the stock.</p>' : ''}
      ${corrections.length ? `<details class="corrections"><summary>${corrections.length} correction${corrections.length === 1 ? '' : 's'}</summary>
        <table class="rows">${corrections.toReversed().map(a => `<tr><th>${esc(formatDateTime(a.at))}<br><small>${esc([a.reason, variantName(product.data, a.variant)].filter(Boolean).join(', '))}</small></th>
          <td>${a.items > 0 ? '+' : '−'}${Math.abs(a.items)}</td><td><button class="btn small" data-act="removeAdjustment" data-entry="${esc(a.id)}">Remove</button></td></tr>`).join('')}</table></details>` : ''}`;
  },

  /* ---------- Sell ---------- */

  sell() {
    const { channels } = Library.settings;
    settleSellPlace();
    const fairs = Fairs.newestFirst().filter(f => !f.closed);
    const places = channels.map(c => `<option value="${esc(c.name)}" ${!sellState.fair && c.name === sellState.channel ? 'selected' : ''}>${esc(c.name)}</option>`).join('') || '<option value="">Not set</option>';
    return `
      <div class="page-head"><h1>Sell</h1>
        <label class="inline">Where<select id="sellChannel">${fairs.length ? `<optgroup label="Fairs">${fairs.map(f => `<option value="fair:${esc(f.id)}" ${f.id === sellState.fair ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</optgroup><optgroup label="Not at a fair">${places}</optgroup>` : places}</select></label>
        <label class="inline"><span class="sr">Search</span><input type="search" id="sellSearch" value="${esc(sellState.search)}" placeholder="Search products"></label>
      </div>
      <div id="fairBar">${this.fairBar()}</div>
      <div class="sell">
        <div id="sellGrid" class="sell-grid">${this.sellGrid()}</div>
        <section class="panel cart" id="cart" aria-live="polite">${this.cart()}</section>
      </div>`;
  },

  sellGrid() {
    if (!Library.products.some(p => !p.data.clothing?.oneOff)) return '<div class="empty"><h2>Nothing to sell yet</h2><p>Add a product first.</p></div>';
    const words = sellState.search.toLowerCase().split(/\s+/).filter(Boolean);
    const fair = Fairs.get(sellState.fair);
    const products = Library.products.filter(p => !p.data.clothing?.oneOff);
    const left = new Map(products.map(p => [p, fair ? Fairs.left(fair, p.id) : null]));
    // At a fair only the packing list is shown. Searching looks everywhere.
    const hidden = fair && !sellState.all && !words.length ? [...left.values()].filter(n => n === null).length : 0;
    const short = hidden && hidden < left.size;
    return (products
      .filter(p => !short || left.get(p) !== null)
      .filter(p => words.every(w => [p.data.name, ...p.data.variants.map(v => v.name)].join(' ').toLowerCase().includes(w)))
      .sort((a, b) => a.data.name.localeCompare(b.data.name, undefined, { numeric: true }))
      .map(p => {
        const priced = PRICE_OPTIONS.filter(o => p.data.prices[o.key].price !== null);
        const kept = Orders.kept(p.id);
        const onHand = Costs.stock(p.data).onHand - kept;
        return `<article class="sell-card" data-id="${esc(p.id)}">
          ${this.thumb(p)}
          <h2>${esc(p.data.name)}</h2>
          ${left.get(p) === null ? `<p class="muted ${onHand < 1 ? 'loss' : ''}">${onHand} in stock${kept ? `, ${kept} kept for orders` : ''}</p>` : `<p class="muted ${left.get(p) < 1 ? 'loss' : ''}"><strong>${left.get(p)}</strong> left here</p>`}
          <div class="sell-buttons">
            ${priced.map(o => `<button class="btn primary big" data-act="sellAdd" data-option="${o.key}">
              <span>${esc(this.priceLabel({ ...o, qty: p.data.prices[o.key].qty }))}</span><strong>${money(p.data.prices[o.key].price)}</strong></button>`).join('')
              || '<button class="btn big" data-act="sellAdd" data-option="retail"><span>Add, no price set</span></button>'}
          </div></article>`;
      }).join('') || '<div class="empty"><h2>Nothing matches</h2></div>')
      + (short ? `<button class="btn big show-rest" data-act="showRest">Show ${hidden} product${hidden === 1 ? '' : 's'} not on the packing list</button>` : '');
  },

  cart() {
    if (!cart.length) return '<h2>This sale</h2><p class="muted">Press a price to add something.</p>';
    const t = cartTotals();
    return `
      <h2>This sale</h2>
      <ul class="cart-lines">${t.lines.map(l => `
        <li data-line="${esc(l.id)}">
          <div><strong>${esc(l.name)}</strong><br><small>${esc([variantName(l.data, l.variant), this.priceLabel({ ...optionOf(l.option), qty: packSize(l.data, l.option) })].filter(Boolean).join(', '))}
            ${l.short ? ` <em class="check">only ${Math.max(0, l.onHand)} ${l.atFair ? 'left here' : 'in stock'}</em>` : ''}</small></div>
          <div class="cart-numbers">
            <button class="btn small" data-act="cartLess" aria-label="One less">−</button><b>${l.qty}</b><button class="btn small" data-act="cartMore" aria-label="One more">+</button>
            <label><span class="sr">Price each</span><input type="number" min="0" step="any" data-cart-price value="${l.price}"></label>
          </div>
        </li>`).join('')}</ul>
      <div class="cart-total"><span>Total</span><strong id="cartTotal">${money(t.income)}</strong></div>
      <p class="muted" id="cartNote">${this.cartNote(t)}</p>
      <div class="cash"><label>Cash received<input type="number" min="0" step="any" data-cash value="${esc(sellState.cash)}" autocomplete="off"></label><strong id="cashBack">${this.cashBack(t.income)}</strong></div>
      ${Library.settings.card.on && t.income ? '<button class="btn primary pay-btn" data-act="paidByCard">Paid by card</button>' : ''}
      ${Library.settings.paypal.name && t.income ? '<button class="btn primary pay-btn" data-act="showPayPal">Show PayPal code</button>' : ''}
      <button class="btn sale-done" data-act="recordSale">Record sale</button>
      <button class="btn" data-act="clearCart">Clear</button>`;
  },

  cartNote: t => [t.fee ? `${money(t.fee)} fees` : '', t.unknown ? 'profit not known: a filament price is missing' : `${money(t.profit)} profit`].filter(Boolean).join(', '),

  /* The change to give, for the amount typed under the total. */
  cashBack(total) {
    const given = toNumber(sellState.cash);
    if (given === null) return '';
    const back = cents(given - total);
    return back < 0 ? `<span class="loss">${money(-back)} short</span>` : `${money(back)} change`;
  },

  /* ---------- Sales ---------- */

  sales() {
    const all = Library.products.flatMap(p => p.data.sales.map(s => ({ ...s, product: p })));
    const start = Costs.starts()[salesState.period];
    const lines = all.filter(s => !start || new Date(s.at) >= start);
    const t = Costs.salesTotals(lines);
    const spent = Fairs.spentSince(start);
    const tile = (label, value, note = '') => `<div class="tile"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
    const group = key => {
      const groups = new Map();
      for (const l of lines) (groups.get(key(l)) ?? groups.set(key(l), []).get(key(l))).push(l);
      return [...groups].map(([k, ls]) => ({ k, ls, t: Costs.salesTotals(ls) }));
    };
    const table = (title, first, rows) => `<section class="panel scroll-x"><h2>${title}</h2><table class="data">
      <thead><tr><th>${first}</th><th>Items</th><th>Income</th><th>Fees</th><th>Cost</th><th>Profit</th></tr></thead>
      ${rows.map(r => `<tr><th>${r.label}</th><td>${r.t.items}</td><td>${money(r.t.income)}</td><td>${money(r.t.fees)}</td>${r.t.unknown === r.t.items ? '<td>–</td><td>–</td>' : `<td>${money(r.t.cost)}</td>
        <td class="${r.t.profit < 0 ? 'loss' : 'gain'}">${money(r.t.profit)}</td>`}</tr>`).join('')}</table></section>`;
    const SHOWN = 200;
    const sales = group(l => l.sale).sort((a, b) => b.ls[0].at.localeCompare(a.ls[0].at));
    return `
      <div class="page-head"><h1>Sales</h1>
        <div class="periods" role="group" aria-label="Period">${PERIODS.map(([key, label]) => `<button class="btn ${key === salesState.period ? 'on' : ''}" data-act="period" data-period="${key}" aria-pressed="${key === salesState.period}">${label}</button>`).join('')}</div>
        <button class="btn" data-act="salesCsv">Export CSV</button>
        <a class="btn primary" href="#/sell">New sale</a>
      </div>
      ${!lines.length ? `<div class="empty"><h2>No sales ${all.length ? 'in this period' : 'yet'}</h2><p>${all.length ? 'Pick a longer period.' : 'Go to Sell, press the prices of what you sold, then Record sale.'}</p></div>` : `
      <div class="tiles">
        ${tile('Income', money(t.income), `${t.items.toLocaleString()} item${t.items === 1 ? '' : 's'} in ${sales.length} sale${sales.length === 1 ? '' : 's'}`)}
        ${tile('Fees and item cost', money(t.fees + t.cost), `${money(t.fees)} fees, ${money(t.cost)} to make`)}
        ${tile('Profit', money(t.profit - spent), [spent ? `after ${money(spent)} for fairs` : '', t.unknown ? `without ${t.unknown} item${t.unknown === 1 ? '' : 's'} of unknown cost` : ''].filter(Boolean).join(', '))}
      </div>
      ${table('Best sellers', 'Product', group(l => l.product.id).sort((a, b) => b.t.items - a.t.items)
        .map(g => ({ t: g.t, label: `<a href="#/p/${encodeURIComponent(g.k)}">${esc(g.ls[0].product.data.name)}</a>` })))}
      ${table('By place', 'Where', group(l => l.channel || 'Not set').sort((a, b) => b.t.income - a.t.income).map(g => ({ t: g.t, label: esc(g.k) })))}
      ${lines.some(l => l.payment) ? table('By payment', 'Paid with', group(l => l.payment || 'Cash or other').sort((a, b) => b.t.income - a.t.income).map(g => ({ t: g.t, label: esc(g.k) }))) : ''}
      <section class="panel"><h2>All sales</h2>
        <table class="rows sale-list">${sales.slice(0, SHOWN).map(g => `<tr>
          <th>${esc(formatDateTime(g.ls[0].at))}<br><small>${esc([Fairs.get(g.ls[0].fair)?.name ?? g.ls[0].channel, g.ls[0].payment].filter(Boolean).join(', '))}</small></th>
          <td>${g.ls.map(l => esc(`${l.qty} × ${l.product.data.name}${l.variant ? ` (${variantName(l.product.data, l.variant)})` : ''}${optionOf(l.option).pack ? `, ${optionOf(l.option).label.toLowerCase()}` : ''}`)).join('<br>')}</td>
          <td><strong>${money(g.t.income)}</strong><br><small>${g.t.unknown ? '' : money(g.t.profit) + ' profit'}</small></td>
          <td><button class="btn small" data-act="removeSale" data-sale="${esc(g.k)}" aria-label="Undo this sale">Undo</button></td></tr>`).join('')}</table>
        ${sales.length > SHOWN ? `<p class="muted">Showing the newest ${SHOWN}. Export CSV has them all.</p>` : ''}
      </section>`}`;
  },
});

/* ==================== Sums for the sale in hand ==================== */

/* Gives every line its part of the fee, by how much it brings in. */
function spreadFee(lines, income, fee) {
  let left = fee; // the last line takes what is left, so that the cents add up
  for (const l of lines) {
    l.fee = income ? cents(l === lines.at(-1) ? left : (fee * l.qty * l.price) / income) : 0;
    left -= l.fee;
  }
}

/* Adds names, stock, fees and cost to the lines of the cart. `payment`:
   { label, percent, fixed } when it is paid by card or PayPal, for its fee. The
   fee per sale is spread over the lines by how much each one brings in. */
function cartTotals(payment = null) {
  const channel = Library.settings.channels.find(c => c.name === sellState.channel) ?? { percent: 0, fixed: 0 };
  const lines = cart.map(l => ({ ...l, data: Library.get(l.product)?.data })).filter(l => l.data);
  const income = lines.reduce((sum, l) => sum + l.qty * l.price, 0);
  const fee = income ? cents((income * (channel.percent + (payment?.percent ?? 0))) / 100 + channel.fixed + (payment?.fixed ?? 0)) : 0;
  spreadFee(lines, income, fee);
  let cost = 0;
  let unknown = false;
  for (const l of lines) {
    l.name = l.data.name;
    l.items = l.qty * packSize(l.data, l.option);
    const { perItem } = Costs.perItem(l.data, Library.settings, l.variant || undefined);
    l.cost = perItem === null ? null : perItem * l.items;
    if (l.cost === null) unknown = true; else cost += l.cost;
    // Everything of this product and colour in the cart counts together.
    const wanted = lines.filter(o => o.product === l.product && o.variant === l.variant).reduce((sum, o) => sum + o.qty * packSize(o.data, o.option), 0);
    const stock = Costs.stock(l.data);
    const fair = Fairs.get(sellState.fair);
    const left = fair ? Fairs.left(fair, l.product, l.data.variants.length ? l.variant : null) : null;
    l.atFair = left !== null;
    l.onHand = l.atFair ? left : l.variant ? (stock.byVariant.find(v => v.id === l.variant)?.onHand ?? 0) - Orders.kept(l.product, l.variant) : stock.onHand - Orders.kept(l.product);
    l.short = wanted > l.onHand;
  }
  return { lines, income, fee, cost, unknown, profit: income - fee - cost };
}

function drawCart() {
  if (!cart.length) sellState.cash = '';
  if (current.name === 'sell') $('#cart').innerHTML = Views.cart();
}
function drawSell() {
  if (current.name !== 'sell') return;
  $('#fairBar').innerHTML = Views.fairBar();
  $('#sellGrid').innerHTML = Views.sellGrid();
  drawCart();
}

/* Boxes on these screens. Returns true when it was one of them. */
function salesInput(target) {
  if (target.id === 'sellChannel') {
    const isFair = target.value.startsWith('fair:');
    sellState.fair = isFair ? target.value.slice(5) : '';
    sellState.channel = isFair ? Fairs.get(sellState.fair).channel : target.value;
    drawSell();
    return true;
  }
  if (target.matches('[data-cash]')) { sellState.cash = target.value; $('#cashBack').innerHTML = Views.cashBack(cartTotals().income); return true; }
  if (target.id === 'sellSearch') { sellState.search = target.value; $('#sellGrid').innerHTML = Views.sellGrid(); return true; }
  if (target.matches('[data-cart-price]')) {
    const line = cart.find(l => l.id === target.closest('[data-line]').dataset.line);
    line.price = cents(toNumber(target.value) ?? 0);
    const t = cartTotals(); // only the totals, so that the box keeps the cursor
    $('#cartTotal').textContent = formatMoney(t.income, Library.settings.currency);
    $('#cartNote').innerHTML = Views.cartNote(t);
    $('#cashBack').innerHTML = Views.cashBack(t.income);
    return true;
  }
  return false;
}

/* Save the sale in hand. `payment`: see cartTotals(), null for cash. */
async function recordSale(payment = null) {
  const t = cartTotals(payment);
  const sale = newId();
  const fair = Fairs.get(sellState.fair);
  const { at } = saleTime(fair);
  let failed = null;
  for (const p of Library.products) {
    const mine = t.lines.filter(l => l.product === p.id);
    if (!mine.length) continue;
    try {
      await Library.addSaleLines(p, mine.map(l => ({
        id: l.id, sale, at, option: l.option, variant: l.variant, qty: l.qty, items: l.items, price: l.price, fee: l.fee, cost: l.cost, channel: sellState.channel ?? '', payment: payment?.label ?? '', fair: fair?.id ?? '',
      })));
      cart = cart.filter(l => l.product !== p.id); // what is saved leaves the cart
    } catch (error) { failed = error; }
  }
  drawSell();
  if (failed) throw new Error('Not everything was saved. What is left in the sale was not recorded. ' + failed.message);
  toast(`Sold for ${formatMoney(t.income, Library.settings.currency)}${payment ? `, ${payment.label}` : ''}`);
}

/* ==================== Paying with a code ==================== */

const payPalLink = ({ name, code }, amount = null) => `https://paypal.me/${name}` + (amount === null ? '' : `/${amount.toFixed(2)}${code}`);

/* The black squares of a QR code: { size, dark(row, column) }. */
function qrCells(text) {
  const qr = qrcode(0, 'M'); // 0 = as small as possible, M = still works with some damage
  qr.addData(text);
  qr.make();
  return { size: qr.getModuleCount(), dark: (row, column) => qr.isDark(row, column) };
}

const QR_MARGIN = 4; // the white edge that scanners need

function qrSvg(text) {
  const { size, dark } = qrCells(text);
  let path = '';
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (dark(r, c)) path += `M${c + QR_MARGIN} ${r + QR_MARGIN}h1v1h-1z`;
  const all = size + QR_MARGIN * 2;
  return `<svg viewBox="0 0 ${all} ${all}" role="img" aria-label="QR code" shape-rendering="crispEdges"><rect width="${all}" height="${all}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/* A sign for the table, without an amount. Returns a PNG that prints sharply
   at up to 15 x 20 cm. */
async function payPalSign(paypal) {
  await document.fonts.load('600 100px Fredoka');
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [1800, 2400];
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, 1800, 2400);
  pen.fillStyle = '#4a342b';
  pen.textAlign = 'center';
  const write = (text, size, y, weight = 600) => {
    do pen.font = `${weight} ${size}px Fredoka, sans-serif`; while (pen.measureText(text).width > 1600 && (size -= 6) > 30);
    pen.fillText(text, 900, y);
  };
  write('Scan to pay', 210, 330);
  write('with PayPal', 120, 500, 400);
  const { size, dark } = qrCells(payPalLink(paypal));
  const cell = Math.floor(1360 / (size + QR_MARGIN * 2));
  const left = Math.round((1800 - cell * size) / 2);
  pen.fillStyle = '#000';
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (dark(r, c)) pen.fillRect(left + c * cell, 680 + r * cell, cell, cell);
  pen.fillStyle = '#4a342b';
  write('paypal.me/' + paypal.name, 110, 2180);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('The sign could not be made.'))), 'image/png'));
}

/* Show the code for an amount. True when the seller says that it is paid. */
async function askPayPal(paypal, amount) {
  const { value } = await ask({
    title: `Scan to pay ${formatMoney(amount, Library.settings.currency)}`,
    body: `<div class="qr">${qrSvg(payPalLink(paypal, amount))}</div>
      <p class="qr-name">PayPal: <strong>${esc(paypal.name)}</strong></p>
      <p class="muted">Check in your PayPal app that the money has arrived. This program cannot see it.</p>`,
    buttons: [{ label: 'Back', value: false }, { label: 'Paid, record sale', value: true, kind: 'primary big' }],
  });
  return Boolean(value);
}

/* ==================== Buttons ==================== */

const cartLine = button => cart.find(l => l.id === button.closest('[data-line]').dataset.line);

const salesActions = {
  sellAdd: async (product, button) => {
    const { option } = button.dataset;
    const variant = await askVariant(product, 'Which colour did you sell?');
    if (variant === null) return;
    const same = cart.find(l => l.product === product.id && l.option === option && l.variant === variant);
    if (same) same.qty++;
    else cart.push({ id: newId(), product: product.id, option, variant, qty: 1, price: (product.data.prices[option].price ?? 0) + Clothes.extra(product.data, variant) });
    drawCart();
  },
  cartMore: (product, button) => { cartLine(button).qty++; drawCart(); },
  cartLess: (product, button) => {
    const line = cartLine(button);
    if (--line.qty < 1) cart = cart.filter(l => l !== line);
    drawCart();
  },
  clearCart: () => { cart = []; drawCart(); },
  showRest: () => { sellState.all = true; drawSell(); },

  recordSale: async (product, button) => {
    button.disabled = true; // a double click must not sell twice
    await recordSale();
  },
  /* The card reader is a separate device, so the seller says that it is paid.
     Asks for credit or debit only when those have different fees. */
  paidByCard: async (product, button) => {
    const { card } = Library.settings;
    const credit = { label: 'Credit card', percent: card.percent, fixed: card.fixed };
    if (!card.debitPercent && !card.debitFixed) {
      button.disabled = true; // a double click must not sell twice
      return recordSale({ ...credit, label: 'Card' });
    }
    const { value } = await ask({
      title: 'Which card was it?',
      body: `<p class="pay-amount">${esc(formatMoney(cartTotals().income, Library.settings.currency))}</p>
        <p class="muted">Check that your card reader says it is approved. This program cannot see it.</p>`,
      buttons: [{ label: 'Back', value: false }, { label: 'Debit card', value: { label: 'Debit card', percent: card.debitPercent, fixed: card.debitFixed }, kind: 'primary big' }, { label: 'Credit card', value: credit, kind: 'primary big' }],
    });
    if (value) await recordSale(value);
  },
  showPayPal: async () => {
    const paypal = { ...Library.settings.paypal, label: 'PayPal' };
    if (await askPayPal(paypal, cartTotals(paypal).income)) await recordSale(paypal);
  },
  paypalSign: async () => {
    const saved = Library.settings.paypal;
    downloadBlob(await payPalSign(saved), `Pay ${saved.name} with PayPal.png`);
  },

  period: (product, button) => { salesState.period = button.dataset.period; view.innerHTML = Views.sales(); },
  removeSale: async (product, button) => {
    const { value } = await ask({ title: 'Undo this sale?', body: '<p>It is removed from your sales, and the items go back into stock.</p>',
      buttons: [{ label: 'Keep it', value: false }, { label: 'Undo sale', value: true, kind: 'danger' }] });
    if (!value) return;
    await Library.removeSale(button.dataset.sale);
    const order = await Orders.saleUndone(button.dataset.sale);
    if (order) { drawOrderCount(); toast(`The order of ${order.customer} is open again`); }
    if (current.name === 'sales') view.innerHTML = Views.sales();
  },
  salesCsv: () => {
    const start = Costs.starts()[salesState.period];
    const money2 = n => (n === null ? '' : n.toFixed(2));
    const rows = [['Date', 'Where', 'Fair', 'Paid with', 'Product', 'Colour', 'Sold as', 'Quantity', 'Items', 'Price each', 'Income', 'Fees', 'Cost to make', 'Profit', 'Sale number']];
    const lines = Library.products.flatMap(p => p.data.sales.map(s => ({ ...s, data: p.data }))).filter(s => !start || new Date(s.at) >= start).sort((a, b) => a.at.localeCompare(b.at));
    for (const s of lines) {
      const income = s.qty * s.price;
      rows.push([toLocalInput(new Date(s.at)).replace('T', ' '), s.channel, Fairs.get(s.fair)?.name ?? '', s.payment, s.data.name, variantName(s.data, s.variant), optionOf(s.option).label, s.qty, s.items,
        money2(s.price), money2(income), money2(s.fee), money2(s.cost), money2(s.cost === null ? null : income - s.fee - s.cost), s.sale.slice(0, 8)]);
    }
    downloadBlob(new Blob([Costs.toCsv(rows)], { type: 'text/csv;charset=utf-8' }), `Layer List sales ${toLocalInput(new Date()).slice(0, 10)}.csv`);
  },

  adjustStock: async product => {
    const { value, form: answers } = await ask({
      title: 'Correct stock',
      body: `${variantSelect(product)}
        <label>What happened?<select name="reason">${REASONS.map(r => `<option>${r}</option>`).join('')}<option value="count">I counted what I have</option></select></label>
        <label>How many items?<input type="number" name="qty" min="0" step="1" value="1" required></label>
        <p class="hint">For a count, fill in how many are really there. The app works out the difference.</p>`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: true, kind: 'primary' }],
    });
    if (!value) return;
    const variant = answers.get('variant') ?? '';
    const qty = Math.floor(Number(answers.get('qty')));
    if (!(qty >= 0)) throw new Error('Fill in a number.');
    const counted = answers.get('reason') === 'count';
    const stock = Costs.stock(product.data);
    const now = product.data.variants.length ? stock.byVariant.find(v => v.id === variant)?.onHand ?? 0 : stock.onHand;
    const change = counted ? qty - now : -qty;
    if (!change) { toast(counted ? 'That is what the app already has' : 'Nothing to change'); return; }
    await Library.adjustStock(product, change, counted ? 'Counted' : answers.get('reason'), variant);
  },
  removeAdjustment: (product, button) => Library.removeAdjustment(product, button.dataset.entry),
};
