/* model-files.js: turns an STL, 3MF or STEP file into one three.js shape.
   To support another type: add its ending to MODEL_TYPES and MODEL_ENDING in
   util.js and a reader to readModel() below. */
'use strict';

/* The STEP reader (occt-import-js, OpenCascade), only downloaded for STEP files. */
const STEP_READER = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/';

async function readModel(file, THREE, STLLoader) {
  const type = file.name.match(/\.(\w+)$/)[1].toLowerCase();
  if (type === '3mf') return shape(THREE, await read3mf(file, THREE), file.name);
  if (type === 'step' || type === 'stp') return shape(THREE, await readStep(file), file.name);
  try { return new STLLoader().parse(await file.arrayBuffer()); }
  catch { throw new Error(`"${file.name}" is not a readable STL file.`); }
}

/* `corners`: x, y, z of every corner of every triangle, one after another. */
function shape(THREE, corners, fileName) {
  if (!corners.length) throw new Error(`"${fileName}" contains no 3D shape.`);
  return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(Float32Array.from(corners), 3));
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

  // Bambu Studio: leave out parts that are not printed (modifiers, blockers).
  const helpers = new Set();
  const config = find('Metadata/model_settings.config') && parse(find('Metadata/model_settings.config').data);
  if (config) {
    for (const part of tags(config, 'part')) {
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

  const corners = [];
  const point = new THREE.Vector3();
  function add(path, id, matrix, depth = 0) {
    const object = objects.get(`${path}|${id}`);
    if (!object || depth > 20) return; // 20: guards against objects that contain themselves
    const mesh = child(object, 'mesh');
    if (mesh) {
      const vertices = tags(mesh, 'vertex').map(v => {
        point.set(+v.getAttribute('x'), +v.getAttribute('y'), +v.getAttribute('z')).applyMatrix4(matrix);
        return [point.x, point.y, point.z];
      });
      for (const t of tags(mesh, 'triangle')) {
        const three = ['v1', 'v2', 'v3'].map(v => vertices[+t.getAttribute(v)]);
        if (three.every(Boolean)) corners.push(...three[0], ...three[1], ...three[2]);
      }
    }
    for (const part of tags(object, 'component')) {
      const partId = part.getAttribute('objectid');
      if (helpers.has(`${id}|${partId}`)) continue;
      add(clean(attribute(part, 'path') ?? path), partId, matrix.clone().multiply(placement(part)), depth + 1);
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
  if (!corners.length) {
    // Sliced files (.gcode.3mf) hold printer instructions and a picture only.
    const error = new Error(`"${file.name}" has no 3D shape inside. It may be an already sliced file; save the project itself as 3MF to see it here.`);
    const picture = find('Metadata/plate_1.png');
    if (picture) error.picture = new Blob([picture.data], { type: 'image/png' });
    throw error;
  }
  return corners;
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
      const corners = [];
      for (const mesh of result.success ? result.meshes : []) {
        const p = mesh.attributes.position.array;
        for (const i of mesh.index.array) corners.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      }
      const packed = Float32Array.from(corners);
      postMessage({ success: result.success, corners: packed }, [packed.buffer]);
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
    if (answer.success) return answer.corners;
    if (answer.reason) console.warn('STEP reader:', answer.reason);
    throw new Error(answer.started === false
      ? 'The STEP reader could not be loaded. Check your internet connection.'
      : `"${file.name}" is not a readable STEP file.`);
  } finally {
    worker.terminate();
  }
}
