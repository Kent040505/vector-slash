// src/core/audio.ts

const MUTE_STORAGE_KEY = 'vector_slash_muted_v1';

export class SynthAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bulletTimeFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, this.muted ? '1' : '0');
    } catch {
      // Ignore storage quota / private mode restrictions
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : 0.34,
        this.ctx.currentTime,
        0.02
      );
    }
   return this.muted;
  }

  public setPaused(paused: boolean): void {
    if (!this.ctx) return;
    if (paused) {
      if (this.ctx.state === 'running') {
        void this.ctx.suspend();
      }
    } else if (!this.muted && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public playUiClick(): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.045);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 18000;
      filter.Q.value = 1.1;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.34;

      filter.connect(master);
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.bulletTimeFilter = filter;
      this.masterGain = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setTimeScale(scale: number): void {
    if (!this.ctx || !this.bulletTimeFilter) return;
    const targetFreq = scale < 0.5 ? 650 : 18000;
    this.bulletTimeFilter.frequency.setTargetAtTime(
      targetFreq,
      this.ctx.currentTime,
      0.035
    );
  }

  public playAimEnter(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);

    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(gain);
    gain.connect(this.bulletTimeFilter!);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  public playDash(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // 1. Filtered noise whoosh
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(1400, now);
      bandpass.frequency.exponentialRampToValueAtTime(320, now + 0.16);
      bandpass.Q.value = 1.6;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.28, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

      noise.connect(bandpass);
      bandpass.connect(nGain);
      nGain.connect(this.bulletTimeFilter!);
      noise.start(now);
      noise.stop(now + 0.18);
    }

    // 2. Crisp blade transient
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.11);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(gain);
    gain.connect(this.bulletTimeFilter!);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playWallBounce(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(1240, now + 0.065);

    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    osc.connect(gain);
    gain.connect(this.bulletTimeFilter!);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playShieldBreak(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Crystalline shatter noise burst
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 1800;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.32, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      noise.connect(highpass);
      highpass.connect(nGain);
      nGain.connect(this.bulletTimeFilter!);
      noise.start(now);
      noise.stop(now + 0.2);
    }

    // Dual sawtooth crack
    for (const detune of [-18, 22]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.detune.value = detune;
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.16);

      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

      osc.connect(gain);
      gain.connect(this.bulletTimeFilter!);
      osc.start(now);
      osc.stop(now + 0.18);
    }
  }

  public playKill(combo: number, dashKills: number): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Pentatonic pitch escalation capped cleanly at +24 semitones
    const semitoneOffset = Math.min(24, Math.max(0, combo - 1) * 0.65);
    const rootFreq = 330 * Math.pow(2, semitoneOffset / 12);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(rootFreq, now);
    osc.frequency.exponentialRampToValueAtTime(rootFreq * 1.5, now + 0.09);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(this.bulletTimeFilter!);
    osc.start(now);
    osc.stop(now + 0.15);

    // Extra sub punch on multi-kills
    if (dashKills >= 2) {
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(135, now);
      sub.frequency.exponentialRampToValueAtTime(48, now + 0.16);

      subGain.gain.setValueAtTime(0.32, now);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

      sub.connect(subGain);
      subGain.connect(this.bulletTimeFilter!);
      sub.start(now);
      sub.stop(now + 0.18);
    }
  }

  public playEmpShockwave(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.22);

    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);

    osc.connect(gain);
    gain.connect(this.bulletTimeFilter!);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playArmorBreak(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.28);

    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.29);

    osc.connect(gain);
    gain.connect(this.bulletTimeFilter!);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playDraftPick(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];

    notes.forEach((freq, i) => {
      const start = now + i * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.15, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);

      osc.connect(gain);
      gain.connect(this.bulletTimeFilter!);
      osc.start(start);
      osc.stop(start + 0.17);
    });
  }

  public playGameOver(): void {
    if (!this.ensureReady()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(290, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.55);

    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

    osc.connect(gain);
    gain.connect(this.bulletTimeFilter!);
    osc.start(now);
    osc.stop(now + 0.6);
  }

  private ensureReady(): boolean {
    if (this.muted) return false;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.bulletTimeFilter) return false;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return true;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}