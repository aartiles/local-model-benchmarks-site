// Duel state machine (T014a).
// Ordered phases: challenge -> accept -> position -> faceoff -> countdown ->
// draw -> shooting -> resolution -> result -> return. The duel owns a single
// clock advanced by update(dt); no timers are used, so reset() clears all
// pending state and a stale duel can never fire into a later one.

import { CONFIG } from './config.js';

const PHASES = [
  'intro',
  'challenge',
  'accept',
  'position',
  'faceoff',
  'countdown',
  'draw',
  'shooting',
  'resolution',
  'result',
  'return',
];

const PRE_DRAW_PHASES = new Set(['intro', 'challenge', 'accept', 'position', 'faceoff', 'countdown']);
const AIM_PHASES = new Set(['faceoff', 'countdown', 'draw', 'shooting']);
// Deterministic AI accuracy rolls, indexed by shot number. The first roll is
// above every roster opponent's accuracy (0.36..0.84) so the opening AI shot
// misses for real opponents and the player gets a second opportunity; the
// second roll is below every accuracy so that retry lands. Later rolls vary
// deterministically.
const AI_ROLLS = [0.9, 0.2, 0.65, 0.1, 0.75, 0.3, 0.85, 0.5];

function finiteOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n, min, max) {
  return Math.min(Math.max(n, min), max);
}

