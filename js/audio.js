export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.volume = 0.7;
    this.engineOsc = null;
    this.engineGain = null;
    this.screechGain = null;
    this.sirenOsc = null;
    this.sirenGain = null;
    this.sirenPhase = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? this.volume * 0.4 : 0;
    this.master.connect(this.ctx.destination);

    // Engine synth
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = "sawtooth";
    const engineFilter = this.ctx.createBiquadFilter();
    engineFilter.type = "lowpass";
    engineFilter.frequency.value = 320;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(engineFilter);
    engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();

    // Tire screech (filtered white noise)
    const bufferSize = this.ctx.sampleRate * 1.5;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const screechFilter = this.ctx.createBiquadFilter();
    screechFilter.type = "bandpass";
    screechFilter.frequency.value = 1650;
    screechFilter.Q.value = 4.5;
    this.screechGain = this.ctx.createGain();
    this.screechGain.gain.value = 0;
    noise.connect(screechFilter);
    screechFilter.connect(this.screechGain);
    this.screechGain.connect(this.master);
    noise.start();

    // Police siren
    this.sirenOsc = this.ctx.createOscillator();
    this.sirenOsc.type = "triangle";
    this.sirenGain = this.ctx.createGain();
    this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain);
    this.sirenGain.connect(this.master);
    this.sirenOsc.start();
  }

  setSettings(enabled, volume) {
    this.enabled = enabled;
    this.volume = volume;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(enabled ? volume * 0.4 : 0, this.ctx.currentTime, 0.05);
    }
  }

  update(dt, { speedNorm, driftIntensity, nitroActive, sirenLevel, active }) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    if (!active || !this.enabled) {
      this.engineGain.gain.setTargetAtTime(0, t, 0.06);
      this.screechGain.gain.setTargetAtTime(0, t, 0.06);
      this.sirenGain.gain.setTargetAtTime(0, t, 0.06);
      return;
    }

    const baseFreq = 58 + speedNorm * 145 + (nitroActive ? 35 : 0);
    this.engineOsc.frequency.setTargetAtTime(baseFreq, t, 0.04);
    this.engineGain.gain.setTargetAtTime(0.14 + speedNorm * 0.16 + (nitroActive ? 0.08 : 0), t, 0.05);

    this.screechGain.gain.setTargetAtTime(Math.min(0.32, driftIntensity * 0.28), t, 0.04);

    if (sirenLevel > 0.02) {
      this.sirenPhase += dt * 4.2;
      const wail = 660 + Math.sin(this.sirenPhase) * 240;
      this.sirenOsc.frequency.setTargetAtTime(wail, t, 0.03);
      this.sirenGain.gain.setTargetAtTime(Math.min(0.16, sirenLevel * 0.16), t, 0.08);
    } else {
      this.sirenGain.gain.setTargetAtTime(0, t, 0.1);
    }
  }

  playCrash(strength = 0.6) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(32, t + 0.16);
    g.gain.setValueAtTime(Math.min(0.35, strength * 0.3), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.2);
  }
}
