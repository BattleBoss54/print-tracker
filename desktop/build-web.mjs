/* build-web.mjs: copies the app's screens into web/, adds desktop.js and puts
   the 3D viewer library next to them so the program works offline. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import vm from 'node:vm';
// The app itself is in the folder above this one.
const source = process.argv[2] ?? '..';
fs.rmSync('web', { recursive: true, force: true });
for (const item of ['css', 'js', 'index.html']) fs.cpSync(`${source}/${item}`, `web/${item}`, { recursive: true });
fs.copyFileSync('desktop.js', 'web/js/desktop.js');
fs.appendFileSync('web/css/style.css', `
/* Desktop program: the bar that offers a new version */
.update-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin: 0; border-radius: 0; padding: .6rem 1.5rem; }
.update-bar span { flex: 1; }
`);
fs.mkdirSync('web/three', { recursive: true });
for (const file of ['build/three.module.js', 'build/three.core.js', 'examples/jsm/loaders/STLLoader.js', 'examples/jsm/controls/OrbitControls.js']) {
  fs.copyFileSync(`node_modules/three/${file}`, 'web/three/' + file.split('/').pop());
}
// The reader for STEP files (LGPL: its licences go with it, as separate files).
fs.cpSync('node_modules/occt-import-js/dist', 'web/occt', { recursive: true });
// The STEP reader gets a file of its own, made from the function in model-files.js.
const worker = vm.runInNewContext(fs.readFileSync('web/js/model-files.js', 'utf8') + '\n;stepWorkerMain.toString()');
fs.writeFileSync('web/occt/worker.js', `(${worker})('/occt/');\n`);
fs.copyFileSync('node_modules/three/LICENSE', 'web/three/LICENSE');
// Browsers see Windows line endings as plain ones, and so must the checksum below.
let html = fs.readFileSync('web/index.html', 'utf8').replace(/\r\n/g, '\n');
html = html.replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/three@[^"]*\//g, '/three/')
  .replace('  <script src="js/app.js">', '  <script src="js/desktop.js"></script>\n  <script src="js/app.js">');
if (/https:/.test(html) || !html.includes('desktop.js')) throw new Error('index.html was not converted');
fs.writeFileSync('web/index.html', html);
const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
fs.writeFileSync('web/build-info.json', JSON.stringify({ importMapHash: 'sha256-' + crypto.createHash('sha256').update(map).digest('base64') }));
