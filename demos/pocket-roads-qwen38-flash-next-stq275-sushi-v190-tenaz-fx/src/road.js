// src/road.js — the Midnight Pass centerline: pure math, no DOM and no THREE.
//
// The route is a centripetal Catmull-Rom spline through CONTROL_POINTS with
// elevation baked into the y coordinate. An arc-length lookup table (built by
// fine chord integration, located by bisection) reparameterizes it so `s` is
// real metres along the road, which is what the car, camera, collision and
// stage code all need.
//
// Coordinate convention (Three.js): +y is up, the road advances along +z,
// `lateral` is metres to the LEFT of the direction of travel (positive = left,
// negative = right), `heading` is the yaw about +y in radians
// (heading = atan2(dx, dz), so 0 points along +z and π/2 points along +x).

import { CFG } from "./config.js";

/**
 * The route, one array so later cards can retune it without touching the math.
 * `{ x, y, z }`: x = lateral meander, y = elevation (metres above the start),
 * z = distance up the mountain. These values measure 3200.0 m of arc length,
 * i.e. CFG.ROUTE_LENGTH_M (R1); retune them together and re-check the length.
 *
 * Shape: a long right-hand climb to a shoulder (y 60), a dip through a cirque
 * (y 46), the climb to the summit (y 95) and a short run down to the finish.
 */
export const CONTROL_POINTS = [
  { x: 0, y: 0, z: 0 }, // start: a short straight launch
  { x: 7.9, y: 3, z: 134.5 },
  { x: 75.2, y: 7, z: 261.2 },
  { x: 146.4, y: 13, z: 371.9 }, // 1st sweeper, right
  { x: 118.7, y: 19, z: 482.7 },
  { x: 23.7, y: 25, z: 593.5 },
  { x: -83.1, y: 31, z: 696.4 }, // left
  { x: -126.6, y: 37, z: 799.3 },
  { x: -75.2, y: 43, z: 902.2 },
  { x: 27.7, y: 49, z: 1005.0 }, // right
  { x: 126.6, y: 55, z: 1100.0 },
  { x: 162.2, y: 60, z: 1202.9 },
  { x: 118.7, y: 62, z: 1305.8 }, // shoulder of the pass
  { x: 15.8, y: 58, z: 1408.6 }, // down into the cirque
  { x: -87.1, y: 50, z: 1503.6 },
  { x: -130.6, y: 46, z: 1606.5 }, // low point of the high section
  { x: -75.2, y: 50, z: 1709.4 },
  { x: 23.7, y: 58, z: 1812.2 }, // the long climb back to the pass
  { x: 114.7, y: 68, z: 1907.2 },
  { x: 150.4, y: 78, z: 2010.1 },
  { x: 95.0, y: 86, z: 2113.0 },
  { x: -7.9, y: 92, z: 2215.8 }, // summit
  { x: -95.0, y: 94, z: 2318.7 },
  { x: -70.0, y: 95, z: 2421.6 },
  { x: -35.0, y: 95, z: 2524.5 },
  { x: 0, y: 94, z: 2635.5 }, // final bend opens onto the line
];

const ALPHA = 0.5; // centripetal Catmull-Rom: no cusps, even spacing
const LUT_SEGMENTS = 2000; // arc-length table resolution
const LUT_SUBSTEPS = 4; // chord integration per table interval
const EPS_S = 0.05; // metres, for numerical tangents

/** @returns {number} */
function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

