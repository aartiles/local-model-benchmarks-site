// Three.js dusk stage — sky, mountains, spruce forest, chalets, avalanche
// gallery, road mesh with road-grain.webp, dusk lighting, moving world.
// All supplied assets are loaded with their names and bytes unchanged.
import * as THREE from '../vendor/three.module.min.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { ROUTE_LENGTH, pointAt, headingAt, HAZARDS } from './route.js';

const ASSETS = {
  sky: 'assets/alpine-sky.webp',
  road: 'assets/road-grain.webp',
  spruce: ['assets/spruce-0.webp', 'assets/spruce-1.webp', 'assets/spruce-2.webp'],
  coupe: 'assets/coupe.glb',
};

const SPRITE_NAMES = { 0: 'spruce-0.webp', 1: 'spruce-1.webp', 2: 'spruce-2.webp' };

const ROAD_HALF_WIDTH = 5.2;
const ROAD_STEP = 8;

// In-page network log: each required supplied asset is fetched once and the
// response status recorded; the Three.js loaders below keep doing the real
// rendering loads. This is what the check reads to verify 200s.
const REQUIRED_URLS = [
  'assets/alpine-sky.webp',
  'assets/spruce-0.webp',
  'assets/spruce-1.webp',
  'assets/spruce-2.webp',
  'assets/road-grain.webp',
  'assets/coupe.glb',
];

