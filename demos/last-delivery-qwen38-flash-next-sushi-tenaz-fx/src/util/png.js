/**
 * src/util/png.js — a byte-deterministic RGBA→PNG encoder (D6).
 *
 * Every evidence writer (sheets R20, screenshots R86) goes through here, so a
 * re-run of a build produces identical bytes and `verify` leaves the tree
 * clean. That means: no tIME/tEXt chunks, filter type 0 (None) on every row,
 * and one fixed zlib level.
 */
import zlib from 'node:zlib';

const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ZLIB_LEVEL = 6; // fixed: the same input must give the same compressed bytes

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * encodePNG(width, height, rgba) → Uint8Array
 *
 * `rgba` is width*height*4 bytes, row-major, straight out of getImageData().
 * Throws on a size mismatch rather than writing a truncated file.
 */
export function encodePNG(width, height, rgba) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`encodePNG needs a positive integer size, got ${width}x${height}`);
  }
  const expected = width * height * 4;
  if (!rgba || rgba.length !== expected) {
    throw new RangeError(`encodePNG expected ${expected} bytes for ${width}x${height}, got ${rgba?.length}`);
  }

  // Filter byte 0 before every row, so the stream is a plain function of pixels.
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const from = y * (stride + 1);
    raw[from] = 0;
    raw.set(rgba.subarray(y * stride, y * stride + stride), from + 1);
  }

  const ihdr = new Uint8Array(13);
  const head = new DataView(ihdr.buffer);
  head.setUint32(0, width);
  head.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // truecolour + alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter method 0
  ihdr[12] = 0; // no interlace

  const body = zlib.deflateSync(raw, { level: ZLIB_LEVEL });

  const parts = [SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', body), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export default encodePNG;
