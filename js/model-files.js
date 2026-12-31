/* model-files.js: turns an STL, 3MF or STEP file into a list of parts, so that
   each part can have its own colour:
     [{ key, name, corners, filament }]
   key: stays the same as long as the file does. corners: x, y, z of every
   corner of every triangle (Float32Array). filament: number of the filament
   that Bambu Studio chose (1, 2, ...), if the file says so.
   To support another type: add its ending to MODEL_TYPES and MODEL_ENDING in
   util.js and a reader to readModel() below. */
'use strict';

/* The STEP reader (occt-import-js, OpenCascade), only downloaded for STEP files. */
const STEP_READER = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/';

const MOST_PARTS = 60; // more than this and the smallest ones are taken together

async function readModel(file, THREE, STLLoader) {
  const type = file.name.match(/\.(\w+)$/)[1].toLowerCase();
  let parts;
  if (type === '3mf') parts = await read3mf(file, THREE);
  else if (type === 'step' || type === 'stp') parts = await readStep(file);
  else {
    try { parts = [{ key: 'all', name: '', corners: new STLLoader().parse(await file.arrayBuffer()).attributes.position.array }]; }
    catch { throw new Error(`"${file.name}" is not a readable STL file.`); }
  }
  parts = parts.filter(p => p.corners.length);
  if (!parts.length) throw new Error(`"${file.name}" contains no 3D shape.`);
  // A file with one shape may still hold loose pieces, like letters on a sign.
  if (parts.length === 1) parts = loosePieces(parts[0].corners).map(p => ({ ...p, filament: parts[0].filament }));
  parts = takeSmallOnesTogether(parts);

  // Give every part a name of its own.
  const used = new Map();
  for (const [i, part] of parts.entries()) {
    const name = part.name || `Part ${i + 1}`;
    const times = (used.get(name) ?? 0) + 1;
    used.set(name, times);
    part.name = times === 1 ? name : `${name} (${times})`;
  }
  return parts;
}

/* Split triangles into groups that do not touch each other. Two triangles
   touch when they share a corner. */
function loosePieces(corners) {
  const count = corners.length / 3;
  const whole = [{ key: 'all', name: '', corners }];
  if (count > 6000000) return whole; // over 2 million triangles: takes too long

  // Find corners at exactly the same place, with a simple hash table.
  let size = 1;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const values = Float32Array.from(corners, v => v + 0); // + 0 turns -0 into 0
  const bits = new Int32Array(values.buffer);
  const group = new Int32Array(count); // each corner points to another of its group
  const top = i => {
    while (group[i] !== i) { group[i] = group[group[i]]; i = group[i]; }
    return i;
  };
  for (let i = 0; i < count; i++) {
    const [a, b, c] = [bits[i * 3], bits[i * 3 + 1], bits[i * 3 + 2]];
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791));
    slot = (slot ^ (slot >>> 15)) & (size - 1);
    group[i] = i;
    for (;; slot = (slot + 1) & (size - 1)) {
      const other = table[slot];
      if (other === -1) { table[slot] = i; break; }
      if (bits[other * 3] === a && bits[other * 3 + 1] === b && bits[other * 3 + 2] === c) { group[i] = top(other); break; }
    }
  }
  for (let i = 0; i < count; i += 3) {
    const first = top(i);
    group[top(i + 1)] = first;
    group[top(i + 2)] = first;
  }

  const pieces = new Map(); // group -> numbers of its triangles
  for (let i = 0; i < count; i += 3) {
    const g = top(i);
    if (!pieces.has(g)) pieces.set(g, []);
    pieces.get(g).push(i);
  }
  // Thousands of pieces means the triangles are not joined up in this file.
  if (pieces.size === 1 || pieces.size > 5000) return whole;
  return [...pieces.values()].map((triangles, n) => {
    const own = new Float32Array(triangles.length * 9);
    triangles.forEach((i, at) => own.set(corners.subarray(i * 3, i * 3 + 9), at * 9));
    return { key: `piece-${n + 1}`, name: '', corners: own };
  });
}

