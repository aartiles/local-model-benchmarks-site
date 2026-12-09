/**
 * src/models/index.js — the model registry every later card extends.
 *
 * `MODELS` maps a model id to the definition `src/models/kit.js` `model()`
 * returns and `src/render/sheets.js` builds. T006 added the vehicles and the
 * lamp, T007 the buildings (pizzeria, shop, house, apartment) and T008 adds
 * the harbour, foliage and props; all of them extend `MODELS`, `modelIds()`
 * and `REQUIRED_MODELS` here and nowhere else.
 *
 * Conventions later tasks rely on:
 *
 * - Footprint plan view: x is width (west → east), y is length/depth
 *   (south → north), z is height. Vehicles face north in their own plan, so a
 *   scene instance's `angle` is its heading. Sheet slice `z`, cell `(x, y)` is
 *   the pixel at row `sliceH - 1 - y` of slice `z` (row 0 is the north edge).
 * - `def.doors`: `{x, y, z, side, kind}` in footprint cells; `town.js` (T010)
 *   turns them into world delivery anchors (R21). `x`/`y` are whole cells
 *   inside the footprint (`x` across width, `y` south -> north), `z` is the
 *   lowest slice of the door, `side` is the face it opens onto
 *   (`south|north|east|west`) and `kind` is `'delivery'` or `'pickup'`.
 *   `def.doorIndex` is the palette index every door cell is painted with, so a
 *   check can prove the door is drawn and not just listed. Doors sit at y = 1,
 *   not the y = 0 edge row, because the renderer's outline pass (R9) paints the
 *   bottom row of the finished stack. `def.pickup` / `def.pickupDoor` mark the
 *   pizzeria as the one order-pickup point (R21).
 * - `def.lights`: `{kind, index, offIndex, slices, cells, litId}` — the
 *   emissive cell set (R24). The base model paints those cells `offIndex`;
 *   the model registered under `litId` (a `_lit` variant of the same volume)
 *   paints them `index`. Switching lamps and headlights on at dusk is a model
 *   swap, not a shader, so the renderer stays palette-only (R76).
 *   `litVariant(id)` maps a base id to its lit id.
 */
import { lamp, lampLit, LIGHTS as LAMP_LIGHTS } from './lamp.js';
import { carSedan, carSedanLit, LIGHTS as SEDAN_LIGHTS } from './car_sedan.js';
import { carVan, carVanLit, LIGHTS as VAN_LIGHTS } from './car_van.js';
import { scooter, scooterLit, LIGHTS as SCOOTER_LIGHTS } from './scooter.js';
import { apartment } from './apartment.js';
import { house } from './house.js';
import { pizzeria } from './pizzeria.js';
import { shop } from './shop.js';
import { warehouse } from './warehouse.js';
import { palm, tree } from './foliage.js';
import { bench, crate, hydrant } from './props.js';
import { boat } from './boat.js';

/** id -> model definition. The whole R18 set is here: 15 distinct models. */
export const MODELS = {
  [scooter.id]: scooter,
  [scooterLit.id]: scooterLit,
  [carSedan.id]: carSedan,
  [carSedanLit.id]: carSedanLit,
  [carVan.id]: carVan,
  [carVanLit.id]: carVanLit,
  [lamp.id]: lamp,
  [lampLit.id]: lampLit,
  [pizzeria.id]: pizzeria,
  [shop.id]: shop,
  [house.id]: house,
  [apartment.id]: apartment,
  [warehouse.id]: warehouse,
  [palm.id]: palm,
  [tree.id]: tree,
  [crate.id]: crate,
  [bench.id]: bench,
  [hydrant.id]: hydrant,
  [boat.id]: boat,
};

/** The five building models, tallest last is not implied. */
export const BUILDING_MODEL_IDS = Object.freeze([
  'pizzeria',
  'shop',
  'house',
  'apartment',
  'warehouse',
]);

/** The rideable and driving models, plus the lamp that shares their road. */
export const VEHICLE_MODEL_IDS = Object.freeze([
  'scooter',
  'car_sedan',
  'car_van',
  'lamp',
]);

/** Harbour, hill and pavement furniture: foliage first, then the small props. */
export const PROP_MODEL_IDS = Object.freeze([
  'warehouse',
  'palm',
  'tree',
  'crate',
  'bench',
  'boat',
  'hydrant',
]);

/** The models authored as text grids rather than voxels (kit.js `grid`). */
export const TEXT_GRID_MODEL_IDS = Object.freeze(['crate', 'bench']);

/** Base ids that carry an emissive cell set, and the lights of each (R24). */
export const LIT_MODELS = Object.freeze([
  { base: 'lamp', lights: LAMP_LIGHTS },
  { base: 'car_sedan', lights: SEDAN_LIGHTS },
  { base: 'car_van', lights: VAN_LIGHTS },
  { base: 'scooter', lights: SCOOTER_LIGHTS },
]);

/**
 * The R18 list: at least 12 distinct models covering the scooter, two car
 * types, the pizzeria, four other building types, a tree or palm, a street
 * lamp and at least two further props. T008 builds the ones after the first
 * seven; `checks/T008.models-count.mjs` proves the whole set exists.
 */
export const REQUIRED_MODELS = Object.freeze([
  'scooter',
  'car_sedan',
  'car_van',
  'pizzeria',
  'shop',
  'house',
  'apartment',
  'warehouse',
  'palm',
  'tree',
  'lamp',
  'crate',
  'bench',
  'boat',
  'hydrant',
]);

/** Every registered id, sorted, so a check can diff against REQUIRED_MODELS. */
export function modelIds() {
  return Object.keys(MODELS).sort();
}

/** One definition by id; throws on an unknown id rather than returning undefined. */
export function modelFor(id) {
  const def = MODELS[id];
  if (!def) throw new Error(`models: no model registered under "${id}"`);
  return def;
}

/** The lit variant of a base id, or the id itself when it has no lights (R24). */
export function litVariant(id) {
  const lights = MODELS[id]?.lights;
  if (!lights) return id;
  return MODELS[lights.litId] ? lights.litId : id;
}

/** The ids a scene should use at a given time of day (R24). */
export function litIdsFor(ids, lit) {
  return ids.map((id) => (lit ? litVariant(id) : id));
}

export default MODELS;
