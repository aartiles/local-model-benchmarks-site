// src/car.js — the player's vehicle for virtual mode (R15): the supplied
// textured coupe model (assets/coupe.glb), loaded through the supplied
// glTF loader (R32, vendor/GLTFLoader.js — which imports the supplied
// Three.js module, keeping its license). The loader is used as
// delivered: no code copied, no assets changed.
//
// createCarModel() returns { group, loaded }. `group` is a THREE.Group
// that starts EMPTY and detached from any scene; on successful load the
// normalized model is added to it and the promise resolves with the
// group. Normalization (so the model reads as a car on the road):
//   - scaled so its longest horizontal dimension is CAR_LENGTH meters,
//   - centered in x/z, bottom (wheels) resting at local y = 0,
//   - named 'player-coupe' so callers and checks can find it.
// The caller (src/scene.js) places the group at the race's world pose
// and turns it to the route heading; the model's local +z is its front,
// so the group's +z faces forward.

import { Group, Box3, Vector3 } from '../vendor/three.module.min.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';

const CAR_LENGTH = 4.5; // meters, bumper to bumper

// The model URL is resolved relative to this module (which is relative
// to the entry document), never absolute, so the page works under any
// prefix.
const COUPE_URL = new URL('../assets/coupe.glb', import.meta.url).href;

export function createCarModel() {
  const group = new Group();
  group.name = 'player-coupe';
  const loaded = new Promise((resolve, reject) => {
    new GLTFLoader().load(
      COUPE_URL,
      (gltf) => {
        const model = gltf.scene;
        // Normalize: measure the whole model, scale it to a believable
        // car length, drop it onto y = 0 and center it over the wheels.
        const box = new Box3().setFromObject(model);
        const size = box.getSize(new Vector3());
        const center = box.getCenter(new Vector3());
        const longest = Math.max(size.x, size.y, size.z);
        const scale = longest > 0 ? CAR_LENGTH / longest : 1;
        model.scale.setScalar(scale);
        model.position.set(
          -center.x * scale,
          -box.min.y * scale,
          -center.z * scale,
        );
        group.add(model);
        resolve(group);
      },
      undefined,
      (error) => reject(error),
    );
  });
  return { group, loaded };
}

export { COUPE_URL, CAR_LENGTH };
