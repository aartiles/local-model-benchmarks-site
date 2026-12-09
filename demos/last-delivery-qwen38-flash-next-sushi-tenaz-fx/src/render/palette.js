/**
 * src/render/palette.js — the shared colour set for the whole game (R16, R17).
 *
 * One index vocabulary, three index→colour tables. Sheets store indices only
 * (D2), so a time-of-day change swaps which table is active and recolours
 * everything at once — nothing is ever blended, so no colour outside the
 * defined set can appear in a frame.
 *
 * DOM-free: the renderer and the Node checks import the same tables.
 */
import { CONFIG } from '../config.js';

/** R16: at most this many opaque colours, plus transparent at index 0. */
export const MAX_OPAQUE_COLOURS = 24;

/** Index 0 is always transparent, so a sheet's empty pixels need no alpha. */
export const TRANSPARENT = 0;

/**
 * The one vocabulary. Index i means the same thing in every palette, which is
 * what lets a switch recolour instead of rebuild.
 */
export const COLOUR_INDEX = Object.freeze({
  transparent: 0,
  sky_far: 1,
  sky_mid: 2,
  ground_light: 3,
  ground_dark: 4,
  sand: 5,
  road: 6,
  road_line: 7,
  sidewalk: 8,
  wall_light: 9,
  wall_mid: 10,
  wall_dark: 11,
  roof_light: 12,
  roof_dark: 13,
  wood_light: 14,
  wood_dark: 15,
  metal_light: 16,
  metal_dark: 17,
  foliage_light: 18,
  foliage_dark: 19,
  water: 20,
  water_dark: 21,
  accent_red: 22,
  accent_yellow: 23,
  outline: 24,
});

/** Reverse of COLOUR_INDEX: index → name (index 0 is 'transparent'). */
export const INDEX_NAME = Object.freeze(
  Array.from({ length: Object.keys(COLOUR_INDEX).length }, (_, i) =>
    Object.keys(COLOUR_INDEX).find((name) => COLOUR_INDEX[name] === i),
  ),
);

/**
 * The palette set. Afternoon → dusk → night across one shift (R23).
 * Night keeps the lamp and headlight indices bright, so dusk lighting reads
 * as emissive without a new colour (R24).
 */
export const PALETTES = Object.freeze({
  afternoon: Object.freeze([
    null,
    '#8fc2e8', // sky_far
    '#b8dcf2', // sky_mid
    '#9db36a', // ground_light
    '#6f8a4f', // ground_dark
    '#e0cf9a', // sand
    '#6b6f76', // road
    '#cfd3d8', // road_line
    '#b9b4a8', // sidewalk
    '#f2e6cf', // wall_light
    '#d8c3a2', // wall_mid
    '#b09a7c', // wall_dark
    '#c8674f', // roof_light
    '#96412f', // roof_dark
    '#c79a5e', // wood_light
    '#8a6238', // wood_dark
    '#c6ccd4', // metal_light
    '#7e8794', // metal_dark
    '#7fbf5a', // foliage_light
    '#4f8a3c', // foliage_dark
    '#4f9fd0', // water
    '#2f6f9e', // water_dark
    '#e04a3a', // accent_red
    '#f5d14a', // accent_yellow
    '#2a2419', // outline
  ]),
  dusk: Object.freeze([
    null,
    '#f0a868', // sky_far
    '#c97ba0', // sky_mid
    '#7d7a58', // ground_light
    '#5b5c42', // ground_dark
    '#b99a72', // sand
    '#4d4a55', // road
    '#9a94a2', // road_line
    '#8a7f7c', // sidewalk
    '#d9a97e', // wall_light
    '#b9825f', // wall_mid
    '#8a5f4c', // wall_dark
    '#a04a44', // roof_light
    '#6e2f30', // roof_dark
    '#9a7048', // wood_light
    '#66452c', // wood_dark
    '#98a0b0', // metal_light
    '#5a6070', // metal_dark
    '#6a8f4a', // foliage_light
    '#43582f', // foliage_dark
    '#3f6f9a', // water
    '#2a4a70', // water_dark
    '#c03a3a', // accent_red
    '#f0b03a', // accent_yellow
    '#1e1a24', // outline
  ]),
  night: Object.freeze([
    null,
    '#16203a', // sky_far
    '#223052', // sky_mid
    '#2f3a34', // ground_light
    '#1c2219', // ground_dark — the dirt the plaza sits on, kept darker than pavement (T036)
    '#3b3a3a', // sand
    '#141519', // road — asphalt goes dark, so it stays separable from a wall and from the ground (T036)
    '#6b7280', // road_line — the markings catch the lamp light
    '#2b2f3c', // sidewalk — pavement sits under every wall, so it is not mistaken for a facade (T036)
    '#545b70', // wall_light — moonlit and lamp-lit faces read against the road
    '#454b5e', // wall_mid
    '#363b4a', // wall_dark
    '#3a3752', // roof_light
    '#282640', // roof_dark
    '#4a4446', // wood_light
    '#322e38', // wood_dark
    '#5c6678', // metal_light
    '#3c4452', // metal_dark
    '#2c4032', // foliage_light
    '#1e2c22', // foliage_dark
    '#16233f', // water
    '#0e1830', // water_dark
    '#8a2a3a', // accent_red
    '#f2e08a', // accent_yellow — the lamps and headlights, the brightest thing on screen (R24)
    '#0a0c14', // outline
  ]),
});

