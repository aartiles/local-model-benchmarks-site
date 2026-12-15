// src/scene.js — real-time 3D stage rendering (R2, R5) on the supplied
// Three.js module (R32). createScene(canvas, stage) loads the supplied
// asphalt, sky and spruce artwork over relative URLs, builds one
// reusable road mesh from the sampled stage (UVs keyed to arc length so
// the asphalt tiles along the road), lays terrain under and beside it,
// draws the seeded spruce as three crossed-quad instanced batches
// (src/spruce.js), draws the R20 cones and barriers from the same
// stage.hazards layout the race collides with (T027), adds the R3
// alpine landmarks from src/scenery.js (layered dusk mountain rings
// that follow the viewer and stage-derived roadside chalets), unifies
// everything under the shared dusk palette and fog, and renders race
// poses through a replaceable camera setup (T008 swaps in src/camera.js
// views; nothing else here depends on the camera math).
//
// WebGL is only touched when createScene runs, which main.js defers
// until a mode is selected.

import {
  Fog, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry,
  Scene, SRGBColorSpace, EquirectangularReflectionMapping, RepeatWrapping,
  BufferGeometry, Float32BufferAttribute, TextureLoader, Vector3, WebGLRenderer,
  ConeGeometry, BoxGeometry, Quaternion, AmbientLight, DirectionalLight,
} from '../vendor/three.module.min.js';
import { buildSpruceBatches, SPRUCE_TEXTURE_URLS } from './spruce.js';
import { DUSK, buildMountainRings, buildChaletMeshes, buildGalleryMeshes } from './scenery.js';
import { createCarModel } from './car.js';

const SAMPLE_STEP = 2; // meters between road cross-sections
const ROAD_TILE = 10; // meters of road per asphalt texture repeat
const CAMERA_FOV = 60;
const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1500;

// Hazard visuals (T027). Footprints are NOT duplicated here: each mesh
// is scaled from its stage.hazards rectangle (halfLength along the
// route, halfWidth across it), so the drawn footprint is exactly the
// collision region the race charges on. These are the visual heights
// and colors only.
const CONE_HEIGHT = 0.7; // meters, typical traffic-cone height
const BARRIER_HEIGHT = 0.9; // meters, jersey-barrier height
const CONE_COLOR = 0xff8c1a; // safety orange
const BARRIER_COLOR = 0xd8362a; // barrier red

// Artwork is resolved relative to this module (which is relative to the
// entry document), never absolute, so the page works under any prefix.
const ROAD_TEXTURE_URL = new URL('../assets/road-grain.webp', import.meta.url).href;
const SKY_TEXTURE_URL = new URL('../assets/alpine-sky.webp', import.meta.url).href;

