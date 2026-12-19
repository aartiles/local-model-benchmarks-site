// Opponent roster meshes and idle animation.
// Each opponent is a blocky cowboy built from Three.js primitives (via the
// shared createCowboy builder) with a distinct palette, hat style and
// accessory, placed at its town location. Roster data lives in CONFIG.opponents
// and is re-exported here as OPPONENTS.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { createCowboy } from './player.js';

export const OPPONENTS = CONFIG.opponents;

const HAT_STYLES = {
  wide: { brim: [1.15, 1, 1.15], crown: [1.05, 0.95, 1.05], crownY: 2.11, tilt: 0 },
  bowler: { brim: [0.72, 1, 0.72], crown: [0.95, 1.15, 0.95], crownY: 2.14, tilt: 0 },
  flat: { brim: [1.25, 0.8, 1.25], crown: [1.1, 0.75, 1.1], crownY: 2.07, tilt: 0 },
  cavalry: { brim: [0.95, 1, 1.35], crown: [0.9, 1.05, 0.9], crownY: 2.11, tilt: 0 },
  slouch: { brim: [1.1, 1, 1.1], crown: [1, 0.9, 1], crownY: 2.1, tilt: 0.12 },
  sombrero: { brim: [1.55, 1, 1.55], crown: [0.8, 1.1, 0.8], crownY: 2.12, tilt: 0 },
  boss: { brim: [1.35, 1, 1.35], crown: [1.05, 1.2, 1.05], crownY: 2.15, tilt: 0.05 },
};

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.82,
    metalness: opts.metalness ?? 0.05,
  });
}

