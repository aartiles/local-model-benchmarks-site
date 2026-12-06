// src/camera.js — the camera rig: the virtual-mode chase view (R12) and the
// physical-mode branch (R10, filled in by T014b).
//
// The rig owns `camera.position` / `camera.rotation`. It is stepped once per
// FIXED step from `main.js`'s `simulate()`, which is what makes the sky dome
// (`stage.update(camera.position)`) and the spruce billboards re-face the
// viewer on the same frame the car moved.
//
// T014b replaces `updatePhysical()` with the anchored solve; the chase branch
// here is final.
import * as THREE from "../vendor/three.module.min.js";
import { CFG } from "./config.js";

/** Camera tuning that is not a `CFG.*` constant (kept here on purpose). */
const DEFAULTS = {
  distanceM: CFG.CHASE_DISTANCE_M, // TARGET metres behind the coupe (see config.js)
  heightM: CFG.CHASE_HEIGHT_M, // TARGET metres above it; the live camera trails
  lookAheadM: 4.5, // aim this far in front of the car, so the road reads
  lookHeightM: 1.0, // aim this high: the car sits low-centre in frame
  /**
   * Chase position smoothing (seconds). Measured live camera-to-coupe distance
   * on a 40 s full-throttle centreline run (peak 30.35 m/s): 8.12..11.28 m,
   * against a target offset of 7.5 m behind + 3.1 m up = 8.115 m settled
   * (checks/T025.chase-distance.mjs). The extra metres are this lag, roughly
   * speed·tau — so a card that wants the camera nearer CFG.CHASE_DISTANCE_M
   * tunes HERE, not the constant.
   */
  smoothTauS: 0.12,
  yawTauS: 0.14, // heading smoothing time constant
  lookdownM: CFG.PHYSICAL_LOOKDOWN_M, // physical rig: metres above the toy's road point
  /**
   * R10: the anchored pose is applied *exactly* (tau 0). Position smoothing is
   * impossible here — any lag slides the world out from under the toy, which is
   * the one thing physical mode must never do. The view still turns smoothly,
   * because the yaw it is solved from is smoothed (yawTauS).
   */
  physicalSmoothTauS: 0,
  physicalPitchRad: 0.42, // physical view looks 24 degrees down the pass
  physicalMinRayM: 3.2, // nearest/farthest the rig may sit along the anchor ray.
  physicalMaxRayM: 16, // Sliding along that ray never moves the toy on screen.
};

