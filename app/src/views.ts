/**
 * Oscilloscope-style displays: the waveform with a playhead, the averaged spectrum and the spectrogram.
 * A cream graticule on a near-black screen; the signal is the only yellow on the page.
 */
import { waveformColumns, type Spectrogram } from "../../src/core/index.ts";

const SIGNAL = "#f0c12c";
const GRID = "rgba(232, 222, 194, 0.13)";
const GRID_MAJOR = "rgba(232, 222, 194, 0.3)";
const LABEL = "rgba(232, 222, 194, 0.62)";
const SCREEN = "#0c0d0b";
const FONT = '500 11px "Barlow Semi Condensed", "Arial Narrow", sans-serif';

/** A canvas that tracks its CSS size and the device pixel ratio. */
class Surface {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  width = 0;
  height = 0;

  constructor(parent: HTMLElement, label: string) {
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", label);
    parent.append(this.canvas);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas is not available");
    this.ctx = ctx;
  }

  /** Resize the backing store if needed; returns true when the size changed. */
  fit(): boolean {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    const changed = w !== this.canvas.width || h !== this.canvas.height;
    if (changed) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.width = rect.width;
    this.height = rect.height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return changed;
  }
}

function niceTimeStep(seconds: number): number {
  const target = seconds / 8;
  const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10];
  return steps.find((s) => s >= target) ?? 10;
}

/** A tick label: milliseconds for short steps, otherwise seconds with as many decimals as the step needs. */
function formatTime(t: number, step: number): string {
  if (step < 0.1) return `${Math.round(t * 1000)} ms`;
  return `${t.toFixed(step >= 1 ? 0 : step === 0.25 ? 2 : 1)} s`;
}

/** The total length at the right end of the time axis, in the same unit as the ticks. */
function formatLength(seconds: number, step: number): string {
  return step < 0.1 ? `${Math.round(seconds * 1000)} ms` : `${seconds.toFixed(2)} s`;
}

export interface WaveData {
  samples: Float64Array;
  sampleRate: number;
  loop: { start: number; end: number } | null;
}

export class Scope {
  private base: Surface;
  private overlay: Surface;
  private data: WaveData | null = null;
  private head: number | null = null;

  constructor(parent: HTMLElement) {
    this.base = new Surface(parent, "Waveform of the rendered sound");
    this.overlay = new Surface(parent, "");
    this.overlay.canvas.removeAttribute("role");
    this.overlay.canvas.setAttribute("aria-hidden", "true");
  }

  show(data: WaveData): void {
    this.data = data;
    this.draw();
  }

  /** Playhead position in seconds, or null to hide it. */
  playhead(seconds: number | null): void {
    this.head = seconds;
    this.drawOverlay();
  }

  draw(): void {
    const s = this.base;
    s.fit();
    this.overlay.fit();
    const { ctx, width: w, height: h } = s;
    ctx.fillStyle = SCREEN;
    ctx.fillRect(0, 0, w, h);
    const padB = 18;
    const plotH = h - padB;
    // Graticule: 10 x 8 divisions, the centre lines carry minor ticks.
    ctx.lineWidth = 1;
    for (let i = 0; i <= 10; i++) {
      const x = Math.round((w * i) / 10) + 0.5;
      ctx.strokeStyle = i === 0 || i === 10 ? GRID_MAJOR : GRID;
      line(ctx, x, 0, x, plotH);
    }
    for (let j = 0; j <= 8; j++) {
      const y = Math.round((plotH * j) / 8) + 0.5;
      ctx.strokeStyle = j === 4 || j === 0 || j === 8 ? GRID_MAJOR : GRID;
      line(ctx, 0, y, w, y);
    }
    ctx.strokeStyle = GRID_MAJOR;
    const mid = Math.round(plotH / 2) + 0.5;
    for (let i = 0; i <= 50; i++) {
      const x = Math.round((w * i) / 50) + 0.5;
      line(ctx, x, mid - 3, x, mid + 3);
    }
    const cx = Math.round(w / 2) + 0.5;
    for (let j = 0; j <= 40; j++) {
      const y = Math.round((plotH * j) / 40) + 0.5;
      line(ctx, cx - 3, y, cx + 3, y);
    }
    const d = this.data;
    if (!d || d.samples.length === 0) return;
    const seconds = d.samples.length / d.sampleRate;
    // Time labels.
    ctx.font = FONT;
    ctx.fillStyle = LABEL;
    ctx.textBaseline = "alphabetic";
    const step = niceTimeStep(seconds);
    // The total length is labelled at the right edge; tick labels stop before they would touch it.
    const endLabel = formatLength(seconds, step);
    const endLeft = w - 3 - ctx.measureText(endLabel).width;
    for (let t = 0; t <= seconds + 1e-9; t += step) {
      const x = (t / seconds) * w;
      const label = formatTime(t, step);
      if (Math.round(x) + 3 + ctx.measureText(label).width > endLeft - 12) break;
      ctx.strokeStyle = GRID_MAJOR;
      line(ctx, Math.round(x) + 0.5, plotH, Math.round(x) + 0.5, plotH + 4);
      ctx.fillText(label, Math.round(x) + 3, h - 4);
    }
    ctx.textAlign = "right";
    ctx.fillText(endLabel, w - 3, h - 4);
    ctx.textAlign = "left";
    // Loop markers.
    if (d.loop) {
      ctx.fillStyle = LABEL;
      ctx.fillText("LOOP", 6, 14);
      ctx.strokeStyle = GRID_MAJOR;
      line(ctx, 1.5, 0, 1.5, plotH);
      line(ctx, w - 1.5, 0, w - 1.5, plotH);
    }
    // The trace: min and max of each pixel column, joined.
    const cols = Math.max(1, Math.floor(w));
    const mm = waveformColumns(d.samples, cols);
    const amp = (plotH / 2) * 0.96;
    ctx.strokeStyle = SIGNAL;
    ctx.lineWidth = 1.2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < cols; i++) {
      const lo = mm[i * 2]!;
      const hi = mm[i * 2 + 1]!;
      const x = i + 0.5;
      const y1 = mid - hi * amp;
      const y2 = mid - lo * amp;
      if (i === 0) ctx.moveTo(x, y1);
      else ctx.lineTo(x, y1);
      ctx.lineTo(x, Math.max(y2, y1 + 0.6));
    }
    ctx.stroke();
    this.drawOverlay();
  }

  private drawOverlay(): void {
    const o = this.overlay;
    const { ctx } = o;
    ctx.clearRect(0, 0, o.width, o.height);
    const d = this.data;
    if (this.head === null || !d) return;
    const seconds = d.samples.length / d.sampleRate;
    const x = Math.round((this.head / seconds) * o.width) + 0.5;
    ctx.strokeStyle = "rgba(232, 222, 194, 0.85)";
    ctx.lineWidth = 1;
    line(ctx, x, 0, x, o.height - 18);
  }
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

