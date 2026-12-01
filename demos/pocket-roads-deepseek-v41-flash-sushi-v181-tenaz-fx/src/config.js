// Shared constants for Pocket Roads — Midnight Pass.
export const ROUTE_LENGTH_M = 3200;
export const CHECKPOINT_M = [800, 1600, 2400, 3200];
export const MEDALS = { gold: 115, silver: 135 };

export const STORAGE_KEYS = {
  calibration: 'pocketRoads.calibration',
  muted: 'pocketRoads.muted',
  bestPhysical: 'pocketRoads.best.physical',
  bestVirtual: 'pocketRoads.best.virtual',
};

export const ROAD_WIDTH_M = 7;
export const GALLERY_RANGE_M = [2450, 2700];

// Hazard placements are fixed so the route is deterministic; route.js adds
// seeded lateral offsets (left/right of the road) to each one.
export const HAZARD_PLACEMENTS = [
  { distance: 420, type: 'cone' },
  { distance: 980, type: 'barrier' },
  { distance: 1480, type: 'cone' },
  { distance: 2050, type: 'barrier' },
  { distance: 2620, type: 'cone' },
  { distance: 2980, type: 'barrier' },
];

export const ROUTE_SAMPLE_COUNT = 1601;
export const ROUTE_SEED = 0x5eed1234;
