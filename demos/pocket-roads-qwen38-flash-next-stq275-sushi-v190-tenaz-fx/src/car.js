// src/car.js — the supplied coupe model and its driving physics (R4, R12).
//
// Loads `assets/coupe.glb` through the vendored GLTFLoader (relative URL, so
// it works under any nested prefix — R25) and attaches the textured model to
// the world at the start of the centerline. T006b added the fixed-step physics
// (`update(dt, input)`, `reset()`, `autoInput()`) and the road-edge/off-road
// state; the physical/virtual visibility switch is T015.
//
// Three things matter for later cards:
//   car.root  — the node physics moves (position + rotation only)
//   car.mesh  — the GLB model, whose scale and ground lift are baked in here
//   car.speed / car.s / car.lateral / car.offRoad — the state `__PR.car` mirrors
import * as THREE from "../vendor/three.module.min.js";
import { GLTFLoader } from "../vendor/GLTFLoader.js";
import { assetUrl } from "./assets.js";
import { CFG } from "./config.js";

/** Real-world width the model is scaled to (metres). */
export const CAR_WIDTH_M = 1.85;

/** No input at all; also the shape `main.js`'s live input object keeps. */
export const NO_INPUT = Object.freeze({ throttle: 0, brake: 0, steer: 0 });

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function axis(v) {
  return Number.isFinite(v) ? clamp(v, -1, 1) : 0;
}

const ROOT_NAME = "car";
const MESH_NAME = "coupe";

let loader = null;
function gltfLoader() {
  if (!loader) loader = new GLTFLoader();
  return loader;
}

/**
 * Load the GLB. Resolves with `{ scene, url }`.
 * @param {string} [url] absolute URL; defaults to assets/coupe.glb
 */
export function loadCoupe(url = assetUrl("coupe.glb")) {
  return new Promise((resolve, reject) => {
    gltfLoader().load(
      url,
      (gltf) => resolve({ scene: gltf.scene, url }),
      undefined,
      () => reject(new Error(`could not load ${url}`))
    );
  });
}

/**
 * The file's material is a MeshStandardMaterial with metallicFactor 1 and no
 * environment map, which renders black under the stage's lights. Swap it for a
 * lit MeshLambertMaterial and keep the supplied base-colour texture, so the
 * coupe reads as a painted car at dusk. "Textured coupe" therefore means
 * `material.map`, not a material class (T015).
 *
 * Tags every map with `userData.glb` so a check can prove the pixels came from
 * the GLB and not from another file.
 *
 * @returns {{meshes:number, maps:string[]}}
 */
function dressMaterials(root, url) {
  let meshes = 0;
  const maps = [];
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    meshes += 1;
    const src = obj.material;
    const map = src && src.map ? src.map : null;
    if (map) {
      map.colorSpace = THREE.SRGBColorSpace;
      map.userData.glb = url;
      maps.push(map.name || map.userData.glb);
    }
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, map });
    mat.name = (src && src.name) || MESH_NAME + "-material";
    if (src && src !== mat && typeof src.dispose === "function") src.dispose();
    obj.material = mat;
  });
  return { meshes, maps };
}

/**
 * The coupe: `root` (what physics moves) wrapping `mesh` (the model, already
 * scaled to CAR_WIDTH_M and lifted so its wheels sit on the local road plane).
 */
export class Car {
  /**
   * @param {THREE.Object3D} root  group added to the world
   * @param {THREE.Object3D} mesh  the GLB scene, scaled + lifted
   * @param {object} road          the T003 centerline singleton
   * @param {object} info          {url, scale, lift, meshes, maps}
   */
  constructor(root, mesh, road, info) {
    this.root = root;
    this.mesh = mesh;
    this.road = road;
    this.url = info.url;
    this.scale = info.scale;
    this.lift = info.lift;
    /** z extent of the model in root-local metres, for the grade contact lift */
    this.zMin = info.zMin;
    this.zMax = info.zMax;
    this.meshY = info.lift;
    this.meshCount = info.meshes;
    this.objectCount = info.objects;
    this.mapUrls = info.maps;
    this.textured = info.maps.length > 0;
    /**
     * Extra nodes drawn with the car (a contact decal or shadow proxy). They
     * are children of `root` already, and `setVisible` (T015, R11) hides them
     * with the model, so physical mode never leaves a car shadow on the road.
     */
    this.extras = [];
    this.s = 0;
    this.lateral = 0;
    this.heading = 0;
    this.grade = 0;
    // ---- physics state (T006b) ------------------------------------------
    /** metres per second along the centerline */
    this.speed = 0;
    /** metres per second across the centerline (+ = left of travel) */
    this.lateralVelocity = 0;
    // rotation order so the grade pitch happens in the yawed frame
    root.rotation.order = "YXZ";
  }

