/* guide.js: the welcome guide for people who use the app for the first time.
   A list of steps on the Products screen. Steps tick themselves, because
   `done` looks at what is really in the Library. Example toys don't count.

   To add a step: add it to GUIDE_STEPS. `where` is the address to go to and
   `point` the button or box to point at there (a selector).

   Settings.guide: true = show it, false = closed, null = never started
   (someone who already had products when the guide was added). */
'use strict';

const ownProducts = () => Library.products.filter(p => !p.data.example);
/* The page to change the first product that still misses something. */
const editFirst = isMissing => () => {
  const product = ownProducts().find(isMissing) ?? ownProducts()[0];
  return product ? `#/edit/${encodeURIComponent(product.id)}` : '#/new';
};
const hasFilament = p => p.data.filaments.some(f => f.type && f.grams > 0) || Boolean(p.data.clothing && p.data.variants.length);
const hasPrice = p => Object.values(p.data.prices).some(o => o.price !== null);

const GUIDE_STEPS = [
  { title: 'Add a product', text: 'Give it a name, and drop in its 3D file if you have one. Everything else can wait.', button: 'Add a product',
    done: () => ownProducts().length > 0,
    where: () => '#/new', point: '[name=name]', tip: 'Type the name of something you print.' },
  { title: 'Say what it is made of', text: 'Pick the filament, and fill in the grams for one item. That gives you the cost.', button: 'Set the filament',
    done: () => ownProducts().some(hasFilament),
    where: editFirst(p => !hasFilament(p)), point: '#filamentLines [data-pick]', tip: 'Search for your filament here, then fill in the grams. Your slicer shows them after slicing.' },
  { title: 'Set your price', text: 'Then you see your profit on every item.', button: 'Set a price',
    done: () => ownProducts().some(hasPrice),
    where: editFirst(p => !hasPrice(p)), point: '[name="price-retail"]', tip: 'What do you sell one for? Then press Save product.' },
  { title: 'Count your rolls', text: 'Fill in how much filament you have. You get a warning when a colour runs low.', button: 'Count my rolls',
    done: () => Library.rolls.stock.length > 0 || Blanks.all().some(b => b.counted),
    where: () => '#/rolls', point: '[data-act=countRolls]', tip: 'Press this, and fill in only the filaments you want to track.' },
  { title: 'Finish one', text: 'Press + each time one comes off the printer. Your stock goes up, and your rolls go down.', button: 'Show me the +',
    done: () => ownProducts().some(p => p.data.history.length),
    where: () => (ownProducts()[0] ? `#/p/${encodeURIComponent(ownProducts()[0].id)}` : '#/'), point: '.count-btn.plus', tip: 'Press + when one is finished. Pressed too often? − takes one back.' },
  { title: 'Sell one', text: 'Press a price, then Record sale. You see what you really earned.', button: 'Go to Sell',
    done: () => ownProducts().some(p => p.data.sales.length),
    where: () => '#/sell', point: () => `.sell-card[data-id="${CSS.escape(ownProducts()[0]?.id ?? '')}"] .btn`, tip: 'Press the price, then Record sale. A mistake? You can undo it under Sales.' },
];

const Guide = {
  isOn: () => Library.settings.guide === true,
  done: () => GUIDE_STEPS.filter(s => s.done()).length,
  next: () => GUIDE_STEPS.find(s => !s.done()),
  set: on => Library.saveSettings({ ...Library.settings, guide: on }),
  wasDone: null, // steps that were done the last time we looked
  told: null,    // the step that was last announced as the next one
  target: null,  // { point, tip } to show once the next screen is there

  /* A new, empty Library: switch the guide on. */
  async start() {
    if (Library.products.length || Library.settings.guide !== null || Library.problems.length) return;
    await this.set(true).catch(error => console.warn('Guide not remembered:', error));
  },

  /* After every action: tick what was done, and say so on other screens. */
  update() {
    const link = $('#guideLink');
    const done = this.done();
    link.hidden = !Library.root || !this.isOn() || !Library.products.length;
    link.textContent = `Guide ${done} of ${GUIDE_STEPS.length}`;
    if ($('#guide')) $('#guide').outerHTML = Views.guide();
    if (this.isOn() && this.wasDone !== null && done > this.wasDone && current.name !== 'list' && this.next() !== this.told) {
      this.told = this.next();
      toast(this.next() ? `Next in the guide: ${this.next().title.toLowerCase()}` : 'That was the last step of the guide!');
    }
    this.wasDone = done;
  },

  /* Point at a button or box on this screen, until something is pressed. */
  point() {
    const target = this.target && $(this.target.point, view);
    if (!target) return;
    const { tip } = this.target;
    this.target = null;
    $('#toasts').innerHTML = ''; // nothing in front of it
    target.scrollIntoView({ block: 'center' });
    target.classList.add('pointed');
    const bubble = document.createElement('div');
    bubble.className = 'guide-tip';
    bubble.setAttribute('role', 'status');
    bubble.textContent = tip;
    document.body.append(bubble);
    const box = target.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    const left = Math.max(12, Math.min(middle - bubble.offsetWidth / 2, document.documentElement.clientWidth - bubble.offsetWidth - 12));
    bubble.style.left = `${left + window.scrollX}px`;
    bubble.style.top = `${box.bottom + window.scrollY + 16}px`;
    bubble.style.setProperty('--arrow', `${Math.max(18, Math.min(middle - left, bubble.offsetWidth - 18))}px`);
    if (target.matches('input:not([data-pick]), button')) target.focus({ preventScroll: true });
    const stop = () => { this.clear(); };
    // Not for the press that brought us here.
    setTimeout(() => { for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, stop, { once: true }); });
  },
  clear() {
    $$('.guide-tip').forEach(b => b.remove());
    $$('.pointed').forEach(t => t.classList.remove('pointed'));
  },
};