function addPart(parent, name, geometry, material, x, y, z, rx = 0, rz = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.rotation.x = rx;
  mesh.rotation.z = rz;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function applyHatStyle(mesh, styleName) {
  const style = HAT_STYLES[styleName] || HAT_STYLES.wide;
  const brim = mesh.getObjectByName('hat-brim');
  const crown = mesh.getObjectByName('hat-crown');
  const band = mesh.getObjectByName('hat-band');
  if (brim) {
    brim.scale.set(style.brim[0], style.brim[1], style.brim[2]);
    brim.rotation.z = style.tilt;
  }
  if (crown) {
    crown.scale.set(style.crown[0], style.crown[1], style.crown[2]);
    crown.position.y = style.crownY;
    crown.rotation.z = style.tilt;
  }
  if (band) {
    band.scale.set(style.crown[0], 1, style.crown[2]);
    band.position.y = style.crownY - 0.12;
    band.rotation.z = style.tilt;
  }
}

function addAccessory(mesh, kind, palette) {
  if (!kind) return;
  const color = palette.accessory ?? 0x7a5a32;
  const trim = palette.accessoryTrim ?? 0xf0b64a;
  const accMat = mat(color, { roughness: 0.8 });
  const trimMat = mat(trim, { roughness: 0.4, metalness: 0.45 });
  const darkMat = mat(palette.belt ?? 0x2a1a12, { roughness: 0.7 });

  if (kind === 'satchel') {
    addPart(mesh, 'accessory-satchel', new THREE.BoxGeometry(0.34, 0.3, 0.16), accMat, -0.38, 0.84, 0.06);
    addPart(mesh, 'accessory-satchel-strap', new THREE.BoxGeometry(0.07, 0.72, 0.05), darkMat, -0.2, 1.14, -0.2, 0, 0.55);
  } else if (kind === 'cards') {
    addPart(mesh, 'accessory-cards', new THREE.BoxGeometry(0.2, 0.04, 0.14), accMat, 0.3, 0.99, -0.22, 0.2, 0.2);
    addPart(mesh, 'accessory-cards-trim', new THREE.BoxGeometry(0.22, 0.02, 0.16), trimMat, 0.3, 0.97, -0.22, 0.2, 0.2);
  } else if (kind === 'bandolier') {
    addPart(mesh, 'accessory-bandolier', new THREE.BoxGeometry(0.14, 0.86, 0.05), accMat, 0, 1.12, -0.21, 0, 0.62);
    addPart(mesh, 'accessory-bandolier-buckle', new THREE.BoxGeometry(0.12, 0.12, 0.06), trimMat, 0.2, 0.92, -0.21);
  } else if (kind === 'star') {
    addPart(mesh, 'accessory-star', new THREE.BoxGeometry(0.15, 0.15, 0.05), trimMat, -0.24, 1.24, -0.2, 0, Math.PI / 4);
  } else if (kind === 'duster') {
    addPart(mesh, 'accessory-duster-left', new THREE.BoxGeometry(0.14, 0.96, 0.42), accMat, -0.34, 1.0, 0.02);
    addPart(mesh, 'accessory-duster-right', new THREE.BoxGeometry(0.14, 0.96, 0.42), accMat, 0.34, 1.0, 0.02);
    addPart(mesh, 'accessory-duster-back', new THREE.BoxGeometry(0.7, 0.96, 0.08), accMat, 0, 1.0, 0.19);
  } else if (kind === 'poncho') {
    addPart(mesh, 'accessory-poncho', new THREE.BoxGeometry(0.88, 0.5, 0.5), accMat, 0, 1.22, 0);
    addPart(mesh, 'accessory-poncho-trim', new THREE.BoxGeometry(0.9, 0.09, 0.52), trimMat, 0, 1.0, 0);
  } else if (kind === 'sash') {
    addPart(mesh, 'accessory-sash', new THREE.BoxGeometry(0.74, 0.15, 0.42), accMat, 0, 0.88, 0, 0, 0.38);
    addPart(mesh, 'accessory-sash-buckle', new THREE.BoxGeometry(0.14, 0.14, 0.06), trimMat, 0.0, 0.74, -0.21);
  }
}

// T019: boss-only costume details layered over the standard cowboy mesh:
// a long black duster coat, a red hat feather and a gold skull buckle.
function addBossDetails(mesh, palette) {
  const coatColor = palette.vest ?? 0x141418;
  const coatMat = mat(coatColor, { roughness: 0.92 });
  const trimMat = mat(palette.accessoryTrim ?? 0xf0b64a, { roughness: 0.4, metalness: 0.45 });
  const redMat = mat(palette.accessory ?? 0xb02020, { roughness: 0.7 });
  addPart(mesh, 'boss-duster-left', new THREE.BoxGeometry(0.16, 1.02, 0.44), coatMat, -0.36, 0.98, 0.02);
  addPart(mesh, 'boss-duster-right', new THREE.BoxGeometry(0.16, 1.02, 0.44), coatMat, 0.36, 0.98, 0.02);
  addPart(mesh, 'boss-duster-back', new THREE.BoxGeometry(0.74, 1.02, 0.1), coatMat, 0, 0.98, 0.2);
  addPart(mesh, 'boss-duster-collar', new THREE.BoxGeometry(0.78, 0.16, 0.46), coatMat, 0, 1.46, 0.02);
  addPart(mesh, 'boss-hat-feather', new THREE.BoxGeometry(0.07, 0.46, 0.04), redMat, 0.31, 2.3, 0.02, 0, -0.38);
  addPart(mesh, 'boss-skull-buckle', new THREE.BoxGeometry(0.17, 0.17, 0.06), trimMat, 0, 0.74, -0.22, 0, Math.PI / 4);
}

/**
 * Build one opponent mesh from a roster definition. Returns a named group
 * (`opponent-<id>`) with the standard cowboy parts plus hat/accessory tweaks.
 */
export function createOpponent(def, config = CONFIG) {
  const palette = def && def.palette ? def.palette : {};
  const mesh = createCowboy(config, palette);
  mesh.name = 'opponent-' + (def && def.id ? def.id : 'unknown');
  mesh.userData.def = def;
  mesh.userData.hatStyle = def && def.hatStyle ? def.hatStyle : 'wide';
  mesh.userData.accessory = def && def.accessory ? def.accessory : null;
  applyHatStyle(mesh, mesh.userData.hatStyle);
  addAccessory(mesh, mesh.userData.accessory, palette);
  if (def && def.isBoss) addBossDetails(mesh, palette);
  if (def && def.position) {
    mesh.position.set(def.position.x || 0, def.position.y || 0, def.position.z || 0);
  }
  if (def && Number.isFinite(def.facing)) mesh.rotation.y = def.facing;
  mesh.userData.baseY = mesh.position.y;
  return mesh;
}

const idleEntries = [];
let idleClock = 0;

function buildArena(group, def) {
  if (!def || !def.isBoss || !def.position) return;
  const arena = new THREE.Group();
  arena.name = 'boss-arena';
  const postMat = mat(0x4e2d19, { roughness: 0.9 });
  const flameMat = mat(0xf0b64a, { roughness: 0.5 });
  const dirtMat = mat(0x5a2a1c, { roughness: 0.98 });
  const bannerMat = mat(0x8a1a1a, { roughness: 0.85 });
  const cx = def.position.x || 0;
  const cz = def.position.z || 0;
  const radius = 5.2;
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.4, radius, 32), dirtMat);
  ring.name = 'boss-arena-ring';
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(cx, 0.03, cz);
  ring.receiveShadow = true;
  arena.add(ring);
  for (let i = 0; i < 4; i++) {
    // Posts sit on the cardinal axes so the intro camera sweep (which starts
    // at -60 degrees) never opens behind a post or banner.
    const a = (i / 4) * Math.PI * 2;
    const px = cx + Math.cos(a) * radius;
    const pz = cz + Math.sin(a) * radius;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, 2.4, 0.26), postMat);
    post.name = 'boss-arena-post-' + i;
    post.position.set(px, 1.2, pz);
    post.castShadow = true;
    arena.add(post);
    const flame = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.4, 0.34), flameMat);
    flame.name = 'boss-arena-flame-' + i;
    flame.position.set(px, 2.6, pz);
    arena.add(flame);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.9, 0.06), bannerMat);
    banner.name = 'boss-arena-banner-' + i;
    banner.position.set(px, 1.75, pz);
    banner.rotation.y = -a + Math.PI / 2;
    arena.add(banner);
  }
  group.add(arena);
}

