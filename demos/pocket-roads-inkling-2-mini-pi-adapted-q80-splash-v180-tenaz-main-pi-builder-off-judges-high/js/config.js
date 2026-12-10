// Route and timing constants for Pocket Roads — Midnight Pass.
export const ROUTE_LENGTH_M = 3200;

export const CHECKPOINTS_M = [800, 1600, 2400];

export const HAZARD_DENSITY = 1; // placeholder; hazard spawning comes later

// Gold / silver / bronze finish time thresholds in seconds (lower is better).
export const TIME_THRESHOLDS = {
  gold: 115,   // gold at 1:55 or faster (R9)
  silver: 135, // silver at 2:15 or faster (R9)
  bronze: 999, // bronze thereafter
};

export const STORAGE_KEYS = {
  calibration: 'pocket-roads.calibration',
  sound: 'pocket-roads.sound',
  bestVirtual: 'pocket-roads.best.virtual',
  bestPhysical: 'pocket-roads.best.physical',
};