function takeSmallOnesTogether(parts) {
  if (parts.length <= MOST_PARTS) return parts;
  const big = new Set([...parts].sort((a, b) => b.corners.length - a.corners.length).slice(0, MOST_PARTS - 1));
  const small = parts.filter(p => !big.has(p));
  const corners = new Float32Array(small.reduce((sum, p) => sum + p.corners.length, 0));
  let at = 0;
  for (const part of small) { corners.set(part.corners, at); at += part.corners.length; }
  return [...parts.filter(p => big.has(p)), { key: 'small', name: `${small.length} small parts`, corners }];
}

/* ---------- 3MF ----------
   A .zip with one or more .model files (XML). Each has numbered objects, made
   of triangles or of other objects ("components"), and the main one lists
   which objects are on the plate and where. Bambu Studio and Orca keep the
   triangles in separate files and refer to them with a "path". */

async function read3mf(file, THREE) {
  let entries;
  try { entries = await Zip.read(file, name => /\.(model|rels|config)$|plate_1\.png$/i.test(name)); }
  catch (error) { throw new Error(`"${file.name}" is not a readable 3MF file. ${error.message}`); }

  const parse = data => {
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(data), 'text/xml');
    return xml.getElementsByTagName('parsererror').length ? null : xml;
  };
  const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  const child = (node, name) => [...node.children].find(c => c.localName === name);
  const attribute = (node, name) => [...node.attributes].find(a => a.localName === name)?.value;
  const clean = path => String(path).replace(/^\//, '').toLowerCase();
  const find = path => entries.find(e => clean(e.name) === clean(path));

  const objects = new Map(); // "path|id" -> object element
  const models = new Map();  // path -> XML
  for (const entry of entries.filter(e => /\.model$/i.test(e.name))) {
    const xml = parse(entry.data);
    if (!xml) throw new Error(`"${file.name}" is damaged.`);
    models.set(clean(entry.name), xml);
    for (const object of tags(xml, 'object')) objects.set(`${clean(entry.name)}|${object.getAttribute('id')}`, object);
  }

  // Which .model file is the main one is written in _rels/.rels.
  const rels = find('_rels/.rels') && parse(find('_rels/.rels').data);
  const target = rels && tags(rels, 'Relationship').find(r => /3dmodel$/i.test(r.getAttribute('Type')))?.getAttribute('Target');
  const main = [clean(target ?? ''), '3d/3dmodel.model', ...models.keys()].find(path => models.has(path));

  // Bambu Studio: leave out parts that are not printed (modifiers, blockers),
  // and read the names and filament numbers of the others.
  const helpers = new Set();
  const details = new Map(); // "object id" or "object id|part id" -> { name, extruder }
  const read = node => Object.fromEntries([...node.children].filter(c => c.localName === 'metadata')
    .map(m => [m.getAttribute('key'), m.getAttribute('value')]));
  const config = find('Metadata/model_settings.config') && parse(find('Metadata/model_settings.config').data);
  if (config) {
    for (const object of tags(config, 'object')) details.set(object.getAttribute('id'), read(object));
    for (const part of tags(config, 'part')) {
      details.set(`${part.parentNode.getAttribute('id')}|${part.getAttribute('id')}`, read(part));
      const kind = part.getAttribute('subtype');
      if (kind && kind !== 'normal_part') helpers.add(`${part.parentNode.getAttribute('id')}|${part.getAttribute('id')}`);
    }
  }

  // "a b c ..." (12 numbers) -> position and rotation.
  const placement = node => {
    const m = (node.getAttribute('transform') ?? '').trim().split(/\s+/).map(Number);
    const matrix = new THREE.Matrix4();
    if (m.length === 12 && m.every(Number.isFinite)) matrix.set(m[0], m[3], m[6], m[9], m[1], m[4], m[7], m[10], m[2], m[5], m[8], m[11], 0, 0, 0, 1);
    return matrix;
  };

  const parts = [];
  const point = new THREE.Vector3();
  // `parent`: id of the object that this one is a part of.
  function add(path, id, matrix, depth = 0, parent = null) {
    const object = objects.get(`${path}|${id}`);
    if (!object || depth > 20) return; // 20: guards against objects that contain themselves
    const mesh = child(object, 'mesh');
    if (mesh) {
      const corners = [];
      const vertices = tags(mesh, 'vertex').map(v => {
        point.set(+v.getAttribute('x'), +v.getAttribute('y'), +v.getAttribute('z')).applyMatrix4(matrix);
        return [point.x, point.y, point.z];
      });
      for (const t of tags(mesh, 'triangle')) {
        const three = ['v1', 'v2', 'v3'].map(v => vertices[+t.getAttribute(v)]);
        if (three.every(Boolean)) corners.push(...three[0], ...three[1], ...three[2]);
      }
      const whole = details.get(parent ?? id) ?? {};
      const own = details.get(`${parent}|${id}`) ?? {};
      const same = parts.filter(p => p.object === `${path}|${id}`).length; // copies of one object
      parts.push({
        object: `${path}|${id}`, key: `${path}|${id}|${same + 1}`, corners: Float32Array.from(corners),
        name: own.name || object.getAttribute('name') || whole.name || '',
        filament: Number(own.extruder) || Number(whole.extruder) || null,
      });
    }
    for (const part of tags(object, 'component')) {
      const partId = part.getAttribute('objectid');
      if (helpers.has(`${id}|${partId}`)) continue;
      add(clean(attribute(part, 'path') ?? path), partId, matrix.clone().multiply(placement(part)), depth + 1, id);
    }
  }

  if (main) {
    const xml = models.get(main);
    const unit = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[xml.documentElement.getAttribute('unit')] ?? 1;
    const scale = new THREE.Matrix4().makeScale(unit, unit, unit);
    const build = child(xml.documentElement, 'build');
    const items = build ? tags(build, 'item') : [];
    const printed = items.filter(item => attribute(item, 'printable') !== '0');
    for (const item of printed.length ? printed : items) {
      add(clean(attribute(item, 'path') ?? main), item.getAttribute('objectid'), scale.clone().multiply(placement(item)));
    }
  }
  if (!parts.some(p => p.corners.length)) {
    // Sliced files (.gcode.3mf) hold printer instructions and a picture only.
    const error = new Error(`"${file.name}" has no 3D shape inside. It may be an already sliced file; save the project itself as 3MF to see it here.`);
    const picture = find('Metadata/plate_1.png');
    if (picture) error.picture = new Blob([picture.data], { type: 'image/png' });
    throw error;
  }
  return parts;
}

