/**
 * src/ui/screens.js — the screens around the ride (R51, R53).
 *
 * One table, one builder, one painter. `screenData(state, layout)` says what
 * this frame's screen shows and where it goes; `drawScreen(ctx, data, layout,
 * factor)` paints it on the display canvas, above the town and the HUD, in the
 * same internal-pixel coordinates as `layout.js` (R11, R60).
 *
 * The phases are the ones `src/game/state.js` owns — title, pause, summary,
 * defeat, victory — plus the short notice a restart leaves on screen, because
 * R54's restart is a *state* (the whole run goes back to a fresh game) and
 * T012 requires a running game to keep playing after it. So `kind` is the
 * screen's name and `phase` the machine it came from.
 *
 * The panel is placed by `screenRect`: centred, and shrunk until it touches no
 * HUD rect of the current layout, so a screen never covers a read-out at any
 * window size (R53, R60, R61).
 *
 * The title screen lists every key the game reads, taken from `KEY_GROUPS` in
 * `src/util/input.js` rather than copied, so the list cannot drift from the
 * controls (R51).
 */
import CONFIG from '../config.js';
import { GAME_KEYS, KEY_GROUPS } from '../util/input.js';
import { COLOUR_INDEX, paletteRGB } from '../render/palette.js';
import { layoutFor, rectInView, rectsOverlap } from './layout.js';

const round = Math.round;

/** The phases that get a panel of their own (R53). */
export const SCREEN_PHASES = Object.freeze(['title', 'pause', 'summary', 'defeat', 'victory']);

/** Every screen name, including the restart notice (R53). */
export const SCREEN_KINDS = Object.freeze([...SCREEN_PHASES, 'restart']);

/** Frames the restart notice stays up: about two seconds, then the ride is clear. */
export const RESTART_NOTICE_FRAMES = 120;

/** How the controls are written on screen, per group of `KEY_GROUPS` (R51). */
export const KEY_LABELS = Object.freeze({
  move: 'Arrows / WASD',
  camera: 'Q / E',
  brake: 'Space',
  pause: 'P',
  mute: 'M',
  confirm: 'Enter',
  restart: 'R',
});

/** What each group does, in the player's terms (R51). */
export const CONTROL_TEXT = Object.freeze({
  move: 'ride the scooter',
  camera: 'turn the camera',
  brake: 'hand brake, drift',
  pause: 'pause / resume',
  mute: 'sound on / off',
  confirm: 'start, continue, retry',
  restart: 'restart the whole run',
});

/**
 * The control list of the title screen, one entry per group, carrying the raw
 * codes so a check can prove every key the game reads is listed (R51).
 */
export const CONTROLS = Object.freeze(
  Object.keys(KEY_GROUPS).map((group) =>
    Object.freeze({
      group,
      keys: Object.freeze([...KEY_GROUPS[group]]),
      label: KEY_LABELS[group] ?? group,
      text: CONTROL_TEXT[group] ?? group,
      line: `${(KEY_LABELS[group] ?? group).padEnd(14)}${CONTROL_TEXT[group] ?? group}`,
    }),
  ),
);

/** Every code the title screen lists — the R51 key set. */
export const LISTED_KEYS = Object.freeze(CONTROLS.flatMap((c) => c.keys));

/** A panel wants this much room; `screenRect` shrinks it until it fits. */
export const SCREEN_WANT = Object.freeze({ w: 240, h: 132 });

/**
 * The screen rect: centred in the view, shrunk by steps until it covers no
 * named HUD rect of `layout` (the edge-arrow ring is not a panel, so it is not
 * an obstacle — the ring is only `pad` wide and the panel starts at `pad`).
 */
export function screenRect(layout = layoutFor(), want = SCREEN_WANT) {
  const obstacles = layout.names.map((name) => layout.rects[name]);
  const maxW = layout.width - 2 * layout.pad;
  const maxH = layout.height - 2 * layout.pad;
  for (let step = 0; step < 40; step += 1) {
    const k = 1 - step * 0.04;
    const w = Math.min(maxW, round(want.w * k));
    const h = Math.min(maxH, round(want.h * k));
    if (w < 48 || h < 24) break;
    const rect = { x: round((layout.width - w) / 2), y: round((layout.height - h) / 2), w, h };
    if (rectInView(rect, layout) && !obstacles.some((r) => rectsOverlap(rect, r))) return rect;
  }
  /* No panel is that small: fall back to a strip between the top read-outs and
     the map, which every tier leaves free. */
  const w = Math.min(maxW, 160);
  return { x: round((layout.width - w) / 2), y: round(layout.height * 0.4), w, h: 24 };
}

const pct = (v) => `${round(v)}%`;

