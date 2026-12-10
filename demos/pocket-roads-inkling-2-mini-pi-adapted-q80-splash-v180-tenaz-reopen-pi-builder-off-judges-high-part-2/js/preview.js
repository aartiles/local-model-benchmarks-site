// js/preview.js — stage preview: midnight-pass.webp artwork behind the ready screen.
const PREVIEW_ASSET = 'assets/midnight-pass.webp';

export function initPreview() {
  const bg = document.getElementById('preview-bg');
  const ready = document.getElementById('ready-overlay');
  if (!bg || !ready) return;
  bg.style.backgroundImage = `url('${PREVIEW_ASSET}')`;
  bg.style.backgroundSize = 'cover';
  bg.style.backgroundPosition = 'center';
  bg.dataset.preview = PREVIEW_ASSET;
}