/* ---------- STEP ----------
   STEP holds exact curves, which have to be turned into triangles first. That
   is heavy work, so it runs in the background and the app stays usable. */

/* This function runs in the background worker, not in the page. */
function stepWorkerMain(folder) {
  onmessage = async event => {
    let started = false;
    try {
      importScripts(folder + 'occt-import-js.js');
      const reader = await occtimportjs({ locateFile: name => folder + name });
      started = true;
      const result = reader.ReadStepFile(new Uint8Array(event.data), {
        linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.4,
      });
      const parts = (result.success ? result.meshes : []).map((mesh, n) => {
        const p = mesh.attributes.position.array;
        const corners = new Float32Array(mesh.index.array.length * 3);
        mesh.index.array.forEach((i, at) => corners.set([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], at * 3));
        return { key: `solid-${n + 1}`, name: mesh.name || '', corners };
      });
      postMessage({ success: result.success, parts }, parts.map(part => part.corners.buffer));
    } catch (error) { postMessage({ started, reason: String(error) }); }
  };
}

/* A page opened from disk may not start a worker from a file, so the function
   above is passed on as text. (The desktop program has its own way.) */
let openStepWorker = () => {
  const address = URL.createObjectURL(new Blob([`(${stepWorkerMain})(${JSON.stringify(STEP_READER)})`], { type: 'text/javascript' }));
  const worker = new Worker(address);
  setTimeout(() => URL.revokeObjectURL(address), 10000);
  return worker;
};

async function readStep(file) {
  const bytes = await file.arrayBuffer();
  const worker = openStepWorker();
  try {
    const answer = await new Promise((resolve, reject) => {
      worker.onmessage = event => resolve(event.data);
      worker.onerror = event => reject(new Error(event.message || 'The STEP reader did not start.'));
      worker.postMessage(bytes, [bytes]);
    });
    if (answer.success) return answer.parts;
    if (answer.reason) console.warn('STEP reader:', answer.reason);
    throw new Error(answer.started === false
      ? 'The STEP reader could not be loaded. Check your internet connection.'
      : `"${file.name}" is not a readable STEP file.`);
  } finally {
    worker.terminate();
  }
}
