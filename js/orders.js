/* orders.js: things people ask you to make. For clothing and for 3D prints.

   Library/orders.json keeps one entry per order, see normalizeOrders().
   An order goes: to make -> ready (everything is made, kept apart) -> done
   (handed over and paid, which records a normal sale). What is kept for a
   ready order is still in stock, but no longer free to sell. */
'use strict';

const ORDER_STATUS = { open: 'To make', ready: 'Ready', done: 'Done' };

const Orders = {
  get: id => Library.orders.find(o => o.id === id),
  total: o => o.lines.reduce((sum, l) => sum + l.qty * l.price, 0),
  toPay: o => cents(Math.max(0, Orders.total(o) - o.deposit)),
  items: o => o.lines.reduce((sum, l) => sum + l.qty, 0),
  isLate: o => o.status !== 'done' && Boolean(o.due) && o.due < Fairs.today(),
  due: o => (o.due ? new Date(o.due + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: o.due.slice(0, 4) === Fairs.today().slice(0, 4) ? undefined : 'numeric' }) : ''),
  active: () => Library.orders.filter(o => o.status !== 'done').sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || a.created.localeCompare(b.created)),

  /* How many of a product are kept for orders that are ready. Without
     `variant`: every colour and size together. */
  kept: (productId, variant = null, except = '') => Library.orders.filter(o => o.status === 'ready' && o.id !== except)
    .flatMap(o => o.lines).reduce((sum, l) => sum + (l.product === productId && (variant === null || l.variant === variant) ? l.qty : 0), 0),

  /* The lines with everything known about them. make = not in stock yet. Two
     lines for the same thing share the stock there is. */
  rows(order) {
    const free = new Map();
    return order.lines.map(line => {
      const product = Library.get(line.product);
      const key = line.product + '|' + line.variant;
      if (product && !free.has(key)) {
        const stock = Costs.stock(product.data);
        const onHand = product.data.variants.length ? stock.byVariant.find(v => v.id === line.variant)?.onHand ?? 0 : stock.onHand;
        free.set(key, Math.max(0, onHand - Orders.kept(line.product, line.variant, order.id)));
      }
      const fromStock = Math.min(line.qty, free.get(key) ?? 0);
      if (product) free.set(key, free.get(key) - fromStock);
      const v = product?.data.variants.find(x => x.id === line.variant);
      return { ...line, product, fromStock, make: product ? line.qty - fromStock : 0, name: product?.data.name ?? line.name, kind: product ? variantName(product.data, line.variant) : '', hex: v?.hex ?? '' };
    });
  },

  /* [product data, variant, items] still to make for all open orders. Stock
     is shared out in the order of the due dates. */
  toMake() {
    const free = new Map();
    return this.active().filter(o => o.status === 'open').flatMap(o => o.lines).map(line => {
      const product = Library.get(line.product);
      if (!product) return null;
      const key = line.product + '|' + line.variant;
      if (!free.has(key)) {
        const stock = Costs.stock(product.data);
        free.set(key, Math.max(0, (product.data.variants.length ? stock.byVariant.find(v => v.id === line.variant)?.onHand ?? 0 : stock.onHand) - this.kept(line.product, line.variant)));
      }
      const used = Math.min(line.qty, free.get(key));
      free.set(key, free.get(key) - used);
      return [product.data, line.variant, line.qty - used];
    }).filter(x => x && x[2] > 0);
  },

  /* `edit` may run twice, see Library.changeFairs(). */
  change: (id, edit) => Library.changeOrders(list => { const order = list.find(o => o.id === id); if (order) edit(order); }),

  /* Record the sale of an order. `payment`: see cartTotals(), for what is paid
     now. The fee of the place counts for the whole order. */
  async finish(order, payment) {
    const rows = this.rows(order);
    if (rows.some(r => !r.product)) throw new Error('A product of this order was deleted. Take it off the order first.');
    const income = this.total(order);
    const channel = Library.settings.channels.find(c => c.name === order.channel) ?? { percent: 0, fixed: 0 };
    const now = this.toPay(order);
    const fee = (income ? cents((income * channel.percent) / 100 + channel.fixed) : 0) + (now && payment ? cents((now * payment.percent) / 100 + payment.fixed) : 0);
    const label = [order.deposit ? 'Deposit' : '', now ? payment?.label ?? (order.deposit ? 'cash or other' : '') : ''].filter(Boolean).join(' + ');
    const sale = newId();
    const at = new Date().toISOString();
    const lines = rows.map(r => {
      const { perItem } = Costs.perItem(r.product.data, Library.settings, r.variant || undefined);
      return { owner: r.product, id: newId(), sale, at, option: 'retail', variant: r.variant, qty: r.qty, items: r.qty, price: r.price, cost: perItem === null ? null : perItem * r.qty, channel: order.channel, payment: label, fair: '' };
    });
    spreadFee(lines, income, cents(fee));
    // First the order: if it cannot be saved, nothing is sold twice.
    await this.change(order.id, o => { Object.assign(o, { status: 'done', sale, doneAt: at }); });
    for (const product of new Set(lines.map(l => l.owner))) await Library.addSaleLines(product, lines.filter(l => l.owner === product).map(({ owner, ...line }) => line));
  },

  /* The sale of an order was undone: it waits for its customer again. */
  async saleUndone(sale) {
    const order = Library.orders.find(o => o.sale === sale);
    if (order) await this.change(order.id, o => { Object.assign(o, { status: 'ready', sale: '', doneAt: '' }); });
    return order;
  },
};

