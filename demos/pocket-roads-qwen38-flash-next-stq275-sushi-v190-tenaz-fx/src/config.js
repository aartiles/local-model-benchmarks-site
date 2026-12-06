// src/config.js — tunable constants for Pocket Roads: Midnight Pass.
//
// Must stay importable from plain Node (no DOM, no THREE): the pure-math
// checks (T003 road, T011 medals, T021 digests) import this file directly.

export const CFG = {
  // ---- route -------------------------------------------------------------
  ROUTE_LENGTH_M: 3200, // Midnight Pass is 3.20 km (R1)
  ROAD_WIDTH_M: 9, // two lanes, generous for a toy on a tablet
  ROAD_EDGE_MARGIN_M: 0.6, // how close to the painted edge counts as off-road
  CHECKPOINT_COUNT: 4, // three splits + the finish (R15)

  // ---- timing and medals (R13, R18) --------------------------------------
  MEDAL_GOLD_S: 115, // 1:55 or faster
  MEDAL_SILVER_S: 135, // 2:15 or faster, bronze thereafter
  COLLISION_PENALTY_S: 2, // once per distinct collision (R17)
  FIXED_STEP_S: 1 / 60, // simulation step; test hooks advance in these
  MAX_FRAME_DT_S: 0.1, // clamp real frames so a stall cannot tunnel the car

  // ---- car physics (T006b) ------------------------------------------------
  // Longitudinal: throttle - rolling - air (quadratic) + slope. The quadratic
  // drag is what sets the terminal speed, so the throttle axis still means
  // something at the top of the range: full throttle settles at ~30.6 m/s on
  // Midnight Pass (109 s of simulated time for the 3.2 km), 0.62 throttle at
  // ~23 m/s (144 s). That keeps gold (115 s) reachable and silver/bronze real.
  MAX_SPEED_MPS: 34, // ~122 km/h downhill-ish alpine pace; hard ceiling
  ACCEL_MPS2: 7.5,
  BRAKE_MPS2: 16,
  DRAG_MPS2: 0.9, // rolling resistance, constant (must exceed the steepest
  //                  grade pull, GRADE_ACCEL_MPS2 * max|grade| = 0.30, so the
  //                  car never creeps downhill with no input)
  DRAG_AIR_MPS2: 8.5, // air drag at MAX_SPEED_MPS, scales with (v/MAX)^2
  GRADE_ACCEL_MPS2: 3.2, // per unit of slope, up or down
  STEER_RATE: 1.9, // lateral velocity per second at full lock
  STEER_MAX_MPS: 9, // lateral speed cap
  STEER_MIN_SPEED_MPS: 1.5, // below this the car cannot slide sideways at all
  TURN_SLIP_FACTOR: 0.05, // lateral push out of a corner, per (v^2 * curvature)
  LATERAL_LIMIT_M: 7, // the car is clamped to this far from the centerline
  OFFROAD_SPEED_FACTOR: 0.42, // grip lost off the tarmac
  OFFROAD_STEER_FACTOR: 0.6, // steering authority lost off the tarmac

  // ---- __PR.test.autoRun controller (T006b; reused by T008/T020/T022) -----
  AUTO_KP: 2.2, // lateral error -> steer
  AUTO_KD: 1.0, // lateral-velocity error -> steer
  AUTO_LOOKAHEAD_M: 14, // curvature read ahead for the corner feed-forward
  AUTO_MAX_S: 400, // safety cap on one auto run (simulated seconds)

  // ---- hazards (T009) ----------------------------------------------------
  CONE_RADIUS_M: 0.45,
  BARRIER_RADIUS_M: 1.1, // collision radius of a barrier segment
  HAZARD_HIT_COOL_S: 0.6, // one impact = one penalty
  HAZARD_SLOW_FACTOR: 0.35, // fraction of speed kept after an impact

  // ---- stage (T004, T005) ------------------------------------------------
  SPRUCE_COUNT: 260,
  CHALET_COUNT: 14,
  GALLERY_START_S: 2100, // avalanche gallery along this stretch
  GALLERY_END_S: 2560,
  DUSK_SKY_COLOR: 0x1b2544,
  DUSK_FOG_COLOR: 0x24314f,
  DUSK_FOG_NEAR: 60,
  DUSK_FOG_FAR: 520,

  // ---- camera (T014, T015, T025) ------------------------------------------
  // The chase rig's TARGET offset: `updateChase()` puts `desiredPosition` at
  // exactly this far behind and above the coupe, measured along the car's
  // heading. It is not the distance the live camera is from the car while
  // driving — the position is smoothed with `1 − exp(−dt/smoothTauS)`, so the
  // camera trails by up to about speed·tau (measured 8.12..11.28 m at speeds up
  // to 30.35 m/s; see checks/T025.chase-distance.mjs and camera.js DEFAULTS).
  CHASE_DISTANCE_M: 7.5, // metres behind the car the rig aims for
  CHASE_HEIGHT_M: 3.1, // metres above it (settled 3D distance: 8.115 m)
  PHYSICAL_LOOKDOWN_M: 3.4, // physical rig floats over the toy anchor
  NEAR_PLANE: 0.1,
  FAR_PLANE: 1400,

  // ---- UI ----------------------------------------------------------------
  SPEED_KMH_FACTOR: 3.6, // m/s -> km/h for the HUD
  // The play area the toy may be anchored inside, as fractions of the
  // viewport (normalized, so a resize keeps the anchor; T013/T014).
  PLAY_AREA: { x: 0.08, y: 0.12, w: 0.84, h: 0.76 },
};

/**
 * Medal for a finished time, boundaries inclusive (R18):
 * gold at 1:55 or faster, silver at 2:15 or faster, bronze thereafter.
 * @param {number} seconds total time including penalties
 * @returns {"gold"|"silver"|"bronze"}
 */
export function medalFor(seconds) {
  if (!Number.isFinite(seconds)) return "bronze";
  if (seconds <= CFG.MEDAL_GOLD_S) return "gold";
  if (seconds <= CFG.MEDAL_SILVER_S) return "silver";
  return "bronze";
}

/**
 * Race clock text as M:SS.T, the format the HUD and results screen share.
 * @param {number} seconds
 */
export function formatTime(seconds) {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(s / 60);
  const whole = Math.floor(s % 60);
  const tenths = Math.floor((s * 10) % 10);
  return `${minutes}:${String(whole).padStart(2, "0")}.${tenths}`;
}
