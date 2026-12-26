/**
 * Procedural winter soundscape synthesized purely with Web Audio API.
 * Includes wind, snow rolling, footsteps, snowball impacts, digging crunch,
 * ice shattering, structure building, and chimes.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private rollGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private rollLevel = -1;
  private ambientGain: GainNode | null = null;
  private ambientTarget = 0.5;
  enabled = true;
  private started = false;

  unlock(): void {
    if (this.started) {
      if (this.ctx?.state === "suspended") void this.ctx.resume();
      return;
    }
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.enabled ? 0.85 : 0;
      master.connect(ctx.destination);
      this.master = master;

      const len = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;

      // Ambient alpine wind
      const amb = ctx.createBufferSource();
      amb.buffer = buf;
      amb.loop = true;
      const ambFilter = ctx.createBiquadFilter();
      ambFilter.type = "lowpass";
      ambFilter.frequency.value = 340;
      ambFilter.Q.value = 0.7;
      const ambGain = ctx.createGain();
      ambGain.gain.value = 0;
      amb.connect(ambFilter).connect(ambGain).connect(master);
      amb.start();
      this.ambientGain = ambGain;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.08;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.012;
      lfo.connect(lfoGain).connect(ambGain.gain);
      lfo.start();

      // Rolling / digging continuous snow bed
      const roll = ctx.createBufferSource();
      roll.buffer = buf;
      roll.loop = true;
      const rf = ctx.createBiquadFilter();
      rf.type = "bandpass";
      rf.frequency.value = 700;
      rf.Q.value = 0.75;
      const rg = ctx.createGain();
      rg.gain.value = 0;
      roll.connect(rf).connect(rg).connect(master);
      roll.start();
      this.rollGain = rg;
      this.rollFilter = rf;
      this.started = true;
      this.setEnabled(this.enabled);
      this.ambient(this.ambientTarget);
    } catch {
      /* audio is optional */
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!this.ctx || !this.master) return;
    this.master.gain.setTargetAtTime(on ? 0.85 : 0, this.ctx.currentTime, 0.06);
  }

  ambient(level: number): void {
    this.ambientTarget = level;
    if (!this.ctx || !this.ambientGain) return;
    this.ambientGain.gain.setTargetAtTime(level * 0.045, this.ctx.currentTime, 0.6);
  }

  roll(intensity: number): void {
    if (!this.ctx || !this.rollGain || !this.rollFilter) return;
    if (Math.abs(intensity - this.rollLevel) < 0.02) return;
    this.rollLevel = intensity;
    this.rollGain.gain.setTargetAtTime(intensity * 0.07, this.ctx.currentTime, 0.08);
    this.rollFilter.frequency.setTargetAtTime(340 + intensity * 780, this.ctx.currentTime, 0.08);
  }

  private burst(
    dur: number,
    gain: number,
    type: BiquadFilterType,
    f0: number,
    f1: number,
    q = 0.8,
    delay = 0
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.noise || !this.master || !this.enabled) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(f0, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + Math.min(0.02, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.2);
    src.stop(t + dur + 0.05);
  }

  private tone(
    freq: number,
    gain: number,
    dur: number,
    type: OscillatorType = "sine",
    delay = 0
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.enabled) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  whoosh(power: number): void {
    this.burst(0.16 + power * 0.1, 0.05 + power * 0.06, "bandpass", 420, 1600 + power * 700, 0.7);
  }

  thud(power: number): void {
    this.burst(0.17, 0.1 + power * 0.14, "lowpass", 480, 95, 0.9);
    this.tone(58 + power * 18, 0.06 + power * 0.08, 0.22, "sine");
  }

  crunch(power: number): void {
    this.burst(0.22, 0.08 + power * 0.13, "bandpass", 2200, 480, 0.65);
    this.burst(0.32, 0.05 + power * 0.06, "lowpass", 650, 160, 0.7, 0.02);
  }

  dig(power = 0.5): void {
    this.burst(0.11, 0.035 + power * 0.045, "bandpass", 1500, 420, 0.85);
    this.tone(92, 0.025 * power, 0.09, "triangle");
  }

  build(): void {
    this.burst(0.18, 0.08, "lowpass", 640, 140, 0.8);
    this.tone(330, 0.04, 0.26, "sine");
    this.tone(495, 0.035, 0.34, "sine", 0.06);
  }

  iceCrack(): void {
    this.burst(0.16, 0.08, "highpass", 2600, 1200, 1.1);
    this.tone(1480, 0.025, 0.14, "triangle");
    this.tone(990, 0.02, 0.18, "sine", 0.04);
  }

  step(power = 0.4): void {
    const run = power > 0.56;
    const pitch = 0.87 + Math.random() * 0.26;
    const level = run ? 0.22 : 0.082;
    // Heel compresses the snow, then the toe scrapes the crystalline surface.
    this.burst(run ? 0.13 : 0.2, level, "lowpass", 920 * pitch, 130, 0.82);
    this.burst(0.085, level * 0.58, "bandpass", 3400 * pitch, 740, 0.9, 0.014);
    this.burst(run ? 0.105 : 0.16, level * 0.33, "highpass", 3100, 1600, 0.7, run ? 0.052 : 0.1);
  }

  faceHit(): void {
    this.burst(0.085, 0.36, "bandpass", 4100, 550, 0.72);
    this.burst(0.32, 0.5, "lowpass", 1150, 85, 1.1);
    this.tone(72, 0.18, 0.23, "sine");
    this.burst(0.42, 0.09, "bandpass", 2400, 340, 0.8, 0.065);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }

  jump(): void {
    this.burst(0.12, 0.04, "bandpass", 500, 1700, 0.8);
  }

  chime(): void {
    this.tone(523.25, 0.045, 0.5, "sine");
    this.tone(783.99, 0.04, 0.6, "sine", 0.09);
    this.tone(1046.5, 0.028, 0.7, "sine", 0.18);
  }

  pop(): void {
    this.burst(0.08, 0.04, "bandpass", 920, 280, 1.1);
  }

  net(): void {
    this.tone(880, 0.035, 0.18, "sine");
    this.tone(1318.5, 0.03, 0.24, "sine", 0.08);
  }

  quiet(): void {
    this.roll(0);
  }
}