/** The lines a screen shows, from the live state only (never recomputed). */
function content(state, kind) {
  const summary = state.shiftSummary ?? null;
  const tips = round(state.tips ?? 0);
  const quality = pct(state.quality ?? 100);
  const shift = state.shift ?? 1;
  const districts = (state.unlocks?.districts ?? ['centre']).join(', ');
  const sound = state.muted ? 'sound off' : 'sound on';
  const target = summary?.target ?? state.unlocks?.shiftTarget ?? CONFIG.DRIFT_TARGET_TIPS[0];
  const earned = summary?.earned ?? tips;

  switch (kind) {
    case 'title':
      return {
        title: 'LAST DELIVERY',
        lines: CONTROLS.map((c) => c.line).concat([
          '',
          `${sound}  ·  seed ${state.inputSeed ?? state.seed ?? CONFIG.SEED}`,
          'press Enter to start shift 1',
        ]),
      };
    case 'pause':
      return {
        title: 'PAUSED',
        lines: [
          `shift ${shift}  ·  tips ${tips}/${target}  ·  quality ${quality}`,
          `districts open: ${districts}`,
          '',
          'P or Enter  resume the shift',
          `M  ${sound}`,
          'R  restart the whole run',
        ],
      };
    case 'summary':
      return {
        title: `SHIFT ${shift} SUMMARY`,
        lines: [
          `earned ${round(earned)} tips of ${round(target)}  ·  ${summary?.met ? 'target met' : 'target missed'}`,
          `delivered ${summary?.delivered ?? 0}  failed ${summary?.failed ?? 0}  collisions ${summary?.collisions ?? 0}`,
          `quality ${quality}  ·  drift bonus ${round(summary?.driftBonus ?? 0)}`,
          summary?.opened ? `district opened: ${summary.opened}` : `districts open: ${districts}`,
          '',
          'Enter  start the next shift',
          'R  restart the whole run',
        ],
      };
    case 'defeat':
      return {
        title: `SHIFT ${shift} FAILED`,
        lines: [
          `earned ${round(earned)} of ${round(target)} tips by nightfall`,
          `delivered ${summary?.delivered ?? 0}  failed ${summary?.failed ?? 0}  collisions ${summary?.collisions ?? 0}`,
          `quality ${quality}`,
          '',
          'Enter  run this shift again',
          'R  restart the whole run',
        ],
      };
    case 'victory':
      return {
        title: 'ALL SHIFTS DELIVERED',
        lines: [
          `${shift} shifts, ${tips} tips, quality ${quality}`,
          `districts open: ${districts}`,
          '',
          'R  restart the whole run',
        ],
      };
    case 'restart':
      return {
        title: 'RUN RESTARTED',
        lines: [
          'districts, shifts, tips and state back to a fresh game',
          `shift 1  ·  tips 0  ·  quality ${quality}`,
          `districts open: ${districts}`,
          '',
          'ride on — this notice fades  ·  R restarts again',
        ],
      };
    default:
      return null;
  }
}

/**
 * What this frame's screen is, or `null` when the frame shows none (plain
 * play). `state.restartNotice` is the countdown `main.js` sets on a restart.
 */
export function screenData(state, layout = layoutFor()) {
  const kind = state.restartNotice > 0 ? 'restart' : state.phase;
  if (!SCREEN_KINDS.includes(kind)) return null;
  const body = content(state, kind);
  if (!body) return null;
  const rect = screenRect(layout);
  return {
    kind,
    phase: state.phase,
    title: body.title,
    lines: body.lines,
    controls: kind === 'title' ? CONTROLS : [],
    listedKeys: kind === 'title' ? LISTED_KEYS : [],
    rect,
    layout,
    font: layout.font,
    rowFont: Math.max(7, layout.rowFont + 1),
    colours: {
      panel: paletteRGB(COLOUR_INDEX.outline),
      border: paletteRGB(COLOUR_INDEX.metal_light),
      text: paletteRGB(COLOUR_INDEX.road_line),
      title: paletteRGB(COLOUR_INDEX.accent_yellow),
      warn: paletteRGB(COLOUR_INDEX.accent_red),
    },
  };
}

/** The border thickness in device pixels: at least 2, so a probe row lands on it. */
const frameThickness = (f) => Math.max(2, round(f / 3));

/**
 * Paint a screen. Opaque panel, solid frame, title line, then the body — so a
 * check can probe the frame row and count the text pixels inside it.
 */
export function drawScreen(ctx, data, layout = data.layout, f = CONFIG.UPSCALE) {
  const r = data.rect;
  const x = round(r.x * f);
  const y = round(r.y * f);
  const w = round(r.w * f);
  const h = round(r.h * f);
  const t = frameThickness(f);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 1;
  ctx.fillStyle = data.colours.panel;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = data.colours.border;
  ctx.fillRect(x, y, w, t);
  ctx.fillRect(x, y + h - t, w, t);
  ctx.fillRect(x, y, t, h);
  ctx.fillRect(x + w - t, y, t, h);

  ctx.textBaseline = 'top';
  const lineH = round((data.rowFont + 2) * f);
  let ty = y + t + round(2 * f);
  ctx.font = `${round(data.font * f)}px ui-monospace, Menlo, monospace`;
  ctx.fillStyle = data.colours.title;
  ctx.fillText(data.title, x + t + round(3 * f), ty);
  ty += round((data.font + 3) * f);
  ctx.font = `${round(data.rowFont * f)}px ui-monospace, Menlo, monospace`;
  ctx.fillStyle = data.colours.text;
  const left = x + t + round(3 * f);
  const bottom = y + h - t - lineH;
  for (const line of data.lines) {
    if (ty > bottom) break;
    if (line) ctx.fillText(line, left, ty);
    ty += lineH;
  }
  ctx.restore();
  return data;
}

export default { screenData, drawScreen, screenRect, CONTROLS, SCREEN_KINDS };
