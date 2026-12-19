// Shot and reward visual effects: short-lived cartoon meshes and sprites.
// Everything is spawned on demand, animated in update(dt) and removed (with
// its per-effect materials/textures disposed) when its lifetime ends. No blood
// or gore: only bright flashes, tan dust, grey smoke and gold stars.

import * as THREE from 'three';

const DEFAULTS = {
  muzzleFlashLife: 0.14,
  smokeLife: 0.9,
  impactLife: 0.45,
  hitReactionLife: 0.55,
  rewardPopupLife: 1.1,
};

function toVec(v, fallback) {
  if (v && typeof v === 'object' && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
    return new THREE.Vector3(v.x, v.y, v.z);
  }
  if (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(Number.isFinite)) {
    return new THREE.Vector3(v[0], v[1], v[2]);
  }
  return fallback ? fallback.clone() : new THREE.Vector3();
}

function makeStarGeometry(outer = 0.3, inner = 0.13, points = 5) {
  const shape = new THREE.Shape();
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / total) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

function makeStarTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.translate(64, 64);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 58 : 24;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#ffe066';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#b8791a';
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeRewardTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = 'bold 64px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#3a2410';
  ctx.strokeText(text, 256, 64);
  ctx.fillStyle = '#ffd75e';
  ctx.fillText(text, 256, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Create the effects controller. Spawned objects are added directly to the
 * scene and removed again when their lifetime expires.
 */
export function createEffects(scene, config = {}) {
  const active = [];
  let seed = 0x9e3779b9;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const starGeo = makeStarGeometry();
  const puffGeo = new THREE.IcosahedronGeometry(0.16, 0);
  const coneGeo = new THREE.ConeGeometry(0.16, 0.5, 6);
  let starTexture = null;
  const getStarTexture = () => {
    if (!starTexture) starTexture = makeStarTexture();
    return starTexture;
  };

  function cleanupEntry(entry) {
    try {
      if (entry.cleanup) entry.cleanup();
    } finally {
      if (entry.object && entry.object.parent) entry.object.parent.remove(entry.object);
    }
  }

  function spawnMuzzleFlash(pos, dir) {
    const p = toVec(pos);
    const d = toVec(dir, new THREE.Vector3(0, 0, -1));
    if (d.lengthSq() < 1e-6) d.set(0, 0, -1);
    d.normalize();

    const group = new THREE.Group();
    group.name = 'effect-muzzle-flash';
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xfff2a8,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const outer = new THREE.Mesh(coneGeo, outerMat);
    outer.name = 'muzzle-flash-outer';
    const inner = new THREE.Mesh(coneGeo, innerMat);
    inner.name = 'muzzle-flash-inner';
    inner.scale.setScalar(0.6);
    group.add(outer, inner);
    group.position.copy(p).addScaledVector(d, 0.22);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
    scene.add(group);

    const entry = {
      kind: 'muzzleFlash',
      object: group,
      age: 0,
      life: DEFAULTS.muzzleFlashLife,
      update(t) {
        const s = 0.75 + 0.85 * Math.sin(Math.min(t, 1) * Math.PI * 0.5);
        group.scale.setScalar(s);
        const fade = Math.pow(1 - t, 1.5);
        outerMat.opacity = fade;
        innerMat.opacity = fade;
        outer.rotation.y = t * 2.2;
        inner.rotation.y = -t * 1.4;
      },
      cleanup() {
        outerMat.dispose();
        innerMat.dispose();
      },
    };
    active.push(entry);
    entry.update(0);
    return entry;
  }

  function spawnSmoke(pos) {
    const p = toVec(pos);
    const group = new THREE.Group();
    group.name = 'effect-smoke';
    group.position.copy(p);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xd8cfc0,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const puffs = [];
    for (let i = 0; i < 5; i++) {
      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.name = 'smoke-puff-' + i;
      const a = rand() * Math.PI * 2;
      const r = 0.08 + rand() * 0.18;
      const base = new THREE.Vector3(Math.cos(a) * r, rand() * 0.12, Math.sin(a) * r);
      mesh.position.copy(base);
      const baseScale = 0.7 + rand() * 0.6;
      mesh.scale.setScalar(baseScale);
      mesh.userData.base = base;
      mesh.userData.baseScale = baseScale;
      mesh.userData.drift = new THREE.Vector3(
        (rand() - 0.5) * 0.5,
        0.55 + rand() * 0.55,
        (rand() - 0.5) * 0.5
      );
      mesh.userData.spin = (rand() - 0.5) * 2.4;
      puffs.push(mesh);
      group.add(mesh);
    }
    scene.add(group);

    const entry = {
      kind: 'smoke',
      object: group,
      age: 0,
      life: DEFAULTS.smokeLife,
      update(t, dt) {
        const grow = 0.85 + 1.5 * t;
        for (const m of puffs) {
          m.position.copy(m.userData.base).addScaledVector(m.userData.drift, t);
          m.scale.setScalar(m.userData.baseScale * grow);
          m.rotation.y += m.userData.spin * dt;
        }
        mat.opacity = 0.72 * Math.pow(1 - t, 1.3);
      },
      cleanup() {
        mat.dispose();
      },
    };
    active.push(entry);
    entry.update(0, 0);
    return entry;
  }

  function spawnImpact(pos, normal) {
    const p = toVec(pos);
    const n = toVec(normal, new THREE.Vector3(0, 0, 1));
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    n.normalize();

    const group = new THREE.Group();
    group.name = 'effect-impact';
    group.position.copy(p);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);

    const starMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfff8c8,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const dustMat = new THREE.MeshBasicMaterial({
      color: 0xd9c9a3,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    const star = new THREE.Mesh(starGeo, starMat);
    star.name = 'impact-star';
    const core = new THREE.Mesh(starGeo, coreMat);
    core.name = 'impact-core';
    core.scale.setScalar(0.55);
    group.add(star, core);

    const dust = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(puffGeo, dustMat);
      m.name = 'impact-dust-' + i;
      const a = (i / 4) * Math.PI * 2 + rand() * 0.5;
      const dir = new THREE.Vector3(Math.cos(a), Math.sin(a), 0.25 + rand() * 0.3).normalize();
      const baseScale = 0.5 + rand() * 0.4;
      m.userData.dir = dir;
      m.userData.baseScale = baseScale;
      m.position.copy(dir).multiplyScalar(0.05);
      m.scale.setScalar(baseScale);
      dust.push(m);
      group.add(m);
    }
    scene.add(group);

    const entry = {
      kind: 'impact',
      object: group,
      age: 0,
      life: DEFAULTS.impactLife,
      update(t) {
        const scale = 0.35 + 1.15 * Math.sin(Math.min(t * 1.4, 1) * Math.PI * 0.5);
        star.scale.setScalar(scale);
        core.scale.setScalar(scale * 0.55);
        star.rotation.z = t * 1.8;
        core.rotation.z = -t * 1.2;
        const fade = Math.pow(1 - t, 1.2);
        starMat.opacity = fade;
        coreMat.opacity = fade;
        dustMat.opacity = 0.8 * fade;
        for (const m of dust) {
          m.position.copy(m.userData.dir).multiplyScalar(0.05 + 0.55 * t);
          m.scale.setScalar(m.userData.baseScale * (0.6 + 1.2 * t));
        }
      },
      cleanup() {
        starMat.dispose();
        coreMat.dispose();
        dustMat.dispose();
      },
    };
    active.push(entry);
    entry.update(0);
    return entry;
  }

  function spawnHitReaction(mesh) {
    if (!mesh) return null;
    // Only one reaction per mesh at a time: finish the old one cleanly first.
    for (let i = active.length - 1; i >= 0; i--) {
      const e = active[i];
      if (e.kind === 'hitReaction' && e.mesh === mesh) {
        cleanupEntry(e);
        active.splice(i, 1);
      }
    }

    const base = {
      position: mesh.position.clone(),
      rotation: mesh.rotation.clone(),
      quaternion: mesh.quaternion.clone(),
      scale: mesh.scale.clone(),
    };
    const hatParts = [];
    for (const name of ['hat-brim', 'hat-crown', 'hat-band']) {
      const part = mesh.getObjectByName(name);
      if (part) {
        hatParts.push({
          part,
          position: part.position.clone(),
          rotation: part.rotation.clone(),
          scale: part.scale.clone(),
        });
      }
    }

    mesh.updateWorldMatrix(true, false);
    const worldPos = new THREE.Vector3();
    mesh.getWorldPosition(worldPos);
    worldPos.y += 2.55;

    const spriteMat = new THREE.SpriteMaterial({
      map: getStarTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.name = 'effect-hit-star';
    sprite.position.copy(worldPos);
    sprite.scale.set(0.9, 0.9, 1);
    scene.add(sprite);

    const entry = {
      kind: 'hitReaction',
      object: sprite,
      mesh,
      age: 0,
      life: DEFAULTS.hitReactionLife,
      update(t) {
        const decay = 1 - t;
        const wobble = Math.sin(t * Math.PI * 4) * 0.24 * decay;
        mesh.rotation.z = base.rotation.z + wobble;
        mesh.rotation.x = base.rotation.x + Math.sin(t * Math.PI * 2) * 0.09 * decay;
        mesh.rotation.y = base.rotation.y;
        mesh.position.copy(base.position);
        mesh.position.z += Math.sin(Math.PI * t) * 0.28;
        mesh.position.y = base.position.y + Math.sin(Math.PI * t) * 0.14;
        const squash = Math.sin(t * Math.PI * 3) * 0.07 * decay;
        mesh.scale.set(
          base.scale.x * (1 + squash),
          base.scale.y * (1 - squash),
          base.scale.z * (1 + squash)
        );
        for (const h of hatParts) {
          h.part.position.copy(h.position);
          h.part.position.y += Math.sin(Math.PI * t) * 0.18;
          h.part.rotation.copy(h.rotation);
          h.part.rotation.x += Math.sin(Math.PI * t) * 0.55;
          h.part.rotation.z += Math.sin(t * Math.PI * 4) * 0.12 * decay;
        }
        sprite.position.set(worldPos.x, worldPos.y + 0.35 * t, worldPos.z);
        const s = 0.55 + 0.65 * Math.sin(Math.min(t * 1.2, 1) * Math.PI * 0.5);
        sprite.scale.set(s, s, 1);
        spriteMat.opacity = Math.pow(1 - t, 1.1);
        spriteMat.rotation = Math.sin(t * Math.PI * 3) * 0.25 * decay;
      },
      cleanup() {
        mesh.position.copy(base.position);
        mesh.rotation.copy(base.rotation);
        mesh.quaternion.copy(base.quaternion);
        mesh.scale.copy(base.scale);
        for (const h of hatParts) {
          h.part.position.copy(h.position);
          h.part.rotation.copy(h.rotation);
          h.part.scale.copy(h.scale);
        }
        spriteMat.dispose();
      },
    };
    active.push(entry);
    entry.update(0);
    return entry;
  }

  function spawnRewardPopup(pos, text) {
    const p = toVec(pos);
    const label = text == null ? '' : String(text);
    const texture = makeRewardTexture(label);
    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'effect-reward-popup';
    sprite.position.copy(p);
    sprite.scale.set(2.6, 0.65, 1);
    scene.add(sprite);

    const entry = {
      kind: 'rewardPopup',
      object: sprite,
      age: 0,
      life: DEFAULTS.rewardPopupLife,
      update(t) {
        sprite.position.y = p.y + 1.35 * t;
        const s = 0.75 + 0.25 * Math.min(t * 3, 1);
        sprite.scale.set(2.6 * s, 0.65 * s, 1);
        mat.opacity = t < 0.7 ? 1 : Math.pow(1 - (t - 0.7) / 0.3, 1.1);
      },
      cleanup() {
        mat.dispose();
        texture.dispose();
      },
    };
    active.push(entry);
    entry.update(0);
    return entry;
  }

  // Finish any active hit reaction on a mesh immediately, restoring its base
  // transform before the caller repositions it (e.g. duel return).
  function cancelHitReaction(mesh) {
    if (!mesh) return false;
    let cancelled = false;
    for (let i = active.length - 1; i >= 0; i--) {
      const e = active[i];
      if (e.kind === 'hitReaction' && e.mesh === mesh) {
        cleanupEntry(e);
        active.splice(i, 1);
        cancelled = true;
      }
    }
    return cancelled;
  }

  function update(dt) {
    const delta = Number.isFinite(dt) && dt > 0 ? dt : 0;
    for (let i = active.length - 1; i >= 0; i--) {
      const entry = active[i];
      entry.age += delta;
      const t = entry.life > 0 ? Math.min(entry.age / entry.life, 1) : 1;
      entry.update(t, delta);
      if (entry.age >= entry.life) {
        cleanupEntry(entry);
        active.splice(i, 1);
      }
    }
  }

  function dispose() {
    for (let i = active.length - 1; i >= 0; i--) {
      cleanupEntry(active[i]);
    }
    active.length = 0;
    starGeo.dispose();
    puffGeo.dispose();
    coneGeo.dispose();
    if (starTexture) {
      starTexture.dispose();
      starTexture = null;
    }
  }

  return {
    spawnMuzzleFlash,
    spawnSmoke,
    spawnImpact,
    spawnHitReaction,
    cancelHitReaction,
    spawnRewardPopup,
    update,
    dispose,
    get count() {
      return active.length;
    },
    getCount() {
      return active.length;
    },
    config,
  };
}

export default createEffects;
