import {
  routeLength,
  checkpointDistances,
  hazardPlacements,
  sampleRoute,
} from './route.js';
import { roadWidth } from './road.js';
import { stepVehicle, collisionEvents as vehicleCollisionEvents } from './vehicle.js';
import { updateHud, showResult as showHudResult } from './hud.js';
import { vehiclePose, roadContactPoint, projectToScreen } from './camera.js';
import { coupeInfo as readCoupeInfo } from './coupe.js';
import { loadSettings, saveSettings, loadBest, saveBest } from './storage.js';
import { audioInfo as readAudioInfo, playImpact, playCheckpoint, setMuted as setAudioMuted, setEngineSpeed } from './audio.js';
import {
  inputState as liveInput,
  press as pressInput,
  release as releaseInput,
  pauseCalls as readPauseCalls,
} from './input.js';

const FIXED_STEP = 1 / 60;

// Deterministic test surface on window.__pocketRoads. Checks read it; the
// game itself never does.
export function createDebugSurface(route, stage, scene, road, vehicle, extras = {}) {
  const camera = extras.camera || null;
  const rig = extras.rig || null;
  const coupe = extras.coupe || null;
  const calibration = extras.calibration || null;
  const renderer = extras.renderer || null;
  const viewport = extras.viewport || { width: window.innerWidth, height: window.innerHeight };
  const getMode = extras.getMode || (() => 'virtual');
  const setMode = extras.setMode || (() => {});
  const syncCamera = extras.syncCamera || (() => {});
  const game = extras.game || null;
  const setManual = extras.setManual || (() => {});
  const syncAudio = extras.syncAudio || (() => {});

  // R18 test hook: shadow document.hidden/visibilityState and dispatch the real
  // visibilitychange event so the page's own listener runs.
  let hiddenOverride = null;
  function setHidden(value) {
    hiddenOverride = !!value;
    try {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => hiddenOverride,
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (hiddenOverride ? 'hidden' : 'visible'),
      });
    } catch {
      // Fall back to the document's real visibility state.
    }
    document.dispatchEvent(new Event('visibilitychange'));
    return hiddenOverride;
  }

  function resetVehicle() {
    liveInput.throttle = 0;
    liveInput.brake = 0;
    liveInput.steer = 0;
    if (vehicle) {
      vehicle.distance = 0;
      vehicle.lateral = 0;
      vehicle.speed = 0;
      vehicle.heading = 0;
      vehicle.throttle = 0;
      vehicle.brake = 0;
      vehicle.steer = 0;
      vehicle.collisions.clear();
    }
    vehicleCollisionEvents.length = 0;
    if (game) game.reset();
    syncCamera();
  }

  const surface = {
    routeLength,
    scene: scene || null,
    checkpoints: checkpointDistances.slice(),
    hazards: hazardPlacements.map((hazard) => ({ ...hazard })),
    roadInfo: () => ({
      road: !!(road && road.road),
      width: road ? road.width : 0,
      // The asphalt material (T021 reads its map/color); the separate
      // asphaltLoaded flag waits for the texture to decode.
      asphalt: road ? road.asphaltMaterial : null,
      asphaltLoaded: !!(road && road.asphaltLoaded),
      edges: road ? road.edges.length : 0,
      hazards: road
        ? road.hazards.map((hazard) => ({
            id: hazard.id,
            distance: hazard.distance,
            lateral: hazard.lateral,
            type: hazard.type,
            radius: hazard.radius,
          }))
        : [],
    }),
    sample: (distanceM) => {
      const sample = sampleRoute(route, distanceM);
      return {
        position: { x: sample.position.x, y: sample.position.y, z: sample.position.z },
        tangent: { x: sample.tangent.x, y: sample.tangent.y, z: sample.tangent.z },
        yaw: sample.yaw,
      };
    },
    stageInfo: () => ({
      sky: !!(stage && stage.sky),
      fog: !!(stage && stage.fog),
      trees: stage ? stage.trees : 0,
      mountains: stage ? stage.mountains : 0,
      chalets: stage ? stage.chalets : 0,
      gallery: !!(stage && stage.gallery),
    }),
    vehicleState: () => {
      if (!vehicle) return null;
      return {
        distance: vehicle.distance,
        lateral: vehicle.lateral,
        speed: vehicle.speed,
        heading: vehicle.heading,
        throttle: vehicle.throttle,
        brake: vehicle.brake,
        steer: vehicle.steer,
        collisions: [...vehicle.collisions],
      };
    },
    collisionEvents: () => vehicleCollisionEvents.map((event) => ({ ...event })),
    setDistance: (distanceM) => {
      if (!vehicle) return;
      vehicle.distance = Math.min(Math.max(Number(distanceM) || 0, 0), routeLength);
    },
    setLateral: (lateralM) => {
      if (!vehicle) return;
      vehicle.lateral = Math.min(
        Math.max(Number(lateralM) || 0, -roadWidth / 2),
        roadWidth / 2,
      );
    },
    setSpeed: (speed) => {
      if (!vehicle) return;
      vehicle.speed = Math.min(Math.max(Number(speed) || 0, 0), 45);
    },
    inputState: () => ({
      steer: liveInput.steer,
      throttle: liveInput.throttle,
      brake: liveInput.brake,
    }),
    press: (control, value) => pressInput(control, value),
    release: (control) => releaseInput(control),
    pauseCalls: () => readPauseCalls(),
    simulate: (seconds) => {
      if (!vehicle) return;
      const total = Math.max(0, Number(seconds) || 0);
      const steps = Math.round(total / FIXED_STEP);
      for (let i = 0; i < steps; i += 1) {
        if (game) game.update(FIXED_STEP, liveInput);
        else stepVehicle(vehicle, FIXED_STEP, liveInput);
        syncAudio();
      }
    },
    resetVehicle,
    hudInfo: () => {
      const read = (id) => {
        const node = document.getElementById(id);
        return node ? node.textContent.trim() : null;
      };
      const panel = document.getElementById('result');
      const replay = document.getElementById('replay');
      const mute = document.getElementById('mute');
      return {
        speed: read('hud-speed'),
        time: read('hud-time'),
        distance: read('hud-distance'),
        checkpoint: read('hud-checkpoint'),
        muted: mute ? mute.getAttribute('aria-pressed') === 'true' : false,
        resultVisible: !!(panel && !panel.hidden),
        replayVisible: !!(replay && !replay.hidden),
        medal: read('result-medal'),
        resultTime: read('result-time'),
      };
    },
    setHudState: (state) => updateHud(state || {}),
    showResult: (result) => showHudResult(result || {}),
    setMode: (next) => {
      setMode(next);
      return getMode();
    },
    cameraInfo: () => {
      const pose = vehiclePose(route, vehicle);
      const position = camera
        ? { x: camera.position.x, y: camera.position.y, z: camera.position.z }
        : { x: 0, y: 0, z: 0 };
      const dx = position.x - pose.position.x;
      const dy = position.y - pose.position.y;
      const dz = position.z - pose.position.z;
      const along = dx * pose.forward.x + dy * pose.forward.y + dz * pose.forward.z;
      return {
        mode: getMode(),
        position,
        vehiclePosition: { x: pose.position.x, y: pose.position.y, z: pose.position.z },
        forward: { x: pose.forward.x, y: pose.forward.y, z: pose.forward.z },
        along,
        behind: along < 0,
        above: position.y > pose.position.y,
        distance: Math.sqrt(dx * dx + dy * dy + dz * dz),
      };
    },
    coupeInfo: () => readCoupeInfo(),
    contactPoint: () => {
      const point = roadContactPoint(route, vehicle);
      const screen = projectToScreen(camera, point, viewport);
      if (!screen) return null;
      return {
        x: screen.x,
        y: screen.y,
        world: { x: point.x, y: point.y, z: point.z },
        viewport: { width: viewport.width, height: viewport.height },
      };
    },
    setCameraYaw: (angle) => {
      rig.yaw = Number(angle) || 0;
      syncCamera();
      return rig.yaw;
    },
    setViewport: (width, height) => {
      const w = Math.max(1, Math.floor(Number(width) || window.innerWidth));
      const h = Math.max(1, Math.floor(Number(height) || window.innerHeight));
      viewport.width = w;
      viewport.height = h;
      if (renderer) {
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h, false);
      }
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      syncCamera();
      return { width: w, height: h };
    },
    markerInfo: () => {
      if (calibration) return calibration.markerInfo();
      const overlay = document.getElementById('calibration');
      const marker = document.getElementById('calibration-marker');
      return {
        visible: !!(overlay && !overlay.hidden && marker),
        x: 0.5,
        y: 0.5,
        pixelX: window.innerWidth / 2,
        pixelY: window.innerHeight / 2,
      };
    },
    pickAnchor: (x, y) => {
      const event = {
        clientX: Number(x),
        clientY: Number(y),
        pointerId: 1,
        preventDefault() {},
      };
      if (calibration) return calibration.pickAnchor(event);
      return { x: 0.5, y: 0.5 };
    },
    anchorInfo: () => {
      if (calibration) return calibration.getAnchor();
      return {
        x: 0.5,
        y: 0.5,
        normalizedX: 0.5,
        normalizedY: 0.5,
        pixelX: window.innerWidth / 2,
        pixelY: window.innerHeight / 2,
        saved: false,
      };
    },
    state: () => {
      const snapshot = game ? game.state() : null;
      return {
        mode: getMode(),
        game: snapshot ? snapshot.state : 'ready',
        elapsed: snapshot ? snapshot.elapsed : 0,
        distance: snapshot ? snapshot.distance : vehicle ? vehicle.distance : 0,
        checkpoint: snapshot ? snapshot.checkpoint : 0,
        penalties: snapshot ? snapshot.penalties : 0,
        paused: snapshot ? snapshot.paused : false,
        pauseReason: snapshot ? snapshot.pauseReason : null,
        finished: snapshot ? snapshot.finished : false,
      };
    },
    setHidden,
    pauseInfo: () => {
      const snapshot = game ? game.state() : null;
      const paused = !!(snapshot && snapshot.paused);
      return {
        paused,
        pauseReason: snapshot ? snapshot.pauseReason : null,
        canResume: paused && !!(snapshot && snapshot.state === 'paused'),
      };
    },
    start: () => (game ? game.start() : 'ready'),
    pause: (reason) => (game ? game.pause(reason) : 'ready'),
    resume: () => (game ? game.resume() : 'ready'),
    togglePause: () => (game ? game.togglePause() : 'ready'),
    restart: () => (game ? game.restart() : null),
    finish: (timeSeconds) => {
      if (!game) return null;
      game.finishAt(timeSeconds);
      syncCamera();
      return game.state();
    },
    replay: () => {
      if (!game) return null;
      const snapshot = game.replay();
      syncCamera();
      return snapshot;
    },
    resultInfo: () => {
      const read = (id) => {
        const node = document.getElementById(id);
        return node ? node.textContent.trim() : null;
      };
      const panel = document.getElementById('result');
      const replay = document.getElementById('replay');
      const snapshot = game ? game.state() : null;
      return {
        visible: !!(panel && !panel.hidden),
        replayVisible: !!(replay && !replay.hidden),
        medal: read('result-medal'),
        time: read('result-time'),
        best: read('result-best'),
        elapsed: snapshot ? snapshot.elapsed : 0,
        finished: snapshot ? snapshot.finished : false,
        state: snapshot ? snapshot.state : 'ready',
      };
    },
    setManual: (value) => {
      setManual(!!value);
      return !!value;
    },
    audioInfo: () => readAudioInfo(),
    playImpact: () => {
      playImpact();
      return readAudioInfo();
    },
    playCheckpoint: () => {
      playCheckpoint();
      return readAudioInfo();
    },
    setAudioMuted: (value) => {
      setAudioMuted(!!value);
      return readAudioInfo();
    },
    setEngineSpeed: (speed) => {
      setEngineSpeed(speed);
      return readAudioInfo();
    },
    settingsInfo: () => {
      const settings = loadSettings();
      return {
        calibration: settings.calibration,
        muted: settings.muted,
        audioMuted: readAudioInfo().muted,
      };
    },
    bestInfo: () => ({
      physical: loadBest('physical'),
      virtual: loadBest('virtual'),
    }),
    setBest: (mode, seconds) => {
      saveBest(mode, seconds);
      return {
        physical: loadBest('physical'),
        virtual: loadBest('virtual'),
      };
    },
    saveSettings: (patch) => saveSettings(patch || {}),
  };
  window.__pocketRoads = Object.assign(window.__pocketRoads || {}, surface);
  return surface;
}