/** Where the toy sits before the player has calibrated (play-area centre). */
const DEFAULT_ANCHOR = {
  x: CFG.PLAY_AREA.x + CFG.PLAY_AREA.w / 2,
  y: CFG.PLAY_AREA.y + CFG.PLAY_AREA.h / 2,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Shortest-path lerp between two angles. */
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

export class CameraRig {
  /**
   * @param {object} opts
   *   {THREE.PerspectiveCamera} camera   the one node this rig moves
   *   {object} road                     the T003 centerline singleton
   *   {"virtual"|"physical"} [mode]      branch to start on
   *   {object} [params]                 overrides for DEFAULTS
   *   {Function} [viewport]              () => {width, height} in CSS px
   *   {Function} [onChange]              called with the mode after setMode()
   */
  constructor({ camera, road, mode = "virtual", params = {}, viewport = null, onChange = null }) {
    this.camera = camera;
    this.road = road;
    this.params = { ...DEFAULTS, ...params };
    this.viewport =
      viewport ||
      (() => ({ width: window.innerWidth, height: window.innerHeight }));
    this.onChange = onChange;
    this.mode = mode === "physical" ? "physical" : "virtual";
    /** Yaw the rig is currently holding (radians, same convention as the road). */
    this.yaw = 0;
    /** World point of road contact under the toy (R10; T014b aims at this). */
    this.contactPoint = new THREE.Vector3();
    /** Where the camera looks this step. */
    this.lookTarget = new THREE.Vector3();
    this.desiredPosition = new THREE.Vector3();
    this._pos = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._snapped = false;
    this._v = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    /** true while `setYaw()` is holding a yaw the rig must not re-lerp (R10 test). */
    this._holdYaw = false;
    // physical-branch scratch (R10 solve)
    this._f = new THREE.Vector3();
    this._r = new THREE.Vector3();
    this._u = new THREE.Vector3();
    this._d = new THREE.Vector3();
  }

  /** Pick a branch. The next update snaps, so a switch never flies across. */
  setMode(mode) {
    const next = mode === "physical" ? "physical" : "virtual";
    if (next !== this.mode) this._snapped = false;
    this.mode = next;
    if (this.onChange) this.onChange(next);
    return this.mode;
  }

  /**
   * Debug/test hook: hold a yaw (T014b's orbit test). The physical branch keeps
   * a held yaw until `setYaw(null)` releases it, so a test can turn the camera
   * and measure the anchored pose; the chase branch always follows the car.
   */
  setYaw(radians) {
    if (Number.isFinite(radians)) {
      this.yaw = radians;
      this._holdYaw = true;
    } else {
      this._holdYaw = false;
    }
    return this.yaw;
  }

  /**
   * One fixed step. `dt` is CFG.FIXED_STEP_S; pass Infinity (or use snap()) to
   * jump straight to the pose.
   * @param {number} dt
   * @param {object|null} car   the Car instance (position + heading)
   * @param {object|null} [calibration] the T013 Calibration (physical branch)
   */
  update(dt, car, calibration = null) {
    if (!car || !car.root) return null;
    this._updateContact(car);
    this._dt = Number.isFinite(dt) ? Math.max(0, dt) : Infinity;
    if (this.mode === "virtual") this.updateChase(car);
    else this.updatePhysical(car, calibration, dt);

    const step = Number.isFinite(dt) ? Math.max(0, dt) : Infinity;
    // exponential smoothing: frame-rate independent, so 60 Hz does not jitter
    // and a long `autoRun` burst settles in the same simulated time.
    const tau = this.mode === "virtual" ? this.params.smoothTauS : this.params.physicalSmoothTauS;
    // tau 0 (the physical branch) means "apply the pose exactly": R10 cannot
    // tolerate a position lag, or the toy would slide on screen.
    const a = this._snapped && tau > 0 ? 1 - Math.exp(-step / tau) : 1;
    if (!this._snapped) {
      this._pos.copy(this.desiredPosition);
      this._target.copy(this.lookTarget);
      this._snapped = true;
    } else {
      this._pos.lerp(this.desiredPosition, a);
      this._target.lerp(this.lookTarget, a);
    }
    this.camera.position.copy(this._pos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this._target);
    this.camera.updateMatrixWorld(true);
    return this.camera.position;
  }

  /** Put the camera exactly where the branch wants it, no smoothing. */
  snap(car, calibration = null) {
    this._snapped = false;
    return this.update(Infinity, car, calibration);
  }

  /** The road surface point under the car — the toy's contact point (R10). */
  _updateContact(car) {
    const p = car.root.getWorldPosition(this._v);
    if (this.road && typeof this.road.nearest === "function") {
      const near = this.road.nearest(p);
      const at = this.road.pointAt(near.s, near.lateral);
      this.contactPoint.set(at.x, at.y, at.z);
    } else {
      this.contactPoint.copy(p);
    }
    return this.contactPoint;
  }

  /** R12: behind and above the coupe, aimed a little down the road ahead. */
  updateChase(car) {
    const heading = Number.isFinite(car.heading) ? car.heading : 0;
    // the rig leads the car by the smoothed heading, so a corner swings the
    // view round without the camera ever ending up beside the coupe.
    const tau = this.params.yawTauS;
    const k = this._snapped ? 1 - Math.exp(-this._dt / tau) : 1;
    this.yaw = lerpAngle(this.yaw, heading, k);
    const dir = this._dir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const p = car.root.getWorldPosition(this._v);
    const { distanceM, heightM, lookAheadM, lookHeightM } = this.params;
    // The TARGET pose, at exactly `distanceM` behind / `heightM` above the car
    // along the smoothed heading. `update()` then smooths the camera towards it,
    // so the live camera trails by ~speed·smoothTauS (T025 pins both).
    this.desiredPosition.set(
      p.x - dir.x * distanceM,
      p.y + heightM,
      p.z - dir.z * distanceM
    );
    this.lookTarget.set(
      p.x + dir.x * lookAheadM,
      p.y + lookHeightM,
      p.z + dir.z * lookAheadM
    );
    return this.desiredPosition;
  }

  /**
   * Physical mode (R10): the toy never moves on screen — the *world* moves
   * under it. The orientation is fixed by the rig (the smoothed heading plus a
   * constant pitch), and the camera is placed on the ray that leaves the anchor
   * pixel and passes through the road contact point, so `contactPoint` projects
   * exactly onto the calibrated anchor however the car steers, the yaw turns or
   * the viewport changes. Sliding along that ray never moves the projected
   * point, so the distance is free to be tuned and clamped without touching R10.
   */
  updatePhysical(car, calibration, dt) {
    void dt;
    const look = this.contactPoint;
    const heading = Number.isFinite(car.heading) ? car.heading : 0;
    if (!this._holdYaw) {
      const k = this._snapped ? 1 - Math.exp(-this._dt / this.params.yawTauS) : 1;
      this.yaw = lerpAngle(this.yaw, heading, k);
    }
    const anchor = (calibration && calibration.anchor) || DEFAULT_ANCHOR;
    const cam = this.camera;
    const pitch = this.params.physicalPitchRad;
    const cp = Math.cos(pitch);
    // view axis: along the held heading, pitched down at the road
    const f = this._f.set(Math.sin(this.yaw) * cp, -Math.sin(pitch), Math.cos(this.yaw) * cp);
    const r = this._r.set(-f.z, 0, f.x).normalize(); // screen right
    const u = this._u.crossVectors(r, f); // screen up
    // the anchor pixel, as a camera-space direction (three: forward is -z)
    const tanHalf = Math.tan((cam.fov * Math.PI) / 360);
    const aspect = Number.isFinite(cam.aspect) && cam.aspect > 0 ? cam.aspect : 1;
    const d = this._d
      .copy(f)
      .addScaledVector(r, (2 * anchor.x - 1) * tanHalf * aspect)
      .addScaledVector(u, (1 - 2 * anchor.y) * tanHalf)
      .normalize();
    // sit `lookdownM` above the road point, along that ray (d points at it)
    const down = Math.max(0.12, -d.y);
    const s = clamp(this.params.lookdownM / down, this.params.physicalMinRayM, this.params.physicalMaxRayM);
    this.desiredPosition.copy(look).addScaledVector(d, -s);
    this.lookTarget.copy(this.desiredPosition).add(f);
    return this.desiredPosition;
  }

  /**
   * Where `contactPoint` lands on screen, in CSS pixels from the top-left
   * (R10's comparison space; T014b checks this against the anchor).
   * @returns {{x:number,y:number,behindCamera:boolean}}
   */
  projectContact() {
    const { width, height } = this.viewport();
    const n = this._v.copy(this.contactPoint).project(this.camera);
    return {
      x: ((n.x + 1) / 2) * width,
      y: ((1 - n.y) / 2) * height,
      behindCamera: n.z > 1,
    };
  }
}

export default CameraRig;
