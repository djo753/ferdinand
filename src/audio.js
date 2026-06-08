// =============================================================================
// Tiny WebAudio SFX synth — no audio files needed. All sounds are generated
// from oscillators + gain envelopes. The context is created lazily on the first
// user gesture (browsers block autoplay otherwise).
// =============================================================================

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
  }

  // Called from the first pointer interaction.
  resume() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.6;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.6;
  }

  // Generic enveloped tone.
  _tone(freq, t0, dur, { type = 'sine', gain = 0.3, glideTo = null } = {}) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  _now() { return this.ctx ? this.ctx.currentTime : 0; }

  // ---- Named SFX --------------------------------------------------------

  perfect() {                      // bright, satisfying two-note ding
    if (!this.ctx || this.muted) return;
    const t = this._now();
    this._tone(880, t, 0.12, { type: 'triangle', gain: 0.32 });
    this._tone(1320, t + 0.06, 0.18, { type: 'triangle', gain: 0.28 });
  }

  collect() {                      // soft pluck per flower
    if (!this.ctx || this.muted) return;
    const t = this._now();
    this._tone(620, t, 0.09, { type: 'sine', gain: 0.18, glideTo: 760 });
  }

  match() {                        // rising 3-note arpeggio on a colour match
    if (!this.ctx || this.muted) return;
    const t = this._now();
    [523, 659, 784].forEach((f, i) =>
      this._tone(f, t + i * 0.07, 0.16, { type: 'triangle', gain: 0.26 }));
  }

  boost() {                        // whoosh that sweeps upward
    if (!this.ctx || this.muted) return;
    const t = this._now();
    this._tone(180, t, 0.45, { type: 'sawtooth', gain: 0.22, glideTo: 900 });
  }

  crash() {                        // dull thud
    if (!this.ctx || this.muted) return;
    const t = this._now();
    this._tone(140, t, 0.3, { type: 'square', gain: 0.3, glideTo: 60 });
  }

  fall() {                         // descending "whoops"
    if (!this.ctx || this.muted) return;
    const t = this._now();
    this._tone(500, t, 0.5, { type: 'sine', gain: 0.28, glideTo: 110 });
  }

  unlock() {                       // shiny chime for a new inventory slot
    if (!this.ctx || this.muted) return;
    const t = this._now();
    [784, 988, 1318].forEach((f, i) =>
      this._tone(f, t + i * 0.08, 0.22, { type: 'triangle', gain: 0.24 }));
  }
}

export const Audio = new AudioEngine();