function lerp(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export class Road {
  /**
   * @param {Array<{x:number,y:number,z:number}>} points control points
   * @param {{segments?: number}} [options]
   */
  constructor(points = CONTROL_POINTS, options = {}) {
    if (!Array.isArray(points) || points.length < 4) {
      throw new Error("Road needs at least 4 control points");
    }
    this.controlPoints = points.map((p) => ({ x: p.x, y: p.y, z: p.z }));

    // Ghost end points: reflect the first/last span so the road leaves the
    // start and reaches the finish straight instead of kinking.
    const cp = this.controlPoints;
    const head = {
      x: 2 * cp[0].x - cp[1].x,
      y: 2 * cp[0].y - cp[1].y,
      z: 2 * cp[0].z - cp[1].z,
    };
    const n = cp.length;
    const tail = {
      x: 2 * cp[n - 1].x - cp[n - 2].x,
      y: 2 * cp[n - 1].y - cp[n - 2].y,
      z: 2 * cp[n - 1].z - cp[n - 2].z,
    };
    this._cp = [head, ...cp, tail];
    this._segments = n - 1; // spline pieces between real control points

    // Knot spans for the centripetal parameterization, per segment.
    this._spans = [];
    for (let i = 0; i < this._segments; i++) {
      const p0 = this._cp[i];
      const p1 = this._cp[i + 1];
      const p2 = this._cp[i + 2];
      const p3 = this._cp[i + 3];
      const d1 = Math.max(dist(p0, p1), 1e-6) ** ALPHA;
      const d2 = Math.max(dist(p1, p2), 1e-6) ** ALPHA;
      const d3 = Math.max(dist(p2, p3), 1e-6) ** ALPHA;
      this._spans.push({ t1: d1, t2: d1 + d2, t3: d1 + d2 + d3, d1, d2, d3 });
    }

    this._buildArcTable(options.segments ?? LUT_SEGMENTS);
  }

  /** Total arc length of the pass in metres. */
  get length() {
    return this._length;
  }

  /** Lowest / highest elevation and the climb between them (R1). */
  elevationRange() {
    return this._maxY - this._minY;
  }

  /** @param {number} count how many table intervals */
  _buildArcTable(count) {
    const uMax = this._segments;
    const du = uMax / count;
    const u = new Float64Array(count + 1);
    const s = new Float64Array(count + 1);
    let acc = 0;
    let prev = this._point(0);
    let minY = prev.y;
    let maxY = prev.y;
    for (let i = 1; i <= count; i++) {
      const ui = i * du;
      let a = prev;
      for (let k = 1; k <= LUT_SUBSTEPS; k++) {
        const b = this._point(ui - du + (du * k) / LUT_SUBSTEPS);
        acc += dist(a, b);
        a = b;
      }
      const p = this._point(ui);
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      u[i] = ui;
      s[i] = acc;
      prev = p;
    }
    this._lutU = u;
    this._lutS = s;
    this._length = acc;
    this._minY = minY;
    this._maxY = maxY;
  }

  /**
   * Point at raw spline parameter u ∈ [0, segments] (integer part = segment).
   * Centripetal Catmull-Rom interpolation.
   */
  _point(u) {
    if (!Number.isFinite(u)) u = 0;
    const seg = Math.min(Math.max(Math.floor(u), 0), this._segments - 1);
    const f = Math.min(Math.max(u - seg, 0), 1);
    const sp = this._spans[seg];
    const p0 = this._cp[seg];
    const p1 = this._cp[seg + 1];
    const p2 = this._cp[seg + 2];
    const p3 = this._cp[seg + 3];
    const t = sp.t1 + f * sp.d2; // t ∈ [t1, t2]
    const a1 = lerp(p0, p1, t / sp.t1); // A0(t)
    const a2 = lerp(p1, p2, f); // A1(t)
    const a3 = lerp(p2, p3, (t - sp.t2) / sp.d3); // A2(t)
    const b1 = lerp(a1, a2, t / sp.t2); // B(t)
    const b2 = lerp(a2, a3, (f * sp.d2) / (sp.t3 - sp.t1)); // C(t)
    return lerp(b1, b2, f); // final blend, t2-anchored
  }

  /** Chord-integrated arc length from u0 to u1 (u1 >= u0). */
  _arcBetween(u0, u1, steps = 8) {
    let acc = 0;
    let a = this._point(u0);
    for (let k = 1; k <= steps; k++) {
      const b = this._point(u0 + ((u1 - u0) * k) / steps);
      acc += dist(a, b);
      a = b;
    }
    return acc;
  }

  /** Local |dP/du| — the speed of the raw parameter, metres per unit u. */
  _speed(u) {
    const h = 1e-3;
    const a = this._point(Math.max(0, u - h));
    const b = this._point(Math.min(this._segments, u + h));
    const d = dist(a, b) / (Math.min(this._segments, u + h) - Math.max(0, u - h));
    return d > 1e-6 ? d : 1;
  }

  /** Raw parameter u whose arc length is s, by bisection in the table. */
  _uForS(s) {
    const target = Number.isFinite(s) ? Math.min(Math.max(s, 0), this._length) : 0;
    const { _lutS: lut, _lutU: u } = this;
    let lo = 0;
    let hi = lut.length - 1;
    if (target <= lut[0]) return u[0];
    if (target >= lut[hi]) return u[hi];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lut[mid] <= target) lo = mid;
      else hi = mid;
    }
    // Linear blend inside the bracketing interval, then two safeguarded
    // Newton steps against the exact integrated length.
    const span = lut[hi] - lut[lo] || 1;
    let cur = u[lo] + ((target - lut[lo]) / span) * (u[hi] - u[lo]);
    for (let i = 0; i < 2; i++) {
      const exact = lut[lo] + this._arcBetween(u[lo], cur);
      const err = target - exact;
      if (Math.abs(err) < 1e-4) break;
      const next = cur + err / this._speed(cur);
      cur = next > u[lo] && next < u[hi] ? next : (cur + u[hi]) / 2;
    }
    return cur;
  }

  /**
   * Full state on the centerline at arc length s.
   * @param {number} s metres from the start, clamped to [0, length]
   * @returns {{x:number,y:number,z:number,pos:{x:number,y:number,z:number},
   *            heading:number,grade:number,s:number}}
   */
  sample(s) {
    const clamped = Number.isFinite(s) ? Math.min(Math.max(s, 0), this._length) : 0;
    const u = this._uForS(clamped);
    const p = this._point(u);
    const du = EPS_S / this._speed(u);
    const ua = Math.max(0, u - du);
    const ub = Math.min(this._segments, u + du);
    const a = this._point(ua);
    const b = this._point(ub);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz) || 1e-9;
    const horiz = Math.hypot(dx, dz) || 1e-9;
    return {
      x: p.x,
      y: p.y,
      z: p.z,
      pos: { x: p.x, y: p.y, z: p.z },
      s: clamped,
      heading: Math.atan2(dx, dz),
      grade: dy / horiz, // rise over ground distance; + = climbing
      // unit tangent (3D) and unit ground direction, for mesh builders
      tx: dx / len,
      ty: dy / len,
      tz: dz / len,
      dirX: dx / horiz,
      dirZ: dz / horiz,
    };
  }

  /** Yaw of the road at s (radians, atan2(dx, dz)). */
  headingAt(s) {
    return this.sample(s).heading;
  }

  /** Slope dy/d(horizontal) at s. */
  gradeAt(s) {
    return this.sample(s).grade;
  }

  /** Signed curvature (rad per metre, + = turning left) at s. */
  curvatureAt(s) {
    const h = 1;
    const a = this.headingAt(Math.max(0, s - h));
    const b = this.headingAt(Math.min(this._length, s + h));
    let d = b - a;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d / (2 * h);
  }

  /**
   * A point offset sideways from the centerline, e.g. a road edge, a cone or
   * a tree. Positive lateral is to the left of the direction of travel.
   * @param {number} s arc length
   * @param {number} lateral metres sideways
   */
  pointAt(s, lateral = 0) {
    const p = this.sample(s);
    if (!lateral) return { x: p.x, y: p.y, z: p.z, heading: p.heading, grade: p.grade, s: p.s };
    // left of travel = up × ground direction
    const lx = p.dirZ;
    const lz = -p.dirX;
    return {
      x: p.x + lx * lateral,
      y: p.y,
      z: p.z + lz * lateral,
      heading: p.heading,
      grade: p.grade,
      s: p.s,
    };
  }

  /**
   * Project a world position onto the road.
   * @param {{x:number,y:number,z:number}} pos
   * @returns {{s:number,lateral:number,heading:number,grade:number,y:number}}
   */
  nearest(pos) {
    const { s, lateral } = this._project(pos);
    const at = this.sample(s);
    return {
      s,
      lateral,
      heading: at.heading,
      grade: at.grade,
      y: at.y,
      distance: Math.hypot(pos.x - at.x, pos.z - at.z),
    };
  }

  /** Signed sideways metres from the centerline (left positive). */
  lateralOffset(pos) {
    return this._project(pos).lateral;
  }

  /** True if pos is on the tarmac (within half the road width). */
  isOnRoad(pos, margin = 0) {
    return Math.abs(this.lateralOffset(pos)) <= CFG.ROAD_WIDTH_M / 2 - margin;
  }

  /** Coarse table scan + golden-section refinement of the closest s. */
  _project(pos) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) {
      return { s: 0, lateral: 0 };
    }
    const count = this._lutS.length;
    const stride = Math.max(1, Math.round(count / 400));
    let bestI = 0;
    let bestD = Infinity;
    const evalI = (i) => {
      const p = this._point(this._lutU[i]);
      const d = (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2;
      return d;
    };
    for (let i = 0; i < count; i += stride) {
      const d = evalI(i);
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    let lo = this._lutU[Math.max(0, bestI - stride)];
    let hi = this._lutU[Math.min(count - 1, bestI + stride)];
    // Golden-section search on ground distance inside the bracket.
    const gr = (Math.sqrt(5) - 1) / 2;
    let a = hi - gr * (hi - lo);
    let b = lo + gr * (hi - lo);
    let fa = this._groundDistSq(pos, a);
    let fb = this._groundDistSq(pos, b);
    for (let i = 0; i < 40 && hi - lo > 1e-4; i++) {
      if (fa < fb) {
        hi = b;
        b = a;
        fb = fa;
        a = hi - gr * (hi - lo);
        fa = this._groundDistSq(pos, a);
      } else {
        lo = a;
        a = b;
        fa = fb;
        b = lo + gr * (hi - lo);
        fb = this._groundDistSq(pos, b);
      }
    }
    const u = (lo + hi) / 2;
    const s = this._sForU(u);
    const p = this.sample(s);
    const lateral = (pos.x - p.x) * p.dirZ + (pos.z - p.z) * -p.dirX;
    return { s, lateral: Math.abs(lateral) < 1e-9 ? 0 : lateral };
  }

  _groundDistSq(pos, u) {
    const p = this._point(u);
    return (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2;
  }

  /** Inverse of _uForS: exact arc length at raw parameter u. */
  _sForU(u) {
    const { _lutS: lut, _lutU: uu } = this;
    let lo = 0;
    let hi = lut.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (uu[mid] <= u) lo = mid;
      else hi = mid;
    }
    return lut[lo] + this._arcBetween(uu[lo], u);
  }
}

/** The one pass this game has. */
export const road = new Road(CONTROL_POINTS);

export default road;
