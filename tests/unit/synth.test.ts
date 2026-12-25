/** Oscillators, envelopes and filters, measured through the public render() API. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { render } from "../../src/core/index.ts";
import { bandEnergy, db, magnitudes, peakFrequency, preset, rms, steadyVoice } from "../helpers.ts";

const FS = 48000;
const N = 32768;
const FROM = 4800; // skip the attack and the DC blocker's settling

test("sine, triangle, saw and square play at the requested pitch", () => {
  for (const wave of ["sine", "triangle", "saw", "square"]) {
    for (const freq of [110, 440, 1234.5]) {
      const x = render(steadyVoice({ wave, freq }), FS).samples;
      const f = peakFrequency(magnitudes(x, FROM, N), FS);
      assert.ok(Math.abs(f / freq - 1) < 0.002, `${wave} ${freq} Hz measured ${f.toFixed(2)} Hz`);
    }
  }
});

test("square duty sets the share of each cycle spent high", () => {
  for (const duty of [0.1, 0.25, 0.5, 0.8]) {
    const x = render(steadyVoice({ wave: "square", freq: 300, duty }), FS).samples;
    let high = 0;
    for (let i = FROM; i < FROM + N; i++) if (x[i]! > 0) high++;
    assert.ok(Math.abs(high / N - duty) < 0.01, `duty ${duty}: ${(high / N).toFixed(4)}`);
  }
});

/** Energy away from the harmonics of f0 (aliases) relative to the total, in dB. */
function aliasDb(x: Float64Array, f0: number): number {
  const mag = magnitudes(x, FROM, N);
  const binHz = FS / N;
  let total = 0;
  let alias = 0;
  for (let b = 2; b < mag.length; b++) {
    const e = mag[b]! * mag[b]!;
    total += e;
    const f = b * binHz;
    const k = Math.round(f / f0);
    if (Math.abs(f - k * f0) > 4 * binHz) alias += e;
  }
  return 10 * Math.log10(alias / total);
}

test("band-limited saw and square alias far less than naive ones", () => {
  const f0 = 2970;
  const naive = (wave: string): Float64Array => {
    const x = new Float64Array(FROM + N);
    let phase = 0;
    for (let i = 0; i < x.length; i++) {
      x[i] = wave === "saw" ? 2 * phase - 1 : phase < 0.5 ? 1 : -1;
      phase = (phase + f0 / FS) % 1;
    }
    return x;
  };
  for (const wave of ["saw", "square"]) {
    const naiveDb = aliasDb(naive(wave), f0);
    const blep = aliasDb(render(steadyVoice({ wave, freq: f0 }), FS).samples, f0);
    assert.ok(blep < naiveDb - 10, `${wave}: aliases ${blep.toFixed(1)} dB, naive ${naiveDb.toFixed(1)} dB`);
  }
});

test("noise colours have the expected slope", () => {
  // Octave 250-500 Hz against 2-4 kHz: three octaves apart.
  const slope = (noise: string): number => {
    const x = render(steadyVoice({ wave: "noise", noise, freq: 20000 }, 3), FS).samples;
    let low = 0;
    let high = 0;
    for (let from = FROM; from + 8192 <= x.length - 4800; from += 4096) {
      const mag = magnitudes(x, from, 8192);
      low += bandEnergy(mag, FS, 250, 500);
      high += bandEnergy(mag, FS, 2000, 4000);
    }
    // Per-octave energy: each band is one octave wide, so the ratio is the slope over three octaves.
    return (10 * Math.log10(high / low)) / 3;
  };
  const white = slope("white");
  const pink = slope("pink");
  const brown = slope("brown");
  // White noise has equal energy per hertz: +3 dB per octave band.
  assert.ok(Math.abs(white - 3) < 1, `white ${white.toFixed(2)} dB/oct`);
  assert.ok(Math.abs(pink - 0) < 1, `pink ${pink.toFixed(2)} dB/oct (equal energy per octave)`);
  assert.ok(Math.abs(brown + 3) < 1.5, `brown ${brown.toFixed(2)} dB/oct (energy per octave falls 3 dB)`);
});

test("metal noise is periodic and differs from white noise", () => {
  const x = render(steadyVoice({ wave: "noise", noise: "metal", freq: 8000 }), FS).samples;
  // 15-bit LFSR in short mode repeats every 93 clocks: at 8 kHz that is 93 * 6 samples at 48 kHz.
  const period = 93 * 6;
  let same = 0;
  let total = 0;
  for (let i = FROM; i < FROM + 8000; i++) {
    total++;
    if (Math.sign(x[i]!) === Math.sign(x[i + period]!)) same++;
  }
  assert.ok(same / total > 0.95, `sign agreement one period apart: ${(same / total).toFixed(3)}`);
});