Object.assign(Views, {

  /* The heart gets a layer for every step. The lowest one is a present. */
  guideHeart: done => `<svg class="heart guide-heart" viewBox="0 0 24 25" role="img" aria-label="${done} of ${GUIDE_STEPS.length} steps done">
    ${HEART_LAYERS.map((d, i) => `<path d="${d}" class="${i <= done ? '' : 'todo'}"/>`).join('')}</svg>`,

  /* What someone sees who has no products at all. */
  welcome() {
    return `<div class="empty welcome">${this.heart()}<h1>What do you make?</h1>
      <p>Start with one product, or look around with three example toys first.</p>
      <div class="welcome-buttons"><button class="btn primary big" data-act="new">+ Add my first product</button>
        ${Library.settings.clothing ? '<button class="btn big" data-act="newClothes">+ Add a shirt design</button>' : ''}
        <button class="btn big" data-act="addExamples">Try it with example toys</button></div>
      <p class="muted">Did someone send you a product? <button class="link" data-act="import">Import a .zip</button></p></div>`;
  },

  guide() {
    if (!Guide.isOn()) return '';
    const next = Guide.next();
    const done = Guide.done();
    return `<section class="panel guide" id="guide" aria-label="Welcome guide">
      ${this.guideHeart(done)}
      <div class="guide-now">${next ? `<h2>${next.title}</h2><p>${next.text}</p><button class="btn primary" data-act="guideStep" data-step="${GUIDE_STEPS.indexOf(next)}">${next.button}</button>`
        : `<h2>You know your way around</h2><p>Selling at a fair? Look at <a href="#/fairs">Fairs</a> for packing lists. Taking cards or PayPal, or paying fees? That is under <a href="#/settings">Settings</a>.</p>
          <button class="btn primary" data-act="closeGuide">Close the guide</button>`}</div>
      <ol class="guide-steps">${GUIDE_STEPS.map((s, i) => `<li class="${s.done() ? 'done' : s === next ? 'next' : ''}"><button class="link" data-act="guideStep" data-step="${i}">${s.title}</button>${s.done() ? '<span class="sr"> (done)</span>' : ''}</li>`).join('')}</ol>
      ${next ? '<button class="btn small guide-close" data-act="closeGuide">Hide guide</button>' : ''}
    </section>`;
  },

  examplesNote: () => (Examples.list().length ? `<div class="notice examples-note"><span>The toys marked Example are for trying things out. Until you remove them, they count in your sales and totals.</span>
    <button class="btn small" data-act="removeExamples">Remove the examples</button></div>` : ''),

  /* In Settings, to get everything back. */
  guideSettings: () => `<section class="panel form narrow"><h2>Welcome guide</h2>
    <p class="muted">The steps for getting started, and three toys to try things out with.</p>
    <button class="btn" data-act="openGuide">Show the guide</button>
    ${Examples.list().length ? '<button class="btn" data-act="removeExamples">Remove the examples</button>' : '<button class="btn" data-act="addExamples">Add the example toys</button>'}</section>`,
});

const guideActions = {
  guideStep: (product, button) => {
    const step = GUIDE_STEPS[button.dataset.step];
    const where = step.where();
    Guide.target = { point: typeof step.point === 'function' ? step.point() : step.point, tip: step.tip };
    if (location.hash === where) route(); else location.hash = where;
  },
  closeGuide: async () => {
    await Guide.set(false);
    if (current.name === 'list') route();
    toast('You can open the guide again under Settings');
  },
  openGuide: async () => { await Guide.set(true); if (location.hash === '#/') route(); else location.hash = '#/'; },
  addExamples: async (product, button) => {
    button.disabled = true;
    try {
      toast('Making three toys…');
      await Examples.add();
    } finally { button.disabled = false; }
    if (current.name === 'list') route(); else location.hash = '#/';
    makeMissingThumbnails();
  },
  removeExamples: async () => {
    const { value } = await ask({ title: 'Remove the example toys?',
      body: `<p>${Examples.list().map(p => esc(p.data.name)).join(', ')} and everything you did with them. Your own products stay.</p>`,
      buttons: [{ label: 'Keep them', value: false }, { label: 'Remove', value: true, kind: 'danger' }] });
    if (!value) return;
    await Examples.remove();
    if (current.name === 'list' || current.name === 'settings') { form = null; route(); } else location.hash = '#/';
    toast('Examples removed');
  },
};
