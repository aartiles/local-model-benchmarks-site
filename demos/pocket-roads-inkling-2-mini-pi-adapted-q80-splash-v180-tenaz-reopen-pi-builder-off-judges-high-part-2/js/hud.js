// HUD rendering: speed, elapsed time, distance and checkpoint progress.
export function formatTime(totalSeconds) {
  const s = Math.max(0, totalSeconds);
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

export function initHud({ speedEl, timeEl, distanceEl, checkpointEl }) {
  return {
    update({ speed, elapsed, distance, passed, total }) {
      if (speedEl) speedEl.textContent = Math.round(speed * 3.6) + ' km/h';
      if (timeEl) timeEl.textContent = formatTime(elapsed);
      if (distanceEl) distanceEl.textContent = Math.round(distance) + ' m';
      if (checkpointEl) checkpointEl.textContent = `${passed}/${total}`;
    },
    reset(total) {
      if (speedEl) speedEl.textContent = '0 km/h';
      if (timeEl) timeEl.textContent = formatTime(0);
      if (distanceEl) distanceEl.textContent = '0 m';
      if (checkpointEl) checkpointEl.textContent = `0/${total}`;
    },
  };
}
