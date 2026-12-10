// js/car.js — virtual-mode coupe (assets/coupe.glb) + self-contained driving physics.
// Physics: speed, distance s, heading, lateral offset. Hazard collision detection in consumeCollisions().
import * as THREE from '../vendor/three.module.min.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { pointAt, headingAt, ROUTE_LENGTH, HAZARDS } from './route.js';

const COUPE_URL = 'assets/coupe.glb';
const MAX_SPEED = 27;      // m/s (~97 km/h)
const ACCEL = 9.0;         // m/s^2 at full throttle
const BRAKE_DECEL = 18.0;  // m/s^2
const DRAG = 0.045;        // proportional drag
const ROLLING = 0.6;       // constant rolling decel
const STEER_RATE = 4.2;    // m/s lateral at full steer per m/s speed (scaled below)
const MAX_LATERAL = 5.2; // must stay >= the 4.9 m edge trigger so edge hazards are reachable
const HIT_HALF_WIDTH = 1.6; // metres of lateral tolerance for a hazard
const HIT_SPEED_FACTOR = 0.4;

export function createCar(scene, stageEl) {
  const state = {
    loaded: false,
    visible: false,
    s: 0,
    speed: 0,
    lateral: 0,
    heading: 0,
    steerVisual: 0,
  };

  let coupe = null;
  const hitIds = new Set();
  let pendingCollisions = [];

  function onLoaded(gltf) {
    coupe = gltf.scene;
    // shadows/paint are already baked in the kit; keep it simple and bright.
    coupe.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = false;
        obj.frustumCulled = false;
        // keep the supplied baseColorTexture visible; only a subtle warm lift
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && m.emissive) { m.emissive = new THREE.Color(0x40301c); if (m.emissiveIntensity !== undefined) m.emissiveIntensity = 0.55; }
          if (m && m.roughness !== undefined) m.roughness = Math.min(m.roughness, 0.75);
        }
      }
    });
    // Scale so the largest side is ~9.0 m (the glb ships ~1 m), so the coupe
    // is readable in the default chase camera.
    const box = new THREE.Box3().setFromObject(coupe);
    const size = box.getSize(new THREE.Vector3());
    const largest = Math.max(size.x, size.z);
    if (largest > 0) coupe.scale.setScalar(9.0 / largest);
    scene.add(coupe);
    state.loaded = true;
    // record the actual on-screen size (largest side) for checks
    const scaledBox = new THREE.Box3().setFromObject(coupe);
    const scaled = scaledBox.getSize(new THREE.Vector3());
    stageEl.dataset.coupeSize = Math.max(scaled.x, scaled.z).toFixed(2);
    coupe.visible = state.visible; // apply show() that ran before load finished
    stageEl.dataset.coupeLoaded = '1';
  }

  const loader = new GLTFLoader();
  loader.load(COUPE_URL, onLoaded, undefined, (err) => {
    stageEl.dataset.coupeLoaded = '0';
    console.error('coupe load failed', err);
  });

  function routePose(s) {
    const p = pointAt(s);
    const h = headingAt(s);
    const px = p.x + Math.cos(h) * state.lateral;
    const pz = p.z - Math.sin(h) * state.lateral;
    return { p: { x: px, y: p.y, z: pz }, heading: h };
  }

  function place() {
    if (!coupe) return;
    const s = Math.max(0, Math.min(ROUTE_LENGTH - 1, state.s));
    const { p, heading } = routePose(s);
    const steer = state.steerVisual;
    coupe.position.set(p.x, p.y + 0.05, p.z);
    coupe.rotation.y = heading + steer * 0.35;
    state.heading = heading + steer * 0.35;
  }

  function registerHazardHits(prevS, newS) {
    for (let i = 0; i < HAZARDS.length; i++) {
      const h = HAZARDS[i];
      if (hitIds.has(i)) continue;
      if (prevS >= h.s || newS < h.s) continue;
      const hit = h.type === 'edge'
        ? Math.abs(state.lateral) >= 4.9
        : Math.abs(state.lateral - h.lateral) <= HIT_HALF_WIDTH;
      if (hit) {
        hitIds.add(i);
        state.speed *= HIT_SPEED_FACTOR;
        pendingCollisions.push({ id: i, type: h.type, s: h.s });
      }
    }
  }

  function consumeCollisions() {
    const out = pendingCollisions;
    pendingCollisions = [];
    return out;
  }

  function resetCollisionState() {
    hitIds.clear();
    pendingCollisions = [];
  }

  function update(dt, input) {
    const throttle = input && input.throttle ? 1 : 0;
    const brake = input && input.brake ? 1 : 0;
    const steer = input && input.steer ? input.steer : 0; // -1..1
    dt = Math.min(dt, 0.05);

    if (throttle) state.speed += ACCEL * dt;
    if (brake) state.speed -= BRAKE_DECEL * dt;
    // drag + rolling resistance (only when moving)
    state.speed -= (DRAG * state.speed + ROLLING) * dt * (state.speed > 0 ? 1 : 0);
    state.speed = Math.max(0, Math.min(MAX_SPEED, state.speed));

    // lateral steering: speed-limited turn rate, clamped to road
    const lateralRate = steer * STEER_RATE * Math.min(1, state.speed / 10);
    state.lateral = Math.max(-MAX_LATERAL, Math.min(MAX_LATERAL, state.lateral + lateralRate * dt));
    // gentle self-centering toward road centre when not steering hard
    state.lateral *= (1 - 0.35 * dt * (Math.abs(steer) < 0.05 ? 1 : 0));

    // heading = route heading plus a small visual steer
    state.steerVisual += (steer - state.steerVisual) * Math.min(1, 8 * dt);

    const prevS = state.s;
    state.s += state.speed * dt;
    state.s = Math.max(0, Math.min(ROUTE_LENGTH - 1, state.s));
    registerHazardHits(prevS, state.s);

    place();
  }

  function show() {
    state.visible = true;
    if (coupe) coupe.visible = true;
    stageEl.dataset.coupeVisible = '1';
  }

  function hide() {
    state.visible = false;
    if (coupe) coupe.visible = false;
    stageEl.dataset.coupeVisible = '0';
  }

  return {
    state,
    update,
    show,
    hide,
    getCoupe: () => coupe,
    consumeCollisions,
    resetCollisionState,
  };
}
