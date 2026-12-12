import * as T from './vendor/three.module.min.js';

export function canvasMap(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function skin(rows, mat, wrap = false) {
  const pos = [],
    index = [],
    n = rows[0].length;
  rows.forEach((row, j) =>
    row.forEach((p, i) => {
      pos.push(...p);
      if (j && (i || wrap)) {
        const a = j * n + i,
          b = i ? a - 1 : a + n - 1;
        index.push(b - n, b, a, a, a - n, b - n);
      }
    }),
  );
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return new T.Mesh(g, mat);
}

export function coupe(coast) {
  const car = new T.Group();
  // Distorted horizon, dark foliage and sunlit sea in the lacquer and windows.
  const env = canvasMap(1024, 512, (c, w, h) => {
    c.fillStyle = '#504c47';
    c.fillRect(0, 0, w, h);
    c.drawImage(coast.image, 0, 0, 1024, 312);
    c.fillStyle = '#e7e0ca';
    c.fillRect(0, 268, 1024, 6);
    c.fillStyle = '#242d2a';
    for (let i = 0; i < 38; i++) c.fillRect(i * 17, 210 + 25 * Math.sin(i / 3) + 13 * Math.cos(i), 18, 74);
    c.fillRect(835, 208, 210, 90);
  });
  env.mapping = T.EquirectangularReflectionMapping;
  const enamel = (color, reflectivity, shine = 75) =>
    new T.MeshPhongMaterial({
      color,
      envMap: env,
      combine: T.MixOperation,
      reflectivity,
      shininess: shine,
      specular: 0x969696,
      side: T.DoubleSide,
    });
  const red = enamel(0xda130d, 0.18),
    cream = enamel(0xffefd1, 0.14),
    glass = enamel(0x0d1b25, 0.26, 120),
    rim = enamel(0x9b9d9c, 0.71),
    trim = enamel(0x101318, 0.08),
    tire = new T.MeshLambertMaterial({ color: 0x171719 }),
    lamp = enamel(0x9b0300, 0.1),
    amber = enamel(0xff7c00, 0.15);
  glass.specular.set(0x181818);
  glass.color.set(0x0b1216);
  glass.reflectivity = 0.17;
  lamp.emissive.set(0xff1803);
  lamp.emissiveIntensity = 0.22;
  const boxGeo = new T.BoxGeometry(),
    cylinder = new T.CylinderGeometry(1, 1, 1, 28);
  function put(g, m, x, y, z, w, h, d, parent = car) {
    const o = new T.Mesh(g, m);
    o.position.set(x, y, z);
    o.scale.set(w, h, d);
    parent.add(o);
    return o;
  }
  const box = (...args) => put(boxGeo, ...args);
  function disc(mat, x, y, z, r, d) {
    const o = put(cylinder, mat, x, y, z, r, d, r);
    o.rotation.x = Math.PI / 2;
    return o;
  }
  function line(mat, r, pts) {
    const g = new T.TubeGeometry(
      new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(...p))),
      Math.max(8, pts.length * 2),
      r,
      6,
    );
    car.add(new T.Mesh(g, mat));
  }
  // Loft the lower body along the two wheel arches.
  const shape = [
    [-2.08, 0.72, 0.61],
    [-2.02, 0.82, 0.71],
    [-1.85, 0.89, 0.77],
    [-1.37, 0.952, 0.85],
    [-0.75, 0.91, 0.86],
    [0, 0.895, 0.83],
    [0.64, 0.935, 0.85],
    [1.22, 0.976, 0.91],
    [1.68, 0.955, 0.92],
    [1.98, 0.89, 0.884],
    [2.04, 0.84, 0.838],
  ];
  const rows = [],
    stripe = [];
  for (let i = 0; i <= 120; i++) {
    const z = -2.08 + (4.12 * i) / 120;
    const k = shape.findIndex((v, j) => j > 0 && v[0] >= z - 1e-5),
      a = shape[k - 1],
      b = shape[k],
      t = (z - a[0]) / (b[0] - a[0]);
    const w = a[1] * (1 - t) + b[1] * t,
      y = a[2] * (1 - t) + b[2] * t;
    const arch = Math.abs(z) - 1.275,
      low = Math.abs(arch) < 0.401 ? 0.347 + Math.sqrt(0.161 - arch * arch) : 0.19;
    const fender = 0.102 * Math.exp(-arch * arch * 3);
    const half = [
      [0.58 * w, y - 0.019],
      [w * 0.79, y + fender - 0.02],
      [w * 0.92, y + fender - 0.052],
      [w * 0.986, y + fender - 0.116],
      [w, Math.max(y - 0.2, low)],
      [w * 0.98, Math.max(y - 0.43, low)],
      [w * 0.92, low],
      [0.69 * w, low],
    ];
    rows.push([
      ...half
        .slice()
        .reverse()
        .map(([x, y]) => [-x, y, z]),
      [0, y, z],
      ...half.map(([x, y]) => [x, y, z]),
    ]);
    stripe.push([-0.207, -0.028, 0.028, 0.207].map((x) => [x, y + 0.003 - (0.019 * Math.abs(x)) / (0.58 * w), z]));
  }
  car.add(skin(rows, red));
  for (let n of [0, 2])
    car.add(
      skin(
        stripe.map((p) => p.slice(n, n + 2)),
        cream,
      ),
    );
  box(trim, 0, 0.39, 0, 1.51, 0.36, 3.83);
  box(red, 0, 0.5, -1.98, 1.53, 0.39, 0.2);
  // Greenhouse, wraparound glazing and roof.
  const cabin = [
    [-0.99, 0.765, 0.86],
    [-0.88, 0.75, 0.944],
    [-0.343, 0.662, 1.386],
    [-0.242, 0.654, 1.423],
    [0.07, 0.653, 1.449],
    [0.48, 0.65, 1.439],
    [0.685, 0.655, 1.397],
    [1.42, 0.755, 0.958],
    [1.47, 0.76, 0.898],
  ];
  const top = cabin.map(([z, w, y]) => [
    [-w, 0.84, z],
    [-w * 0.94, y - 0.055, z],
    [-w * 0.863, y - 0.013, z],
    [0, y, z],
    [w * 0.863, y - 0.013, z],
    [w * 0.94, y - 0.055, z],
    [w, 0.84, z],
  ]);
  car.add(skin(top, glass));
  const roof = top.slice(2, 7).map((row) => row.slice(1, 6).map(([x, y, z]) => [x * 1.013, y + 0.016, z]));
  car.add(skin(roof, red));
  for (let i of [0, 2])
    car.add(
      skin(
        roof.map((row) =>
          [-0.207, -0.028, 0.028, 0.207]
            .slice(i, i + 2)
            .map((x) => [x, row[2][1] + 0.003 - Math.abs(x) * 0.024, row[2][2]]),
        ),
        cream,
      ),
    );
  for (const s of [-1, 1]) {
    const edge = top.map((row) => row[s === 1 ? 5 : 1]);
    line(red, 0.039, edge);
    line(
      rim,
      0.014,
      edge.map(([x, y, z]) => [x + s * 0.021, y - 0.017, z]),
    );
    line(rim, 0.018, [
      [0.745 * s, 0.868, -0.98],
      [0.78 * s, 0.863, 0.35],
      [0.77 * s, 0.91, 1.43],
    ]);
    line(trim, 0.025, [
      [s * 0.768, 0.85, 0.39],
      [s * 0.623, 1.37, 0.39],
    ]);
    car.add(
      skin(
        [
          [
            [s * 0.64, 1.378, 0.56],
            [s * 0.784, 0.861, 0.82],
          ],
          [
            [s * 0.646, 1.366, 0.72],
            [s * 0.808, 0.876, 1.52],
          ],
          [
            [s * 0.72, 0.975, 1.4],
            [s * 0.79, 0.91, 1.57],
          ],
        ],
        red,
      ),
    );
    box(rim, s * 0.94, 0.688, 0.37, 0.04, 0.036, 0.21);
    box(trim, s * 0.914, 0.252, 0, 0.072, 0.089, 1.75);
    box(rim, s * 0.94, 0.29, 0, 0.027, 0.028, 1.75);
    put(new T.SphereGeometry(1, 16, 10), red, s * 0.99, 0.956, -0.635, 0.146, 0.069, 0.083);
    box(trim, s * 0.896, 0.895, -0.636, 0.19, 0.043, 0.045);
    for (const z of [-1.275, 1.275]) {
      const group = new T.Group();
      car.add(group);
      group.position.set(s * 0.811, 0.36, z);
      function wheel(m, x, r, d) {
        put(cylinder, m, s * x, 0, 0, r, d, r, group).rotation.z = Math.PI * 0.5;
      }
      wheel(tire, 0, 0.357, 0.261);
      wheel(rim, 0.134, 0.246, 0.018);
      wheel(trim, 0.147, 0.207, 0.01);
      wheel(rim, 0.157, 0.085, 0.025);
      for (let j = 0; j < 8; j++) {
        const a = (j * Math.PI) / 4;
        box(rim, s * 0.16, 0.139 * Math.cos(a), 0.139 * Math.sin(a), 0.02, 0.134, 0.041, group).rotation.x = a;
      }
    }
  }
  // Heated rear window and its rubber seal.
  const wire = new T.MeshBasicMaterial({ color: 0x59463c });
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    box(wire, 0, 1.397 - 0.439 * t, 0.692 + 0.735 * t, 1.1 + 0.18 * t, 0.0038, 0.0038);
  }
  line(trim, 0.018, [
    [-0.7, 0.895, 1.46],
    [0, 0.905, 1.48],
    [0.7, 0.895, 1.46],
  ]);
  for (const idx of [0, 4]) line(rim, 0.018, roof[idx]);
  box(red, 0, 0.544, 1.98, 1.697, 0.569, 0.137);
  box(trim, 0, 0.651, 2.053, 1.616, 0.245, 0.052);
  box(rim, 0, 0.796, 2.048, 1.663, 0.024, 0.044);
  box(trim, 0, 0.408, 2.047, 1.792, 0.107, 0.116);
  box(rim, 0, 0.447, 2.064, 1.789, 0.049, 0.107);
  box(trim, 0, 0.263, 2, 1.524, 0.13, 0.115);
  for (const s of [-1, 1]) {
    for (const x of [0.491, 0.715]) {
      disc(rim, s * x, 0.65, 2.092, 0.107, 0.044);
      disc(x > 0.5 ? lamp : amber, s * x, 0.65, 2.117, 0.089, 0.036);
      disc(lamp, s * x, 0.65, 2.136, 0.064, 0.016);
    }
    disc(rim, s * 0.58, 0.22, 2.073, 0.067, 0.235);
    disc(trim, s * 0.58, 0.22, 2.195, 0.049, 0.02);
    disc(rim, s * 0.625, 0.597, -2.015, 0.15, 0.108);
    disc(cream, s * 0.625, 0.597, -2.081, 0.13, 0.033);
    box(cream, s * 0.117, 0.81, 2.052, 0.178, 0.06, 0.008);
  }
  const plate = canvasMap(384, 96, (c, w, h) => {
    c.fillStyle = '#fff7dd';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#144783';
    c.fillRect(0, 0, 32, h);
    c.fillRect(w - 32, 0, 32, h);
    c.textAlign = 'center';
    c.fillStyle = '#161c25';
    c.font = 'bold 80px sans-serif';
    c.fillText('PR  067', 192, 78);
  });
  put(new T.PlaneGeometry(), new T.MeshBasicMaterial({ map: plate }), 0, 0.646, 2.083, 0.603, 0.151, 1);
  // Combine fixed parts by finish to keep the mobile draw count small.
  const batches = new Map();
  car.updateMatrixWorld();
  car.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    if (!batches.has(o.material)) batches.set(o.material, { position: [], normal: [], uv: [] });
    const attrs = batches.get(o.material);
    for (const k in attrs) if (g.attributes[k]) attrs[k].push(...g.attributes[k].array);
  });
  car.clear();
  for (const [mat, attrs] of batches) {
    const g = new T.BufferGeometry();
    for (const k in attrs)
      if (k !== 'uv' || mat.map) g.setAttribute(k, new T.Float32BufferAttribute(attrs[k], k === 'uv' ? 2 : 3));
    const o = new T.Mesh(g, mat);
    o.castShadow = true;
    car.add(o);
  }
  car.brake = (on) => (lamp.emissiveIntensity = on ? 1.4 : 0.22);
  return car;
}