  /** True when the car's centre is past the painted edge (R16 uses this too). */
  get offRoad() {
    return Math.abs(this.lateral) > CFG.ROAD_WIDTH_M / 2 - CFG.ROAD_EDGE_MARGIN_M;
  }

  /**
   * One fixed step of driving physics. Called from `main.js`'s `simulate(dt)`
   * with the same `CFG.FIXED_STEP_S` the render loop uses, so the car moves on
   * the simulation clock and never with wall time.
   *
   * Longitudinal: throttle, brake, rolling + air drag and the slope of the
   * centerline (`road.gradeAt`). Lateral: a first-order approach to the steered
   * lateral velocity plus a centrifugal push out of a corner
   * (`road.curvatureAt`), which is what makes the player work for the line.
   *
   * @param {number} dt   fixed step in seconds
   * @param {{throttle?:number,brake?:number,steer?:number}} [input]
   * @returns {{s:number,lateral:number,speed:number,offRoad:boolean}}
   */
  update(dt, input = NO_INPUT) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const throttle = axis(input && input.throttle);
    const brake = axis(input && input.brake);
    const steer = axis(input && input.steer);

    const off = this.offRoad;
    const cap = off ? CFG.MAX_SPEED_MPS * CFG.OFFROAD_SPEED_FACTOR : CFG.MAX_SPEED_MPS;

    // ---- longitudinal ----------------------------------------------------
    const grade = this.road.gradeAt(this.s);
    let accel =
      throttle * CFG.ACCEL_MPS2 -
      CFG.DRAG_MPS2 -
      CFG.DRAG_AIR_MPS2 * Math.pow(this.speed / CFG.MAX_SPEED_MPS, 2) +
      CFG.GRADE_ACCEL_MPS2 * grade;
    if (brake > 0) accel -= brake * CFG.BRAKE_MPS2;
    let speed = this.speed + accel * step;
    if (speed < 0) speed = 0; // the car is rear-wheel drive: it never reverses
    if (speed > cap) speed = cap;
    this.speed = speed;
    this.s += speed * step;

    // ---- lateral ---------------------------------------------------------
    // grip: a parked car cannot slide sideways, and the steered lateral
    // velocity only builds as fast as the tyres can hold it.
    const grip = Math.min(1, this.speed / CFG.STEER_MIN_SPEED_MPS);
    const authority = CFG.STEER_MAX_MPS * (off ? CFG.OFFROAD_STEER_FACTOR : 1);
    const wanted = steer * authority * grip;
    this.lateralVelocity += (wanted - this.lateralVelocity) * CFG.STEER_RATE * step;
    // cornering push outwards (+curvature turns left, so the car drifts right)
    this.lateralVelocity -=
      CFG.TURN_SLIP_FACTOR * this.road.curvatureAt(this.s) * this.speed * this.speed * step;
    this.lateralVelocity = clamp(this.lateralVelocity, -CFG.STEER_MAX_MPS, CFG.STEER_MAX_MPS);
    this.lateral += this.lateralVelocity * step * grip;
    const limit = CFG.LATERAL_LIMIT_M;
    if (this.lateral > limit) {
      this.lateral = limit;
      if (this.lateralVelocity > 0) this.lateralVelocity = 0;
    } else if (this.lateral < -limit) {
      this.lateral = -limit;
      if (this.lateralVelocity < 0) this.lateralVelocity = 0;
    }

