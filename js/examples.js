/* examples.js: three toys to try the app with, made when you ask for them.
   Their 3D files are not stored anywhere: they are worked out here, from
   nothing but balls, and saved as ordinary 3MF files.
   A product with `example: true` can be removed again with one button. */
'use strict';

const Examples = (() => {

  /* ---------- Shapes ----------
     A shape is { points: [[x, y, z]], faces: [[a, b, c]] } in millimetres. */

  /* A ball, flat where it touches the plate. `stretch` makes it wider or
     lower; `box` pulls it apart into a block with round edges. */
  function ball(radius, [x, y, z], { detail = 12, stretch = [1, 1, 1], box = 0 } = {}) {
    const around = detail * 2;
    const points = [];
    const faces = [];
    const push = v => v + Math.sign(Math.round(v * 1e6)) * box;
    for (let i = 0; i <= detail; i++) {
      for (let j = 0; j < around; j++) {
        const [down, turn] = [(Math.PI * i) / detail, (2 * Math.PI * (j + 0.5)) / around];
        const at = [Math.sin(down) * Math.cos(turn), Math.sin(down) * Math.sin(turn), Math.cos(down)].map((v, k) => push(v * radius * stretch[k]));
        points.push([x + at[0], y + at[1], z + at[2]]);
        if (i === detail) continue;
        const [a, b, c, d] = [i * around + j, i * around + ((j + 1) % around), (i + 1) * around + j, (i + 1) * around + ((j + 1) % around)];
        faces.push([a, c, d], [a, d, b]);
      }
    }
    return { points, faces };
  }
  const onPlate = shape => ({ ...shape, points: shape.points.map(([x, y, z]) => [x, y, Math.max(0, z)]) });
  const join = shapes => shapes.reduce((all, s) => {
    const start = all.points.length;
    all.points.push(...s.points);
    for (const f of s.faces) all.faces.push(f.map(n => n + start));
    return all;
  }, { points: [], faces: [] });
  /* A point on a ball: `turn` around, `up` from the middle, in radians. */
  const on = ([x, y, z], radius, turn, up) => [x + radius * Math.cos(up) * Math.cos(turn), y + radius * Math.cos(up) * Math.sin(turn), z + radius * Math.sin(up)];

  /* ---------- The toys: lists of [name of the part, number of the filament, shape] ---------- */

  function octopus() {
    const middle = [0, 0, 21];
    const [arms, suckers] = [[], []];
    for (let k = 0; k < 8; k++) {
      let way = (k * Math.PI) / 4 + Math.PI / 8;
      let [x, y] = [15 * Math.cos(way), 15 * Math.sin(way)];
      for (let j = 0; j < 7; j++) {
        const radius = 7.2 - j * 0.72;
        (j % 2 ? suckers : arms).push(onPlate(ball(radius, [x, y, radius * 0.72], { detail: 10, stretch: [1, 1, 0.9] })));
        way += k % 2 ? 0.3 : -0.3;
        x += radius * 1.12 * Math.cos(way);
        y += radius * 1.12 * Math.sin(way);
      }
    }
    const front = -Math.PI / 2 + 0.35;
    const pair = (radius, distance, side, up, more) => join([-side, side].map(s => ball(radius, on(middle, distance, front + s, up), { detail: 10, ...more })));
    return [
      ['Head', 1, onPlate(ball(20, middle, { detail: 24 }))], ['Arms', 1, join(arms)], ['Suckers', 2, join(suckers)],
      ['Eyes', 3, pair(3.7, 18.6, 0.38, 0.16)], ['Sparkle', 4, pair(1.3, 21.7, 0.36, 0.26)], ['Cheeks', 2, pair(2.7, 18.7, 0.72, -0.12, { stretch: [1, 1, 0.7] })],
    ];
  }

  function worm() {
    const sizes = [7.5, 9, 10, 10.6, 10.8, 10.8, 10.8, 11.2, 14.5];
    const body = [[], []];
    let head;
    sizes.forEach((radius, i) => {
      const t = i / (sizes.length - 1);
      head = [-52 + 104 * t + (i === 8 ? 5 : 0), 13 * Math.sin(t * 2 * Math.PI), radius * 0.82];
      body[i % 2].push(onPlate(ball(radius, head, { detail: 16, stretch: [1, 1.08, 0.98] })));
    });
    const feelers = [-1, 1].flatMap(side => {
      const at = up => [head[0] + 0.1 * up, head[1] + side * 0.38 * up, head[2] + 0.92 * up];
      return [...Array.from({ length: 12 }, (_, i) => ball(1.3, at(13 + i * 0.8), { detail: 6 })), ball(2.9, at(23.5), { detail: 8 })];
    });
    return [
      ['Segments A', 1, join(body[0])], ['Segments B', 2, join(body[1])], ['Feelers', 2, join(feelers)],
      ['Eyes', 3, join([-1.35, -0.45].map(turn => ball(3.3, on(head, 13.5, turn, 0.32), { detail: 10 })))],
      ['Sparkle', 4, join([-1.3, -0.4].map(turn => ball(1.15, on(head, 16.1, turn, 0.44), { detail: 8 })))],
    ];
  }

  /* Eight blocks. The upper four are folding open. */
  function cube() {
    const blocks = [[], []];
    for (const i of [0, 1]) for (const j of [0, 1]) for (const k of [0, 1]) {
      const block = ball(3.4, [(i - 0.5) * 19.8, (j - 0.5) * 19.8, k * 19.8 + 9.5], { detail: 9, box: 6.1 });
      if (k) {
        const [edge, turn] = i ? [19.4, 0.56] : [-19.4, -0.56];
        block.points = block.points.map(([x, y, z]) => [edge + (x - edge) * Math.cos(turn) + (z - 19.4) * Math.sin(turn), y, 19.4 - (x - edge) * Math.sin(turn) + (z - 19.4) * Math.cos(turn)]);
      }
      blocks[(i + j + k) % 2].push(block);
    }
    return [['Blocks A', 1, join(blocks[0])], ['Blocks B', 2, join(blocks[1])]];
  }

  /* ---------- As a 3MF file: a .zip with the shapes written out as text ---------- */

  function threeMf(parts) {
    const text = value => new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?>' + value);
    const mesh = ({ points, faces }) => `<mesh><vertices>${points.map(p => { const [x, y, z] = p.map(v => +v.toFixed(2)); return `<vertex x="${x}" y="${y}" z="${z}"/>`; }).join('')}</vertices><triangles>${faces.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh>`;
    return Zip.create([
      { name: '_rels/.rels', data: text('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
      { name: '[Content_Types].xml', data: text('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>') },
      { name: '3D/3dmodel.model', data: text(`<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${parts.map(([name, , shape], i) => `<object id="${i + 1}" name="${name}" type="model">${mesh(shape)}</object>`).join('')}</resources><build>${parts.map((_, i) => `<item objectid="${i + 1}"/>`).join('')}</build></model>`) },
      // The number of the filament, the way Bambu Studio writes it down.
      { name: 'Metadata/model_settings.config', data: text(`<config>${parts.map(([name, filament], i) => `<object id="${i + 1}"><metadata key="name" value="${name}"/><metadata key="extruder" value="${filament}"/></object>`).join('')}</config>`) },
    ]);
  }

  /* ---------- As products ---------- */

  // filaments: [catalogue id, grams]. made and sold: [days ago, number].
  const TOYS = [
    { name: 'Pocket octopus', shape: octopus, filaments: [['bambu-10204-refill', 34], ['bambu-11201-refill', 16], ['bambu-10101-refill', 2], ['bambu-10100-refill', 1]],
      minutes: 190, retail: 15, materials: [{ name: 'Keyring', costEach: 0.35, qty: 1 }], made: [[9, 4], [6, 3], [3, 4], [0.1, 1]], sold: [[4, 2], [1, 3]] },
    { name: 'Wiggle worm', shape: worm, filaments: [['bambu-11502-refill', 22], ['bambu-11500-refill', 18], ['bambu-10101-refill', 2], ['bambu-10100-refill', 1]],
      minutes: 145, retail: 12, pack: 30, made: [[8, 5], [5, 4], [2, 5]], sold: [[4, 1], [1, 4]] },
    { name: 'Fold cube', shape: cube, filaments: [['bambu-10700-refill', 24], ['bambu-11700-refill', 24]],
      minutes: 170, retail: 14, made: [[7, 3], [3, 3]], sold: [[1, 2]] },
  ];

  function data(toy) {
    const ago = days => new Date(Date.now() - days * 864e5).toISOString();
    const filaments = toy.filaments.map(([id, grams], i) => {
      const entry = Catalog.get(id) ?? DEFAULT_CATALOG.filaments.find(e => e.id === id);
      return { id: `line-${i + 1}`, filamentId: entry.id, type: entry.line, color: entry.color, hex: entry.hex, grams };
    });
    const product = {
      name: toy.name, example: true, filaments, minutesPerItem: toy.minutes, materials: toy.materials ?? [],
      notes: 'One of the example toys that come with Layer List.',
      print: { layerHeight: '0.2 mm', infill: '15%', supports: 'None' },
      prices: { retail: { price: toy.retail }, kidsPack: { price: toy.pack ?? null, qty: 3 } },
      // used: {} = these were never taken off your rolls.
      history: toy.made.map(([days, qty]) => ({ id: newId(), at: ago(days), qty, used: {} })),
    };
    const { perItem } = Costs.perItem(normalizeProduct(product), Library.settings);
    const channel = Library.settings.channels[0]?.name ?? '';
    product.sales = toy.sold.map(([days, qty]) => ({ id: newId(), sale: `example-${days}`, at: ago(days), option: 'retail', qty, items: qty, price: toy.retail, fee: 0, cost: perItem === null ? null : perItem * qty, channel }));
    return product;
  }

  return {
    list: () => Library.products.filter(p => p.data.example),
    async add() {
      for (const toy of TOYS) {
        const product = await Library.create(data(toy));
        await Library.saveFiles(product, [{ name: `${toy.name}.3mf`, content: await threeMf(toy.shape()) }]);
      }
    },
    async remove() { for (const product of this.list()) await Library.deleteProduct(product); },
  };
})();
