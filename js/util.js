/* util.js: small helpers used by every other file. */
'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/* Make text safe to put inside HTML. Use it on EVERYTHING that comes from a
   product or settings file, because those files can come from other people. */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const newId = () => crypto.randomUUID();

/* Text from an input box -> number of 0 or more, or null when blank/invalid. */
function toNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/* ---------- Formatting ---------- */

function formatMoney(amount, symbol = '$') {
  if (amount === null || amount === undefined) return '–';
  const text = Math.abs(amount).toLocaleString(undefined,
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (amount < -0.004 ? '−' : '') + symbol + text;
}

function formatGrams(grams) {
  return grams >= 1000
    ? (grams / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' kg'
    : grams.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' g';
}

function formatMinutes(minutes) {
  if (!minutes) return '–';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return [h ? h + ' h' : '', m ? m + ' min' : ''].filter(Boolean).join(' ') || '–';
}

/* A number from an amount box; money is kept to the cent. */
const cents = amount => Math.round((amount + Number.EPSILON) * 100) / 100;

const formatDateTime = iso => new Date(iso).toLocaleString(undefined,
  { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/* A date as the browser's date-and-time box wants it (local time). */
function toLocalInput(date) {
  const p = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

/* ---------- Filament names and colours ---------- */

/* "PLA, Black" for showing; upper/lower case does not matter when comparing. */
const filamentName = f => [f.type, f.color].filter(Boolean).join(', ') || 'Filament not set';
const filamentKey = (type, color = '') => `${type}|${color}`.trim().toLowerCase();

/* A colour name as a CSS colour ("Light blue" -> "lightblue"), or null when
   the browser does not know it ("Galaxy sparkle"). */
function cssColor(name) {
  const text = String(name || '').toLowerCase().replace(/\s+/g, '');
  return /^(#[0-9a-f]+|[a-z]+)$/.test(text) && CSS.supports('color', text)
    && !/^(transparent|currentcolor|inherit|initial|unset|revert)$/.test(text) ? text : null;
}
/* A round colour sample. `colors` is a list of hex codes (multi-colour filament
   has several) or a colour name. */
function swatch(colors) {
  const list = (Array.isArray(colors) ? colors : [cssColor(colors)]).filter(c => cssColor(c));
  if (!list.length) return '<i class="swatch unknown"></i>';
  return `<i class="swatch" style="background:${list.length === 1 ? list[0] : `linear-gradient(90deg, ${list.join(', ')})`}"></i>`;
}

/* ---------- File names ---------- */

/* Turn any text into a name Windows accepts for a file or folder. */
function safeFileName(text, fallback = 'Product') {
  let name = String(text ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) name = '_' + name;
  return name || fallback;
}

/* 3D files the app can attach and show. Readers for them are in model-files.js. */
const MODEL_TYPES = ['.stl', '.3mf', '.step', '.stp'];
const MODEL_ENDING = /(\.gcode)?\.(stl|3mf|step|stp)$/i;
const isModel = name => MODEL_ENDING.test(name);
const modelStem = name => String(name).replace(MODEL_ENDING, '');

/* Save something to the user's Downloads folder. */
function downloadBlob(blob, fileName) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

/* ---------- Messages ---------- */

function toast(message, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = message;
  $('#toasts').append(el);
  $$('#toasts .toast').slice(0, -3).forEach(old => old.remove()); // no more than three at once
  setTimeout(() => el.remove(), kind === 'error' ? 9000 : 3500);
}

/* Show a pop-up question. `buttons` is [{ label, value, kind }].
   Resolves to { value, form }, or to { value: null } when closed. */
function ask({ title, body = '', buttons }) {
  const dialog = $('#dialog');
  dialog.innerHTML = `
    <form method="dialog">
      <h2>${esc(title)}</h2>
      ${body}
      <div class="dialog-buttons">
        ${buttons.map((b, i) => `<button class="btn ${b.kind || ''}" value="${i}" ${b.value ? '' : 'type="button"'}>${esc(b.label)}</button>`).join('')}
      </div>
    </form>`;
  // "No" buttons just close; the "yes" button submits, so Enter means yes.
  $$('.dialog-buttons button[type=button]', dialog).forEach(b => b.addEventListener('click', () => dialog.close(b.value)));
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const picked = buttons[dialog.returnValue === '' ? -1 : Number(dialog.returnValue)];
      resolve({ value: picked ? picked.value : null, form: new FormData($('form', dialog)) });
    }, { once: true });
  });
}