    this.placeOnRoad(this.s, this.lateral);
    return { s: this.s, lateral: this.lateral, speed: this.speed, offRoad: this.offRoad };
  }

  /**
   * Put the car back at the start line with no momentum (replay, T011).
   * @param {number} [s]
   * @param {number} [lateral]
   */
  reset(s = 0, lateral = 0) {
    this.speed = 0;
    this.lateralVelocity = 0;
    this.placeOnRoad(s, lateral);
    return this;
  }

  /**
   * The `__PR.test.autoRun` controller: steer to hold the centerline, using the
   * lateral error plus a feed-forward on the curvature ahead, so a timed check
   * can drive the whole pass in milliseconds without reimplementing driving.
   *
   * @param {object} [opts] {throttle, lookahead, kp, kd}
   * @returns {{steer:number, throttle:number, brake:number}}
   */
  autoInput(opts = {}) {
    const throttle = axis(opts.throttle === undefined ? 1 : opts.throttle);
    const kp = Number.isFinite(opts.kp) ? opts.kp : CFG.AUTO_KP;
    const kd = Number.isFinite(opts.kd) ? opts.kd : CFG.AUTO_KD;
    const lookahead = Number.isFinite(opts.lookahead) ? opts.lookahead : CFG.AUTO_LOOKAHEAD_M;
    const v = Math.max(this.speed, 1);
    const ahead = this.road.curvatureAt(Math.min(this.s + lookahead, this.road.length));
    // lateral velocity that cancels the corner's push at the speed we have
    const wanted = -CFG.TURN_SLIP_FACTOR * ahead * v * v;
    const steer = kp * (0 - this.lateral) + kd * (wanted - this.lateralVelocity);
    return { throttle, brake: 0, steer: clamp(steer, -1, 1) };
  }

  /**
   * Load the model and add it to `parent` (the world group), parked at the
   * start line.
   * @param {THREE.Object3D} parent
   * @param {object} road
   * @returns {Promise<Car>}
   */
  static async create(parent, road) {
    const { scene: mesh, url } = await loadCoupe();
    mesh.name = MESH_NAME;

    // bake the size + ground contact into the model node, so physics only
    // ever touches root.position / root.rotation
    const box = new THREE.Box3().setFromObject(mesh);
    const size = new THREE.Vector3();
    box.getSize(size);
    const scale = size.x > 0 ? CAR_WIDTH_M / size.x : 1;
    mesh.scale.setScalar(scale);
    mesh.position.set(0, -box.min.y * scale, 0);

    const dressed = dressMaterials(mesh, url);
    let objects = 0;
    mesh.traverse(() => {
      objects += 1;
    });

    const root = new THREE.Group();
    root.name = ROOT_NAME;
    root.add(mesh);
    parent.add(root);

    const car = new Car(root, mesh, road, {
      url,
      scale,
      lift: -box.min.y * scale,
      zMin: box.min.z * scale,
      zMax: box.max.z * scale,
      meshes: dressed.meshes,
      objects,
      maps: dressed.maps,
    });
    car.placeOnRoad(0, 0);
    return car;
  }

  /**
   * Put the car on the centerline: position from `road.pointAt`, yaw from the
   * heading, pitch from the grade. Called by the physics loop every step.
   * @param {number} s        arc length along the pass (metres)
   * @param {number} lateral  metres left of the centerline
   */
  placeOnRoad(s, lateral = 0) {
    const p = this.road.pointAt(s, lateral);
    this.root.position.set(p.x, p.y, p.z);
    this.heading = this.road.headingAt(s);
    this.grade = this.road.gradeAt(s);
    this.root.rotation.y = this.heading;
    // +grade climbs, so the nose lifts: rotation about local +x points +z down
    const pitch = -Math.atan(this.grade);
    this.root.rotation.x = pitch;
    // pitching after the ground lift sinks the downhill corner by z*tan(pitch);
    // raise the model back so the wheels stay on the tarmac on a grade.
    const ct = Math.tan(pitch);
    this.mesh.position.y = this.lift + ct * (pitch > 0 ? this.zMax : this.zMin);
    this.s = s;
    this.lateral = lateral;
    return this.root.position;
  }

  /**
   * Show or hide the model (T015 hides it in physical mode, R11).
   *
   * Everything the car draws hangs off `root`, so one flag takes the model and
   * any extra attachment (a contact decal or shadow proxy added by a later
   * card, kept in `this.extras`) out of the frame together. `visible` is the
   * state the mode sets; a check may still flip `root.visible` directly.
   */
  setVisible(visible) {
    const on = !!visible;
    this.root.visible = on;
    for (const extra of this.extras) extra.visible = on;
    return this.root.visible;
  }

  /**
   * Register a node that is drawn with the car (a contact decal, a shadow
   * proxy) so physical mode hides it along with the model (R11).
   */
  addVisual(obj) {
    if (obj) {
      this.extras.push(obj);
      obj.visible = this.root.visible;
    }
    return obj;
  }

  get visible() {
    return this.root.visible;
  }

  get position() {
    return this.root.position;
  }
}

export default Car;