/* orders.json -> data of the right shape. due: '2027-02-14' or ''; text: what
   is special about a line, like a name on the back; channel: whose fees count. */
function normalizeOrders(raw) {
  const list = Array.isArray(raw) ? raw : raw?.orders;
  if (!Array.isArray(list)) throw new Error('not a list of orders');
  const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  const day = value => (/^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : '');
  const time = value => (Number.isNaN(Date.parse(value)) ? '' : new Date(value).toISOString());
  return list.filter(o => o && typeof o === 'object').map(o => ({
    id: text(o.id) || newId(), customer: text(o.customer).trim() || 'Customer', contact: text(o.contact).trim(), due: day(o.due), note: text(o.note), channel: text(o.channel),
    deposit: toNumber(o.deposit) ?? 0, status: Object.hasOwn(ORDER_STATUS, o.status) ? o.status : 'open', sale: text(o.sale), created: time(o.created) || new Date().toISOString(), doneAt: time(o.doneAt),
    lines: (Array.isArray(o.lines) ? o.lines : []).filter(l => l && Math.floor(l.qty) > 0).map(l => ({ id: text(l.id) || newId(), product: text(l.product), variant: text(l.variant), name: text(l.name), qty: Math.floor(l.qty), price: toNumber(l.price) ?? 0, text: text(l.text) })),
  }));
}

/* ==================== Screens ==================== */

const orderState = { done: false };

