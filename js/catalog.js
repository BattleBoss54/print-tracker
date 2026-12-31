/* catalog.js: the filament catalogue (Library/filaments.json) and the
   searchable box to pick a filament from it.

   One entry = one thing you can buy:
     { id, brand, line, color, code, hex: ['#RRGGBB', ...], form,
       weightGrams, price, check, note, sourceUrl, checkedOn }
   price: for the whole spool, null = not known. check: true = not confirmed.
   Cost per gram = price / weightGrams. */
'use strict';

const Catalog = {
  about: {},     // currency, date and sources, as written at the top of the file
  entries: [],

  use(data) {
    const { filaments, ...about } = normalizeCatalog(data);
    this.about = about;
    this.entries = filaments;
  },

  get(id) { return this.entries.find(e => e.id === id); },

  /* The entry for a product's filament line. Lines without an id (from an older
     version or another Library) are matched by type and colour, and then by
     type alone when there is an entry for "every colour". */
  find(line) {
    return (line.filamentId && this.get(line.filamentId))
      || this.entries.find(e => filamentKey(e.line, e.color) === filamentKey(line.type, line.color))
      || this.entries.find(e => !e.color && filamentKey(e.line) === filamentKey(line.type))
      || null;
  },

  perGram: entry => (entry && entry.price !== null && entry.weightGrams > 0 ? entry.price / entry.weightGrams : null),

  /* "PLA Basic, Black (refill)" */
  label: entry => [entry.line, entry.color].filter(Boolean).join(', ') + (entry.form ? ` (${entry.form.toLowerCase()})` : ''),

  search(text) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return this.entries.filter(e => {
      const all = [e.brand, e.line, e.color, e.code, e.form].join(' ').toLowerCase();
      return words.every(w => all.includes(w));
    });
  },

  sort() {
    // Lines stay in the order of the file; new ones go where their line is.
    const lines = [...new Set(this.entries.map(e => e.line))];
    return lines.map(line => [line, this.entries.filter(e => e.line === line)]);
  },
};

function normalizeCatalog(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.filaments)) throw new Error('not a filament catalogue');
  const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
  const seen = new Set();
  return {
    ...raw,
    filaments: raw.filaments.filter(f => f && typeof f === 'object' && text(f.line)).map(f => {
      let id = text(f.id) || newId();
      if (seen.has(id)) id = newId();
      seen.add(id);
      const price = toNumber(f.price);
      return {
        id, brand: text(f.brand), line: text(f.line), color: text(f.color), code: text(f.code),
        hex: (Array.isArray(f.hex) ? f.hex : [f.hex]).map(text).filter(h => /^#[0-9a-f]{6}$/i.test(h)),
        form: text(f.form), weightGrams: toNumber(f.weightGrams) || 1000,
        price, check: Boolean(f.check) || price === null,
        note: text(f.note), sourceUrl: text(f.sourceUrl), checkedOn: text(f.checkedOn),
      };
    }),
  };
}

/* ---------- The box to pick a filament ----------
   Any <input data-pick> gets a list with swatches. The chosen entry's id is
   kept in input.dataset.id, and an 'input' event tells the form about it. */

const Picker = {
  input: null, list: null, matches: [], active: 0,

  open(input) {
    if (this.input === input) return;
    this.close();
    this.input = input;
    this.list = document.createElement('div');
    this.list.className = 'picker';
    this.list.id = 'pickerList';
    this.list.setAttribute('role', 'listbox');
    // mousedown, not click: a click would first take the focus out of the box.
    this.list.addEventListener('mousedown', event => {
      event.preventDefault();
      const option = event.target.closest('[data-index]');
      if (option) this.choose(Number(option.dataset.index));
    });
    input.after(this.list);
    input.setAttribute('aria-expanded', 'true');
    this.draw('');
    input.select();
  },

  draw(text) {
    this.matches = Catalog.search(text);
    this.active = Math.max(0, this.matches.findIndex(e => e.id === this.input.dataset.id));
    const option = (e, i) => `<div role="option" id="pick-${i}" data-index="${i}" class="pick ${i === this.active ? 'on' : ''}" aria-selected="${i === this.active}">
      ${swatch(e.hex)}<span>${esc(e.line)}, ${esc(e.color || 'every colour')} <small>${esc([e.form, e.code].filter(Boolean).join(' · '))}</small></span>
      <b>${e.price === null ? '' : money(e.price)}${e.check ? ' <em class="check">check</em>' : ''}</b></div>`;
    this.list.innerHTML = this.matches.map(option).join('')
      + (this.input.hasAttribute('data-no-add') ? '' : `<div class="pick add" data-index="${this.matches.length}">+ Add ${text.trim() ? `"${esc(text.trim())}"` : 'a filament'} to the catalogue</div>`);
    this.move(0);
  },

  move(step) {
    this.active = Math.min(this.matches.length, Math.max(0, this.active + step));
    $$('.pick', this.list).forEach((el, i) => {
      el.classList.toggle('on', i === this.active);
      if (i !== this.active) return;
      this.input.setAttribute('aria-activedescendant', el.id);
      // Scroll the list only, not the page.
      if (el.offsetTop < this.list.scrollTop) this.list.scrollTop = el.offsetTop;
      if (el.offsetTop + el.offsetHeight > this.list.scrollTop + this.list.clientHeight) this.list.scrollTop = el.offsetTop + el.offsetHeight - this.list.clientHeight;
    });
  },

  async choose(index) {
    const { input } = this;
    const typed = input.value;
    let entry = this.matches[index];
    this.close();
    if (!entry && input.hasAttribute('data-no-add')) return;
    if (!entry) {
      const guess = typed === input.dataset.label ? '' : typed.trim();
      entry = await attempt(() => editFilament(null, { color: guess }));
    }
    if (!entry || !input.isConnected) return;
    this.set(input, entry);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    $('[data-l=grams]', input.closest('tr') ?? undefined)?.focus();
  },

  set(input, entry) {
    input.dataset.id = entry.id;
    input.value = input.dataset.label = Catalog.label(entry);
    input.previousElementSibling.innerHTML = swatch(entry.hex);
  },

  close() {
    if (!this.input) return;
    if (this.input.hasAttribute('data-optional') && !this.input.value.trim()) {
      Object.assign(this.input.dataset, { id: '', label: '' });
      this.input.previousElementSibling.innerHTML = swatch([]);
    }
    this.input.value = this.input.dataset.label; // drop half-typed searches
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
    this.list.remove();
    this.input = this.list = null;
  },
};

document.addEventListener('focusin', event => {
  if (event.target.matches?.('[data-pick]')) Picker.open(event.target); else Picker.close();
});
document.addEventListener('click', event => {
  if (event.target.matches?.('[data-pick]')) Picker.open(event.target);
  else if (!event.target.closest?.('.picker')) Picker.close();
});
document.addEventListener('keydown', event => {
  if (!Picker.input || event.target !== Picker.input) {
    if (event.target.matches?.('[data-pick]') && ['ArrowDown', 'Enter'].includes(event.key)) { event.preventDefault(); Picker.open(event.target); }
    return;
  }
  const keys = { ArrowDown: () => Picker.move(1), ArrowUp: () => Picker.move(-1), PageDown: () => Picker.move(8), PageUp: () => Picker.move(-8), Enter: () => Picker.choose(Picker.active), Escape: () => Picker.close() };
  if (keys[event.key]) { event.preventDefault(); keys[event.key](); }
});
