/**
 * src/config.js — every tuning constant in one flat object.
 *
 * DOM-free on purpose: browser code and Node checks import the same values.
 * Later cards read from here rather than hard-coding a number; if a value
 * changes, it changes here and in README.md (R10) together.
 */
export const CONFIG = {
  /* --- rendering: low-res internal buffer, whole-number upscale (R11) --- */
  INTERNAL_WIDTH: 480,
  INTERNAL_HEIGHT: 270,
  UPSCALE: 3, // display canvas is 1440x810
  HORIZON_Y: 168, // sky above, ground below, until the town exists (T001)
  SKY_GLOW_ROWS: 34, // rows of sky_mid just above the horizon: the sunset band (T027)

  /* --- sprite stacking, one pair of values for the whole game (R10) --- */
  SQUASH: 0.75, // vertical squash factor s, 0.6 <= s <= 1.0
  /* One whole-game lift (R10). 2 px, not 3: buildings carry 8-12 slices, and
     at 3 the tallest stack draws 43 px against a 17-px frontage — 2.5 times as
     tall as wide, which reads as a tower that dwarfs the street and the
     scooter (T026). Lowering this value instead of the slice counts keeps the
     >= 8-slice floor of R14 and leaves every sheet unchanged. */
  SPACING: 2, // screen pixels of lift per slice of height, round(z * SPACING)

  /* --- palette placeholders, replaced by src/render/palette.js in T002 --- */
  SKY_COLOUR: '#8fc2e8',
  GROUND_COLOUR: '#6f7a5f',

  /* --- run rules --- */
  SEED: 20261118,
  SHIFT_SECONDS: 220, // one shift is 180..240 s of play (T054: 220 s fits a second leg)
  SHIFTS_TO_WIN: 3,
  MAX_ORDERS: 3,
  START_TIP: 40,
  TIP_DECAY_PER_SECOND: 0.6,
  TIP_FLOOR: 16, // a tip falls with time (R26) but never below this (T054: 16 keeps a late pizza worth riding for)
  ORDER_SPAWN_SECONDS: 14, // a new order is made at the pizzeria this often (R30)
  ORDER_QUEUE_CAP: 6, // orders waiting at the counter before one is lost
  /* The shift-log banner is one short line the HUD prints in its `messages`
     rect (R52, T049). This is the longest line that still fits the *narrowest*
     of those rects with no ellipsis: 136 internal px at font 10 (the medium
     tier of src/ui/layout.js), minus the 4 px `fitText` margin, over the
     monospace advance that face really measures in Chrome (0.602 em) —
     (136-4)/10/0.602 = 21.9 → 21 characters. `checks/T049.banner-readable.mjs`
     re-measures it with `measureText` at both R60 viewports, so a number that
     drifts from the layout fails that check rather than printing `…`. */
  BANNER_MAX_CHARS: 21,
  DELIVERY_STOP_SPEED: 6, // u/s at or under which the scooter counts as stopped (R27)
  /* The forecourt around the pizzeria counter (R21): how far past the pickup
     door's delivery zone, the building's own footprint and the scooter spawn the
     "stop here to be handed an order" box reaches. 5 px is enough to cover a
     scooter stopped on the spawn lane (radius 5, lane centre 6 off the kerb)
     and small enough that the far carriageway lane (12 px further out) and the
     street one block away stay outside it; T054 measured 5 as the pad at which
     the counter hand-over stops costing the rider a leg. */
  PICKUP_ZONE_PAD: 5,
  /* R33 / R41: a carried pizza spoils on rough ground and on every hit. T054
     cut these from 1.2/s and 18 to 0.5/s and 8: at HEAD's numbers the rider
     that cannot reach its door grinds every pizza to q0 and the door pays +0,
     so the shift's whole earn was the drift bonus (see DECISIONS.md D21). 8 is
     the floor the card set so a hit still bites (R41), and `checks/T015.*`
     re-derive both numbers from here. */
  QUALITY_LOSS_PER_SECOND: 0.5,
  COLLISION_QUALITY_COST: 8,
  DRIFT_BONUS_TIP: 15,
  /* Per-shift unlock targets (R48, R49), measured on this build, not guessed.
     T054 re-measured the economy after the retune: seed 425 at the page's own
     cadence (5 frames per decision) runs all three shifts and earns 11 / 32 /
     16 on PAID tips alone — `order-1-1 +11 q68`, `order-2-1 +16 q100 |
     order-2-4 +16 q100`, `order-3-1 +16 q99.8` — with no drift term in any
     line. Each target is set so the earn clears it with T037b's 1.15x margin
     and the curve stays strictly increasing: 9 (11/9 = 1.22x), 12 (32/12 =
     2.67x), 13 (16/13 = 1.23x). The old [11, 12, 21] was pinned to HEAD's
     15 / 15 / 26, which was not a paid win at all: two of its three shifts
     delivered a single pizza ground to q0 and were carried by the +15 drift
     bonus (`checks/T054.winnable-economy.mjs` was red on it).
     `checks/T037b.winnable-seed.mjs` locks the curve against the pre-pass and
     `checks/T052.scan-numbers-reproduce.mjs` pins the gate-open scan this
     build measures. */
  DRIFT_TARGET_TIPS: [9, 12, 13], // per-shift unlock targets

  /* --- drift: brake + steer at speed (R35, R36, R37, R38) --- */
  DRIFT_MIN_SPEED: 34, // u/s below which the tail does not let go (~44% of max)
  DRIFT_STEER_MIN: 0.5, // how hard the wheel must be held over for a drift
  DRIFT_SLIP_RATE: 1.5, // rad/s of extra heading change at full steer and full speed
  DRIFT_SLIP_MAX: 2.6, // rad/s cap on the slip term: a drift turns, it never spins out
  DRIFT_BRAKE: 22, // u/s^2 while drifting: the hand brake slides the tail, it does not stop the scooter dead
  DRIFT_METER_CAP: 100, // a full meter pays DRIFT_BONUS_TIP on the next delivery (R37)
  DRIFT_METER_PER_SECOND: 45, // meter units per second of drift: ~2.2 s of slide to fill

  /* --- feel: dust, skid spray and the short reactions (R57, R58) --- */
  PARTICLE_LIMIT: 220, // live particles at most, so a long drift cannot grow the list
  DUST_LIFETIME: 0.5, // seconds a dust particle is visible
  SKID_LIFETIME: 0.9, // seconds a skid-spray particle is visible
  FLASH_LIFETIME: 0.35, // seconds of the delivery / collision reaction (R58)

  /* --- scooter --- */
  SCOOTER_ACCEL: 42, // world units/s^2
  SCOOTER_BRAKE: 90,
  SCOOTER_MAX_SPEED: 78,
  SCOOTER_TURN_RATE: 2.4, // rad/s at full speed
  SCOOTER_RADIUS: 5,

  /* --- traffic --- */
  /* T054: 2 cars at 14 u/s is a row sessions 3-4 measured green for
     `checks/T016.*` (the band this card may use is 2 x 12-18, 3 x 18-26, or
     HEAD's 6 x 26). HEAD's 6 x 26 is what ground a stuck rider's pizzas to q0
     inside one leg, so the door paid +0 and the shift was won by drift; 2 x 14
     keeps a hit biting (COLLISION_QUALITY_COST 8, R41) while a leg can still
     reach its second door. */
  CAR_COUNT: 2,
  CAR_SPEED: 14,
  CAR_STUCK_SECONDS: 3,

  /* --- camera and viewport --- */
  CAM_ANGLE_DEG: 45, // fixed isometric-ish camera yaw (R3)
  VIEWPORT_WIDTH: 1440,
  VIEWPORT_HEIGHT: 900,

  /* --- state machine --- */
  PHASES: ['title', 'play', 'pause', 'summary', 'defeat', 'victory'],
};

export default CONFIG;

/* Named exports for the values the map and the checks refer to most. */
export const SQUASH = CONFIG.SQUASH;
export const SPACING = CONFIG.SPACING;
export const INTERNAL_WIDTH = CONFIG.INTERNAL_WIDTH;
export const INTERNAL_HEIGHT = CONFIG.INTERNAL_HEIGHT;
export const UPSCALE = CONFIG.UPSCALE;
export const SHIFT_SECONDS = CONFIG.SHIFT_SECONDS;
export const PHASES = CONFIG.PHASES;
