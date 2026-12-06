// src/assets.js — runtime asset loading through relative URLs (R4, R25).
//
// Every URL is built with `new URL('../assets/<name>', import.meta.url)`, so the
// page works from any nested path (e.g. /games/pocket-roads/) with no absolute
// "/assets/..." paths and no CDN (R25). One shared THREE.TextureLoader is used
// for every texture.
import * as THREE from "../vendor/three.module.min.js";

/** Absolute URL for a file in assets/, relative to this module. */
export function assetUrl(name) {
  return new URL(`../assets/${name}`, import.meta.url).href;
}

/** URLs for assets used as plain DOM <img> sources (no THREE needed). */
export const ASSET_URLS = {
  preview: assetUrl("midnight-pass.webp"),
  mark: assetUrl("mark.svg"),
  coupe: assetUrl("coupe.glb"),
};

const TEXTURE_NAMES = {
  sky: "alpine-sky.webp",
  road: "road-grain.webp",
  spruce: ["spruce-0.webp", "spruce-1.webp", "spruce-2.webp"],
};

let loader = null;
function textureLoader() {
  if (!loader) loader = new THREE.TextureLoader();
  return loader;
}

/**
 * Load one texture; resolves with the THREE.Texture.
 * Records the source URL on `texture.userData.url` so checks (and later cards)
 * can tell which file a material's map came from.
 */
export function loadTexture(url, { srgb = true, repeat = null } = {}) {
  return new Promise((resolve, reject) => {
    const texture = textureLoader().load(
      url,
      (tex) => resolve(tex),
      undefined,
      () => reject(new Error(`could not load texture: ${url}`))
    );
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
    texture.userData.url = url;
    if (repeat) {
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(repeat[0], repeat[1]);
    }
  });
}

let pending = null;

/**
 * Load the textures the stage needs. Cached: every caller gets the same
 * resolved object, and each file is requested from the server only once.
 * @returns {Promise<{textures:{sky:THREE.Texture, road:THREE.Texture,
 *                            spruce:THREE.Texture[]},
 *                   urls:{preview:string, mark:string, coupe:string}}>}
 */
export function loadAssets() {
  if (!pending) {
    pending = Promise.all([
      loadTexture(assetUrl(TEXTURE_NAMES.sky)),
      loadTexture(assetUrl(TEXTURE_NAMES.road)),
      ...TEXTURE_NAMES.spruce.map((n) => loadTexture(assetUrl(n))),
    ]).then(([sky, road, ...spruce]) => ({
      textures: { sky, road, spruce },
      urls: { ...ASSET_URLS },
    }));
  }
  return pending;
}
