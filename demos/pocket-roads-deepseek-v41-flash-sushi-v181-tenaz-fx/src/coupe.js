import * as THREE from 'three';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { vehiclePose } from './camera.js';

// The supplied coupe is ~1 m long along its local +z axis; scale it to a
// believable 4.2 m car and sit its wheels on the road surface.
const TARGET_LENGTH_M = 4.2;

let current = null;

function assetUrl(name) {
  return new URL(`../assets/${name}`, import.meta.url).href;
}

// Loads assets/coupe.glb, adds it to the scene and returns a handle whose
// `object` is a group positioned from vehicle state by updateCoupe().
export function createCoupe(scene, route) {
  const group = new THREE.Group();
  group.name = 'coupe';
  group.userData.kind = 'coupe';
  group.visible = false;
  scene.add(group);

  const coupe = {
    object: group,
    loaded: false,
    textured: false,
    route: route || null,
    error: null,
  };
  current = coupe;

  const loader = new GLTFLoader();
  loader.load(
    assetUrl('coupe.glb'),
    (gltf) => {
      const model = gltf.scene;
      model.name = 'coupe-model';

      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const scale = TARGET_LENGTH_M / Math.max(size.z, 0.001);
      model.scale.setScalar(scale);

      // Re-measure after scaling so the wheels rest on the road.
      const scaledBox = new THREE.Box3().setFromObject(model);
      model.position.y = -scaledBox.min.y;

      // The supplied glb is authored as a fully metallic surface (metalness 1)
      // with no environment map, so it renders as a near-black silhouette.
      // Keep its texture but make it read as a lit silver coupe: a low metalness
      // lets the baseColor atlas show as diffuse colour, and a moderate
      // roughness keeps the dusk highlights soft. Asset bytes stay unchanged.
      const environment = scene.background && scene.background.isTexture
        ? scene.background
        : null;
      model.traverse((child) => {
        if (!child.isMesh) return;
        child.userData.kind = 'coupeMesh';
        child.castShadow = true;
        const material = child.material;
        if (!material) return;
        if (material.map) coupe.textured = true;
        if (material.isMeshStandardMaterial) {
          material.metalness = 0.25;
          material.roughness = 0.45;
          if (environment) {
            material.envMap = environment;
            material.envMapIntensity = 1.0;
          }
          material.needsUpdate = true;
        }
      });

      group.add(model);
      coupe.loaded = true;
    },
    undefined,
    (error) => {
      coupe.error = String((error && error.message) || error);
    },
  );

  return coupe;
}

// Places the coupe at the vehicle's route position, lateral offset and heading.
export function updateCoupe(coupe, vehicle) {
  if (!coupe || !coupe.loaded || !coupe.route || !vehicle) return;
  const pose = vehiclePose(coupe.route, vehicle);
  coupe.object.position.copy(pose.position);
  coupe.object.rotation.y = pose.yaw;
  coupe.object.updateMatrixWorld();
}

// Live snapshot for the debug surface and checks.
export function coupeInfo() {
  if (!current) return { loaded: false, textured: false, visible: false };
  const position = current.object.position;
  return {
    loaded: current.loaded,
    textured: current.textured,
    visible: current.object.visible,
    position: { x: position.x, y: position.y, z: position.z },
    yaw: current.object.rotation.y,
    error: current.error,
  };
}
