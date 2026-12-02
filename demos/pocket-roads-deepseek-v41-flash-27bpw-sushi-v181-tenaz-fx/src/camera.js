// Camera rig for the two play modes (R16-R18).
//
// Virtual mode is a chase camera: behind and above the coupe, looking along the
// route ahead. Physical mode hides the digital car and, until T012 anchors the
// road contact point to the calibrated screen position, uses a first-person
// pose at the car's road contact point so the pass still reads correctly.

import * as THREE from 'three';
import { ANCHOR_DEFAULT, MODES } from './config.js';
import { sampleRoute } from './route.js';

const CHASE_BACK = 9; // metres behind the car
const CHASE_HEIGHT = 3.6; // metres above the road
const LOOK_AHEAD = 14; // metres ahead of the car
const LOOK_HEIGHT = 1.4; // metres above the road at the look target
const PHYSICAL_BACK = 6; // metres behind the road contact point
const PHYSICAL_HEIGHT = 1.6; // metres above the road contact point

const RIGHT = new THREE.Vector3();

function rightOf(tangent) {
  // Right-hand side of a forward tangent in the XZ plane; +lateral is right.
  return RIGHT.set(tangent.z, 0, -tangent.x).normalize();
}

export function createCameraRig(options = {}) {
  const camera =
    options.camera ||
    new THREE.PerspectiveCamera(58, 1, 0.1, 1200);
  const mode = options.mode === MODES.physical ? MODES.physical : MODES.virtual;
  camera.mode = mode;
  return {
    camera,
    mode,
    // R13/R29: normalized screen anchor for physical mode; main.js fills it
    // from storage on boot and from the `calibration` event on confirm.
    anchor: { ...ANCHOR_DEFAULT },
    // T012b: extra yaw (radians) applied around the contact point in physical
    // mode; virtual mode ignores it. `game.setCameraYaw` keeps it in sync.
    yaw: 0,
    // T012b: world position of the road contact point and where it currently
    // projects on screen (CSS px). main.js copies these to the app handle.
    contactPoint: new THREE.Vector3(),
    anchorScreen: { x: 0, y: 0 },
    anchored: false,
  };
}

// Place the camera for the current vehicle state. `viewport` is
// `{width, height}`; the aspect is refreshed when it changes.
export function updateCamera(rig, state, viewport) {
  if (!rig || !rig.camera) return rig;
  const camera = rig.camera;
  const mode = state && state.mode === MODES.physical ? MODES.physical : MODES.virtual;
  rig.mode = mode;
  // Checks read `window.__pocketRoads.camera.mode`; keep it on the camera too.
  camera.mode = mode;

  if (viewport && viewport.width > 0 && viewport.height > 0) {
    const aspect = viewport.width / viewport.height;
    if (camera.aspect !== aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
  }

  const route = state && state.route;
  if (!route || !route.curve) return rig;

  const length = state.length || route.length || 1;
  const t = Math.min(1, Math.max(0, (state.distance || 0) / length));
  const sample = sampleRoute(route, t);
  const right = rightOf(sample.tangent);
  // The road contact point: route sample plus the lateral offset, at road
  // level (main.js lifts the coupe mesh by 0.75 m, but the camera must not).
  const contactPoint = sample.position.clone().addScaledVector(right, state.lateral || 0);
  rig.contactPoint.copy(contactPoint);

  if (mode === MODES.physical) {
    // R15: sit behind the contact point along the (yawed) tangent and look at
    // it, then shift the projection so the contact point lands on the
    // calibrated anchor instead of the viewport centre.
    const yaw = Number.isFinite(rig.yaw) ? rig.yaw : 0;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const tangent = sample.tangent;
    const yawed = new THREE.Vector3(
      tangent.x * cos + tangent.z * sin,
      tangent.y,
      -tangent.x * sin + tangent.z * cos
    ).normalize();
    camera.position.copy(contactPoint).addScaledVector(yawed, -PHYSICAL_BACK);
    camera.position.y += PHYSICAL_HEIGHT;
    camera.lookAt(contactPoint);

    const width = viewport && viewport.width > 0 ? viewport.width : 1;
    const height = viewport && viewport.height > 0 ? viewport.height : 1;
    const anchor = rig.anchor || ANCHOR_DEFAULT;
    // Same FOV, asymmetric frustum: the centre of the full view (where the
    // contact point sits after lookAt) maps to anchor.x/anchor.y.
    camera.setViewOffset(
      width,
      height,
      width * (0.5 - anchor.x),
      height * (0.5 - anchor.y),
      width,
      height
    );
    camera.updateProjectionMatrix();
  } else {
    // R17: chase view behind and above the car, looking down the route. The
    // physical anchor shift must not leak into the virtual pose.
    camera.clearViewOffset();
    camera.position.copy(contactPoint).addScaledVector(sample.tangent, -CHASE_BACK);
    camera.position.y += CHASE_HEIGHT;
    const look = contactPoint.clone().addScaledVector(sample.tangent, LOOK_AHEAD);
    camera.lookAt(look.x, look.y + LOOK_HEIGHT, look.z);
  }

  camera.updateMatrixWorld(true);

  // T012b: report where the contact point projects in CSS pixels, using the
  // same camera/projection the frame renders with.
  const ndc = contactPoint.clone().project(camera);
  const width = viewport && viewport.width > 0 ? viewport.width : 1;
  const height = viewport && viewport.height > 0 ? viewport.height : 1;
  rig.anchorScreen.x = (ndc.x * 0.5 + 0.5) * width;
  rig.anchorScreen.y = (-ndc.y * 0.5 + 0.5) * height;
  rig.anchored = mode === MODES.physical;

  return rig;
}

export default { createCameraRig, updateCamera };
