/**
 * src/util/rng.js — the seeded PRNG that drives the town, orders and traffic.
 *
 * R69: the same seed always gives the same game. Integer maths only (Math.imul
 * and shifts), so a sequence is identical in every process and on every
 * platform — no unseeded randomness anywhere in the project (D5).
 *
 * fork(salt) is a pure child: its stream depends only on (seed, salt), never on
 * how many numbers the parent has drawn or in what order the salts were taken.
 * That is what makes a drift or traffic replay reproducible (R38).
 */

/** 32-bit finalizer (lowbias32 style) — mixes a seed so nearby seeds differ. */
function mix32(value) {
  let x = value >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** FNV-1a over the salt string, then folded into the seed. Deterministic. */
export function hashSeed(seed, salt = '') {
  const base = toSeed(seed);
  let h = 0x811c9dc5;
  const text = String(salt);
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return mix32((base ^ Math.imul(h, 0x2545f491)) >>> 0);
}

function toSeed(seed) {
  const n = Number(seed);
  if (!Number.isFinite(n)) throw new TypeError(`rng seed must be a finite number, got ${seed}`);
  return mix32(Math.trunc(n) >>> 0);
}

/** One mulberry32 step on shared state. */
function nextU32(stateRef) {
  stateRef.s = (stateRef.s + 0x6d2b79f5) >>> 0;
  let t = stateRef.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/**
 * makeRng(seed) → { float, int, range, pick, fork, seed, uint32 }
 *
 * float()      [0,1)
 * int(n)       integer in [0,n), n a positive integer
 * range(a,b)   a + (b-a)*float()
 * pick(arr)    arr[int(arr.length)]
 * fork(salt)   an independent stream from (seed, salt); the parent is untouched
 */
export function makeRng(seed) {
  const base = toSeed(seed);
  const state = { s: base };

  const rng = {
    /**
     * The *mixed* base this stream draws from (mix32 of the seed). It is not the
     * seed you passed in: makeRng(rng.seed) is a different stream, because the
     * seed is mixed again on the way in. Replay paths (restart, R54/R69) must
     * re-seed from `inputSeed`, the value originally passed.
     */
    get seed() {
      return base;
    },
    /** the seed as the caller gave it — the thing to store and re-seed from. */
    get inputSeed() {
      return seed;
    },
    uint32() {
      return nextU32(state);
    },
    float() {
      return nextU32(state) / 4294967296;
    },
    int(n) {
      if (!Number.isInteger(n) || n <= 0) {
        throw new RangeError(`int(n) needs a positive integer, got ${n}`);
      }
      return nextU32(state) % n;
    },
    range(a, b) {
      const lo = Number(a);
      const hi = Number(b);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
        throw new RangeError(`range(a,b) needs finite numbers, got ${a}, ${b}`);
      }
      return lo + (hi - lo) * rng.float();
    },
    pick(arr) {
      if (!Array.isArray(arr) || arr.length === 0) {
        throw new RangeError('pick(arr) needs a non-empty array');
      }
      return arr[rng.int(arr.length)];
    },
    fork(salt = '') {
      return makeRng(hashSeed(base, salt));
    },
  };

  return rng;
}

export default makeRng;