const F_MIN = 20;
const DB_MIN = -96;
const FREQ_LINES = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const FREQ_MINOR = [30, 40, 60, 70, 80, 90, 300, 400, 600, 700, 800, 900, 3000, 4000, 6000, 7000, 8000, 9000];

function freqLabel(f: number): string {
  return f >= 1000 ? `${f / 1000}k` : String(f);
}

export class SpectrumView {
  private s: Surface;
  private spec: Float64Array | null = null;
  private gram: Spectrogram | null = null;
  private sampleRate = 48000;
  private seconds = 0;
  mode: "spectrum" | "spectrogram" = "spectrum";

  constructor(parent: HTMLElement) {
    this.s = new Surface(parent, "Spectrum of the rendered sound");
  }

  show(spec: Float64Array, gram: Spectrogram, sampleRate: number, seconds: number): void {
    this.spec = spec;
    this.gram = gram;
    this.sampleRate = sampleRate;
    this.seconds = seconds;
    this.draw();
  }

  setMode(mode: "spectrum" | "spectrogram"): void {
    this.mode = mode;
    this.s.canvas.setAttribute("aria-label", mode === "spectrum" ? "Spectrum of the rendered sound" : "Spectrogram of the rendered sound");
    this.draw();
  }

  draw(): void {
    const s = this.s;
    s.fit();
    const { ctx, width: w, height: h } = s;
    ctx.fillStyle = SCREEN;
    ctx.fillRect(0, 0, w, h);
    const padL = 34;
    const padB = 18;
    const plotW = w - padL - 14;
    const plotH = h - padB - 6;
    const top = 6;
    const nyq = this.sampleRate / 2;
    const fMax = Math.min(20000, nyq);
    const xOf = (f: number): number => padL + (Math.log(f / F_MIN) / Math.log(fMax / F_MIN)) * plotW;
    const yOfDb = (db: number): number => top + (Math.max(DB_MIN, Math.min(0, db)) / DB_MIN) * plotH;

    if (this.mode === "spectrogram" && this.gram) this.drawGram(padL, top, plotW, plotH, fMax);

    ctx.lineWidth = 1;
    ctx.font = FONT;
    ctx.fillStyle = LABEL;
    if (this.mode === "spectrum") {
      // Frequency across, decibels down.
      for (const f of FREQ_MINOR) {
        if (f > fMax) continue;
        ctx.strokeStyle = GRID;
        const x = Math.round(xOf(f)) + 0.5;
        line(ctx, x, top + plotH, x, top + plotH + 3);
      }
      for (const f of FREQ_LINES) {
        if (f > fMax) continue;
        const x = Math.round(xOf(f)) + 0.5;
        ctx.strokeStyle = GRID;
        line(ctx, x, top, x, top + plotH);
        ctx.strokeStyle = GRID_MAJOR;
        line(ctx, x, top + plotH, x, top + plotH + 4);
        ctx.textAlign = "center";
        ctx.fillText(freqLabel(f), x, h - 4);
      }
      ctx.textAlign = "left";
      ctx.fillText("Hz", padL - 26, h - 4);
      const dbStep = plotH < 170 ? 24 : 12;
      for (let db = 0; db >= DB_MIN; db -= dbStep) {
        const y = Math.round(yOfDb(db)) + 0.5;
        ctx.strokeStyle = db === 0 ? GRID_MAJOR : GRID;
        line(ctx, padL, y, padL + plotW, y);
        ctx.textAlign = "right";
        ctx.fillText(String(db), padL - 6, y + 4);
      }
      ctx.textAlign = "left";
    } else {
      // Time across, frequency up.
      const step = niceTimeStep(this.seconds);
      for (let t = 0; t <= this.seconds + 1e-9 && this.seconds > 0; t += step) {
        const x = Math.round(padL + (t / this.seconds) * plotW) + 0.5;
        if (x > padL + plotW - 24) break;
        ctx.strokeStyle = GRID_MAJOR;
        line(ctx, x, top + plotH, x, top + plotH + 4);
        ctx.fillText(formatTime(t, step), x + 3, h - 4);
      }
      ctx.textAlign = "right";
      for (const f of [100, 1000, 10000]) {
        if (f > fMax) continue;
        // In the spectrogram the vertical axis is frequency.
        const y = top + plotH - (Math.log(f / F_MIN) / Math.log(fMax / F_MIN)) * plotH;
        ctx.fillText(freqLabel(f), padL - 6, y + 4);
        ctx.strokeStyle = GRID;
        line(ctx, padL, Math.round(y) + 0.5, padL + plotW, Math.round(y) + 0.5);
      }
      ctx.textAlign = "left";
    }
    ctx.strokeStyle = GRID_MAJOR;
    ctx.strokeRect(padL + 0.5, top + 0.5, plotW - 1, plotH - 1);

    if (this.mode === "spectrum" && this.spec) {
      const spec = this.spec;
      const binHz = this.sampleRate / ((spec.length - 1) * 2);
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, top, plotW, plotH);
      ctx.clip();
      ctx.strokeStyle = SIGNAL;
      ctx.lineWidth = 1.3;
      ctx.lineJoin = "round";
      ctx.beginPath();
      let started = false;
      for (let px = 0; px <= plotW; px++) {
        const f0 = F_MIN * Math.pow(fMax / F_MIN, px / plotW);
        const f1 = F_MIN * Math.pow(fMax / F_MIN, (px + 1) / plotW);
        const b0 = Math.max(1, Math.floor(f0 / binHz));
        const b1 = Math.min(spec.length - 1, Math.max(b0, Math.floor(f1 / binHz)));
        let db = -200;
        for (let b = b0; b <= b1; b++) db = Math.max(db, spec[b]!);
        const y = yOfDb(db);
        if (!started) {
          ctx.moveTo(padL + px, y);
          started = true;
        } else ctx.lineTo(padL + px, y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawGram(x0: number, y0: number, w: number, h: number, fMax: number): void {
    const g = this.gram!;
    const width = Math.max(1, Math.round(w));
    const height = Math.max(1, Math.round(h));
    const img = new ImageData(width, height);
    const binHz = this.sampleRate / ((g.bins - 1) * 2);
    const rowBin = new Int32Array(height);
    for (let y = 0; y < height; y++) {
      const f = F_MIN * Math.pow(fMax / F_MIN, (height - 1 - y) / (height - 1));
      rowBin[y] = Math.min(g.bins - 1, Math.max(1, Math.round(f / binHz)));
    }
    // Single hue: screen black to signal yellow.
    const [r0, g0, b0] = [12, 13, 11];
    const [r1, g1, b1] = [240, 193, 44];
    for (let x = 0; x < width; x++) {
      const frame = Math.min(g.frames - 1, Math.floor((x / width) * g.frames));
      for (let y = 0; y < height; y++) {
        const db = g.data[frame * g.bins + rowBin[y]!]!;
        let t = (db - DB_MIN) / -DB_MIN;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        t = t * t;
        const i = (y * width + x) * 4;
        img.data[i] = r0 + (r1 - r0) * t;
        img.data[i + 1] = g0 + (g1 - g0) * t;
        img.data[i + 2] = b0 + (b1 - b0) * t;
        img.data[i + 3] = 255;
      }
    }
    const dpr = window.devicePixelRatio || 1;
    this.s.ctx.save();
    this.s.ctx.setTransform(1, 0, 0, 1, 0, 0);
    // putImageData ignores the transform: draw at device pixels via a scratch canvas.
    const tmp = document.createElement("canvas");
    tmp.width = width;
    tmp.height = height;
    tmp.getContext("2d")!.putImageData(img, 0, 0);
    this.s.ctx.imageSmoothingEnabled = true;
    this.s.ctx.drawImage(tmp, x0 * dpr, y0 * dpr, w * dpr, h * dpr);
    this.s.ctx.restore();
  }
}