Object.assign(Views, {

  orders() {
    const open = Orders.active();
    const done = Library.orders.filter(o => o.status === 'done').sort((a, b) => b.doneAt.localeCompare(a.doneAt));
    const list = orderState.done ? done : open;
    const what = o => { const rows = Orders.rows(o); return rows.slice(0, 3).map(r => `${r.qty} × ${esc(r.name)}${r.kind ? ` <small>${esc(r.kind)}</small>` : ''}`).join('<br>') + (rows.length > 3 ? `<br><small>and ${rows.length - 3} more</small>` : ''); };
    return `
      <div class="page-head"><h1>Orders</h1>
        ${Library.orders.length ? `<div class="periods" role="group" aria-label="Show">${[[false, `To do (${open.length})`], [true, `Done (${done.length})`]].map(([value, label]) => `<button class="btn ${value === orderState.done ? 'on' : ''}" data-act="showOrders" data-done="${value}" aria-pressed="${value === orderState.done}">${label}</button>`).join('')}</div>` : ''}
        <button class="btn primary big" data-act="newOrder">+ New order</button></div>
      ${this.toBuyNotice()}
      ${!Library.orders.length ? `<div class="empty">${this.heart()}<h2>Did someone ask you to make something?</h2>
        <p>Write down who it is for, what they want, and when it has to be ready. You see what to make and which blanks to buy, and the sale is recorded when you hand it over.</p></div>`
        : !list.length ? `<div class="empty"><h2>${orderState.done ? 'Nothing handed over yet' : 'All orders are done'}</h2></div>` : `
      <section class="panel scroll-x"><table class="data order-list"><thead><tr><th>Customer</th><th>What</th><th>${orderState.done ? 'Handed over' : 'Needed by'}</th><th></th><th>Total</th>${orderState.done ? '' : '<th>To pay</th>'}</tr></thead>
        ${list.map(o => `<tr><th><a href="#/order/${encodeURIComponent(o.id)}">${esc(o.customer)}</a></th><td>${what(o) || '<small>Nothing on it yet</small>'}</td>
          <td class="${Orders.isLate(o) ? 'loss' : ''}">${o.status === 'done' ? esc(o.doneAt ? new Date(o.doneAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '') : esc(Orders.due(o)) || '–'}</td>
          <td>${this.orderTag(o)}</td><td>${money(Orders.total(o))}</td>${orderState.done ? '' : `<td>${money(Orders.toPay(o))}</td>`}</tr>`).join('')}</table></section>`}`;
  },

  orderTag: o => `<span class="tag ${o.status === 'ready' ? 'now' : ''}">${ORDER_STATUS[o.status]}</span>${Orders.isLate(o) ? ' <em class="check">late</em>' : ''}`,

  /* "To buy for your orders" on the Orders and Blanks screens. */
  toBuyNotice() {
    const list = Orders.toMake();
    const blanks = Blanks.missingFor(list);
    const grams = new Map(); // variants with a filament of their own count as the first line here
    for (const [data, , items] of list) if (!data.clothing) grams.set(data, (grams.get(data) ?? 0) + items);
    const rolls = Rolls.missingFor([...grams]);
    return blanks.length || rolls.length ? `<div class="notice warn"><strong>To buy for your orders:</strong> ${esc([...(blanks.length ? [Blanks.shortText(blanks)] : []), ...rolls.map(m => `${formatGrams(m.grams)} of ${Rolls.name(m.entry)}`)].join('; '))}</div>` : '';
  },

  order(o) {
    const rows = Orders.rows(o);
    const open = o.status === 'open';
    const make = rows.reduce((sum, r) => sum + r.make, 0);
    const buy = open ? Blanks.missingFor(rows.filter(r => r.product && r.make).map(r => [r.product.data, r.variant, r.make])) : [];
    return `
      <div class="page-head"><a class="btn" href="#/orders">Back</a><h1>${esc(o.customer)}</h1>
        ${open && rows.length ? '<button class="btn primary big" data-act="orderMade">It is all made</button>' : ''}
        ${o.status === 'ready' ? '<button class="btn primary big" data-act="handOver">Hand over…</button>' : ''}
        <button class="btn" data-act="printPack">Print</button>${o.status === 'done' ? '' : '<button class="btn" data-act="editOrder">Edit</button>'}<button class="btn danger" data-act="deleteOrder">Delete</button></div>
      <p class="fair-when">${[o.due ? `Needed by <strong class="${Orders.isLate(o) ? 'loss' : ''}">${esc(Orders.due(o))}</strong>` : '', esc(o.contact)].filter(Boolean).join(', ')} <span class="no-print">${this.orderTag(o)}</span></p>
      ${buy.length ? `<div class="notice warn no-print"><strong>Not enough blanks.</strong> Buy ${esc(Blanks.shortText(buy))}.</div>` : ''}
      ${o.status === 'ready' ? '<div class="notice no-print">Everything is made and kept apart for this order. <button class="btn small" data-act="reopenOrder">Something still has to be made</button></div>' : ''}
      ${o.status === 'done' ? '<div class="notice no-print">Handed over. To undo that, undo the sale on the <a href="#/sales">Sales</a> page.</div>' : ''}
      <div class="order">
        <section class="panel"><div class="panel-head"><h2>What they want</h2>${open ? '<button class="btn primary no-print" data-act="addToOrder">+ Add something</button>' : ''}</div>
          ${rows.length ? `<ul class="order-lines">${rows.map(r => `<li data-line="${esc(r.id)}">
            ${r.product?.data.clothing ? `<div class="order-picture">${this.shirtPicture(r.product, Clothes.groups(r.product.data).find(g => g.variants.some(v => v.id === r.variant)))}</div>` : `<div class="order-picture">${r.product?.thumbUrl ? `<img src="${r.product.thumbUrl}" alt="">` : ''}</div>`}
            <div><strong>${r.qty} × ${r.product ? `<a href="#/p/${encodeURIComponent(r.product.id)}">${esc(r.name)}</a>` : esc(r.name)}</strong>${r.product ? '' : ' <em class="check">deleted</em>'}
              <p>${esc(r.kind)}</p>${r.text ? `<p class="order-text">${esc(r.text)}</p>` : ''}
              ${open && r.product ? `<small class="no-print">${r.make ? (r.fromStock ? `${r.fromStock} in stock, ${r.make} to make` : `${r.make} to make`) : 'In stock'}</small>` : ''}</div>
            <div class="order-price">${money(r.qty * r.price)}${r.qty > 1 ? `<small>${money(r.price)} each</small>` : ''}</div>
            ${open ? `<div class="no-print"><button class="btn small" data-act="editOrderLine">Change…</button></div>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nothing yet. Press + Add something.</p>'}
          ${o.note ? `<h3>Note</h3><p class="notes">${esc(o.note)}</p>` : ''}</section>
        <section class="panel"><h2>${o.status === 'done' ? 'Paid' : 'To pay'}</h2>
          <table class="rows costs"><tr><th>${Orders.items(o)} item${Orders.items(o) === 1 ? '' : 's'}</th><td>${money(Orders.total(o))}</td></tr>
            ${o.deposit ? `<tr><th>Deposit, already paid</th><td>${money(-o.deposit)}</td></tr>` : ''}
            <tr class="sum"><th>${o.status === 'done' ? 'Paid at the end' : 'Still to pay'}</th><td>${money(Orders.toPay(o))}</td></tr></table>
          ${this.orderProfit(o, rows, make)}</section>
      </div>`;
  },

  orderProfit(o, rows) {
    if (!rows.length || o.status === 'done') return '';
    const costs = rows.map(r => (r.product ? Costs.perItem(r.product.data, Library.settings, r.variant || undefined).perItem : null));
    if (costs.includes(null)) return '<p class="muted no-print">Your profit is not known yet: the cost of something on this order is missing.</p>';
    const cost = rows.reduce((sum, r, i) => sum + r.qty * costs[i], 0);
    return `<p class="muted no-print">Costs you ${money(cost)} to make, so you earn <strong class="${Orders.total(o) < cost ? 'loss' : ''}">${money(Orders.total(o) - cost)}</strong> before fees.</p>`;
  },

  /* On the dashboard: orders that are late or due within a week. */
  ordersNotice() {
    const soon = toLocalInput(new Date(Date.now() + 7 * 864e5)).slice(0, 10);
    const list = Orders.active().filter(o => o.due && o.due <= soon);
    return list.length ? `<div class="notice ${list.some(Orders.isLate) ? 'warn' : ''}">Needed within a week: ${list.map(o => `<a href="#/order/${encodeURIComponent(o.id)}">${esc(o.customer)}</a> (${esc(Orders.due(o))}${o.status === 'ready' ? ', ready' : ''})`).join(', ')}</div>` : '';
  },
});

/* The number of orders in the menu at the top. */
function drawOrderCount() {
  const count = Library.orders.filter(o => o.status !== 'done').length;
  $('#orderCount').textContent = count || '';
  $('#orderCount').hidden = !count;
}

/* ==================== Pop-ups ==================== */

async function askOrder(order) {
  const o = order ?? { customer: '', contact: '', due: '', note: '', deposit: 0, channel: '' };
  const places = [...new Set([...Library.settings.channels.map(c => c.name), o.channel])].filter(Boolean);
  const { value, form: answers } = await ask({
    title: order ? 'Edit order' : 'New order',
    body: `<div class="two">
        <label>Who is it for?<input name="customer" value="${esc(o.customer)}" required autocomplete="off"></label>
        <label>Phone, email or other contact<input name="contact" value="${esc(o.contact)}" autocomplete="off"></label>
        <label>Needed by<input name="due" type="date" value="${esc(o.due)}"></label>
        <label>Deposit already paid (${esc(Library.settings.currency)})<input name="deposit" type="number" min="0" step="any" value="${o.deposit || ''}" placeholder="0"></label>
        <label>Selling fees as for<select name="channel"><option value="">No fees</option>${places.map(c => `<option ${c === o.channel ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label></div>
      <label>Note<textarea name="note" rows="3">${esc(o.note)}</textarea></label>`,
    buttons: [{ label: 'Cancel', value: false }, { label: order ? 'Save' : 'Add order', value: true, kind: 'primary' }],
  });
  if (!value) return null;
  const read = name => String(answers.get(name) ?? '').trim();
  const change = { customer: read('customer') || 'Customer', contact: read('contact'), due: read('due'), deposit: cents(toNumber(read('deposit')) ?? 0), channel: read('channel'), note: read('note') };
  const id = order?.id ?? newId();
  const created = new Date().toISOString();
  await Library.changeOrders(list => {
    const found = list.find(x => x.id === id);
    if (found) Object.assign(found, change);
    else if (!order) list.push({ id, ...change, status: 'open', sale: '', created, doneAt: '', lines: [] });
  });
  return id;
}

/* Which product? Returns the product, 'new' for a one-off design, or null. */
async function askProduct() {
  const list = Library.products.toSorted((a, b) => a.data.name.localeCompare(b.data.name, undefined, { numeric: true }));
  let picked = null;
  const answer = ask({
    title: 'What do they want?',
    body: `${Library.settings.clothing ? '<button type="button" class="btn big wide" data-product="new">+ New design, just for this order</button>' : ''}
      ${list.length ? `<label><span class="sr">Search</span><input type="search" id="productSearch" placeholder="Search products" autocomplete="off"></label>
      <div class="product-choose">${list.map(p => `<button type="button" data-product="${esc(p.id)}"><span class="order-picture">${p.data.clothing ? Views.shirtPicture(p) : p.thumbUrl ? `<img src="${p.thumbUrl}" alt="">` : ''}</span><span>${esc(p.data.name)}</span><b>${p.data.prices.retail.price === null ? '' : money(p.data.prices.retail.price)}</b></button>`).join('')}</div>` : '<p class="muted">You have no products yet.</p>'}`,
    buttons: [{ label: 'Cancel', value: false }],
  });
  const dialog = $('#dialog');
  $$('[data-product]', dialog).forEach(b => b.addEventListener('click', () => { picked = b.dataset.product; dialog.close(); }));
  $('#productSearch')?.addEventListener('input', event => {
    const words = event.target.value.toLowerCase().split(/\s+/).filter(Boolean);
    $$('.product-choose button', dialog).forEach((b, i) => { b.hidden = !words.every(w => list[i].data.name.toLowerCase().includes(w)); });
  });
  $('#productSearch')?.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
  await answer;
  return picked === 'new' ? 'new' : Library.get(picked) ?? null;
}

/* A design for one order: only what is needed to know the price and the cost. */
async function askOneOff(order) {
  const currency = esc(Library.settings.currency);
  const { value, form: answers } = await ask({
    title: 'New design for this order',
    body: `<label>Name<input name="name" required maxlength="120" autocomplete="off" value="${esc(`${order.customer}: `)}"></label>
      <div class="two"><label>How is it made?<select name="method">${Object.entries(METHODS).map(([key, label]) => `<option value="${key}" ${key === 'dtf' ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>The print costs you, for one (${currency})<input name="cost" type="number" min="0" step="any"></label>
        <label>Price for one (${currency})<input name="price" type="number" min="0" step="any"></label></div>
      <p class="hint">You find it under Clothing afterwards, to add a picture or work out the cost.</p>`,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Next: sizes', value: true, kind: 'primary' }],
  });
  if (!value) return null;
  return Library.create({ name: String(answers.get('name')).trim().replace(/:$/, '') || order.customer, prices: { retail: { price: toNumber(answers.get('price')) } },
    clothing: { oneOff: true, prints: [{ place: 'Front', method: answers.get('method'), cost: toNumber(answers.get('cost')) }] } });
}

/* Price for one and special wishes, asked with every line. */
const lineFields = (price, text, count = false) => `<div class="two">${count ? `<label>How many?<input type="number" name="qty" min="1" step="1" value="${count}" required></label>` : ''}
  <label>Price for one (${esc(Library.settings.currency)})<input type="number" name="price" min="0" step="any" value="${esc(price ?? '')}"></label></div>
  <label>Anything special?<input name="text" value="${esc(text)}" autocomplete="off" placeholder="EMMA on the back, number 12"></label>`;

/* How the rest is paid: a payment for Orders.finish(), or undefined. */
async function askPaid(amount, customer) {
  const { card, paypal } = Library.settings;
  const credit = { label: 'Credit card', percent: card.percent, fixed: card.fixed };
  const split = card.debitPercent || card.debitFixed;
  const { value } = await ask({
    title: `Hand over to ${customer}`,
    body: amount ? `<p class="pay-amount">${esc(formatMoney(amount, Library.settings.currency))}</p><p class="muted">How is it paid?</p>` : '<p>Everything is paid already.</p>',
    buttons: [{ label: 'Back', value: false }, ...(!amount ? [{ label: 'Hand over', value: { cash: true }, kind: 'primary' }] : [
      ...(card.on ? (split ? [{ label: 'Debit card', value: { label: 'Debit card', percent: card.debitPercent, fixed: card.debitFixed }, kind: 'primary big' }, { label: 'Credit card', value: credit, kind: 'primary big' }] : [{ label: 'Card', value: { ...credit, label: 'Card' }, kind: 'primary big' }]) : []),
      ...(paypal.name ? [{ label: 'Show PayPal code', value: { ...paypal, label: 'PayPal' }, kind: 'primary big' }] : []),
      { label: 'Cash or other', value: { cash: true }, kind: 'primary big' }])],
  });
  if (!value) return undefined;
  if (value.label === 'PayPal' && !await askPayPal(value, amount)) return undefined;
  return value.cash ? null : value;
}

/* ==================== Buttons ==================== */

const thisOrder = () => Orders.get(current.id);
function drawOrder() {
  const scroll = window.scrollY;
  const order = current.name === 'order' && thisOrder();
  if (order) view.innerHTML = Views.order(order);
  drawOrderCount();
  window.scrollTo(0, scroll);
}

const orderActions = {
  showOrders: (product, button) => { orderState.done = button.dataset.done === 'true'; view.innerHTML = Views.orders(); },
  newOrder: async () => { const id = await askOrder(null); if (id) { orderState.done = false; location.hash = '#/order/' + encodeURIComponent(id); } },
  editOrder: async () => { if (await askOrder(thisOrder())) drawOrder(); },
  deleteOrder: async () => {
    const order = thisOrder();
    const { value } = await ask({ title: `Delete the order of ${order.customer}?`, body: `<p>${order.status === 'done' ? 'The sale stays under Sales.' : 'What you already made for it goes back to your normal stock.'}</p>`,
      buttons: [{ label: 'Keep it', value: false }, { label: 'Delete order', value: true, kind: 'danger' }] });
    if (!value) return;
    await Library.changeOrders(list => list.filter(o => o.id !== order.id));
    location.hash = '#/orders';
  },

  addToOrder: async () => {
    const order = thisOrder();
    const chosen = await askProduct();
    if (!chosen) return;
    const product = chosen === 'new' ? await askOneOff(order) : chosen;
    if (!product) return;
    const { data } = product;
    const price = data.prices.retail.price;
    let lines = [];
    let answers;
    if (data.clothing) {
      if (!Library.blanks.stock.length && !await editBlank(null)) { if (chosen === 'new') await Library.deleteProduct(product); return; }
      // Every size of its shirts can be ordered, also one you don't make often.
      const groups = Clothes.groups(data).filter(g => g.blank).map(g => blankGroup(g.blank));
      const list = await askSizes({
        title: `How many of each size?`, intro: `<p class="muted">${esc(data.name)}</p>`, groups, button: 'Add to order',
        note: (g, s) => { const left = Blanks.left(g.id, s); return left === null ? '' : `${left} blank${left === 1 ? '' : 's'}`; },
        more: Blanks.sorted().filter(b => !groups.some(g => g.id === b.id)).map(blankGroup),
        after: lineFields(price, '') + (data.clothing.bigExtra ? `<p class="hint">2XL and bigger get ${money(data.clothing.bigExtra)} extra.</p>` : ''),
      });
      if (!list) { if (chosen === 'new') await Library.deleteProduct(product); return; }
      const wanted = list.filter(l => l.qty);
      if (!wanted.length) throw new Error('Fill in how many they want.');
      answers = list.answers;
      const ids = await Clothes.ensure(product, wanted);
      lines = wanted.map((w, i) => ({ variant: ids[i], qty: w.qty, extra: Clothes.extra(product.data, ids[i]) }));
    } else {
      const variant = await askVariant(product, 'Which colour do they want?');
      if (variant === null) return;
      const reply = await ask({ title: data.name, body: lineFields(price, '', 1), buttons: [{ label: 'Cancel', value: false }, { label: 'Add to order', value: true, kind: 'primary' }] });
      if (!reply.value) return;
      answers = reply.form;
      lines = [{ variant, qty: Math.max(1, Math.floor(Number(answers.get('qty'))) || 1), extra: 0 }];
    }
    const asked = toNumber(answers.get('price')) ?? 0;
    const ready = lines.map(l => ({ id: newId(), product: product.id, variant: l.variant, name: data.name, qty: l.qty, price: cents(asked + l.extra), text: String(answers.get('text') ?? '').trim() }));
    await Orders.change(order.id, o => { for (const line of ready) if (!o.lines.some(l => l.id === line.id)) o.lines.push({ ...line }); });
    drawOrder();
  },
  editOrderLine: async (product, button) => {
    const order = thisOrder();
    const row = Orders.rows(order).find(r => r.id === button.closest('[data-line]').dataset.line);
    const { value, form: answers } = await ask({
      title: row.name, body: `${row.kind ? `<p class="muted">${esc(row.kind)}</p>` : ''}${lineFields(row.price, row.text, row.qty)}`,
      buttons: [{ label: 'Cancel', value: false }, { label: 'Save', value: 'save', kind: 'primary' }, { label: 'Take it off', value: 'remove', kind: 'danger' }],
    });
    if (!value) return;
    const change = { qty: Math.max(1, Math.floor(Number(answers.get('qty'))) || 1), price: toNumber(answers.get('price')) ?? 0, text: String(answers.get('text')).trim() };
    await Orders.change(order.id, o => {
      if (value === 'remove') o.lines = o.lines.filter(l => l.id !== row.id);
      else Object.assign(o.lines.find(l => l.id === row.id) ?? {}, change);
    });
    drawOrder();
  },

  /* Log what was not in stock yet as finished, and keep everything apart. */
  orderMade: async () => {
    const order = thisOrder();
    const rows = Orders.rows(order);
    if (rows.some(r => !r.product)) throw new Error('A product of this order was deleted. Take it off the order first.');
    const make = rows.filter(r => r.make);
    const { value } = await ask({
      title: 'Is it all made?',
      body: make.length ? `<p>These are added to your finished items${make.some(r => r.product.data.clothing) ? ', and their blanks are taken off' : ''}:</p><ul class="made-list">${make.map(r => `<li>${r.make} × ${esc([r.name, r.kind].filter(Boolean).join(', '))}</li>`).join('')}</ul>
        ${make.length < rows.length || rows.some(r => r.fromStock) ? '<p class="muted">The rest comes from your stock.</p>' : ''}<p class="muted">Did you already press + for them? Then your stock is right, and they are not in this list.</p>`
        : '<p>Everything is in stock. It is kept apart for this order.</p>',
      buttons: [{ label: 'Not yet', value: false }, { label: 'Yes, it is ready', value: true, kind: 'primary' }],
    });
    if (!value) return;
    await Rolls.watch(async () => { for (const r of make) await Library.addDone(r.product, r.make, new Date(), r.variant); });
    await Orders.change(order.id, o => { o.status = 'ready'; });
    drawOrder();
    toast(`Ready for ${order.customer}`);
  },
  reopenOrder: async () => { await Orders.change(thisOrder().id, o => { o.status = 'open'; }); drawOrder(); },
  handOver: async () => {
    const order = thisOrder();
    const payment = await askPaid(Orders.toPay(order), order.customer);
    if (payment === undefined) return;
    await Orders.finish(order, payment);
    drawOrder();
    toast(`Sold for ${formatMoney(Orders.total(order), Library.settings.currency)}`);
  },
};
