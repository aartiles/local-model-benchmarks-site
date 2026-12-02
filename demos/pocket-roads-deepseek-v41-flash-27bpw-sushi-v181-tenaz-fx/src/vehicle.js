// Vehicle state and physics for Midnight Pass.
//
// `createVehicle()` returns the single mutable state object shared with the
// game, HUD and camera. `stepVehicle(state, input, dt)` advances it by one
// deterministic step; it only moves while the phase is `driving`, so the clock
// can never start before the game switches out of `ready`.

import {
  CHECKPOINT_FRACTIONS,
  COLLISION_PENALTY,
  MAX_SPEED,
  MEDAL_THRESHOLDS,
  MODES,
  ROUTE_LENGTH,
} from './config.js';

const ACCEL = 9; // m/s^2 under throttle
const BRAKE_DECEL = 16; // m/s^2 under brake
const COAST_DECEL = 2.2; // m/s^2 with no pedal
const DRAG = 0.012; // proportional loss per second
const STEER_RATE = 3.4; // lateral m/s at full speed
const LATERAL_LIMIT = 5.6; // metres from centreline
const HAZARD_MARGIN = 0.9; // car half-width against hazard radius

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function defaultCheckpoints(length) {
  return CHECKPOINT_FRACTIONS.map((t, index) => ({
    t,
    distance: t * length,
    name: index === CHECKPOINT_FRACTIONS.length - 1 ? 'Finish' : `Checkpoint ${index + 1}`,
  }));
}

function flattenHazards(route) {
  if (!route || !route.hazards) return [];
  const groups = route.hazards;
  return ['cones', 'barriers', 'edgeZones'].flatMap((key) =>
    Array.isArray(groups[key]) ? groups[key] : []
  );
}

export function medalFor(elapsed) {
  if (!Number.isFinite(elapsed)) return null;
  if (elapsed <= MEDAL_THRESHOLDS.gold) return 'gold';
  if (elapsed <= MEDAL_THRESHOLDS.silver) return 'silver';
  return 'bronze';
}

export function createVehicle(options = {}) {
  const route = options.route || null;
  const length = Number.isFinite(options.length)
    ? options.length
    : route && Number.isFinite(route.length)
      ? route.length
      : ROUTE_LENGTH;
  const checkpoints = Array.isArray(options.checkpoints)
    ? options.checkpoints
    : route && Array.isArray(route.checkpoints) && route.checkpoints.length
      ? route.checkpoints
      : defaultCheckpoints(length);

  return {
    phase: 'ready', // ready | driving | paused | finished
    mode: options.mode || MODES.virtual,
    elapsed: 0,
    distance: 0,
    speed: 0,
    lateral: 0,
    checkpoint: 0,
    penalties: 0,
    collisions: 0,
    // R23: each distinct hazard costs its 2 s once; re-hitting it is free.
    hitIds: new Set(),
    finished: false,
    medal: null,
    throttle: 0,
    brake: 0,
    steering: 0,
    length,
    checkpoints: checkpoints.map((c) => ({ ...c })),
    hazards: flattenHazards(route),
    route,
  };
}

// Put a vehicle back at the start line without rebuilding its route wiring.
export function resetVehicle(state) {
  state.phase = 'ready';
  state.elapsed = 0;
  state.distance = 0;
  state.speed = 0;
  state.lateral = 0;
  state.checkpoint = 0;
  state.penalties = 0;
  state.collisions = 0;
  if (state.hitIds) state.hitIds.clear();
  else state.hitIds = new Set();
  state.finished = false;
  state.medal = null;
  state.throttle = 0;
  state.brake = 0;
  state.steering = 0;
  return state;
}

export function attachRoute(state, route) {
  if (!route) return state;
  state.route = route;
  state.length = Number.isFinite(route.length) ? route.length : state.length;
  if (Array.isArray(route.checkpoints) && route.checkpoints.length) {
    state.checkpoints = route.checkpoints.map((c) => ({ ...c }));
  }
  state.hazards = flattenHazards(route);
  return state;
}

export function stepVehicle(state, input = {}, dt = 0) {
  const step = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
  if (state.phase !== 'driving' || step === 0) return state;

  const throttle = input.throttle ? 1 : 0;
  const brake = input.brake ? 1 : 0;
  const steering = (input.left ? -1 : 0) + (input.right ? 1 : 0);
  state.throttle = throttle;
  state.brake = brake;
  state.steering = steering;

  let speed = state.speed;
  if (throttle) speed += ACCEL * step;
  if (brake) speed -= BRAKE_DECEL * step;
  if (!throttle && !brake) speed -= COAST_DECEL * step;
  speed -= speed * DRAG * step;
  state.speed = clamp(speed, 0, MAX_SPEED);

  state.elapsed += step;
  const previousDistance = state.distance;
  state.distance += state.speed * step;

  const steerAuthority = Math.min(1, state.speed / 12);
  state.lateral = clamp(
    state.lateral + steering * STEER_RATE * steerAuthority * step,
    -LATERAL_LIMIT,
    LATERAL_LIMIT
  );

  // Hazards are crossed, not merely approached: a cone/barrier/edge zone at the
  // car's lateral offset costs a fixed time penalty and scrubs speed, but only
  // the first time that object is hit (R23).
  for (const hazard of state.hazards) {
    if (!Number.isFinite(hazard.distance)) continue;
    if (previousDistance < hazard.distance && state.distance >= hazard.distance) {
      const radius = Number.isFinite(hazard.radius) ? hazard.radius : 0;
      if (Math.abs(state.lateral - (hazard.lateral || 0)) <= radius + HAZARD_MARGIN) {
        const id = hazard.id || `${hazard.kind || 'hazard'}@${hazard.distance}`;
        if (!state.hitIds.has(id)) {
          state.hitIds.add(id);
          state.collisions += 1;
          state.penalties += COLLISION_PENALTY;
          state.elapsed += COLLISION_PENALTY;
          state.speed *= 0.55;
        }
      }
    }
  }

  while (
    state.checkpoint < state.checkpoints.length &&
    state.distance >= state.checkpoints[state.checkpoint].distance
  ) {
    state.checkpoint += 1;
  }

  if (state.distance >= state.length) {
    state.distance = state.length;
    state.phase = 'finished';
    state.finished = true;
    state.medal = medalFor(state.elapsed);
  }

  return state;
}