/**
 * Create every opponent in the roster, add its mesh to a group in the scene
 * and return the controller surface exposed as window.__WW.opponents.
 */
export function createOpponents(scene, world, config = CONFIG) {
  const roster = Array.isArray(config.opponents) && config.opponents.length ? config.opponents : OPPONENTS;
  const group = new THREE.Group();
  group.name = 'opponents';

  idleEntries.length = 0;
  const list = [];
  const byId = {};

  roster.forEach((def, index) => {
    const mesh = createOpponent(def, config);
    group.add(mesh);
    const entry = {
      id: def.id,
      def,
      mesh,
      index,
      phase: index * 1.7,
      baseY: mesh.position.y,
      basePosition: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
      baseRotationY: mesh.rotation.y,
      refs: mesh.userData.refs || {},
    };
    idleEntries.push(entry);
    list.push(mesh);
    byId[def.id] = mesh;
    if (def.isBoss) buildArena(group, def);
  });

  if (scene) scene.add(group);

  function getOpponent(id) {
    return byId[id] || null;
  }

  function getSnapshot() {
    return idleEntries.map((e) => {
      const m = e.mesh;
      const r = e.refs;
      return {
        id: e.id,
        name: e.def.name,
        position: { x: m.position.x, y: m.position.y, z: m.position.z },
        rotationY: m.rotation.y,
        torsoRotationY: r.torso ? r.torso.rotation.y : 0,
        headRotationY: r.head ? r.head.rotation.y : 0,
        armLeftX: r.armLeft ? r.armLeft.rotation.x : 0,
        armRightX: r.armRight ? r.armRight.rotation.x : 0,
        legLeftX: r.legLeft ? r.legLeft.rotation.x : 0,
        legRightX: r.legRight ? r.legRight.rotation.x : 0,
      };
    });
  }

  // T020: restore every opponent to its roster position/pose for a fresh game.
  function reset() {
    idleClock = 0;
    for (const e of idleEntries) {
      const m = e.mesh;
      const r = e.refs;
      m.position.set(e.basePosition.x, e.basePosition.y, e.basePosition.z);
      m.rotation.y = e.baseRotationY;
      if (r.armLeft) {
        r.armLeft.rotation.x = 0;
        r.armLeft.rotation.z = 0;
      }
      if (r.armRight) {
        r.armRight.rotation.x = 0;
        r.armRight.rotation.z = 0;
      }
      if (r.torso) r.torso.rotation.y = 0;
      if (r.head) {
        r.head.rotation.x = 0;
        r.head.rotation.y = 0;
      }
    }
    return getSnapshot();
  }

  const controller = {
    group,
    roster,
    list,
    byId,
    getOpponent,
    getSnapshot,
    reset,
    update: updateOpponentIdle,
  };

  return controller;
}

/**
 * Idle animation for every placed opponent: subtle breathing bob, torso sway,
 * head look-around and relaxed arm/leg motion. `time` is optional; when
 * omitted an internal clock advances by dt.
 */
export function updateOpponentIdle(dt, time) {
  const step = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0;
  idleClock += step;
  const t = Number.isFinite(time) ? time : idleClock;
  for (const e of idleEntries) {
    const r = e.refs;
    const ph = e.phase;
    const mesh = e.mesh;
    if (r.torso) {
      r.torso.rotation.y = Math.sin(t * 0.9 + ph) * 0.06;
      r.torso.position.y = 1.08 + Math.sin(t * 2.0 + ph) * 0.012;
    }
    if (r.head) {
      r.head.rotation.y = Math.sin(t * 1.1 + ph * 1.3) * 0.14;
      r.head.rotation.x = Math.sin(t * 0.7 + ph) * 0.03;
    }
    if (r.armLeft) r.armLeft.rotation.x = Math.sin(t * 1.6 + ph) * 0.08;
    if (r.armRight) r.armRight.rotation.x = Math.sin(t * 1.6 + ph + 1.0) * 0.06 - 0.05;
    if (r.legLeft) r.legLeft.rotation.x = Math.sin(t * 1.6 + ph) * 0.04;
    if (r.legRight) r.legRight.rotation.x = -Math.sin(t * 1.6 + ph) * 0.04;
    mesh.position.y = e.baseY + Math.abs(Math.sin(t * 1.8 + ph)) * 0.015;
  }
}

export default createOpponents;