export function createScene(canvas, stage) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));

  const scene = new Scene();
  // Dusk lighting and fog (R3): one shared palette from src/scenery.js
  // so the landmarks, road and backdrop fade into the same haze.
  scene.fog = new Fog(DUSK.fogColor, DUSK.fogNear, DUSK.fogFar);

  // Camera placement is deliberately isolated: T008 swaps in the
  // physical-mode anchored view from src/camera.js through
  // setCameraPlacer(); nothing else here depends on the camera math.
  const camera = new PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR);

  // Dusk asphalt (T049, R41): the supplied road-grain artwork stays the
  // map, but the shader reads only its LUMINANCE as the pavement's
  // grain and multiplies the dusk tint by it, so the artwork's vivid
  // hues shade as grey-blue asphalt instead of a rainbow ribbon. The
  // supplied file's bytes are untouched (R29); this is local shading
  // (R30). MeshBasicMaterial keeps the fog and the textured-map
  // bookkeeping (T004) intact.
  const roadMaterial = new MeshBasicMaterial({ color: DUSK.roadColor });
  roadMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
      vec4 duskGrain = texture2D( map, vMapUv );
      float grainLuma = dot( duskGrain.rgb, vec3( 0.299, 0.587, 0.114 ) );
      diffuseColor.rgb *= vec3( 0.04 + 0.74 * grainLuma );
      #endif`,
    );
  };
  const terrainMaterial = new MeshBasicMaterial({ color: DUSK.terrainColor });
  const groundMaterial = new MeshBasicMaterial({ color: DUSK.groundColor });

  const roadMesh = new Mesh(buildRoadGeometry(stage), roadMaterial);
  const terrainMesh = new Mesh(buildTerrainGeometry(stage), terrainMaterial);
  scene.add(roadMesh, terrainMesh);
  // Slope aprons (T049, R41): a gentle outward continuation of each
  // skirt, so the road sits on a running mountainside instead of
  // ending at a sharp 8 m cliff against the valley floor. Same terrain
  // material and color as the skirts; procedural geometry only (R30).
  scene.add(buildSlopeAprons(stage, terrainMaterial));
  scene.add(buildGroundPlane(stage, groundMaterial));

  // Spruce batches (R5, src/spruce.js): three InstancedMeshes, one per
  // supplied texture, hidden until their textures are installed below.
  const spruce = buildSpruceBatches(stage);
  scene.add(...spruce.batches.map((b) => b.mesh));

  // Hazards (R20/R2, T027): one named mesh per stage.hazards entry,
  // placed and oriented from the stage frame at its (s, lateral).
  const hazardMeshes = buildHazardMeshes(stage);
  scene.add(...hazardMeshes);

  // Alpine landmarks (R3, src/scenery.js): three layered mountain
  // silhouette rings around the route and one named chalet group per
  // stage.chalets placement, all in the shared dusk palette.
  const mountains = buildMountainRings(stage);
  scene.add(mountains.group);
  const chaletMeshes = buildChaletMeshes(stage);
  scene.add(...chaletMeshes);

  // Avalanche gallery (R3, T034): the open-sided snow shed over
  // stage.gallery.sStart..sEnd, riding the route's elevation.
  const galleryGroup = buildGalleryMeshes(stage);
  scene.add(galleryGroup);

  // The driven vehicle (R15, T028): the supplied textured model, loaded
  // through the supplied glTF loader (src/car.js). The group starts
  // detached; setCarVisible(true) (virtual mode) adds it to the scene
  // and render() places it on the race's world pose each frame, so the
  // digital car stays hidden in physical mode (R14) even while the
  // model is still loading.
  const car = createCarModel();
  // The model's materials are lit (standard/PBR), so the scene carries
  // a dusk-matched ambient fill and a low sun; every other mesh uses
  // unlit basic materials and is unaffected by lights.
  const ambientFill = new AmbientLight(0xbfd0ff, 0.9);
  const duskSun = new DirectionalLight(0xffe0bd, 1.5);
  duskSun.position.set(-40, 60, -25);
  scene.add(ambientFill, duskSun);
  // When the model arrives, redraw the current view if the car is on
  // stage, so the ready frame shows it without waiting for new poses.
  car.loaded.then(() => {
    if (lastPose && car.group.parent === scene) render();
  }).catch(() => { /* the check surface reports load failures */ });

  const loader = new TextureLoader();
  function loadTexture(url) {
    return new Promise((resolve, reject) => {
      loader.load(url, resolve, undefined, reject);
    });
  }

  // The view currently on screen: the last pose drawn and the record of
  // the last submitted frame ({calls, triangles, textured, seq}).
  let lastPose = null;
  let lastRender = null;
  let renderSeq = 0;

  // Resolves once the supplied asphalt, sky and all three spruce
  // textures have loaded and are installed. Until then the road renders
  // with its flat fallback color and the spruce stay hidden; when the
  // artwork is installed — all three spruce batches mapped and shown
  // first — the current view is redrawn so the frame delivered by mode
  // selection shows the supplied artwork without waiting for the next
  // pose.
  const ready = Promise.all([
    loadTexture(ROAD_TEXTURE_URL),
    loadTexture(SKY_TEXTURE_URL),
    loadTexture(SPRUCE_TEXTURE_URLS[0]),
    loadTexture(SPRUCE_TEXTURE_URLS[1]),
    loadTexture(SPRUCE_TEXTURE_URLS[2]),
  ]).then(([asphalt, sky, ...spruceTextures]) => {
    asphalt.wrapS = RepeatWrapping;
    asphalt.wrapT = RepeatWrapping;
    asphalt.colorSpace = SRGBColorSpace;
    roadMaterial.map = asphalt;
    roadMaterial.color.set(0x77808f); // dusk light on the asphalt grain
    roadMaterial.needsUpdate = true;

    sky.mapping = EquirectangularReflectionMapping;
    sky.colorSpace = SRGBColorSpace;
    // Dusk over the supplied sky artwork (R3): the delivered sky stays
    // the supplied texture, dimmed to the low sun by backgroundIntensity
    // and meeting the violet dusk fog at the horizon.
    scene.background = sky;
    scene.backgroundIntensity = 0.62;

    for (const [i, texture] of spruceTextures.entries()) {
      texture.colorSpace = SRGBColorSpace;
      const batch = spruce.batches[i];
      batch.material.map = texture;
      // Dusk silhouette (T049): dim the supplied spruce art slightly
      // so the trees read as dark stands against the dusk sky rather
      // than as pale cutouts (the texture bytes stay as supplied).
      batch.material.color.setHex(0xa8b0c0);
      batch.material.needsUpdate = true;
      batch.mesh.visible = true;
    }

    if (lastPose) render();
    return true;
  });

  function resize(width, height) {
    if (!(width > 0) || !(height > 0)) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  // Fallback chase-style placement: eye behind and above the pose,
  // sight line down the road. `pose` is a stage frame
  // {x, y, z, forward, ...}. This is the default placer only; the
  // virtual mode now runs the chase view from src/camera.js through
  // main.js (T028), and setCameraPlacer swaps views.
  const _forward = new Vector3();
  const _target = new Vector3();
  const _up = new Vector3(0, 2.6, 0);
  const _aim = new Vector3(0, 1.2, 0);
  function placeChaseCamera(pose) {
    _forward.set(pose.forward.x, pose.forward.y, pose.forward.z);
    camera.position.set(pose.x, pose.y, pose.z)
      .addScaledVector(_forward, -5.5)
      .add(_up);
    _target.set(pose.x, pose.y, pose.z).addScaledVector(_forward, 14).add(_aim);
    camera.lookAt(_target);
  }

  // The active camera placer (T008): a function (pose, contact) that
  // positions `camera` for one frame. Physical mode installs the
  // anchored view from src/camera.js; null restores the chase preview.
  let cameraPlacer = placeChaseCamera;
  function setCameraPlacer(fn) {
    cameraPlacer = typeof fn === 'function' ? fn : placeChaseCamera;
  }

  function placeCamera(pose, contact) {
    cameraPlacer(pose, contact || pose);
    // The mountain rings follow the viewer in x/z so the ranges always
    // surround the road (their base height stays fixed in world y).
    mountains.group.position.set(camera.position.x, 0, camera.position.z);
  }

  // Place the driven vehicle on the same world pose the camera follows:
  // its road contact position, turned to the route heading (the model's
  // local +z is its front). Only runs while the car is in the scene.
  const _carForward = new Vector3();
  const _carQuat = new Quaternion();
  const MODEL_FRONT = new Vector3(0, 0, 1);
  function placeCar(pose) {
    if (car.group.parent !== scene) return;
    car.group.position.set(pose.x, pose.y, pose.z);
    _carForward.set(pose.forward.x, pose.forward.y, pose.forward.z);
    if (_carForward.lengthSq() > 0) _carForward.normalize();
    _carQuat.setFromUnitVectors(MODEL_FRONT, _carForward);
    car.group.quaternion.copy(_carQuat);
  }

  // Mode-dependent visibility (R14/R15): virtual mode attaches the car
  // to the scene, physical mode detaches it, so no frame in physical
  // mode can show the digital car — even before the model finishes
  // loading, and even if the load later fails.
  function setCarVisible(visible) {
    if (visible) {
      if (car.group.parent !== scene) scene.add(car.group);
    } else if (car.group.parent === scene) {
      scene.remove(car.group);
    }
  }

  // Render one frame for a race pose (or the last pose when called
  // without one) and return a record so callers (and checks) can see the
  // frame was actually submitted and whether the supplied artwork was
  // installed when it drew.
  function render(pose) {
    if (pose) lastPose = pose;
    if (lastPose) {
      placeCamera(lastPose, lastPose.contact || lastPose);
      placeCar(lastPose);
    }
    renderer.render(scene, camera);
    const info = renderer.info.render;
    lastRender = {
      calls: info.calls,
      triangles: info.triangles,
      textured: !!(roadMaterial.map && scene.background),
      seq: ++renderSeq,
    };
    return lastRender;
  }

  // Sample a horizontal strip of the just-rendered drawing buffer.
  // Must run in the same task as render() (the buffer is not preserved
  // across frames). `rowFraction` is the sample row from the top of the
  // frame (0 = top edge, 1 = bottom). Returns [r, g, b, r, g, b, ...].
  function probe(sampleCount = 16, rowFraction = 0.5) {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (!w || !h) return [];
    const row = new Uint8Array(w * 4);
    const y = Math.min(h - 1, Math.max(0, Math.floor((1 - rowFraction) * h)));
    gl.readPixels(0, y, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
    const out = [];
    for (let i = 0; i < sampleCount; i++) {
      const x = Math.min(w - 1, Math.floor(((i + 0.5) / sampleCount) * w));
      out.push(row[x * 4], row[x * 4 + 1], row[x * 4 + 2]);
    }
    return out;
  }

  // Read a rectangular region of the just-rendered drawing buffer.
  // Fractions are from the TOP-LEFT of the frame (x0f..x1f, y0f..y1f).
  // Returns a flat [r, g, b, ...] array over the region. Like probe(),
  // it must run in the same task as the render it samples.
  function probeRect(x0f, x1f, y0f, y1f) {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (!w || !h) return [];
    const x = Math.min(w - 1, Math.max(0, Math.floor(x0f * w)));
    const yTop = Math.min(h - 1, Math.max(0, Math.floor(y0f * h)));
    const rw = Math.max(1, Math.min(w - x, Math.floor(x1f * w) - x));
    const rh = Math.max(1, Math.min(h - yTop, Math.floor(y1f * h) - yTop));
    const buf = new Uint8Array(rw * rh * 4);
    // readPixels origin is the bottom-left corner.
    gl.readPixels(x, h - yTop - rh, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const out = [];
    for (let i = 0; i < rw * rh; i++) {
      out.push(buf[i * 4], buf[i * 4 + 1], buf[i * 4 + 2]);
    }
    return out;
  }

  return {
    renderer, scene, camera, ready, resize, render, probe, probeRect, placeCamera,
    setCameraPlacer,
    car: car.group,
    carLoaded: car.loaded,
    setCarVisible,
    spruce: spruce.batches,
    hazards: hazardMeshes,
    mountains: mountains.layers,
    chalets: chaletMeshes,
    gallery: galleryGroup,
    get lastRender() { return lastRender; },
  };
}

// One reusable ribbon mesh through every sampled cross-section of the
// stage, spanning the explicit lateral band [leftLateral, rightLateral]
// (meters right of the centerline). UV v grows with arc length s so the
// asphalt texture repeats every `tile` meters along the road.
// `dropSide` lowers that edge by `drop` meters (terrain skirts fall
// away from the pavement); 'none' keeps the ribbon level.
// `baseY` lowers the whole ribbon by that many meters (aprons start at
// the skirt's outer-edge depth).
function buildRibbonGeometry(stage, samples, leftLateral, rightLateral, tile, dropSide, drop, baseY = 0) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const left = stage.pointAt(s, leftLateral);
    const right = stage.pointAt(s, rightLateral);
    const dl = dropSide === 'left' ? drop : 0;
    const dr = dropSide === 'right' ? drop : 0;
    positions.push(left.x, left.y - dl - baseY, left.z, right.x, right.y - dr - baseY, right.z);
    const v = s / tile;
    uvs.push(0, v, 1, v);
  }
  for (let i = 0; i + 1 < samples.length; i++) {
    // Front faces must point up (away from the valley). With a=left_i,
    // b=right_i, c=right_{i+1}, d=left_{i+1}: (c-a)x(b-a) and (d-a)x(c-a)
    // both give forward x right = up, so the CCW order is (a,c,b),(a,d,c).
    const a = i * 2, b = i * 2 + 1, c = i * 2 + 3, d = i * 2 + 2;
    indices.push(a, c, b, a, d, c);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

// One named mesh per stage.hazards entry (T027). A unit cone (base
// radius 1, height 1, base at y=0) and a unit box (local x/z spanning
// +/-1, height 1, base at y=0) are built once and shared by every
// hazard of that kind; each mesh is scaled to (halfLength, height,
// halfWidth) in its route frame, so the drawn footprint spans the
// full collision rectangle (2*halfLength by 2*halfWidth) from T009a.
// With rotation.y = -heading the mesh's local +x maps to the route
// forward (cos h, 0, sin h) and local +z to -right, aligning the
// footprint with the road section.
function buildHazardMeshes(stage) {
  const coneGeometry = new ConeGeometry(1, 1, 24);
  coneGeometry.translate(0, 0.5, 0); // base sits on the road surface
  const barrierGeometry = new BoxGeometry(2, 1, 2); // x/z span +/-1
  barrierGeometry.translate(0, 0.5, 0);
  const coneMaterial = new MeshBasicMaterial({ color: CONE_COLOR });
  const barrierMaterial = new MeshBasicMaterial({ color: BARRIER_COLOR });
  const meshes = [];
  for (const hazard of stage.hazards) {
    const pose = stage.poseAt(hazard.s);
    const at = stage.pointAt(hazard.s, hazard.lateral);
    const isCone = hazard.type === 'cone';
    const mesh = new Mesh(
      isCone ? coneGeometry : barrierGeometry,
      isCone ? coneMaterial : barrierMaterial,
    );
    mesh.name = hazard.id;
    mesh.position.set(at.x, at.y, at.z);
    mesh.rotation.y = -pose.heading;
    mesh.scale.set(hazard.halfLength, isCone ? CONE_HEIGHT : BARRIER_HEIGHT,
      hazard.halfWidth);
    meshes.push(mesh);
  }
  return meshes;
}

// Apron ribbons (T049): out to ±(road half + skirt width + APRON_W)
// from the skirt's outer edge, falling a further APRON_DROP meters, so
// the skirt-to-valley transition reads as continuous slope. Built as
// one mesh (same merge as the skirts) so buildTerrainGeometry — used
// by the T011a tree-base check — is untouched.
const APRON_W = 70;   // meters of outward slope beyond each skirt
const APRON_DROP = 14; // additional meters of fall across the apron

function buildSlopeAprons(stage, material) {
  const samples = sampleArcLengths(stage);
  const w = stage.roadWidth / 2;
  const { width: skirtWidth, drop: skirtDrop } = stage.skirt;
  const left = buildRibbonGeometry(stage, samples, -(w + skirtWidth + APRON_W), -(w + skirtWidth), 40, 'left', APRON_DROP, skirtDrop);
  const right = buildRibbonGeometry(stage, samples, w + skirtWidth, w + skirtWidth + APRON_W, 40, 'right', APRON_DROP, skirtDrop);
  const merged = mergeRibbonGeometries([left, right]);
  return new Mesh(merged, material);
}

// Merge ribbons that share the attribute layout (position + uv,
// indexed) into one BufferGeometry.
function mergeRibbonGeometries(geoms) {
  let vCount = 0, iCount = 0;
  for (const g of geoms) {
    vCount += g.getAttribute('position').count;
    iCount += g.getIndex().count;
  }
  const positions = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const indices = new Uint32Array(iCount);
  let vOff = 0, iOff = 0;
  for (const g of geoms) {
    const p = g.getAttribute('position');
    const u = g.getAttribute('uv');
    const idx = g.getIndex();
    positions.set(p.array, vOff * 3);
    uvs.set(u.array, vOff * 2);
    const arr = idx.array;
    for (let i = 0; i < arr.length; i++) indices[iOff + i] = arr[i] + vOff;
    vOff += p.count;
    iOff += idx.count;
  }
  const merged = new BufferGeometry();
  merged.setAttribute('position', new Float32BufferAttribute(positions, 3));
  merged.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  merged.setIndex(Array.from(indices));
  merged.computeBoundingSphere();
  return merged;
}

function sampleArcLengths(stage) {
  const samples = [];
  for (let s = 0; s < stage.length; s += SAMPLE_STEP) samples.push(s);
  samples.push(stage.length);
  return samples;
}

function buildRoadGeometry(stage) {
  const w = stage.roadWidth / 2;
  return buildRibbonGeometry(stage, sampleArcLengths(stage), -w, w, ROAD_TILE, 'none', 0);
}

// Terrain shoulders out from both road edges, falling away from the
// pavement so the road reads as cut into the mountainside. Each skirt
// shares exactly one road edge as its inner edge (no crossing the
// pavement); only its outer edge drops. The profile comes from the
// shared stage.skirt definition (src/stage.js) so tree placement and
// terrain rendering cannot drift apart.
// Exported so the T011a check can exercise the actual terrain geometry
// and compare tree bases against the rendered surface; nothing else
// outside this module builds terrain.
export function buildTerrainGeometry(stage) {
  const samples = sampleArcLengths(stage);
  const w = stage.roadWidth / 2;
  const { width: skirtWidth, drop: skirtDrop } = stage.skirt;
  const leftSkirt = buildRibbonGeometry(stage, samples, -w - skirtWidth, -w, 40, 'left', skirtDrop);
  const rightSkirt = buildRibbonGeometry(stage, samples, w, w + skirtWidth, 40, 'right', skirtDrop);
  // Merge the two skirts into one geometry (same attribute layout).
  const lp = leftSkirt.getAttribute('position');
  const rp = rightSkirt.getAttribute('position');
  const lu = leftSkirt.getAttribute('uv');
  const ru = rightSkirt.getAttribute('uv');
  const li = leftSkirt.getIndex();
  const ri = rightSkirt.getIndex();
  const positions = new Float32Array(lp.count * 3 + rp.count * 3);
  positions.set(lp.array, 0);
  positions.set(rp.array, lp.count * 3);
  const uvs = new Float32Array(lu.count * 2 + ru.count * 2);
  uvs.set(lu.array, 0);
  uvs.set(ru.array, lu.count * 2);
  const lArr = li.array;
  const rArr = ri.array;
  const indices = new Uint32Array(lArr.length + rArr.length);
  indices.set(lArr, 0);
  for (let i = 0; i < rArr.length; i++) indices[lArr.length + i] = rArr[i] + lp.count;
  const merged = new BufferGeometry();
  merged.setAttribute('position', new Float32BufferAttribute(positions, 3));
  merged.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  merged.setIndex(Array.from(indices));
  merged.computeBoundingSphere();
  return merged;
}

// A flat valley floor below the whole route so no frame opens onto the
// void between road sections.
function buildGroundPlane(stage, material) {
  let minY = Infinity;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let s = 0; s <= stage.length; s += 20) {
    const p = stage.poseAt(s);
    if (p.y < minY) minY = p.y;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const margin = 400;
  const size = Math.max(maxX - minX, maxZ - minZ) + margin * 2;
  const plane = new PlaneGeometry(size, size);
  const mesh = new Mesh(plane, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((minX + maxX) / 2, minY - 12, (minZ + maxZ) / 2);
  return mesh;
}