export function createDuel({
  scene,
  config = CONFIG,
  world,
  player,
  opponents,
  cameraRig,
  ui,
  effects,
  audio,
  game,
  state,
} = {}) {
  const D = (config && config.duel) || CONFIG.duel || {};
  const timingDefaults = {
    challengeDuration: finiteOr(D.challengeDuration, 0.35),
    acceptDuration: finiteOr(D.acceptDuration, 0.35),
    introDuration: finiteOr(D.introDuration, 2.4),
    positionDuration: finiteOr(D.positionDuration, 0.5),
    faceoffDuration: finiteOr(D.faceoffDuration, 0.9),
    drawMin: finiteOr(D.drawMin, 1.2),
    drawMax: finiteOr(D.drawMax, 3.0),
    drawDuration: finiteOr(D.drawDuration, 0.25),
    resolutionDuration: finiteOr(D.resolutionDuration, 0.4),
    resultDuration: finiteOr(D.resultDuration, 1.4),
    returnDuration: finiteOr(D.returnDuration, 0.5),
    hesitationDelay: finiteOr(D.hesitationDelay, 0.45),
  };

  // Test timing overrides persist across reset(); undefined/null clears a key.
  let testTiming = {};
  // Store upgrade effects (T016). Defaults keep reaction timing untouched;
  // aimSensitivity scales aim movement and hitTolerance widens hit volumes.
  let upgradeEffects = { aimSensitivity: 1, hitTolerance: 1 };

  // Aim state (T016/T015): offsets from the base aim toward the opponent's
  // torso, plus an optional absolute direction override for deterministic tests.
  let aimYaw = 0;
  let aimPitch = 0;
  let aimBaseYaw = 0;
  let aimBasePitch = 0;
  let aimDirOverride = null;

  let active = false;
  let phase = 'idle';
  let clock = 0;
  let phaseStart = 0;
  let phaseElapsed = 0;
  let history = [];
  // Monotonic duel-session id. Every challenge() gets a fresh id so callers
  // (main.js settlement) can tell a new duel apart from a previous one even
  // when the old duel ended and the new one started between two frames.
  let session = 0;

  let currentId = null;
  let currentDef = null;
  let currentOpponentMesh = null;
  let opponentPose = null;
  let duelPositions = null;
  let preDuel = null;

  let drawDelay = null;
  let drawAt = null;
  let drawTime = null;

  let aiScheduled = false;
  let aiShotAt = null;
  let aiHesitated = false;
  let aiFired = false;
  let aiFiredAt = null;
  let aiShotCount = 0;
  let aiMissed = false;
  let aiNextShotAt = null;

  let playerShot = false;
  let playerShotAt = null;
  let playerShotCount = 0;
  let playerMissed = false;
  let lastShot = null;

  let earlyShot = false;
  let outcome = null;
  let reason = null;
  let resultText = null;

  // T019 boss introduction state.
  let introCamera = null;
  let introLightingActive = false;
  let introAudioSting = false;
  let introDustBursts = 0;
  let introDustClock = 0;

  function timing(key, fallback) {
    const override = testTiming[key];
    if (override !== undefined && override !== null) {
      const n = Number(override);
      if (Number.isFinite(n)) return n;
    }
    return fallback;
  }

  function setUpgradeEffects(effects) {
    const e = effects || {};
    const aim = Number(e.aimSensitivity);
    const hit = Number(e.hitTolerance);
    upgradeEffects = {
      aimSensitivity: Number.isFinite(aim) && aim > 0 ? aim : 1,
      hitTolerance: Number.isFinite(hit) && hit > 0 ? hit : 1,
    };
    return getUpgradeEffects();
  }

  function getUpgradeEffects() {
    return { ...upgradeEffects };
  }

  function normalizeDir(x, y, z) {
    const len = Math.hypot(x, y, z);
    if (!Number.isFinite(len) || len < 1e-6) return { x: 0, y: 0, z: -1 };
    return { x: x / len, y: y / len, z: z / len };
  }

  function computeBaseAim() {
    const p = player && typeof player.getPosition === 'function' ? player.getPosition() : { x: 0, y: 0, z: 0 };
    const opp = currentOpponentMesh ? currentOpponentMesh.position : null;
    if (!opp) {
      aimBaseYaw = 0;
      aimBasePitch = 0;
      return;
    }
    const eyeY = p.y + 1.38;
    const dx = opp.x - p.x;
    const dz = opp.z - p.z;
    const dy = opp.y + 1.1 - eyeY;
    const horiz = Math.hypot(dx, dz) || 1;
    aimBaseYaw = Math.atan2(-dx, -dz);
    aimBasePitch = Math.atan2(dy, horiz);
  }

  function getAimDirection() {
    if (aimDirOverride) return normalizeDir(aimDirOverride.x, aimDirOverride.y, aimDirOverride.z);
    const yaw = aimBaseYaw + aimYaw;
    const pitch = aimBasePitch + aimPitch;
    const cp = Math.cos(pitch);
    return {
      x: -Math.sin(yaw) * cp,
      y: Math.sin(pitch),
      z: -Math.cos(yaw) * cp,
    };
  }

  function rayBox(ox, oy, oz, dx, dy, dz, minX, maxX, minY, maxY, minZ, maxZ) {
    let tEnter = 0;
    let tExit = Infinity;
    const axes = [
      [ox, dx, minX, maxX],
      [oy, dy, minY, maxY],
      [oz, dz, minZ, maxZ],
    ];
    for (const [o, d, lo, hi] of axes) {
      if (Math.abs(d) < 1e-8) {
        if (o < lo || o > hi) return Infinity;
        continue;
      }
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tEnter) tEnter = t1;
      if (t2 < tExit) tExit = t2;
      if (tEnter > tExit) return Infinity;
    }
    if (tExit < 0) return Infinity;
    return tEnter;
  }

  // Ray vs forgiving torso/head/leg boxes in the opponent's local frame.
  // hitTolerance scales the half-extents so Steady Aim widens the hit volume.
  function hitOpponent(origin, dir) {
    if (!currentOpponentMesh) return false;
    const opp = currentOpponentMesh.position;
    const rot = Number(currentOpponentMesh.rotation.y) || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const rx = origin.x - opp.x;
    const ry = origin.y - opp.y;
    const rz = origin.z - opp.z;
    // Inverse Y rotation (world -> opponent local).
    const lx = rx * cos - rz * sin;
    const ly = ry;
    const lz = rx * sin + rz * cos;
    const ldx = dir.x * cos - dir.z * sin;
    const ldy = dir.y;
    const ldz = dir.x * sin + dir.z * cos;
    const tol = Math.max(0.1, upgradeEffects.hitTolerance || 1);
    const boxes = [
      [-0.42 * tol, 0.42 * tol, 0.72, 1.48, -0.3 * tol, 0.3 * tol],
      [-0.3 * tol, 0.3 * tol, 1.48, 2.06, -0.28 * tol, 0.28 * tol],
      [-0.32 * tol, 0.32 * tol, 0.0, 0.72, -0.26 * tol, 0.26 * tol],
    ];
    for (const b of boxes) {
      const t = rayBox(lx, ly, lz, ldx, ldy, ldz, b[0], b[1], b[2], b[3], b[4], b[5]);
      if (Number.isFinite(t)) return true;
    }
    return false;
  }

  function getAimState() {
    return {
      yaw: aimYaw,
      pitch: aimPitch,
      baseYaw: aimBaseYaw,
      basePitch: aimBasePitch,
      direction: getAimDirection(),
      override: !!aimDirOverride,
      aimSensitivity: upgradeEffects.aimSensitivity,
      hitTolerance: upgradeEffects.hitTolerance,
      playerShotCount,
      playerMissed,
      aiShotCount,
      aiMissed,
      lastShot,
    };
  }

  function setAim(aim) {
    const a = aim || {};
    aimDirOverride = null;
    aimYaw = finiteOr(a.yaw, 0);
    aimPitch = finiteOr(a.pitch, 0);
    return getAimState();
  }

  function setAimDirection(dir) {
    const d = dir || {};
    const x = Number(d.x);
    const y = Number(d.y);
    const z = Number(d.z);
    if (![x, y, z].every(Number.isFinite) || Math.hypot(x, y, z) < 1e-6) {
      aimDirOverride = null;
    } else {
      aimDirOverride = normalizeDir(x, y, z);
    }
    return getAimState();
  }

  function clearAim() {
    aimYaw = 0;
    aimPitch = 0;
    aimDirOverride = null;
    return getAimState();
  }

  function setStatePhase(next) {
    if (!state) return;
    if (next === 'exploring') {
      state.phase = 'exploring';
      state.duelPhase = null;
    } else if (state.phase === 'victory') {
      // T029: once the boss win has entered the victory screen, the duel's
      // return phase must not pull the game back into a duel/exploring phase.
      state.duelPhase = next;
    } else {
      state.phase = 'duel';
      state.duelPhase = next;
    }
  }

  function findOpponentDef(id) {
    const roster =
      (opponents && Array.isArray(opponents.roster) && opponents.roster) ||
      (config && Array.isArray(config.opponents) && config.opponents) ||
      [];
    return roster.find((o) => o && o.id === id) || null;
  }

  function getOpponentMesh(id) {
    if (opponents && typeof opponents.getOpponent === 'function') {
      return opponents.getOpponent(id);
    }
    if (opponents && opponents.byId) return opponents.byId[id] || null;
    return null;
  }

  function capturePreDuel() {
    const playerPos = player && player.getPosition ? player.getPosition() : { x: 0, y: 0, z: 0 };
    const playerState = player && player.getState ? player.getState() : null;
    const oppPos = currentOpponentMesh
      ? {
          x: currentOpponentMesh.position.x,
          y: currentOpponentMesh.position.y,
          z: currentOpponentMesh.position.z,
        }
      : null;
    preDuel = {
      playerPos: { x: playerPos.x, y: playerPos.y, z: playerPos.z },
      playerFacing: playerState && Number.isFinite(playerState.facing) ? playerState.facing : 0,
      opponentPos: oppPos,
      opponentRotY: currentOpponentMesh ? currentOpponentMesh.rotation.y : 0,
    };
  }

  function applyPositions() {
    if (!world || typeof world.getDuelPositions !== 'function' || !currentId) return;
    const pos = world.getDuelPositions(currentId);
    if (!pos) return;
    duelPositions = {
      player: { ...pos.player },
      opponent: { ...pos.opponent },
    };
    if (player) {
      if (typeof player.setPosition === 'function') {
        player.setPosition(pos.player.x, pos.player.y, pos.player.z);
      }
      if (typeof player.aimAt === 'function') player.aimAt(pos.opponent);
    }
    if (currentOpponentMesh) {
      currentOpponentMesh.position.set(pos.opponent.x, pos.opponent.y, pos.opponent.z);
      const dx = pos.player.x - pos.opponent.x;
      const dz = pos.player.z - pos.opponent.z;
      currentOpponentMesh.rotation.y = Math.atan2(-dx, -dz);
    }
    computeBaseAim();
  }

  function opponentRefs() {
    if (!currentOpponentMesh || !currentOpponentMesh.userData) return null;
    return currentOpponentMesh.userData.refs || null;
  }

  function applyOpponentPose(kind) {
    const refs = opponentRefs();
    if (!refs) return;
    if (refs.armRight) {
      refs.armRight.rotation.x = kind === 'recoil' ? Math.PI / 2 + 0.5 : Math.PI / 2;
      refs.armRight.rotation.z = -0.06;
    }
    if (refs.armLeft) {
      refs.armLeft.rotation.x = kind === 'recoil' ? (Math.PI / 2) * 0.5 : (Math.PI / 2) * 0.75;
      refs.armLeft.rotation.z = 0.12;
    }
    if (refs.torso) refs.torso.rotation.y = 0;
    if (refs.head) {
      refs.head.rotation.y = 0;
      refs.head.rotation.x = 0;
    }
  }

  function setOpponentPose(kind) {
    opponentPose = kind;
    if (kind) applyOpponentPose(kind);
  }

  function resetOpponentPose() {
    opponentPose = null;
    const refs = opponentRefs();
    if (!refs) return;
    if (refs.armRight) {
      refs.armRight.rotation.x = 0;
      refs.armRight.rotation.z = 0;
    }
    if (refs.armLeft) {
      refs.armLeft.rotation.x = 0;
      refs.armLeft.rotation.z = 0;
    }
  }

  function refreshOpponentPose() {
    if (!active || !opponentPose) return;
    applyOpponentPose(opponentPose);
  }

  function restorePositions() {
    if (!preDuel) return;
    // Finish any hit-reaction wobble first: it holds the mesh's duel-time base
    // transform and would otherwise pull the mesh back to the duel spot.
    if (effects && typeof effects.cancelHitReaction === 'function') {
      if (currentOpponentMesh) effects.cancelHitReaction(currentOpponentMesh);
      if (player && player.mesh) effects.cancelHitReaction(player.mesh);
    }
    if (player) {
      if (typeof player.setPosition === 'function') {
        player.setPosition(preDuel.playerPos.x, preDuel.playerPos.y, preDuel.playerPos.z);
      }
      if (typeof player.aimAt === 'function' && Number.isFinite(preDuel.playerFacing)) {
        const f = preDuel.playerFacing;
        player.aimAt({
          x: preDuel.playerPos.x - Math.sin(f),
          y: preDuel.playerPos.y,
          z: preDuel.playerPos.z - Math.cos(f),
        });
      }
      if (typeof player.setPose === 'function') player.setPose('idle');
    }
    if (currentOpponentMesh && preDuel.opponentPos) {
      currentOpponentMesh.position.set(
        preDuel.opponentPos.x,
        preDuel.opponentPos.y,
        preDuel.opponentPos.z
      );
      currentOpponentMesh.rotation.y = preDuel.opponentRotY;
    }
    resetOpponentPose();
  }

  function setDuelFraming() {
    if (!cameraRig || typeof cameraRig.setDuelFraming !== 'function') return;
    const a = player && player.getPosition ? player.getPosition() : { x: 0, y: 0, z: 0 };
    const b = currentOpponentMesh
      ? {
          x: currentOpponentMesh.position.x,
          y: currentOpponentMesh.position.y,
          z: currentOpponentMesh.position.z,
        }
      : { x: 0, y: 0, z: 0 };
    const cam = (config && config.camera) || {};
    cameraRig.setDuelFraming(a, b, {
      side: cam.duelSide,
      distance: cam.duelSideDistance,
      height: cam.duelHeight,
      lookHeight: cam.duelLookHeight,
      ...cameraBlendOverride(),
    });
  }

  function clearDuelFraming() {
    if (cameraRig && typeof cameraRig.clearDuelFraming === 'function') {
      cameraRig.clearDuelFraming(cameraBlendOverride());
    }
  }

  // Test-only camera blend override (T021): lets the robustness check restore
  // the exploration camera quickly between many consecutive duels.
  function cameraBlendOverride() {
    const value = testTiming.cameraBlendTime;
    if (value === undefined || value === null) return {};
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? { duration: n } : {};
  }

  function uiShow(info) {
    if (ui && typeof ui.showDuel === 'function') ui.showDuel(info);
  }

  function uiUpdate(patch) {
    if (ui && typeof ui.updateDuel === 'function') ui.updateDuel(patch);
  }

  function uiHide() {
    if (ui && typeof ui.hideDuel === 'function') ui.hideDuel();
  }

  function playSound(name) {
    if (audio && typeof audio.play === 'function') {
      try {
        audio.play(name);
      } catch (_) {}
    }
  }

  function spawnFlash(pos, dir) {
    if (effects && typeof effects.spawnMuzzleFlash === 'function') {
      try {
        effects.spawnMuzzleFlash(pos, dir);
      } catch (_) {}
    }
  }

  function spawnSmoke(pos) {
    if (effects && typeof effects.spawnSmoke === 'function') {
      try {
        effects.spawnSmoke(pos);
      } catch (_) {}
    }
  }

  function spawnImpact(pos, normal) {
    if (effects && typeof effects.spawnImpact === 'function') {
      try {
        effects.spawnImpact(pos, normal);
      } catch (_) {}
    }
  }

  function spawnHitReaction(mesh) {
    if (mesh && effects && typeof effects.spawnHitReaction === 'function') {
      try {
        effects.spawnHitReaction(mesh);
      } catch (_) {}
    }
  }

  // --- T019 boss introduction -------------------------------------------
  function setBossLighting(active) {
    if (game && typeof game.setBossLighting === 'function') {
      try {
        game.setBossLighting(!!active);
        introLightingActive = !!active;
        return;
      } catch (_) {}
    }
    introLightingActive = false;
  }

  function bossPosition() {
    if (currentOpponentMesh) {
      return {
        x: currentOpponentMesh.position.x,
        y: currentOpponentMesh.position.y,
        z: currentOpponentMesh.position.z,
      };
    }
    const p = currentDef && currentDef.position;
    return p ? { x: p.x || 0, y: p.y || 0, z: p.z || 0 } : { x: 0, y: 0, z: -36 };
  }

  function spawnBossDustBurst() {
    if (!effects || typeof effects.spawnSmoke !== 'function') return;
    const b = bossPosition();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.35;
      const radius = 3.6 + (i % 2) * 0.9;
      try {
        effects.spawnSmoke({
          x: b.x + Math.cos(a) * radius,
          y: 0.18 + (i % 3) * 0.12,
          z: b.z + Math.sin(a) * radius,
        });
        introDustBursts += 1;
      } catch (_) {}
    }
  }

  function computeIntroCamera() {
    const b = bossPosition();
    const dur = Math.max(0.001, timing('introDuration', timingDefaults.introDuration));
    const t = clamp(phaseElapsed / dur, 0, 1);
    const ease = t * t * (3 - 2 * t);
    const angle = -1.05 + ease * 1.45;
    const radius = 6.4 - ease * 2.2;
    const height = 1.35 + ease * 1.55;
    return {
      angle,
      radius,
      height,
      position: {
        x: b.x + Math.sin(angle) * radius,
        y: b.y + height,
        z: b.z + Math.cos(angle) * radius,
      },
      lookAt: { x: b.x, y: b.y + 1.35 + ease * 0.15, z: b.z },
    };
  }

  function applyIntroCamera() {
    if (!introCamera || !cameraRig || typeof cameraRig.setDuelFraming !== 'function') return;
    const a = player && player.getPosition ? player.getPosition() : { x: 0, y: 0, z: 0 };
    const b = bossPosition();
    try {
      cameraRig.setDuelFraming(a, b, {
        position: introCamera.position,
        lookAt: introCamera.lookAt,
        duration: 0.12,
      });
    } catch (_) {}
  }

  function startBossIntro() {
    introCamera = computeIntroCamera();
    applyIntroCamera();
    setBossLighting(true);
    introAudioSting = false;
    playSound('bossIntro');
    introAudioSting = true;
    introDustClock = 0;
    spawnBossDustBurst();
    if (ui && typeof ui.showBossIntro === 'function') {
      ui.showBossIntro({
        name: currentDef ? currentDef.name : 'Final Gunslinger',
        title: (currentDef && currentDef.introTitle) || 'The Final Gunslinger',
        tagline: (currentDef && (currentDef.introTagline || currentDef.role)) || '',
      });
    }
  }

  function endBossIntro() {
    if (ui && typeof ui.hideBossIntro === 'function') ui.hideBossIntro();
    enterPhase('challenge');
  }

  // AI scheduling happens only in the DRAW transition. It reads the challenged
  // opponent's own stats (reactionDelay, aimDelay, hesitation) unless a test
  // override supplies a value.
  function scheduleAI() {
    const def = currentDef || {};
    const reaction = timing('reactionDelay', finiteOr(def.reactionDelay, 0.5));
    const aim = timing('aimDelay', finiteOr(def.aimDelay, 0.3));
    const chance = clamp(
      finiteOr(timing('hesitationChance', finiteOr(def.hesitation, 0)), 0),
      0,
      1
    );
    const hesitated = Math.random() < chance;
    const hesDelay = timing('hesitationDelay', timingDefaults.hesitationDelay);
    aiScheduled = true;
    aiHesitated = hesitated;
    aiShotAt = drawTime + Math.max(0, reaction) + Math.max(0, aim) + (hesitated ? Math.max(0, hesDelay) : 0);
    if (aiShotAt < drawTime) aiShotAt = drawTime;
  }

  function enterPhase(next) {
    phase = next;
    phaseStart = clock;
    phaseElapsed = 0;
    history.push(next);
    setStatePhase(next);

    switch (next) {
      case 'intro':
        startBossIntro();
        break;
      case 'challenge':
        uiShow({
          opponentName: currentDef ? currentDef.name : '',
          state: 'Challenge!',
          draw: false,
          reticle: false,
        });
        break;
      case 'accept':
        uiUpdate({ state: 'Accepted', draw: false, reticle: false });
        break;
      case 'position':
        applyPositions();
        setOpponentPose('aim');
        uiUpdate({ state: 'Take position', draw: false, reticle: false });
        break;
      case 'faceoff':
        setOpponentPose('aim');
        setDuelFraming();
        uiUpdate({ state: 'Face off', draw: false, reticle: true });
        break;
      case 'countdown': {
        const min = timing('drawMin', timingDefaults.drawMin);
        const max = Math.max(min, timing('drawMax', timingDefaults.drawMax));
        const override = testTiming.drawDelay;
        if (override !== undefined && override !== null && Number.isFinite(Number(override))) {
          drawDelay = Math.max(0, Number(override));
        } else {
          drawDelay = min + Math.random() * (max - min);
        }
        drawAt = clock + drawDelay;
        uiUpdate({ state: 'READY...', draw: false, reticle: true });
        break;
      }
      case 'draw':
        drawTime = clock;
        setOpponentPose('aim');
        scheduleAI();
        uiUpdate({ state: 'DRAW!', draw: true, reticle: true });
        playSound('draw');
        break;
      case 'shooting':
        uiUpdate({ state: 'DRAW!', draw: true, reticle: true });
        break;
      case 'resolution':
        uiUpdate({ state: 'Resolving...', draw: false, reticle: false });
        break;
      case 'result':
        uiUpdate({ state: resultText || 'Result', draw: false, reticle: false });
        break;
      case 'return':
        clearDuelFraming();
        restorePositions();
        if (ui && typeof ui.hideBossIntro === 'function') ui.hideBossIntro();
        if (introLightingActive) setBossLighting(false);
        uiHide();
        break;
      default:
        break;
    }
  }

  function triggerEarlyShot() {
    earlyShot = true;
    outcome = 'loss';
    reason = 'early-shot';
    resultText = 'TOO EARLY!';
    // T029: a false start during the boss intro must clear the intro overlay
    // and red lighting so the TOO EARLY result is readable.
    if (phase === 'intro') {
      if (ui && typeof ui.hideBossIntro === 'function') ui.hideBossIntro();
      if (introLightingActive) setBossLighting(false);
      introAudioSting = false;
    }
    // A false start resolves immediately: no draw/shooting phase is entered.
    enterPhase('result');
  }

  function fireAIShot() {
    aiFired = true;
    aiFiredAt = clock;
    aiShotCount += 1;
    aiMissed = false;
    aiNextShotAt = null;
    setOpponentPose('recoil');
    const pPos = player && player.getPosition ? player.getPosition() : { x: 0, y: 0, z: 0 };
    const oppPos = currentOpponentMesh
      ? currentOpponentMesh.position
      : { x: pPos.x, y: pPos.y, z: pPos.z - 1 };
    const muzzle = { x: oppPos.x, y: oppPos.y + 1.25, z: oppPos.z };
    const towardPlayer = { x: pPos.x - oppPos.x, y: 0, z: pPos.z - oppPos.z };
    spawnFlash(muzzle, towardPlayer);
    spawnSmoke(muzzle);
    playSound('shot');
    const def = currentDef || {};
    const accuracy = clamp(finiteOr(timing('accuracy', finiteOr(def.accuracy, 0.5)), 0.5), 0, 1);
    const roll = AI_ROLLS[(aiShotCount - 1) % AI_ROLLS.length];
    const hit = roll < accuracy;
    if (hit) {
      outcome = 'loss';
      reason = 'ai-hit';
      resultText = 'TOO SLOW!';
      lastShot = 'ai-hit';
      spawnImpact(
        { x: pPos.x, y: pPos.y + 1.1, z: pPos.z },
        { x: oppPos.x - pPos.x, y: 0, z: oppPos.z - pPos.z }
      );
      if (player && player.mesh) spawnHitReaction(player.mesh);
      playSound('hit');
      enterPhase('resolution');
    } else {
      aiMissed = true;
      lastShot = 'ai-miss';
      playSound('miss');
      const windowSec = timing('opportunityWindow', finiteOr(D.opportunityWindow, 0.9));
      aiNextShotAt = clock + Math.max(0.05, windowSec);
    }
  }

  // The next AI shot that is due, or null when the AI has no pending shot.
  function getDueAIShotAt() {
    if (!aiScheduled) return null;
    if (!aiFired) return aiShotAt;
    if (aiMissed && aiNextShotAt !== null) return aiNextShotAt;
    return null;
  }

  function finishDuel() {
    active = false;
    phase = 'idle';
    phaseElapsed = 0;
    introAudioSting = false;
    if (ui && typeof ui.hideBossIntro === 'function') ui.hideBossIntro();
    if (introLightingActive) setBossLighting(false);
    // T020: a boss win enters the victory screen; keep that phase so the
    // completion screen stays up until PLAY AGAIN.
    if (state && state.phase === 'victory') state.duelPhase = null;
    else setStatePhase('exploring');
    uiHide();
  }

  function clearInternal() {
    active = false;
    phase = 'idle';
    clock = 0;
    phaseStart = 0;
    phaseElapsed = 0;
    history = [];
    currentId = null;
    currentDef = null;
    currentOpponentMesh = null;
    opponentPose = null;
    duelPositions = null;
    preDuel = null;
    drawDelay = null;
    drawAt = null;
    drawTime = null;
    aiScheduled = false;
    aiShotAt = null;
    aiHesitated = false;
    aiFired = false;
    aiFiredAt = null;
    aiShotCount = 0;
    aiMissed = false;
    aiNextShotAt = null;
    playerShot = false;
    playerShotAt = null;
    playerShotCount = 0;
    playerMissed = false;
    lastShot = null;
    aimYaw = 0;
    aimPitch = 0;
    aimBaseYaw = 0;
    aimBasePitch = 0;
    aimDirOverride = null;
    earlyShot = false;
    outcome = null;
    reason = null;
    resultText = null;
    introCamera = null;
    introDustClock = 0;
    if (introLightingActive) setBossLighting(false);
    introLightingActive = false;
    introAudioSting = false;
    introDustBursts = 0;
    if (ui && typeof ui.hideReward === 'function') ui.hideReward();
    if (ui && typeof ui.hideBossIntro === 'function') ui.hideBossIntro();
  }

  function challenge(opponentId) {
    if (active) return false;
    const def = findOpponentDef(opponentId);
    if (!def) return false;
    clearInternal();
    session += 1;
    currentId = opponentId;
    currentDef = def;
    currentOpponentMesh = getOpponentMesh(opponentId);
    capturePreDuel();
    active = true;
    clock = 0;
    phaseStart = 0;
    phaseElapsed = 0;
    if (def.isBoss) enterPhase('intro');
    else enterPhase('challenge');
    return true;
  }

  function playerShoot(aim) {
    if (!active) return { accepted: false, reason: 'inactive' };
    if (PRE_DRAW_PHASES.has(phase)) {
      triggerEarlyShot();
      return { accepted: false, earlyShot: true, outcome: 'loss', resultText: 'TOO EARLY!' };
    }
    if (phase === 'draw' || phase === 'shooting') {
      if (playerShot && !playerMissed) return { accepted: false, reason: 'already-shot' };
      if (aim && typeof aim === 'object') {
        if (Number.isFinite(Number(aim.x)) && Number.isFinite(Number(aim.y)) && Number.isFinite(Number(aim.z))) {
          setAimDirection(aim);
        } else if (Number.isFinite(Number(aim.yaw)) || Number.isFinite(Number(aim.pitch))) {
          setAim({ yaw: aim.yaw, pitch: aim.pitch });
        }
      }
      playerShot = true;
      playerShotAt = clock;
      playerShotCount += 1;
      playerMissed = false;
      const p = player && typeof player.getPosition === 'function' ? player.getPosition() : { x: 0, y: 0, z: 0 };
      const origin = { x: p.x, y: p.y + 1.38, z: p.z };
      const dir = getAimDirection();
      const hit = hitOpponent(origin, dir);
      const muzzle = { x: p.x, y: p.y + 1.25, z: p.z };
      if (player) {
        if (typeof player.shootPose === 'function') player.shootPose();
        if (currentOpponentMesh && typeof player.aimAt === 'function') {
          player.aimAt({
            x: currentOpponentMesh.position.x,
            y: currentOpponentMesh.position.y,
            z: currentOpponentMesh.position.z,
          });
        }
      }
      spawnFlash(muzzle, dir);
      spawnSmoke(muzzle);
      playSound('shot');
      if (hit) {
        outcome = 'win';
        reason = 'player-hit';
        resultText = 'YOU WIN!';
        lastShot = 'player-hit';
        if (currentOpponentMesh) {
          const oppPos = currentOpponentMesh.position;
          spawnImpact(
            { x: oppPos.x, y: oppPos.y + 1.1, z: oppPos.z },
            { x: p.x - oppPos.x, y: 0, z: p.z - oppPos.z }
          );
          spawnHitReaction(currentOpponentMesh);
        }
        playSound('hit');
        enterPhase('resolution');
        return { accepted: true, outcome: 'win', hit: true, resultText };
      }
      playerMissed = true;
      lastShot = 'player-miss';
      playSound('miss');
      return { accepted: true, outcome: null, hit: false, reason: 'player-miss' };
    }
    return { accepted: false, reason: 'phase', phase };
  }

  function update(dt, input, now) {
    if (!active) return getState();
    const step = clamp(finiteOr(dt, 0), 0, 0.1);
    clock += step;
    phaseElapsed = clock - phaseStart;

    if (AIM_PHASES.has(phase) && input && typeof input.getAimDelta === 'function') {
      const delta = input.getAimDelta();
      if (delta) {
        const dx = Number(delta.x) || 0;
        const dy = Number(delta.y) || 0;
        if (dx !== 0 || dy !== 0) {
          const baseSens = finiteOr(D.aimSensitivity, 0.0045);
          const sens = baseSens * upgradeEffects.aimSensitivity;
          aimYaw -= dx * sens;
          aimPitch -= dy * sens;
          aimPitch = clamp(aimPitch, -1.2, 1.2);
          aimDirOverride = null;
        }
      }
    }

    let queuedShoot = false;
    if (input && typeof input.consumeShoot === 'function') {
      queuedShoot = !!input.consumeShoot();
    }
    if (phase === 'shooting') {
      const aiDueAt = getDueAIShotAt();
      const aiDue = aiDueAt !== null && clock >= aiDueAt;
      if (aiDue && queuedShoot) {
        // Both shots resolve in the same tick: the earlier scheduled shot
        // wins; an exact tie resolves the player's shot first.
        if (aiDueAt < clock) {
          fireAIShot();
          if (phase === 'shooting') playerShoot();
        } else {
          playerShoot();
          if (phase === 'shooting') fireAIShot();
        }
      } else if (aiDue) {
        fireAIShot();
      } else if (queuedShoot) {
        playerShoot();
      }
    } else if (queuedShoot) {
      if (PRE_DRAW_PHASES.has(phase) || phase === 'draw') {
        playerShoot();
      }
    }
    // A shot above may have entered a new phase; start its timer at zero.
    phaseElapsed = clock - phaseStart;

    switch (phase) {
      case 'intro': {
        introCamera = computeIntroCamera();
        applyIntroCamera();
        introDustClock += step;
        if (introDustClock >= 0.55) {
          introDustClock = 0;
          spawnBossDustBurst();
        }
        if (phaseElapsed >= timing('introDuration', timingDefaults.introDuration)) {
          endBossIntro();
        }
        break;
      }
      case 'challenge':
        if (phaseElapsed >= timing('challengeDuration', timingDefaults.challengeDuration)) {
          enterPhase('accept');
        }
        break;
      case 'accept':
        if (phaseElapsed >= timing('acceptDuration', timingDefaults.acceptDuration)) {
          enterPhase('position');
        }
        break;
      case 'position':
        if (phaseElapsed >= timing('positionDuration', timingDefaults.positionDuration)) {
          enterPhase('faceoff');
        }
        break;
      case 'faceoff':
        if (phaseElapsed >= timing('faceoffDuration', timingDefaults.faceoffDuration)) {
          enterPhase('countdown');
        }
        break;
      case 'countdown':
        if (clock >= drawAt) enterPhase('draw');
        break;
      case 'draw':
        if (phaseElapsed >= timing('drawDuration', timingDefaults.drawDuration)) {
          enterPhase('shooting');
        }
        break;
      case 'shooting':
        break;
      case 'resolution':
        if (phaseElapsed >= timing('resolutionDuration', timingDefaults.resolutionDuration)) {
          enterPhase('result');
        }
        break;
      case 'result':
        if (phaseElapsed >= timing('resultDuration', timingDefaults.resultDuration)) {
          enterPhase('return');
        }
        break;
      case 'return':
        if (phaseElapsed >= timing('returnDuration', timingDefaults.returnDuration)) {
          finishDuel();
        }
        break;
      default:
        break;
    }
    return getState();
  }

  function getPhase() {
    return phase;
  }

  function getState() {
    return {
      active,
      phase,
      duelPhase: phase,
      session,
      opponentId: currentId,
      opponentName: currentDef ? currentDef.name : '',
      opponent: currentDef,
      clock,
      phaseElapsed,
      phaseTime: phaseElapsed,
      history: history.slice(),
      drawDelay,
      drawAt,
      drawTime,
      aiScheduled,
      aiShotAt,
      aiHesitated,
      aiFired,
      aiFiredAt,
      playerShot,
      playerShotAt,
      playerShotCount,
      playerMissed,
      aiShotCount,
      aiMissed,
      aiNextShotAt,
      lastShot,
      aimYaw,
      aimPitch,
      aimDirection: getAimDirection(),
      earlyShot,
      outcome,
      reason,
      resultText,
      isBoss: !!(currentDef && currentDef.isBoss),
      introActive: phase === 'intro',
      introCamera: introCamera
        ? {
            position: { ...introCamera.position },
            lookAt: { ...introCamera.lookAt },
            angle: introCamera.angle,
            radius: introCamera.radius,
            height: introCamera.height,
          }
        : null,
      introLighting: introLightingActive,
      introAudioSting,
      introDustBursts,
      testTiming: { ...testTiming },
      upgradeEffects: { ...upgradeEffects },
      aimSensitivity: upgradeEffects.aimSensitivity,
      hitTolerance: upgradeEffects.hitTolerance,
      duelPositions: duelPositions
        ? {
            player: { ...duelPositions.player },
            opponent: { ...duelPositions.opponent },
          }
        : null,
      statePhase: state ? state.phase : null,
    };
  }

  function setTestTiming(opts) {
    if (opts === undefined || opts === null) {
      testTiming = {};
      return getState();
    }
    if (typeof opts !== 'object') return getState();
    for (const key of Object.keys(opts)) {
      const value = opts[key];
      if (value === undefined || value === null) {
        delete testTiming[key];
      } else {
        testTiming[key] = value;
      }
    }
    return getState();
  }

  function reset() {
    const wasActive = active;
    if (wasActive) {
      restorePositions();
      clearDuelFraming();
      uiHide();
    }
    clearInternal();
    if (state && (wasActive || state.phase === 'duel')) {
      setStatePhase('exploring');
    }
    return getState();
  }

  function dispose() {
    reset();
  }

  return {
    challenge,
    update,
    playerShoot,
    getState,
    getPhase,
    setTestTiming,
    setUpgradeEffects,
    getUpgradeEffects,
    setAim,
    setAimDirection,
    clearAim,
    getAimState,
    refreshOpponentPose,
    reset,
    dispose,
  };
}

export { PHASES };
export default createDuel;
