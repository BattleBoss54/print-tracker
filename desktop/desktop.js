/* desktop.js: only in the desktop program. Gives the app the same kind of
   folder and file objects that a browser gives, but backed by main.js, so
   library.js works without changes and never has to ask for permission. */
'use strict';

async function disk(name, ...args) {
  const answer = await window.desktop.files(name, ...args);
  if (answer.ok) return answer.value;
  if (answer.code === 'ENOENT') throw new DOMException(answer.message, 'NotFoundError');
  const reason = { ENOSPC: 'The disk is full.', EPERM: 'Windows refused access to the file.', EACCES: 'Windows refused access to the file.', EBUSY: 'Another program is using the file.' }[answer.code];
  throw new Error(reason ?? answer.message);
}

class DiskFile {
  constructor(root, names) { Object.assign(this, { kind: 'file', root, names, name: names.at(-1) }); }
  async getFile() {
    const { bytes, modified } = await disk('read', this.root, this.names);
    return new File([bytes], this.name, { lastModified: modified });
  }
  async createWritable() {
    const parts = [];
    return {
      write: async part => { parts.push(part); },
      close: async () => disk('write', this.root, this.names, new Uint8Array(await new Blob(parts).arrayBuffer())),
      abort: async () => {},
    };
  }
}

class DiskFolder {
  constructor({ root, name, path, missing = false }, names = []) {
    Object.assign(this, { kind: 'directory', root, names, path, missing, name: names.at(-1) ?? name });
  }
  async _open(name, kind, create) {
    const names = [...this.names, name];
    try {
      if (await disk('kind', this.root, names) !== kind) throw new DOMException(`"${name}" is not a ${kind}.`, 'TypeMismatchError');
    } catch (error) {
      if (error.name !== 'NotFoundError' || !create) throw error;
      if (kind === 'directory') await disk('makeFolder', this.root, names);
    }
    return kind === 'file' ? new DiskFile(this.root, names) : new DiskFolder(this, names);
  }
  getFileHandle(name, { create = false } = {}) { return this._open(name, 'file', create); }
  getDirectoryHandle(name, { create = false } = {}) { return this._open(name, 'directory', create); }
  removeEntry(name) { return disk('remove', this.root, [...this.names, name]); }
  async* values() {
    for (const { name, kind } of await disk('list', this.root, this.names)) {
      const names = [...this.names, name];
      yield kind === 'file' ? new DiskFile(this.root, names) : new DiskFolder(this, names);
    }
  }
  async queryPermission() { return this.missing ? 'prompt' : 'granted'; }
  async requestPermission() {
    if (this.missing) throw new Error(`Still not there: ${this.path}`);
    return 'granted';
  }
}

// The STEP reader comes with the program: no internet needed.
openStepWorker = () => new Worker('/occt/worker.js');

window.showDirectoryPicker = async () => {
  const picked = await disk('choose');
  if (!picked) throw new DOMException('Closed', 'AbortError');
  return new DiskFolder(picked);
};

let missingLibrary = null; // where the Library was, when it cannot be found
Library.remember = handle => disk('remember', handle.root, handle.names);
Library.remembered = async () => {
  const saved = await disk('remembered');
  missingLibrary = saved?.missing ? saved.path : null;
  return saved && new DiskFolder(saved);
};

/* ---------- Screens that differ from the browser version ---------- */

Views.start = () => (missingLibrary ? `
  <section class="start">
    ${Views.heart()}
    <h1>Your Library folder is not there</h1>
    <p>Looked for <strong>${esc(missingLibrary)}</strong>.</p>
    <p>If it is on Google Drive or a USB drive, start Google Drive or plug the drive in, then try again.</p>
    <button class="btn primary big" data-act="reopen">Try again</button>
    <button class="btn big" data-act="choose">Choose a different folder</button>
  </section>` : `
  <section class="start">
    ${Views.heart()}
    <h1>Welcome to Layer List</h1>
    <p>It keeps track of what you print, what it costs you, and what you earn.</p>
    <p>First, choose where to keep it all. It goes in one folder, called the Library.</p>
    <button class="btn primary big" data-act="makeLibrary">Make one in Documents</button>
    <button class="btn big" data-act="choose">Choose a folder</button>
    <p class="muted">Already have a Library, or want it on Google Drive? Pick Choose a folder.</p>
  </section>`);

const browserSettings = Views.settings;
Views.settings = () => browserSettings.call(Views).replace(
  '<button class="btn" data-act="choose">', '<button class="btn" data-act="showFolder">Open in File Explorer</button> $&') + `
  <section class="panel form narrow">
    <h2>Updates</h2>
    <div id="updateStatus">${updateStatus()}</div>
  </section>`;

/* ---------- Updates ---------- */

let update = { state: 'idle', version: '' };

function updateStatus() {
  const text = {
    idle: '', checking: 'Looking for a new version…', latest: 'This is the newest version.',
    downloading: `Downloading version ${update.next}… ${update.percent}%`,
    ready: `Version ${update.next} is ready.`, failed: update.reason,
  }[update.state];
  return `<p>You have version ${esc(update.version)}. ${esc(text)}</p>
    ${update.state === 'ready' ? '<button class="btn primary" data-act="updateInstall">Restart and update</button>'
      : `<button class="btn" data-act="updateCheck" ${['checking', 'downloading'].includes(update.state) ? 'disabled' : ''}>Check for updates</button>`}`;
}

function showUpdate(latest) {
  update = latest;
  if ($('#updateStatus')) $('#updateStatus').innerHTML = updateStatus();
  // A bar on every screen once a new version has been downloaded.
  if (update.state !== 'ready' || $('#updateBar')) return;
  const bar = document.createElement('div');
  bar.id = 'updateBar';
  bar.className = 'notice update-bar';
  bar.innerHTML = `<span>Layer List ${esc(update.next)} is ready to install. Your products stay as they are.</span>
    <button class="btn primary small">Restart and update</button><button class="btn small">Later</button>`;
  const [install, later] = $$('button', bar);
  install.addEventListener('click', () => attempt(() => disk('updateInstall')));
  later.addEventListener('click', () => { bar.hidden = true; }); // installs when the program closes
  $('.topbar').after(bar);
}
window.desktop.onUpdate(showUpdate);
disk('updateState').then(showUpdate);

document.addEventListener('DOMContentLoaded', () => { // app.js has made `actions` by now
  actions.makeLibrary = async () => startLibrary(new DiskFolder(await disk('makeDefault')));
  actions.updateCheck = async () => showUpdate(await disk('updateCheck'));
  actions.updateInstall = () => disk('updateInstall');
  actions.showFolder = () => disk('showFolder', Library.root.root, Library.root.names);
});
