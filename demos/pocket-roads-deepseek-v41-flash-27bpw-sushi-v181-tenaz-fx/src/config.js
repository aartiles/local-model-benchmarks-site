// Tunable constants shared by the whole app.

export const ROUTE_LENGTH = 3200; // metres of centreline
export const CHECKPOINT_FRACTIONS = [0.25, 0.5, 0.75, 1];
export const MEDAL_THRESHOLDS = { gold: 115, silver: 135 }; // seconds
export const COLLISION_PENALTY = 2; // seconds added per impact
export const STORAGE_KEYS = {
  settings: 'pocketRoads.settings.v1',
  calibration: 'pocketRoads.calibration.v1',
  bests: 'pocketRoads.bests.v1',
};
export const MODES = { physical: 'physical', virtual: 'virtual' };
export const DEFAULT_MODE = MODES.virtual;
export const ANCHOR_DEFAULT = { x: 0.5, y: 0.72 };
export const MAX_SPEED = 44; // m/s
export const DUSK = {
  sky: 0x101a33,
  horizon: 0xf08a5d,
  fog: 0x1a2238,
  fogNear: 60,
  fogFar: 420,
};