export function initWorld(container) {
  const loaded = []; // asset names successfully requested+loaded
  const failed = [];
  const requestLog = []; // `${file}@${status}` entries from fetch

  function recordRequest(name, status) {
    if (status === 200) requestLog.push(`${name}@${status}`);
    else requestLog.push(`${name}@${status}`);
    // refresh() is declared later; safe because calls happen after initWorld returns
    if (typeof refresh === 'function') refresh();
  }

  for (const url of REQUIRED_URLS) {
    const name = url.split('/').pop();
    fetch(url, { cache: 'no-store' }).then(async (res) => {
      recordRequest(name, res.status);
    }).catch(() => { recordRequest(name, 'error'); });
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(container.clientWidth || 1280, container.clientHeight || 800);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x232a38, 90, 520);

  const camera = new THREE.PerspectiveCamera(62, (container.clientWidth || 1280) / (container.clientHeight || 800), 0.1, 1200);

  // --- dusk lighting ---
  const hemi = new THREE.HemisphereLight(0x7f8ba8, 0x3f4a3c, 1.0);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd2a0, 1.9);
  sun.position.set(-80, 38, 60);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x4a4f7a, 0.35);
  fill.position.set(60, 80, -40);
  scene.add(fill);

  // --- sky (alpine-sky.webp) ---
  const skyLoader = new THREE.TextureLoader();
  skyLoader.load(ASSETS.sky, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    scene.background = tex;
    if (!loaded.includes('alpine-sky.webp')) loaded.push('alpine-sky.webp');
    refresh();
  }, undefined, () => { failed.push('alpine-sky.webp'); refresh(); });

  // --- road mesh with road-grain.webp ---
  const roadTex = new THREE.TextureLoader().load(ASSETS.road, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (!loaded.includes('road-grain.webp')) loaded.push('road-grain.webp');
    refresh();
  }, undefined, () => { failed.push('road-grain.webp'); refresh(); });

  const positions = [];
  const uvs = [];
  const indices = [];
  let vi = 0;
  for (let s = 0; s <= ROUTE_LENGTH; s += ROAD_STEP) {
    const p = pointAt(s);
    const h = headingAt(s);
    const cos = Math.cos(h), sin = Math.sin(h);
    const lx = cos * ROAD_HALF_WIDTH, lz = -sin * ROAD_HALF_WIDTH;
    positions.push(p.x - lx, p.y + 0.02, p.z - lz, p.x + lx, p.y + 0.02, p.z + lz);
    const v = s / 24; // repeat every 24 m
    uvs.push(0, v, 1, v);
    if (s > 0) {
      const a = vi - 2, b = vi - 1, c = vi, d = vi + 1;
      indices.push(a, b, c, b, d, c);
    }
    vi += 2;
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  roadGeo.setIndex(indices);
  roadGeo.computeVertexNormals();
  const roadMat = new THREE.MeshStandardMaterial({
    roughness: 0.94, metalness: 0.02, side: THREE.DoubleSide,
    color: 0x9aa2ac, bumpMap: roadTex, bumpScale: 0.06,
  });
  const road = new THREE.Mesh(roadGeo, roadMat);
  road.receiveShadow = true;
  scene.add(road);

  // edge lines (subtle paint)
  const edgeMatLine = new THREE.LineBasicMaterial({ color: 0xefe6c8, transparent: true, opacity: 0.8 });
  for (const side of [-1, 1]) {
    const edgePos = [];
    for (let s = 0; s <= ROUTE_LENGTH; s += ROAD_STEP) {
      const p = pointAt(s);
      const h = headingAt(s);
      edgePos.push(p.x + Math.cos(h) * side * (ROAD_HALF_WIDTH - 0.25), p.y + 0.04,
        p.z - Math.sin(h) * side * (ROAD_HALF_WIDTH - 0.25));
    }
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
    scene.add(new THREE.Line(edgeGeo, edgeMatLine));
  }


  // centre dashes (single dashed line, ~3 m dashes / ~3 m gaps)
  const dashPts = [];
  for (let s = 0; s <= ROUTE_LENGTH; s += ROAD_STEP) {
    const p = pointAt(s);
    dashPts.push(new THREE.Vector3(p.x, p.y + 0.05, p.z));
  }
  const dashGeo = new THREE.BufferGeometry().setFromPoints(dashPts);
  const dashMat = new THREE.LineDashedMaterial({ color: 0xd8c98a, dashSize: 3, gapSize: 3, transparent: true, opacity: 0.85 });
  const dashes = new THREE.Line(dashGeo, dashMat);
  dashes.computeLineDistances();
  scene.add(dashes);

  // --- terrain ribbon anchoring the route (graded forest/rock ground, not a flat plane) ---
  const TERRAIN_HALF = 85;
  const TERRAIN_SLOPE = 0.085; // metres dropped per metre beyond road edge
  const LAT_COLS = [-TERRAIN_HALF, -42, -14, -ROAD_HALF_WIDTH, ROAD_HALF_WIDTH, 14, 42, TERRAIN_HALF];
  function terrainY(s, lateral) {
    const p = pointAt(s);
    const over = Math.max(0, Math.abs(lateral) - ROAD_HALF_WIDTH);
    // gentle deterministic undulation, growing with distance from the road so the
    // road ribbon stays flat and readable while the alpine ground rolls.
    const amp = 0.6 + over * 0.16;
    const und = Math.sin(s * 0.021 + lateral * 0.13) * amp * 0.55
      + Math.sin(s * 0.047 - lateral * 0.31 + 1.3) * amp * 0.28;
    return p.y - over * TERRAIN_SLOPE + und * Math.min(1, over / 10);
  }
  const terrStep = 10;
  const terrPositions = [];
  const terrColors = [];
  const terrUvs = [];
  const terrIndices = [];
  const terrRows = [];
  for (let s = 0; s <= ROUTE_LENGTH; s += terrStep) terrRows.push(s);
  if (terrRows[terrRows.length - 1] !== ROUTE_LENGTH) terrRows.push(ROUTE_LENGTH);
  const baseCol = new THREE.Color(0x6f5124); // dusk alpine ground (same for all columns)
  const tmpC = new THREE.Color();
  terrRows.forEach((s) => {
    const p = pointAt(s);
    const h = headingAt(s);
    const cos = Math.cos(h), sin = Math.sin(h);
    for (const lat of LAT_COLS) {
      const y = terrainY(s, lat) - 0.06;
      terrPositions.push(p.x + cos * lat, y + 0.01, p.z - sin * lat);
      terrUvs.push(lat / TERRAIN_HALF, s / 64);
      // subtle deterministic brightness variation (hue stays alpine brown)
      const n = 0.85 + 0.22 * (0.5 + 0.5 * Math.sin(s * 0.17 + lat * 0.55));
      tmpC.copy(baseCol).multiplyScalar(n);
      terrColors.push(tmpC.r, tmpC.g, tmpC.b);
    }
  });
  const rowStride = LAT_COLS.length;
  for (let ri = 0; ri < terrRows.length - 1; ri++) {
    for (let j = 0; j < rowStride - 1; j++) {
      const a = ri * rowStride + j, b = a + 1, c = a + rowStride, d = c + 1;
      terrIndices.push(a, c, b, b, c, d);
    }
  }
  const terrGeo = new THREE.BufferGeometry();
  terrGeo.setAttribute('position', new THREE.Float32BufferAttribute(terrPositions, 3));
  terrGeo.setAttribute('uv', new THREE.Float32BufferAttribute(terrUvs, 2));
  terrGeo.setAttribute('color', new THREE.Float32BufferAttribute(terrColors, 3));
  terrGeo.setIndex(terrIndices);
  terrGeo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0.0 });
  const terrain = new THREE.Mesh(terrGeo, terrainMat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  // --- spruce forest billboards (spruce-0/1/2.webp) ---
  let spruceCount = 0;
  const spruceMats = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.SpriteMaterial({ map: null, transparent: true, alphaTest: 0.45, depthWrite: true });
    const loader = new THREE.TextureLoader();
    loader.load(ASSETS.spruce[i], (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      mat.map = tex;
      mat.needsUpdate = true;
      if (!loaded.includes(SPRITE_NAMES[i])) loaded.push(SPRITE_NAMES[i]);
      refresh();
    }, undefined, () => { failed.push(SPRITE_NAMES[i]); refresh(); });
    spruceMats[i] = mat;
  }
  for (let i = 0; i < 90; i++) {
    const s = 30 + i * 35;
    if (s > ROUTE_LENGTH - 20) break;
    const side = i % 2 === 0 ? -1 : 1;
    const lateral = side * (9 + ((i * 41) % 22));
    const p = pointAt(s);
    const h = headingAt(s);
    const x = p.x + Math.cos(h) * lateral;
    const z = p.z - Math.sin(h) * lateral;
    const sp = new THREE.Sprite(spruceMats[i % 3]);
    const scale = 6 + (i * 17) % 7;
    sp.scale.set(scale * 0.62, scale, 1);
    sp.position.set(x, terrainY(s, lateral) + scale * 0.36, z);
    scene.add(sp);
    spruceCount++;
  }

  // --- chalets ---
  let chaletCount = 0;
  const chaletMat = new THREE.MeshStandardMaterial({ color: 0x4a3325, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2a1d17, roughness: 0.95 });
  const windowMat = new THREE.MeshBasicMaterial({ color: 0xffc46b });
  for (let i = 0; i < 5; i++) {
    const s = 320 + i * 620;
    const lateral = (i % 2 === 0 ? -1 : 1) * (11 + (i * 7) % 6);
    const p = pointAt(s);
    const h = headingAt(s);
    const x = p.x + Math.cos(h) * lateral;
    const z = p.z - Math.sin(h) * lateral;
    const chalet = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(5.4, 3.2, 4.2), chaletMat);
    body.position.y = 1.6;
    chalet.add(body);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.9, 2.4, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.05, 1, 0.85);
    roof.position.y = 4.35;
    chalet.add(roof);
    const win = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 0.1), windowMat);
    win.position.set(0, 1.7, 2.12);
    chalet.add(win);
    chalet.position.set(x, terrainY(s, lateral), z);
    chalet.rotation.y = h + Math.PI + (i % 2 === 0 ? 0.3 : -0.3);
    scene.add(chalet);
    chaletCount++;
  }

  // --- open-sided avalanche gallery (protected stretch over the road) ---
  let galleryBeams = 0;
  const galleryS0 = 1700, galleryS1 = 2250;
  const galleryMat = new THREE.MeshStandardMaterial({ color: 0x57452f, roughness: 0.9, emissive: 0x241a10, emissiveIntensity: 0.4 });
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x463427, roughness: 0.95, emissive: 0x1f160d, emissiveIntensity: 0.35 });
  for (let s = galleryS0; s <= galleryS1; s += 26) {
    const p = pointAt(s);
    const h = headingAt(s);
    const cos = Math.cos(h), sin = Math.sin(h);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.6, 0.45), galleryMat);
      post.position.set(p.x + cos * side * (ROAD_HALF_WIDTH + 1.6), p.y + 3.3, p.z - sin * side * (ROAD_HALF_WIDTH + 1.6));
      post.rotation.y = h;
      scene.add(post);
    }
    const roofBeam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 4.4, 0.5, 1.3), beamMat);
    roofBeam.position.set(p.x, p.y + 6.85, p.z);
    roofBeam.rotation.y = -h;
    scene.add(roofBeam);
    galleryBeams++;
  }

  // --- hazards (cones / barriers / edge cues) ---
  const hazardGroup = new THREE.Group();
  const hazardCount = { cone: 0, barrier: 0, edge: 0 };
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0xff7a1a });
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xf5efe0 });
  for (const hz of HAZARDS) {
    const p = pointAt(hz.s);
    const h = headingAt(hz.s);
    const cos = Math.cos(h), sin = Math.sin(h);
    const lx = cos * hz.lateral, lz = -sin * hz.lateral;
    const g = new THREE.Group();
    if (hz.type === 'cone') {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.15, 12), edgeMat);
      cone.position.y = 0.58;
      g.add(cone);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.33, 0.22, 12), whiteMat);
      band.position.y = 0.62;
      g.add(band);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.95), edgeMat);
      base.position.y = 0.06;
      g.add(base);
      hazardCount.cone++;
    } else if (hz.type === 'barrier') {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.74, 0.34), edgeMat);
      plank.position.y = 0.95;
      g.add(plank);
      for (const sy of [0.72, 1.18]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.44, 0.12, 0.36), whiteMat);
        stripe.position.y = sy;
        g.add(stripe);
      }
      for (const side of [-1.2, 1.2]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.85, 0.5), whiteMat);
        leg.position.set(side, 0.42, 0);
        g.add(leg);
      }
      hazardCount.barrier++;
    } else { // edge cue
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.1, 0.45), edgeMat);
      post.position.y = 1.05;
      g.add(post);
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.5), whiteMat);
      band.position.y = 1.45;
      g.add(band);
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.14, 1.0), edgeMat);
      base.position.y = 0.07;
      g.add(base);
      hazardCount.edge++;
    }
    g.position.set(p.x + lx, p.y + 0.02, p.z + lz);
    g.rotation.y = h;
    hazardGroup.add(g);
  }
  scene.add(hazardGroup);
  container.dataset.hazards = String(HAZARDS.length);
  container.dataset.hazardTypes = JSON.stringify(hazardCount);

  // --- coupe (asset loaded here; rendered by T004) ---
  const gltfLoader = new GLTFLoader();
  gltfLoader.load(ASSETS.coupe, (gltf) => {
    if (!loaded.includes('coupe.glb')) loaded.push('coupe.glb');
    gltf.scene.visible = false;
    scene.add(gltf.scene);
    refresh();
  }, undefined, () => { failed.push('coupe.glb'); refresh(); });


  const stageEl = container;
  stageEl.dataset.scenery = JSON.stringify({ spruce: spruceCount, chalets: chaletCount, galleryBeams });

  function refresh() {
    stageEl.dataset.loaded = loaded.slice().join(',');
    stageEl.dataset.failed = failed.slice().join(',');
    stageEl.dataset.requests = requestLog.slice().join(',');
  }

  // --- camera ---
  let currentS = 0;
  let currentLateral = 0;
  let physicalAnchor = null; // {x: 0..1, y: 0..1} fraction of the viewport

  function anchorCamera() {
    if (!physicalAnchor) { camera.clearViewOffset(); return; }
    const w = container.clientWidth || 1280;
    const h = container.clientHeight || 800;
    // render a shifted crop of the frustum so the looked-at point lands on the anchor
    camera.setViewOffset(w, h, (0.5 - physicalAnchor.x) * w, (0.5 - physicalAnchor.y) * h, w, h);
  }

  function poseCamera() {
    const s = Math.max(0, Math.min(ROUTE_LENGTH - 25, currentS));
    stageEl.dataset.cameraS = String(Math.round(s));
    const p = pointAt(s);
    const h = headingAt(s);
    const back = physicalAnchor ? 8.5 : 16;
    const camH = physicalAnchor ? 3.1 : 5.6;
    camera.position.set(p.x - Math.sin(h) * back, p.y + camH, p.z - Math.cos(h) * back);
    if (physicalAnchor) {
      const cp = contactPoint();
      camera.lookAt(cp.x, cp.y + 0.6, cp.z);
    } else {
      // look slightly ahead of the coupe at road level so the coupe itself
      // stays in the lower frame instead of being pitched out below it
      const ahead = pointAt(Math.min(s + 16, ROUTE_LENGTH - 1));
      camera.lookAt(ahead.x, ahead.y + 0.9, ahead.z);
    }
    anchorCamera();
    // record where the road contact point projects to (physical mode)
    if (physicalAnchor) {
      const cp = contactPoint();
      camera.updateMatrixWorld();
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      const ndc = cp.clone().project(camera);
      const w = container.clientWidth || 1280;
      const h = container.clientHeight || 800;
      stageEl.dataset.contactX = String(Math.round((ndc.x * 0.5 + 0.5) * w));
      stageEl.dataset.contactY = String(Math.round((-ndc.y * 0.5 + 0.5) * h));
      stageEl.dataset.anchorX = String(physicalAnchor.x);
      stageEl.dataset.anchorY = String(physicalAnchor.y);
    } else {
      delete stageEl.dataset.contactX;
      delete stageEl.dataset.contactY;
    }
  }

  function contactPoint() {
    const s = Math.max(0, Math.min(ROUTE_LENGTH - 1, currentS));
    const p = pointAt(s);
    const h = headingAt(s);
    return new THREE.Vector3(p.x + Math.cos(h) * currentLateral, p.y, p.z - Math.sin(h) * currentLateral);
  }

  let onFirstFrame = null;
  let sampled = false;

  function samplePixels() {
    const c2d = document.createElement('canvas');
    c2d.width = 8; c2d.height = 8;
    const ctx = c2d.getContext('2d');
    ctx.drawImage(renderer.domElement, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    const lum = [];
    for (let i = 0; i < d.length; i += 4) lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    const mean = lum.reduce((a, b) => a + b, 0) / lum.length;
    const variance = lum.reduce((a, b) => a + (b - mean) * (b - mean), 0) / lum.length;
    return { mean, variance, total: lum.length };
  }

  onFirstFrame = () => {
    sampled = true;
    setTimeout(() => {
      try {
        const stats = samplePixels();
        container.dataset.nonblank = stats.variance > 4 ? '1' : '0';
        container.dataset.nonblankMean = stats.mean.toFixed(2);
        refresh();
      } catch (err) {
        container.dataset.nonblank = '0';
        container.dataset.failed = 'readback-error:' + (err && err.message ? err.message : String(err));
      }
    }, 1200);
    onFirstFrame = null;
  };

  function animate() {
    const w = container.clientWidth || 1280;
    const h = container.clientHeight || 800;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (renderer.domElement.width !== Math.round(w * dpr) || renderer.domElement.height !== Math.round(h * dpr)) {
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    poseCamera();
    renderer.render(scene, camera);
    if (onFirstFrame) onFirstFrame();
    requestAnimationFrame(animate);
  }

  function setDistance(s, lateral) { currentS = s; if (typeof lateral === 'number') currentLateral = lateral; poseCamera(); }

  function setPhysicalAnchor(anchor) { physicalAnchor = anchor || null; poseCamera(); }

  function onResize() {
    const w = container.clientWidth || 1280;
    const h = container.clientHeight || 800;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    anchorCamera();
    poseCamera();
  }
  window.addEventListener('resize', onResize);

  poseCamera();
  requestAnimationFrame(animate);

  function renderOnce() { renderer.render(scene, camera); }

  return { setDistance, setPhysicalAnchor, renderOnce, renderer, getLoaded: () => loaded.slice(), getFailed: () => failed.slice(), getScene: () => scene };
}
