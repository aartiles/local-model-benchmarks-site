// src/camera.js — camera views (R13 physical anchoring; R15 virtual
// chase view, T028).
//
// updateCamera(camera, contact, pose, view) applies a view to a
// THREE.PerspectiveCamera and updates its world matrix.
//
// Inputs (documented for T008, which wires this into the frame loop):
//   camera  — a THREE.PerspectiveCamera. `fov` (degrees, vertical) is
//             owned by the caller; `aspect` is set from view.width/height.
//   contact — world-space road contact point {x, y, z}, i.e.
//             stage.pointAt(distance, lateral) (the race's `pose` getter).
//   pose    — orientation source stage.poseAt(distance):
//             {forward, ...}. forward is unit length; the camera basis is
//             derived from it and world up (0,1,0).
//   view    — { mode: 'physical',
//               anchor: {x, y} normalized in the play area, (0,0) top-left,
//                         (1,1) bottom-right (the saved calibration point),
//               width, height — current play-area size in CSS pixels,
//               distance    — meters from the road contact to the camera
//                             eye along the anchor ray (default 6),
//               eyeHeight   — meters the eye sits above the road plane at
//                             the contact (default 1.5). }
//             or { mode: 'chase', width, height } for the virtual-mode
//             chase view (R15): the eye trails the pose by CHASE_BACK
//             meters and sits CHASE_UP above it, looking down the road
//             past the car. `contact` is the car's world position, so
//             the camera follows the same world pose as the car.
//
// Physical-mode anchoring (R13): the camera has no roll and its yaw tracks
// the road heading — its screen-right axis is the horizontal road-right
// axis (pose.forward x world up), so the frame turns with the vehicle. Its
// pitch about that axis is solved so the eye sits `eyeHeight` above the
// road plane at the contact (the eye stays on the visible, upper side of
// the pavement and the sightline descends onto the contact from above for
// every anchor, including center and upper ones) while the eye stays on
// the line through the contact opposite the anchor's view ray, at
// `distance`. That ray is w = (nx·tan(fov/2)·aspect, ny·tan(fov/2), −1) in
// camera space, with (nx, ny) the anchor in NDC. Because the contact then
// lies on the anchor ray by construction, projecting it lands exactly on
// the anchor for any heading, grade, lateral shift, anchor and viewport
// size.

import { Matrix4, Vector3 } from '../vendor/three.module.min.js';

const DEFAULT_DISTANCE = 6; // meters, contact -> eye along the anchor ray
const DEFAULT_EYE_HEIGHT = 1.5; // meters, eye above the road plane at the contact

// Chase view constants (R15, T028). These match the preview camera that
// src/scene.js used before T028 (eye 5.5 m behind and 2.6 m above the
// pose, sightline 14 m down the road aimed 1.2 m high), so the ready
// view is unchanged; the math now lives here with the physical view.
const CHASE_BACK = 5.5;   // meters, eye behind the car along -forward
const CHASE_UP = 2.6;     // meters, eye above the car's road position
const CHASE_AHEAD = 14;   // meters, look-ahead point down the road
const CHASE_AIM_HEIGHT = 1.2; // meters, aim above the look-ahead point

export function updateCamera(camera, contact, pose, view) {
  if (view.mode === 'physical') {
    updatePhysicalCamera(camera, contact, pose, view);
    return camera;
  }
  if (view.mode === 'chase') {
    updateChaseCamera(camera, contact, pose, view);
    return camera;
  }
  throw new Error(`updateCamera: unsupported view mode ${String(view.mode)}`);
}

function updateChaseCamera(camera, contact, pose, view) {
  camera.aspect = view.width / view.height;
  camera.updateProjectionMatrix();
  const forward = new Vector3(pose.forward.x, pose.forward.y, pose.forward.z);
  if (forward.lengthSq() > 0) forward.normalize();
  // Same world pose as the car: the eye trails `contact` (the car's
  // position) and the sightline runs down the road past it, so the
  // camera follows the car through driving and steering.
  camera.position.set(contact.x, contact.y, contact.z)
    .addScaledVector(forward, -CHASE_BACK)
    .add(new Vector3(0, CHASE_UP, 0));
  camera.lookAt(
    contact.x + forward.x * CHASE_AHEAD,
    contact.y + forward.y * CHASE_AHEAD + CHASE_AIM_HEIGHT,
    contact.z + forward.z * CHASE_AHEAD,
  );
  camera.updateMatrixWorld(true);
}

function updatePhysicalCamera(camera, contact, pose, view) {
  const distance = view.distance ?? DEFAULT_DISTANCE;
  const eyeHeight = view.eyeHeight ?? DEFAULT_EYE_HEIGHT;
  camera.aspect = view.width / view.height;
  camera.updateProjectionMatrix();

  // Road frame (no-roll basis): x = horizontal road-right (screen right),
  // y = road-plane normal (up-ish), z = -forward. Right-handed: the camera
  // looks down -z.
  const forward = new Vector3(pose.forward.x, pose.forward.y, pose.forward.z);
  const x = new Vector3().crossVectors(forward, new Vector3(0, 1, 0));
  if (x.lengthSq() < 1e-12) x.set(1, 0, 0); // vertical-forward fallback
  x.normalize();
  const z = forward.clone().negate();
  const y = new Vector3().crossVectors(z, x).normalize();

  // Anchor in camera-space ray components (before pitch): the ray's length
  // in any orthonormal basis is R, independent of the pitch we solve for.
  const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
  const nx = view.anchor.x * 2 - 1;
  const ny = 1 - view.anchor.y * 2;
  const rx = nx * tanHalf * camera.aspect;
  const ry = ny * tanHalf;
  const R = Math.hypot(rx, ry, 1);

  // Pitch p about x. With y' = y cos p + z sin p, z' = z cos p - y sin p,
  // the world anchor ray is r' = x rx + y' ry + z' (-1), and the eye at
  // E = contact - (distance/R) r' sits
  //   H(p) = (E - contact)·y = -(distance/R)(sin p + ry cos p)
  // above the road plane. Solve sin p + ry cos p = -eyeHeight·R/distance,
  // clamped to the nearest achievable pitch if the geometry cannot reach
  // the requested height (keeps the eye above the pavement regardless).
  const target = -(eyeHeight * R) / distance;
  const amp = Math.hypot(1, ry);
  const s = Math.max(-1, Math.min(1, target / amp));
  const p = Math.asin(s) - Math.atan2(ry, 1);
  const cp = Math.cos(p);
  const sp = Math.sin(p);
  const yp = y.clone().multiplyScalar(cp).addScaledVector(z, sp);
  const zp = z.clone().multiplyScalar(cp).addScaledVector(y, -sp);

  // Place the eye on the anchor line so the contact projects exactly on
  // the anchor, at `distance` from the contact.
  const ray = new Vector3()
    .addScaledVector(x, rx)
    .addScaledVector(yp, ry)
    .addScaledVector(zp, -1);
  camera.position.set(contact.x, contact.y, contact.z).addScaledVector(ray, -distance / R);
  camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(x, yp, zp));
  camera.updateMatrixWorld(true);
}
