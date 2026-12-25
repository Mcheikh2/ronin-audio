/**
 * The most expensive preset the validator accepts, rendered in Node and (optionally) in Godot, to bound
 * the time and memory one hostile preset can cost. Results go to docs/worst-case.json and SECURITY.md.
 *
 *   node scripts/worst-case.ts [--godot]
 *
 * The preset: 3 voices of 30 s (the length limit), each with a resonant band-pass sweep, slide, vibrato,
 * a looping 16-step arpeggio and a duty sweep, then distortion and the bit crusher. Each render runs in
 * a fresh Node process so its peak resident memory (process.resourceUsage().maxRSS) is its own.
 * With --godot the same preset is rendered once by the GDScript runtime at 48 kHz (needs GODOT_ISO or
 * GODOT, as for the parity test).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson, parsePreset, presetSeconds, render } from "../src/core/index.ts";
import { ROOT, runGodot } from "./godot.ts";

const voice = (wave: string, freq: number) => ({
  wave,
  noise: "pink",
  freq,
  duty: 0.3,
  dutySweep: 0.05,
  env: { attack: 10, decay: 10, sustain: 0.8, sustainTime: 5, release: 5, attackCurve: 0.5, decayCurve: -0.5, releaseCurve: 0.5 },
  slide: { semitones: 24, time: 10, curve: 0.5 },
  vibrato: { depth: 1, rate: 7, delay: 0.5 },
  arp: { steps: [0, 3, 7, 10, 12, 15, 19, 22, 24, 22, 19, 15, 12, 10, 7, 3], stepTime: 0.05, loop: true },
  filter: { type: "bandpass", cutoff: 800, resonance: 1, sweep: 0.2, envAmount: 2 },
});
const WORST = {
  format: "ronin-audio-preset",
  version: 1,
  name: "Worst case",
  category: "other",
  seed: 1,
  voices: [voice("saw", 110), voice("square", 220), voice("noise", 12000)],
  fx: { distortion: { drive: 36, mix: 1 }, crush: { bits: 4, downsample: 3 } },
  master: { normalize: "loudness", target: -18, ceiling: -1 },
};

// Child mode: render once and report time and peak memory. Rate 0 renders nothing: the baseline.
if (process.argv[2] === "--child") {
  const parsed = parsePreset(WORST);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const rate = Number(process.argv[3]);
  if (rate === 0) {
    console.log(JSON.stringify({ rate, samples: 0, ms: 0, peakRssMb: Math.round(process.resourceUsage().maxRSS / 1024) }));
    process.exit(0);
  }
  const t0 = performance.now();
  const { samples } = render(parsed.preset, rate);
  const ms = performance.now() - t0;
  console.log(JSON.stringify({ rate, samples: samples.length, ms: Math.round(ms), peakRssMb: Math.round(process.resourceUsage().maxRSS / 1024) }));
  process.exit(0);
}

const parsed = parsePreset(WORST);
if (!parsed.ok) throw new Error("the worst-case preset is not valid: " + parsed.errors.join("; "));
const seconds = presetSeconds(parsed.preset);
const runChild = (rate: number): { rate: number; samples: number; ms: number; peakRssMb: number } => {
  const run = spawnSync(process.execPath, [join(ROOT, "scripts", "worst-case.ts"), "--child", String(rate)], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout) as { rate: number; samples: number; ms: number; peakRssMb: number };
};
const baselineRssMb = runChild(0).peakRssMb;
console.log(`node, no render (this script and the core loaded): peak RSS ${baselineRssMb} MB`);
const node = [44100, 48000, 96000, 192000].map((rate) => {
  const result = runChild(rate);
  console.log(`node ${rate} Hz: ${result.samples} samples (${(result.samples / rate).toFixed(2)} s) in ${result.ms} ms, peak RSS ${result.peakRssMb} MB`);
  return result;
});

let godot: { rate: number; samples: number; ms: number } | null = null;
if (process.argv.includes("--godot")) {
  const dir = join(ROOT, "scratch", "worst-case");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "in", "other"), { recursive: true });
  writeFileSync(join(dir, "in", "other", "worst-case.json"), JSON.stringify(WORST));
  const out = join(dir, "out");
  const run = runGodot(["--headless", "--quit-after", "100000", "--path", ".", "-s", "res://tests/parity.gd", "--", `--presets=${join(dir, "in").replace(/\\/g, "/")}`, `--out=${out.replace(/\\/g, "/")}`, "--rate=48000"]);
  if (run.status !== 0) throw new Error(run.output);
  const timings = JSON.parse(readFileSync(join(out, "timings.json"), "utf8")) as { presets: Record<string, { usec: number; samples: number }> };
  const t = timings.presets["other/worst-case.json"]!;
  godot = { rate: 48000, samples: t.samples, ms: Math.round(t.usec / 1000) };
  console.log(`GDScript 48000 Hz: ${t.samples} samples in ${godot.ms} ms`);
  rmSync(dir, { recursive: true, force: true });
}

writeFileSync(
  join(ROOT, "docs", "worst-case.json"),
  JSON.stringify({ date: new Date().toISOString().slice(0, 10), node: process.version, presetSeconds: seconds, preset: JSON.parse(canonicalJson(parsed.preset)), baselineRssMb, renders: node, godot }, null, 2) + "\n",
);
console.log("wrote docs/worst-case.json");
