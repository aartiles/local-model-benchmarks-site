import { hazards as defaultHazards, roadWidth } from './road.js';
import { ROUTE_LENGTH_M } from './config.js';

// Collision events are shared by the debug surface and the game state machine.
// Each entry is a distinct collision (one per hazard id) with the speed before
// and after the impact.
export const collisionEvents = [];

const MAX_SPEED = 45;
const ACCELERATION = 14;
const BRAKING = 24;
const DRAG = 0.15;
const STEERING_RATE = 0.12;
const HEADING_RATE = 1.2;
const CAR_HALF_WIDTH = 0.6;
const COLLISION_SLACK = 1.5;
// The car's centre may reach the painted edge; its body then touches the road
// edge, which R13 treats as a hazard.
const LATERAL_LIMIT = roadWidth / 2 - CAR_HALF_WIDTH;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function createVehicle(hazardList = defaultHazards) {
  return {
    distance: 0,
    lateral: 0,
    speed: 0,
    heading: 0,
    throttle: 0,
    brake: 0,
    steer: 0,
    collisions: new Set(),
    hazards: hazardList,
  };
}

function recordCollision(vehicle, id, type, hazardDistance, hazardLateral) {
  if (vehicle.collisions.has(id)) return;
  const speedBefore = vehicle.speed;
  vehicle.speed = Math.max(0, vehicle.speed * 0.35);
  vehicle.collisions.add(id);
  collisionEvents.push({
    hazardId: id,
    type,
    distance: hazardDistance,
    lateral: hazardLateral,
    speedBefore,
    speedAfter: vehicle.speed,
  });
}

function detectCollisions(vehicle) {
  const hazardList = vehicle.hazards || defaultHazards;
  for (const hazard of hazardList) {
    if (vehicle.collisions.has(hazard.id)) continue;
    const distanceGap = Math.abs(vehicle.distance - hazard.distance);
    const lateralGap = Math.abs(vehicle.lateral - hazard.lateral);
    if (
      distanceGap <= hazard.radius + COLLISION_SLACK &&
      lateralGap <= hazard.radius + CAR_HALF_WIDTH
    ) {
      recordCollision(vehicle, hazard.id, hazard.type, hazard.distance, hazard.lateral);
    }
  }

  // Road edges are hazards too (R13). Record one collision per edge while the
  // car is moving; the Set keeps it to a single event per distinct collision.
  if (vehicle.speed > 0) {
    if (vehicle.lateral <= -LATERAL_LIMIT + 0.01) {
      recordCollision(vehicle, 'road-edge-left', 'edge', vehicle.distance, -roadWidth / 2);
    } else if (vehicle.lateral >= LATERAL_LIMIT - 0.01) {
      recordCollision(vehicle, 'road-edge-right', 'edge', vehicle.distance, roadWidth / 2);
    }
  }
}

export function stepVehicle(vehicle, dt, inputs = {}) {
  const throttle = clamp(Number(inputs.throttle) || 0, 0, 1);
  const brake = clamp(Number(inputs.brake) || 0, 0, 1);
  const steer = clamp(Number(inputs.steer) || 0, -1, 1);

  vehicle.throttle = throttle;
  vehicle.brake = brake;
  vehicle.steer = steer;

  let acceleration = 0;
  if (throttle > 0) acceleration += throttle * ACCELERATION;
  if (brake > 0) acceleration -= brake * BRAKING;
  acceleration -= DRAG * vehicle.speed;

  vehicle.speed = clamp(vehicle.speed + acceleration * dt, 0, MAX_SPEED);

  vehicle.lateral += steer * STEERING_RATE * vehicle.speed * dt;
  vehicle.lateral = clamp(vehicle.lateral, -LATERAL_LIMIT, LATERAL_LIMIT);

  vehicle.heading += steer * HEADING_RATE * (vehicle.speed / MAX_SPEED) * dt;

  vehicle.distance = clamp(vehicle.distance + vehicle.speed * dt, 0, ROUTE_LENGTH_M);

  detectCollisions(vehicle);

  return vehicle;
}
