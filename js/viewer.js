/* viewer.js: 3D preview and thumbnails, using three.js from the CDN that is
   listed in index.html. Everything else in the app works without internet. */
'use strict';

const Viewer = {
  _lib: null,

  /* Download three.js the first time it is needed. */
  _load() {
    this._lib ??= Promise.all([import('three'), import('three/STLLoader'), import('three/OrbitControls')])
      .then(([THREE, { STLLoader }, { OrbitControls }]) => ({ THREE, STLLoader, OrbitControls }))
      .catch(error => {
        this._lib = null; // try again next time
        console.error(error);
        throw new Error('The 3D viewer could not be downloaded. Check your internet connection.');
      });
    return this._lib;
  },

  /* Use the filament colour when it is a colour name the browser knows
     ("black", "Orange", "#ff8800"), otherwise a neutral green. */
  _color(THREE, name) {
    const color = new THREE.Color(cssColor(name) ? getComputedColor(cssColor(name)) : '#5aa9a2');
    // Pure black and pure white hide the shape, so pull them in a little.
    const hsl = color.getHSL({});
    return color.setHSL(hsl.h, hsl.s, Math.min(0.85, Math.max(0.16, hsl.l)));
  },

  /* 3D file -> scene with the model standing on a floor grid.
     `colorOf(part)` gives the colour of a part: a hex code or a colour name. */
  async _scene(file, colorOf, withGrid) {
    const { THREE, STLLoader } = await this._load();
    const parts = await readModel(file, THREE, STLLoader); // see model-files.js
    const box = new THREE.Box3();
    const meshes = parts.map(part => {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(part.corners, 3));
      // Work out the surface directions from the shape itself: some programs
      // save files without them, and those would show up solid black.
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      box.union(geometry.boundingBox);
      const material = new THREE.MeshStandardMaterial({ roughness: 0.65, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.part = { key: part.key, name: part.name, filament: part.filament ?? null };
      return mesh;
    });
    const size = box.getSize(new THREE.Vector3());
    if (!Number.isFinite(size.length()) || size.length() === 0) throw new Error(`"${file.name}" contains no 3D shape.`);
    for (const mesh of meshes) mesh.position.set(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -box.min.z);
    const paint = newColorOf => meshes.forEach(mesh => mesh.material.color.copy(this._color(THREE, newColorOf(mesh.userData.part))));
    paint(colorOf);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#ffffff', '#8c98a8', 2.2));
    scene.add(...meshes);

    let grid = null;
    if (withGrid) {
      const step = size.length() > 60 ? 10 : 1; // each square is 10 mm (1 mm for tiny parts)
      const width = Math.ceil((Math.max(size.x, size.y) * 1.6) / (step * 2)) * step * 2;
      grid = new THREE.GridHelper(width, Math.min(200, width / step), '#8f7355', '#8f7355');
      Object.assign(grid.material, { transparent: true, opacity: 0.22 });
      grid.rotation.x = Math.PI / 2; // 3D printing uses Z as "up"
      grid.position.z = -size.length() * 0.002;
      scene.add(grid);
    }

    const camera = new THREE.PerspectiveCamera(35, 1, size.length() / 500, size.length() * 50);
    camera.up.set(0, 0, 1);
    const lamp = new THREE.DirectionalLight('#ffffff', 2.4);
    scene.add(lamp, lamp.target);
    const center = new THREE.Vector3(0, 0, size.z / 2);
    lamp.target.position.copy(center);

    const frame = () => { // look at the whole model from the front right
      const distance = (size.length() / 2) / Math.sin(THREE.MathUtils.degToRad(35 / 2)) * 1.05 / Math.min(1, camera.aspect);
      camera.position.copy(center).add(new THREE.Vector3(0.55, -0.95, 0.6).normalize().multiplyScalar(distance));
      camera.lookAt(center);
    };
    const render = renderer => { // the light follows the camera
      lamp.position.copy(camera.position).add(new THREE.Vector3(size.length() * 0.5, 0, size.length()));
      renderer.render(scene, camera);
    };
    const dispose = () => { meshes.forEach(m => { m.geometry.dispose(); m.material.dispose(); }); grid?.geometry.dispose(); grid?.material.dispose(); };
    return { THREE, scene, camera, center, size, grid, meshes, paint, frame, render, dispose };
  },

  /* `alpha`: see-through, so that the page gives the background. */
  _renderer(THREE) {
    try { return new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
    catch { throw new Error('3D is switched off in this browser (WebGL is not available).'); }
  },

  /* Draw a scene into a small off-screen picture. */
  async _picture(view, width = 640, height = 480) {
    const renderer = this._renderer(view.THREE);
    const oldAspect = view.camera.aspect;
    try {
      renderer.setSize(width, height, false);
      view.camera.aspect = width / height;
      view.camera.updateProjectionMatrix();
      if (view.grid) view.grid.visible = false;
      view.render(renderer);
      return await new Promise((resolve, reject) => renderer.domElement.toBlob(
        blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'));
    } finally {
      if (view.grid) view.grid.visible = true;
      view.camera.aspect = oldAspect;
      view.camera.updateProjectionMatrix();
      renderer.dispose();
      renderer.forceContextLoss();
    }
  },

  /* Make a thumbnail, from `angle` ({ eye, target }, see angle() below) or from
     the standard angle. Returns a PNG blob. */
  async thumbnail(file, colorOf, angle = null) {
    let view;
    try { view = await this._scene(file, colorOf, false); }
    catch (error) {
      if (error.picture) return error.picture; // a sliced 3MF brings its own
      throw error;
    }
    try {
      view.camera.aspect = 640 / 480;
      view.frame();
      if (angle) {
        view.camera.position.fromArray(angle.eye);
        view.camera.lookAt(...angle.target);
      }
      return await this._picture(view);
    } finally {
      view.dispose();
    }
  },

  /* Show a model you can rotate and zoom inside `container`.
     `onPick(part)` is called when a part is clicked. Returns { size, parts,
     paint(colorOf), highlight(key), reset(), snapshot(), angle(), destroy() }. */
  async open(container, file, colorOf, onPick) {
    const view = await this._scene(file, colorOf, true);
    const { OrbitControls } = await this._load();
    let renderer;
    try { renderer = this._renderer(view.THREE); } catch (error) { view.dispose(); throw error; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.replaceChildren(renderer.domElement);

    const controls = new OrbitControls(view.camera, renderer.domElement);
    controls.target.copy(view.center);
    controls.minDistance = view.size.length() * 0.05;
    controls.maxDistance = view.size.length() * 15;
    const draw = () => view.render(renderer);
    controls.addEventListener('change', draw);

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (!w || !h) return;
      renderer.setSize(w, h);
      view.camera.aspect = w / h;
      view.camera.updateProjectionMatrix();
      draw();
    };
    const observer = new ResizeObserver(resize);
    const reset = () => { view.frame(); controls.target.copy(view.center); controls.update(); draw(); };
    resize();
    reset();
    observer.observe(container);

    // A click picks the part under the mouse; dragging only turns the model.
    let pressed = null;
    const canvas = renderer.domElement;
    canvas.addEventListener('pointerdown', event => { pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : null; });
    canvas.addEventListener('pointerup', event => {
      if (!pressed || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 4) return;
      const area = canvas.getBoundingClientRect();
      const ray = new view.THREE.Raycaster();
      ray.setFromCamera(new view.THREE.Vector2(((event.clientX - area.left) / area.width) * 2 - 1, 1 - ((event.clientY - area.top) / area.height) * 2), view.camera);
      const [hit] = ray.intersectObjects(view.meshes, false);
      if (hit) onPick?.(hit.object.userData.part);
    });

    return {
      size: view.size,
      parts: view.meshes.map(mesh => mesh.userData.part),
      paint: newColorOf => { view.paint(newColorOf); draw(); },
      highlight: key => {
        for (const mesh of view.meshes) mesh.material.emissive.set(mesh.userData.part.key === key ? '#8a4a2a' : '#000000');
        draw();
      },
      angle: () => ({ eye: view.camera.position.toArray(), target: controls.target.toArray() }),
      reset,
      snapshot: () => this._picture(view),
      destroy: () => {
        observer.disconnect();
        controls.dispose();
        view.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
      },
    };
  },
};

/* Let the browser turn any CSS colour into rgb(), which three.js understands. */
function getComputedColor(name) {
  const probe = document.createElement('span');
  probe.style.color = name;
  document.body.append(probe);
  const rgb = getComputedStyle(probe).color;
  probe.remove();
  return /^rgb/.test(rgb) ? rgb.replace(/rgba\(([^,]+,[^,]+,[^,]+),.*\)/, 'rgb($1)') : '#5aa9a2';
}
