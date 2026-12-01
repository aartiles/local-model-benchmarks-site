import * as THREE from 'three';
import { sampleRoute } from './route.js';

// Chase camera tuning: metres behind/above the car and the smoothing factor
// used to lerp toward the target pose each frame.
const CHASE_DISTANCE_M = 8;
const CHASE_HEIGHT_M = 3.2;
const LOOK_HEIGHT_M = 1.1;
const SMOOTHING = 0.18;

// Physical mode: a road-aligned camera behind the vehicle's distance along the
// route, above the road and looking ahead. It deliberately does not follow the
// vehicle's lateral offset or heading, so steering moves the road contact point
// across the view; applyPhysical shifts the projection to keep that point on
// the saved anchor.
const PHYSICAL_BACK_M = 6;
const PHYSICAL_HEIGHT_M = 3.2;
const PHYSICAL_LOOK_AHEAD_M = 12;
const PHYSICAL_LOOK_HEIGHT_M = 1;

// The rig keeps the smoothed camera pose so applyVirtual can be called with
// just (camera, vehicle) from the frame loop.
export function createCameraRig(route) {
  return {
    route: route || null,
    position: new THREE.Vector3(),
    target: new THREE.Vector3(),
    initialized: false,
    yaw: 0,
  };
}

// Vehicle pose on the route: centerline sample plus lateral offset and the
// steering-induced heading. Shared by the coupe and the chase camera.
export function vehiclePose(route, vehicle) {
  const sample = sampleRoute(route, vehicle.distance);
  const right = new THREE.Vector3(sample.tangent.z, 0, -sample.tangent.x).normalize();
  const position = sample.position.clone().addScaledVector(right, vehicle.lateral);
  const yaw = sample.yaw + (vehicle.heading || 0);
  const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  return { sample, position, forward, yaw };
}

export function applyVirtual(camera, vehicle, rig) {
  const state = rig || camera.userData.cameraRig;
  if (!state || !state.route || !vehicle) return;

  const pose = vehiclePose(state.route, vehicle);
  const desiredPosition = pose.position.clone().addScaledVector(pose.forward, -CHASE_DISTANCE_M);
  desiredPosition.y += CHASE_HEIGHT_M;
  const desiredTarget = pose.position.clone();
  desiredTarget.y += LOOK_HEIGHT_M;

  if (!state.initialized) {
    state.position.copy(desiredPosition);
    state.target.copy(desiredTarget);
    state.initialized = true;
  } else {
    state.position.lerp(desiredPosition, SMOOTHING);
    state.target.lerp(desiredTarget, SMOOTHING);
  }

  camera.position.copy(state.position);
  camera.lookAt(state.target);
  camera.updateMatrixWorld();
}

function normalizeAnchor(anchor) {
  if (!anchor) return { x: 0.5, y: 0.5 };
  const x = Number(anchor.x);
  const y = Number(anchor.y);
  return {
    x: Number.isFinite(x) ? Math.min(Math.max(x, 0), 1) : 0.5,
    y: Number.isFinite(y) ? Math.min(Math.max(y, 0), 1) : 0.5,
  };
}

// The road contact point: the vehicle's centreline sample plus its lateral
// offset, i.e. where the toy car touches the road surface.
export function roadContactPoint(route, vehicle) {
  if (!route || !vehicle) return null;
  return vehiclePose(route, vehicle).position;
}

// Project a world point through the camera's current (un-offset) matrices to
// viewport pixels. Returns null when the point is behind the camera.
export function projectToScreen(camera, point, viewport) {
  if (!camera || !point) return null;
  const width = Math.max(1, (viewport && viewport.width) || window.innerWidth);
  const height = Math.max(1, (viewport && viewport.height) || window.innerHeight);
  const projected = point.clone().project(camera);
  if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return null;
  if (projected.z > 1) return null;
  return {
    x: (projected.x * 0.5 + 0.5) * width,
    y: (-projected.y * 0.5 + 0.5) * height,
    ndc: { x: projected.x, y: projected.y, z: projected.z },
  };
}

// Physical mode camera: sits behind the vehicle's distance along the route
// (not following lateral offset or heading), looks ahead along the road, then
// shifts the projection so the road contact point lands on the saved anchor.
export function applyPhysical(camera, vehicle, anchor, viewport, rig) {
  const state = rig || camera.userData.cameraRig || null;
  const route = state && state.route;
  if (!camera || !route || !vehicle) return null;

  const width = Math.max(1, Math.floor((viewport && viewport.width) || window.innerWidth));
  const height = Math.max(1, Math.floor((viewport && viewport.height) || window.innerHeight));
  const normalized = normalizeAnchor(anchor);

  const sample = sampleRoute(route, vehicle.distance);
  const tangent = sample.tangent.clone().setY(0).normalize();
  const position = sample.position.clone().addScaledVector(tangent, -PHYSICAL_BACK_M);
  position.y += PHYSICAL_HEIGHT_M;

  const ahead = sampleRoute(route, vehicle.distance + PHYSICAL_LOOK_AHEAD_M);
  const target = ahead.position.clone();
  target.y += PHYSICAL_LOOK_HEIGHT_M;

  camera.position.copy(position);
  camera.lookAt(target);

  // Optional camera yaw (the player turning the view) rotates the look
  // direction around the camera position.
  const yaw = Number(state.yaw) || 0;
  if (yaw !== 0) {
    const offset = target.clone().sub(position);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    camera.lookAt(position.clone().add(offset));
  }

  camera.aspect = width / height;
  camera.clearViewOffset();
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  const contact = roadContactPoint(route, vehicle);
  const projected = projectToScreen(camera, contact, { width, height });
  if (!projected) return null;

  const anchorX = normalized.x * width;
  const anchorY = normalized.y * height;
  camera.setViewOffset(
    width,
    height,
    projected.x - anchorX,
    projected.y - anchorY,
    width,
    height,
  );
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  return {
    anchor: { x: anchorX, y: anchorY },
    contact: { x: projected.x, y: projected.y },
  };
}
