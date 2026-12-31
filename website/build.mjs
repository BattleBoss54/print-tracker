/* Makes website/dist/layer-list: the folder to put on pixelloom.ca.
   It holds the download page, and in app/ the version for the browser.
   Run it again after changing the program:  node website/build.mjs
   Needs desktop/node_modules (run "npm ci" in the desktop folder once). */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const three = path.join(root, 'desktop', 'node_modules', 'three');
const out = path.join(here, 'dist', 'layer-list');
const app = path.join(out, 'app');

await rm(out, { recursive: true, force: true });
await cp(path.join(here, 'layer-list'), out, { recursive: true });
await mkdir(path.join(app, 'three'), { recursive: true });
for (const folder of ['js', 'css']) await cp(path.join(root, folder), path.join(app, folder), { recursive: true });
await cp(path.join(here, 'layer-list', 'assets', 'icon.png'), path.join(app, 'icon.png'));

// The 3D viewer comes along, instead of from another website.
const files = { 'three.module.js': 'build/three.module.js', 'three.core.js': 'build/three.core.js', 'STLLoader.js': 'examples/jsm/loaders/STLLoader.js', 'OrbitControls.js': 'examples/jsm/controls/OrbitControls.js', LICENSE: 'LICENSE' };
for (const [name, from] of Object.entries(files)) await cp(path.join(three, from), path.join(app, 'three', name));
const page = await readFile(path.join(root, 'index.html'), 'utf8');
const local = page.replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/three@[^"]*\/([^"/]+\.js)/g, './three/$1');
if (local.includes('cdn.jsdelivr.net') || local === page) throw new Error('The addresses of three.js in index.html have changed.');
await writeFile(path.join(app, 'index.html'), local);
console.log('Ready:', out);
