// WebAudio renderer for the data in sounds.ts. The AudioContext is created lazily, on the first user gesture
// (browser autoplay policy), and every sound is a few oscillators with a snappy envelope — no samples, no assets.
import { SOUNDS, type Note, type SoundName } from './sounds';

export interface SoundOutput {
  /** Play a sound `delay` seconds from now at master `level` (0..1). Must never throw. */
  play(name: SoundName, delay: number, level: number): void;
}

const MASTER = 0.5; // headroom: several square waves add up

export class SynthEngine implements SoundOutput {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  /** Create / resume the context. Call from a user-gesture handler. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    } catch {
      /* audio unavailable: stay silent */
    }
  }

  get unlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  play(name: SoundName, delay: number, level: number): void {
    const ctx = this.ctx;
    if (!ctx || level <= 0) return;
    try {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const t0 = ctx.currentTime + Math.max(0, delay) + 0.01;
      for (const note of SOUNDS[name]) this.note(ctx, note, t0, level);
    } catch {
      /* ignore */
    }
  }

  private note(ctx: AudioContext, note: Note, t0: number, level: number) {
    const start = t0 + note.at;
    const end = start + note.len;
    const gain = ctx.createGain();
    const peak = Math.max(0.0002, note.gain * level * MASTER);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.006, note.len / 3));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    gain.connect(ctx.destination);
    if (note.wave === 'noise') {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer(ctx);
      src.connect(gain);
      src.start(start);
      src.stop(end + 0.02);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = note.wave;
    const [from, to] = Array.isArray(note.hz) ? note.hz : [note.hz, note.hz];
    osc.frequency.setValueAtTime(from, start);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), end);
    osc.connect(gain);
    osc.start(start);
    osc.stop(end + 0.02);
  }

  private noiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noise) return this.noise;
    const len = Math.floor(ctx.sampleRate * 0.2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0; // deterministic LCG
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    this.noise = buf;
    return buf;
  }
}
