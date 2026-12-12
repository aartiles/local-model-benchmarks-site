// Motor harmonics, filtered tyre noise and short cues share one gesture-unlocked context.
export class Sound {
  unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!this.ctx) {
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.connect(ctx.destination);
      this.motor = ctx.createGain();
      this.motor.gain.value = 0;
      const low = ctx.createBiquadFilter();
      low.frequency.value = 690;
      low.Q.value = 0.8;
      this.motor.connect(low).connect(this.master);
      this.osc = [1, 1.012, 2, 3.01].map((multiple, i) => {
        const o = ctx.createOscillator(),
          g = ctx.createGain();
        o.type = i < 2 ? 'sawtooth' : 'triangle';
        g.gain.value = [0.52, 0.38, 0.32, 0.2][i];
        o.connect(g).connect(this.motor);
        o.start();
        return { o, multiple };
      });
      this.buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = this.buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.wind = this.noise(820, 0, true);
      this.rubber = this.noise(2600, 0, true);
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  noise(hz, level, loop = false) {
    const c = this.ctx,
      src = c.createBufferSource(),
      gain = c.createGain(),
      filter = c.createBiquadFilter();
    src.buffer = this.buffer;
    src.loop = loop;
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    gain.gain.value = level;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    if (!loop) {
      gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.42);
      src.stop(c.currentTime + 0.44);
    }
    return gain;
  }
  update(r, active, muted, gas) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime,
      v = r.speed;
    const gear = v < 13 ? 0 : v < 23 ? 1 : v < 32 ? 2 : 3;
    const hz = 39 + v * [8.5, 5.25, 4, 3.43][gear] + gas * 11;
    for (const { o, multiple } of this.osc) o.frequency.setTargetAtTime(hz * multiple, t, 0.071);
    this.master.gain.setTargetAtTime(muted ? 0 : 0.62, t, 0.02);
    this.motor.gain.setTargetAtTime(active ? 0.067 + gas * 0.087 + v * 0.001 : 0, t, 0.057);
    this.wind.gain.setTargetAtTime(active ? v * 0.0029 : 0, t, 0.1);
    this.rubber.gain.setTargetAtTime(active && v > 9 && (r.braking || Math.abs(r.x) > 4.12) ? 0.14 : 0, t, 0.04);
  }
  cue(name) {
    if (!this.ctx) return;
    const bump = name === 'barrier' || name === 'edge';
    if (bump) {
      this.noise(162, 0.98);
      this.noise(1700, 0.29);
    }
    const notes = {
      clock: [740, 1109],
      gate: [523, 659, 784],
      finish: [523, 659, 784, 1047, 1319],
      timeout: [330, 277, 220],
      start: [392, 587],
      tick: [980],
    };
    (notes[name] || (bump ? [134] : [510])).forEach((hz, i) => {
      const c = this.ctx,
        o = c.createOscillator(),
        g = c.createGain(),
        t = c.currentTime + i * 0.088;
      o.type = bump ? 'triangle' : 'sine';
      o.frequency.value = hz;
      if (bump) o.frequency.exponentialRampToValueAtTime(31, t + 0.23);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(bump ? 0.69 : 0.175, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (name === 'tick' ? 0.086 : 0.37));
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.4);
    });
  }
}