test("noise depends on the preset seed and nothing else", () => {
  const a = render(preset({ seed: 1, voices: [{ wave: "noise" }] }), FS).samples;
  const b = render(preset({ seed: 1, voices: [{ wave: "noise" }] }), FS).samples;
  const c = render(preset({ seed: 2, voices: [{ wave: "noise" }] }), FS).samples;
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

/** Peak level of each 2 ms window (a 2 kHz sine has 4 cycles in it). */
function envelopeAt(x: Float64Array, seconds: number): number {
  const at = Math.round(seconds * FS);
  let peak = 0;
  for (let i = at - 48; i < at + 48; i++) peak = Math.max(peak, Math.abs(x[i] ?? 0));
  return peak;
}

test("ADSR stages follow attack, decay, sustain, hold and release times", () => {
  const p = preset({
    voices: [{ wave: "sine", freq: 2000, env: { attack: 0.1, decay: 0.1, sustain: 0.5, sustainTime: 0.1, release: 0.1, attackCurve: 0, decayCurve: 0, releaseCurve: 0 } }],
    master: { normalize: "none", ceiling: 0 },
  });
  const x = render(p, FS).samples;
  assert.equal(x.length, Math.round(0.4 * FS));
  const top = envelopeAt(x, 0.1);
  const rel = (t: number): number => envelopeAt(x, t) / top;
  assert.ok(Math.abs(rel(0.05) - 0.5) < 0.03, `mid-attack ${rel(0.05)}`);
  assert.ok(Math.abs(rel(0.15) - 0.75) < 0.03, `mid-decay ${rel(0.15)}`);
  assert.ok(Math.abs(rel(0.25) - 0.5) < 0.02, `hold ${rel(0.25)}`);
  assert.ok(Math.abs(rel(0.35) - 0.25) < 0.03, `mid-release ${rel(0.35)}`);
  assert.equal(x[x.length - 1], 0);
});

test("envelope curves bend the attack", () => {
  const mid = (attackCurve: number): number => {
    const p = preset({
      voices: [{ wave: "sine", freq: 2000, env: { attack: 0.2, decay: 0.01, sustain: 1, sustainTime: 0.1, release: 0.05, attackCurve } }],
      master: { normalize: "none", ceiling: 0 },
    });
    const x = render(p, FS).samples;
    return envelopeAt(x, 0.1) / envelopeAt(x, 0.25);
  };
  assert.ok(mid(1) > 0.9, `fast curve ${mid(1)}`);
  assert.ok(Math.abs(mid(0) - 0.5) < 0.03, `linear ${mid(0)}`);
  assert.ok(mid(-1) < 0.1, `slow curve ${mid(-1)}`);
});

test("zero-length envelope stages give a short, finite, click-free sound", () => {
  for (const wave of ["sine", "square", "saw", "noise"]) {
    const p = preset({ voices: [{ wave, env: { attack: 0, decay: 0, sustain: 0, sustainTime: 0, release: 0 } }] });
    const x = render(p, FS).samples;
    assert.ok(x.length > 0 && x.length < 200, `${wave}: ${x.length} samples`);
    assert.ok(x.every(Number.isFinite), `${wave}: non-finite sample`);
    assert.equal(x[0], 0);
    assert.equal(x[x.length - 1], 0);
  }
});

test("pitch slide, vibrato and arpeggio move the pitch", () => {
  const p = steadyVoice({ wave: "sine", freq: 440, arp: { steps: [0, 12], stepTime: 0.25, loop: false } }, 1);
  const x = render(p, FS).samples;
  assert.ok(Math.abs(peakFrequency(magnitudes(x, 1000, 8192), FS) - 440) < 2);
  assert.ok(Math.abs(peakFrequency(magnitudes(x, 14000, 8192), FS) - 880) < 3);
  const slide = render(steadyVoice({ wave: "sine", freq: 440, slide: { semitones: 12, time: 0.1, curve: 0 } }, 1), FS).samples;
  assert.ok(Math.abs(peakFrequency(magnitudes(slide, 9600, 8192), FS) - 880) < 3);
  const vib = render(steadyVoice({ wave: "sine", freq: 1000, vibrato: { depth: 1, rate: 5, delay: 0 } }, 1), FS).samples;
  const crossingsPerWindow: number[] = [];
  for (let w = 0; w < 8; w++) {
    let c = 0;
    for (let i = 2400 + w * 2400; i < 4800 + w * 2400; i++) if (vib[i - 1]! < 0 && vib[i]! >= 0) c++;
    crossingsPerWindow.push(c);
  }
  assert.ok(Math.max(...crossingsPerWindow) - Math.min(...crossingsPerWindow) >= 2, `vibrato windows ${crossingsPerWindow}`);
});

test("low-pass, high-pass and band-pass filters pass and stop the right bands", () => {
  const level = (freq: number, filter: Record<string, unknown> | null): number => {
    const x = render(steadyVoice({ wave: "sine", freq, ...(filter ? { filter } : {}) }), FS).samples;
    return rms(x, FROM, FROM + N);
  };
  const ref8k = level(8000, null);
  assert.ok(db(level(8000, { type: "lowpass", cutoff: 500, resonance: 0 }) / ref8k) < -40);
  assert.ok(db(level(100, { type: "lowpass", cutoff: 4000, resonance: 0 }) / level(100, null)) > -0.5);
  assert.ok(db(level(250, { type: "highpass", cutoff: 4000, resonance: 0 }) / level(250, null)) < -40);
  assert.ok(db(level(12000, { type: "highpass", cutoff: 500, resonance: 0 }) / level(12000, null)) > -0.5);
  assert.ok(Math.abs(db(level(1000, { type: "bandpass", cutoff: 1000, resonance: 0.5 }) / level(1000, null))) < 0.5);
  assert.ok(db(level(8000, { type: "bandpass", cutoff: 1000, resonance: 0.5 }) / ref8k) < -20);
});

test("filters stay finite at full resonance with extreme sweeps", () => {
  for (const type of ["lowpass", "highpass", "bandpass"]) {
    for (const [cutoff, sweep, envAmount] of [[20, 8, 8], [20000, -8, -8], [20, 0, 8], [20000, 8, 0]] as const) {
      for (const rate of [8000, 48000]) {
        const p = preset({
          voices: [
            { wave: "noise", freq: 20000, env: { attack: 0, sustain: 1, sustainTime: 2, release: 0.01 }, filter: { type, cutoff, resonance: 1, sweep, envAmount } },
            { wave: "square", freq: 60, env: { attack: 0, sustain: 1, sustainTime: 2, release: 0.01 }, filter: { type, cutoff, resonance: 1, sweep, envAmount } },
          ],
        });
        const r = render(p, rate);
        let peak = 0;
        for (const v of r.samples) {
          assert.ok(Number.isFinite(v), `${type} ${cutoff} ${sweep} ${envAmount} at ${rate}: non-finite`);
          peak = Math.max(peak, Math.abs(v));
        }
        assert.ok(peak <= 0.8913, `${type}: peak ${peak} above the -1 dBFS ceiling`);
      }
    }
  }
});

test("effects: distortion adds harmonics, the crusher quantises, the delay repeats", () => {
  const base = { wave: "sine", freq: 500 };
  const clean = render(steadyVoice(base), FS).samples;
  const p = steadyVoice(base);
  p.fx.distortion = { drive: 24, mix: 1 };
  const dirty = render(p, FS).samples;
  const third = (x: Float64Array): number => {
    const mag = magnitudes(x, FROM, N);
    return bandEnergy(mag, FS, 1480, 1520) / bandEnergy(mag, FS, 480, 520);
  };
  assert.ok(third(dirty) > 100 * third(clean), "distortion should raise the third harmonic");

  const crushed = steadyVoice(base);
  crushed.fx.crush = { bits: 3, downsample: 1 };
  crushed.master.normalize = "none";
  // 3 bits: steps of 1/4. Between steps only the DC blocker's slow drift moves the signal, so
  // sample-to-sample changes are either tiny or a whole step; a clean sine has every size in between.
  const middling = (x: Float64Array): number => {
    let n = 0;
    for (let i = FROM; i < FROM + 4800; i++) {
      const d = Math.abs(x[i]! - x[i - 1]!);
      if (d > 0.01 && d < 0.15) n++;
    }
    return n / 4800;
  };
  const y = render(crushed, FS).samples;
  assert.ok(middling(y) < 0.01, `crushed: ${middling(y)}`);
  assert.ok(middling(clean) > 0.3, `clean: ${middling(clean)}`);

  const echo = preset({
    voices: [{ wave: "sine", freq: 1000, env: { attack: 0.001, decay: 0.01, sustain: 0, sustainTime: 0, release: 0.001 } }],
    fx: { delay: { time: 0.2, feedback: 0.5, mix: 0.5 } },
    master: { normalize: "none", ceiling: 0 },
  });
  const z = render(echo, FS).samples;
  assert.ok(z.length > 0.2 * 9 * FS, `delay tail missing: ${z.length} samples`);
  assert.ok(rms(z, 0.2 * FS, 0.2 * FS + 600) > 0.1 * rms(z, 0, 600), "first echo missing");
});
