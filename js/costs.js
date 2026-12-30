/* costs.js: all the sums. Nothing here touches the screen or the disk. */
'use strict';

const WEEK_STARTS_ON = 1; // 0 = Sunday, 1 = Monday

/* The prices a product can be sold for. Add a line here to get another option
   on every screen and in the CSV. `pack: true` = holds more than one item. */
const PRICE_OPTIONS = [
  { key: 'retail', label: 'Retail' },
  { key: 'kidsPack', label: 'Kids pack', pack: true },
];

const Costs = {
  gramsPerItem: data => data.filaments.reduce((sum, f) => sum + f.grams, 0),

  /* Cost of ONE item.
       all filaments + other materials     = calculated
       the manual override, if filled in, replaces `calculated` = material
       material + electricity              = perItem
     `perItem` is null when any filament price is missing, so the app never
     shows a cost that is quietly too low. */
  perItem(data, settings) {
    const filaments = data.filaments.map(f => {
      const entry = Catalog.find(f);
      const perGram = Catalog.perGram(entry); // spool price / spool weight
      return { ...f, entry, perGram, cost: f.grams === 0 ? 0 : perGram === null ? null : f.grams * perGram };
    });
    const missing = filaments.filter(f => f.cost === null);
    const filament = missing.length ? null : filaments.reduce((sum, f) => sum + f.cost, 0);
    const other = data.materials.reduce((sum, m) => sum + m.costEach * m.qty, 0);
    const calculated = filament === null ? null : filament + other;
    const overridden = data.materialCostOverride !== null;
    const material = overridden ? data.materialCostOverride : calculated;
    const electricity = (data.minutesPerItem / 60) * (settings.electricityPerHour ?? 0);
    const perItem = material === null ? null : material + electricity;
    // Only the options that have a price. Cost and profit are for the whole pack.
    const prices = PRICE_OPTIONS.filter(o => data.prices[o.key].price !== null).map(o => {
      const { price, qty } = data.prices[o.key];
      const cost = perItem === null ? null : perItem * qty;
      return { ...o, price, qty, cost, profit: cost === null ? null : price - cost };
    });
    return { filaments, missing, filament, other, calculated, overridden, material, electricity, perItem, prices };
  },

  /* How many were finished: ever, today, this week, this month. */
  counts(history, now = new Date()) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const week = new Date(today);
    week.setDate(week.getDate() - ((week.getDay() - WEEK_STARTS_ON + 7) % 7));
    const month = new Date(now.getFullYear(), now.getMonth(), 1);
    const since = start => history.reduce((sum, h) => sum + (new Date(h.at) >= start ? h.qty : 0), 0);
    return { all: history.reduce((sum, h) => sum + h.qty, 0), today: since(today), week: since(week), month: since(month) };
  },

  /* Everything the screens and the CSV need to know about one product. */
  summary(product, settings) {
    const { data } = product;
    const cost = this.perItem(data, settings);
    const done = this.counts(data.history);
    const times = n => (n === null ? null : n * done.all);
    return {
      cost, done,
      grams: this.gramsPerItem(data) * done.all,
      totalCost: times(cost.perItem),
      // The counter does not know how items were sold, so this assumes retail.
      totalProfit: times(cost.prices.find(o => o.key === 'retail')?.profit ?? null),
    };
  },

  /* Totals over all products. `unpriced` lists the ones left out of the cost. */
  overall(products, settings) {
    const total = { items: 0, today: 0, week: 0, month: 0, grams: 0, minutes: 0, cost: 0, profit: 0, hasProfit: false, unpriced: [], byFilament: new Map() };
    for (const product of products) {
      const s = this.summary(product, settings);
      total.items += s.done.all;
      total.today += s.done.today;
      total.week += s.done.week;
      total.month += s.done.month;
      total.grams += s.grams;
      total.minutes += product.data.minutesPerItem * s.done.all;
      if (s.totalCost === null) { if (s.done.all) total.unpriced.push(product); } else total.cost += s.totalCost;
      if (s.totalProfit !== null) { total.profit += s.totalProfit; total.hasProfit = true; }
      for (const f of product.data.filaments) {
        if (!f.grams || !s.done.all) continue;
        const key = filamentKey(f.type, f.color);
        const row = total.byFilament.get(key) ?? { ...f, grams: 0 };
        row.grams += f.grams * s.done.all;
        total.byFilament.set(key, row);
      }
    }
    return total;
  },

  /* ---------- CSV ---------- */

  csv(products, settings) {
    const money = n => (n === null ? '' : n.toFixed(2));
    const columns = [
      ['Product', (p) => p.data.name],
      ['Printer', (p) => p.data.print.printer],
      ['Filaments', (p) => p.data.filaments.map(f => `${f.part ? f.part + ': ' : ''}${[f.type, f.color].filter(Boolean).join(' ')} ${f.grams} g`).join('; ')],
      ['Done total', (p, s) => s.done.all],
      ['Done today', (p, s) => s.done.today],
      ['Done this week', (p, s) => s.done.week],
      ['Done this month', (p, s) => s.done.month],
      ['Last made', (p) => (p.data.history.length ? toLocalInput(new Date(p.data.history.at(-1).at)).replace('T', ' ') : '')],
      ['Filament per item (g)', (p) => +this.gramsPerItem(p.data).toFixed(2)],
      ['Filament total (g)', (p, s) => +s.grams.toFixed(2)],
      ['Print time per item (min)', (p) => p.data.minutesPerItem],
      ['Filament cost per item', (p, s) => money(s.cost.filament)],
      ['Other materials per item', (p, s) => money(s.cost.other)],
      ['Material cost override', (p) => money(p.data.materialCostOverride)],
      ['Electricity per item', (p, s) => money(s.cost.electricity)],
      ['Cost per item', (p, s) => money(s.cost.perItem)],
      ['Total cost', (p, s) => money(s.totalCost)],
      ...PRICE_OPTIONS.flatMap(o => [
        [`${o.label} price`, (p) => money(p.data.prices[o.key].price)],
        ...(o.pack ? [[`${o.label} items`, (p) => p.data.prices[o.key].qty]] : []),
        [`${o.label} profit`, (p, s) => money(s.cost.prices.find(x => x.key === o.key)?.profit ?? null)],
      ]),
      ['Profit if all sold at retail', (p, s) => money(s.totalProfit)],
    ];
    const cell = value => {
      let text = String(value ?? '');
      // Text starting with = + - @ would run as a formula in Excel.
      if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = "'" + text;
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const rows = [columns.map(([title]) => title)];
    for (const p of products) {
      const s = this.summary(p, settings);
      rows.push(columns.map(([, value]) => value(p, s)));
    }
    // The first character tells Excel that the file is UTF-8.
    return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
  },
};
