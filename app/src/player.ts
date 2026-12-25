/**
 * Plays the rendered buffer through Web Audio. The AudioContext is created on the first play (browsers
 * require a user gesture). With ?mute=1 in the address the output gain is zero: everything runs, nothing
 * is heard (used for automated screenshots and tests).
 */
export class Player {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private duration = 0;
  private looping = false;
  private muted: boolean;
  private onStop: () => void;

  constructor(muted: boolean, onStop: () => void) {
    this.muted = muted;
    this.onStop = onStop;
  }

  get playing(): boolean {
    return this.source !== null;
  }

  async play(samples: Float64Array, sampleRate: number, loop: boolean): Promise<void> {
    this.stop();
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.out = this.ctx.createGain();
      this.out.gain.value = this.muted ? 0 : 1;
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") await this.ctx.resume();
    const buffer = this.ctx.createBuffer(1, Math.max(1, samples.length), sampleRate);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) ch[i] = samples[i]!;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = loop;
    src.connect(this.out!);
    src.onended = () => {
      if (this.source === src) {
        this.source = null;
        this.onStop();
      }
    };
    this.source = src;
    this.startedAt = this.ctx.currentTime;
    this.duration = buffer.duration;
    this.looping = loop;
    src.start();
  }

  stop(): void {
    const src = this.source;
    if (!src) return;
    this.source = null;
    try {
      src.stop();
    } catch {
      // already stopped
    }
    src.disconnect();
    this.onStop();
  }

  /** Seconds into the buffer, or null when stopped. */
  position(): number | null {
    if (!this.source || !this.ctx) return null;
    const t = this.ctx.currentTime - this.startedAt;
    if (this.looping && this.duration > 0) return t % this.duration;
    return Math.min(t, this.duration);
  }
}