/** Names of the tables, in the order a shift walks them. */
export const PALETTE_NAMES = Object.freeze(['afternoon', 'dusk', 'night']);

/** Number of indices in every table (transparent + opaque colours). */
export const PALETTE_SIZE = PALETTES[PALETTE_NAMES[0]].length;

/**
 * Every colour the game may ever show: the closed set R17/R76 measure against.
 *
 * A frozen *array*, not a frozen Set: Object.freeze on a Set leaves .add() and
 * .delete() working, so a later task could widen the set behind the check's
 * back. Membership goes through hasColour(), and colourSet() hands out a copy.
 */
export const ALL_COLOURS = Object.freeze(
  PALETTE_NAMES.flatMap((id) => PALETTES[id].slice(1)).filter(
    (colour, i, all) => all.indexOf(colour) === i,
  ),
);

const COLOUR_SET = new Set(ALL_COLOURS);

/** Is this one of the defined palette colours? */
export function hasColour(colour) {
  return COLOUR_SET.has(colour);
}

/** A copy of the defined colour set, for checks that want Set semantics. */
export function colourSet() {
  return new Set(COLOUR_SET);
}

/** Time-of-day boundaries (0..1 through one shift). Tunable via CONFIG. */
export const DUSK_AT = CONFIG.PALETTE_DUSK_AT ?? 0.45;
export const NIGHT_AT = CONFIG.PALETTE_NIGHT_AT ?? 0.78;

/** Which table a time of day uses. Never a mix of two (R17). */
export function paletteIdFor(tod) {
  const t = Number.isFinite(tod) ? Math.min(1, Math.max(0, tod)) : 0;
  if (t < DUSK_AT) return 'afternoon';
  if (t < NIGHT_AT) return 'dusk';
  return 'night';
}

/** The palette object for a time of day — one of PALETTES, by identity. */
export function paletteFor(tod) {
  return PALETTES[paletteIdFor(tod)];
}

/* The table the renderer reads this frame; main.js sets the time of day once
   per frame, so every draw call resolves colour through the same switch. */
let currentTod = 0;

export function setPaletteTime(tod) {
  currentTod = Number.isFinite(tod) ? Math.min(1, Math.max(0, tod)) : 0;
  return PALETTES[paletteIdFor(currentTod)];
}

export function activePaletteId() {
  return paletteIdFor(currentTod);
}

export function activePalette() {
  return PALETTES[paletteIdFor(currentTod)];
}

/**
 * Colour of an index in the active table; null means transparent (index 0).
 * An index outside 0..PALETTE_SIZE-1 is a bug in the model that wrote it, so it
 * throws instead of quietly drawing a transparent hole.
 */
export function paletteRGB(index) {
  if (!Number.isInteger(index) || index < 0 || index >= PALETTE_SIZE) {
    throw new RangeError(
      `paletteRGB(${String(index)}): not an integer index in 0..${PALETTE_SIZE - 1}`,
    );
  }
  return activePalette()[index] ?? null;
}

/**
 * The two sky indices of a table, top band first (R23): `sky_far` above,
 * `sky_mid` in the band at the horizon. The renderer paints these and nothing
 * else above the ground, so the sky of a frame is always two colours of the
 * active palette and moves with the shift's palette switch.
 */
export function skyColours(palette = activePalette()) {
  return [palette[COLOUR_INDEX.sky_far], palette[COLOUR_INDEX.sky_mid]];
}

/** '#rrggbb' → {r,g,b}, for code that needs numbers rather than a string. */
export function rgbOf(hex) {
  const value = parseInt(hex.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}
