/**
 * Parity test: the GDScript runtime against the TypeScript renderer, on every preset in presets/.
 *
 *   node scripts/parity.ts [--rates 44100,48000] [--presets <folder>] [--keep] [--summary]
 *
 * --summary prints one line per category instead of one line per render.
 * --presets compares the presets of another folder (searched recursively), such as the corpus that
 * scripts/parity-corpus.ts writes; docs/parity-report.json is then left as it is.
 *
 * Needs Godot 4.5. In the RONIN workspace, source tools/env.sh first: Godot then runs through
 * tools/godot-iso.sh ($GODOT_ISO). Elsewhere set GODOT to a Godot 4.5 binary.
 *
 * For each rate: renders all presets with TypeScript, runs godot/tests/parity.gd headless, then compares
 * (1) the float64 samples bit for bit, (2) the 16-bit PCM bytes of the AudioStreamWAV against the data
 * chunk of encodeWav(), (3) length and loop points. Writes docs/parity-report.json (bundled presets only)
 * and prints a table.
 * Exit code 1 if any preset differs.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeWav, parsePresetText, render } from "../src/core/index.ts";
import { runGodot } from "./godot.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = join(root, "scratch", "parity");
const args = process.argv.slice(2);
const presetsArg = args.includes("--presets") ? args[args.indexOf("--presets") + 1] : undefined;
if (args.includes("--presets") && !presetsArg) {
  console.error("--presets needs a folder");
  process.exit(2);
}
const presetsDir = presetsArg ? resolve(presetsArg) : join(root, "presets");
const ratesArg = args.includes("--rates") ? args[args.indexOf("--rates") + 1]! : "44100,48000";
const rates = ratesArg.split(",").map((s) => Number(s.trim()));
const keep = args.includes("--keep");
const summaryOnly = args.includes("--summary");

function presetFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...presetFiles(p));
    else if (name.endsWith(".json")) out.push(p);
  }
  return out;
}

interface Row {
  preset: string;
  rate: number;
  samples: number;
  f64Identical: boolean;
  f64Differing: number;
  maxAbsDiff: number;
  pcmIdentical: boolean;
  pcmDiffering: number;
  maxPcmDiff: number;
  loopOk: boolean;
  tsMs: number;
  gdMs: number;
}

const files = presetFiles(presetsDir);
const rows: Row[] = [];
let godotVersion = "";
for (const rate of rates) {
  const gdOut = join(scratch, `gd-${rate}`);
  rmSync(gdOut, { recursive: true, force: true });
  mkdirSync(gdOut, { recursive: true });
  const t0 = Date.now();
  const run = runGodot(["--headless", "--quit-after", "600", "--path", ".", "-s", "res://tests/parity.gd", "--", `--presets=${presetsDir.replace(/\\/g, "/")}`, `--out=${gdOut.replace(/\\/g, "/")}`, `--rate=${rate}`]);
  const wall = Date.now() - t0;
  if (run.status !== 0) {
    console.error(run.output);
    console.error(`godot exited with ${run.status}`);
    process.exit(1);
  }
  if (!existsSync(join(gdOut, "timings.json"))) {
    console.error(run.output);
    console.error("godot finished without writing timings.json (a script error?)");
    process.exit(1);
  }
  const timings = JSON.parse(readFileSync(join(gdOut, "timings.json"), "utf8")) as { engine: string; presets: Record<string, { usec: number; samples: number; loop_end: number; stream_loop_end: number; stream_mix_rate: number }> };
  godotVersion = timings.engine;
  console.log(`rate ${rate}: Godot rendered ${Object.keys(timings.presets).length} presets (${(wall / 1000).toFixed(1)} s wall time including start-up)`);
  for (const file of files) {
    const rel = relative(presetsDir, file).replace(/\\/g, "/");
    const parsed = parsePresetText(readFileSync(file, "utf8"));
    if (!parsed.ok) throw new Error(`${rel}: ${parsed.errors.join("; ")}`);
    const t = performance.now();
    const ts = render(parsed.preset, rate);
    const tsMs = performance.now() - t;
    const base = join(gdOut, rel.replace(/\.json$/, ""));
    const gdBytes = readFileSync(base + ".f64");
    const gd = new Float64Array(gdBytes.buffer, gdBytes.byteOffset, gdBytes.byteLength / 8);
    const tsBits = new BigUint64Array(ts.samples.buffer, ts.samples.byteOffset, ts.samples.length);
    const gdBits = new BigUint64Array(gd.buffer, gd.byteOffset, gd.length);
    let f64Differing = 0;
    let maxAbsDiff = 0;
    const n = Math.min(ts.samples.length, gd.length);
    for (let i = 0; i < n; i++) {
      if (tsBits[i] !== gdBits[i]) {
        f64Differing++;
        maxAbsDiff = Math.max(maxAbsDiff, Math.abs(ts.samples[i]! - gd[i]!));
      }
    }
    f64Differing += Math.abs(ts.samples.length - gd.length);
    const wav = encodeWav(ts.samples, rate, { loop: ts.loop });
    const tsPcm = wav.subarray(wav.length - ts.samples.length * 2);
    const gdPcm = readFileSync(base + ".s16");
    let pcmDiffering = 0;
    let maxPcmDiff = 0;
    const tsView = new DataView(tsPcm.buffer, tsPcm.byteOffset, tsPcm.byteLength);
    const gdView = new DataView(gdPcm.buffer, gdPcm.byteOffset, gdPcm.byteLength);
    const m = Math.min(tsPcm.length, gdPcm.length) / 2;
    for (let i = 0; i < m; i++) {
      const a = tsView.getInt16(i * 2, true);
      const b = gdView.getInt16(i * 2, true);
      if (a !== b) {
        pcmDiffering++;
        maxPcmDiff = Math.max(maxPcmDiff, Math.abs(a - b));
      }
    }
    pcmDiffering += Math.abs(tsPcm.length - gdPcm.length) / 2;
    const timing = timings.presets[rel]!;
    const loopOk = ts.loop ? timing.loop_end === ts.loop.end && timing.stream_loop_end === ts.loop.end : timing.loop_end === -1;
    rows.push({
      preset: rel,
      rate,
      samples: ts.samples.length,
      f64Identical: f64Differing === 0,
      f64Differing,
      maxAbsDiff,
      pcmIdentical: pcmDiffering === 0,
      pcmDiffering,
      maxPcmDiff,
      loopOk: loopOk && timing.stream_mix_rate === rate,
      tsMs: Math.round(tsMs * 100) / 100,
      gdMs: Math.round(timing.usec / 10) / 100,
    });
  }
}

const pad = (s: string, n: number): string => (s.length >= n ? s : s + " ".repeat(n - s.length));
console.log("");
if (summaryOnly) {
  console.log(pad("category", 12) + pad("renders", 9) + pad("float64 identical", 19) + pad("pcm16 identical", 17) + pad("loops ok", 10) + pad("TS ms", 9) + "GDScript ms");
  const categories = [...new Set(rows.map((r) => r.preset.split("/")[0]!))];
  for (const c of categories) {
    const group = rows.filter((r) => r.preset.startsWith(c + "/"));
    const count = (ok: (r: Row) => boolean): string => `${group.filter(ok).length}/${group.length}`;
    console.log(
      pad(c, 12) + pad(String(group.length), 9) + pad(count((r) => r.f64Identical), 19) + pad(count((r) => r.pcmIdentical), 17) +
        pad(count((r) => r.loopOk), 10) + pad(group.reduce((t, r) => t + r.tsMs, 0).toFixed(1), 9) + group.reduce((t, r) => t + r.gdMs, 0).toFixed(1),
    );
  }
} else {
  console.log(pad("preset", 34) + pad("rate", 7) + pad("samples", 9) + pad("float64", 11) + pad("pcm16", 9) + pad("loop", 6) + pad("TS ms", 8) + "GDScript ms");
  for (const r of rows) {
    console.log(
      pad(r.preset, 34) + pad(String(r.rate), 7) + pad(String(r.samples), 9) +
        pad(r.f64Identical ? "identical" : `${r.f64Differing} diff`, 11) + pad(r.pcmIdentical ? "same" : `${r.pcmDiffering} diff`, 9) +
        pad(r.loopOk ? "ok" : "BAD", 6) + pad(r.tsMs.toFixed(2), 8) + r.gdMs.toFixed(1),
    );
  }
}
const total = rows.length;
const f64Same = rows.filter((r) => r.f64Identical).length;
const pcmSame = rows.filter((r) => r.pcmIdentical).length;
const loopsOk = rows.filter((r) => r.loopOk).length;
const maxDiff = Math.max(0, ...rows.map((r) => r.maxAbsDiff));
const maxPcm = Math.max(0, ...rows.map((r) => r.maxPcmDiff));
const samples = rows.reduce((s, r) => s + r.samples, 0);
const gdSeconds = rows.reduce((s, r) => s + r.gdMs, 0) / 1000;
const tsSeconds = rows.reduce((s, r) => s + r.tsMs, 0) / 1000;
const audioSeconds = rows.reduce((s, r) => s + r.samples / r.rate, 0);
console.log("");
console.log(`renders compared: ${total} (${files.length} presets x ${rates.length} rates), ${samples} samples`);
console.log(`float64 samples bit-identical: ${f64Same}/${total}; largest difference: ${maxDiff}`);
console.log(`16-bit PCM identical: ${pcmSame}/${total}; largest difference: ${maxPcm} LSB`);
console.log(`length, loop points and mix rate correct: ${loopsOk}/${total}`);
console.log(`render time for ${audioSeconds.toFixed(1)} s of audio: TypeScript ${tsSeconds.toFixed(2)} s (Node ${process.version}), GDScript ${gdSeconds.toFixed(1)} s (${godotVersion})`);

const report = {
  date: new Date().toISOString().slice(0, 10),
  node: process.version,
  godot: godotVersion,
  rates,
  presets: files.length,
  renders: total,
  samples,
  float64Identical: f64Same,
  pcm16Identical: pcmSame,
  loopAndRateCorrect: loopsOk,
  maxAbsFloat64Difference: maxDiff,
  maxPcm16Difference: maxPcm,
  audioSeconds: Math.round(audioSeconds * 100) / 100,
  typescriptRenderSeconds: Math.round(tsSeconds * 1000) / 1000,
  gdscriptRenderSeconds: Math.round(gdSeconds * 100) / 100,
  rows,
};
if (!presetsArg) {
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "parity-report.json"), JSON.stringify(report, null, 2) + "\n");
}
if (!keep && existsSync(scratch)) rmSync(scratch, { recursive: true, force: true });
process.exit(f64Same === total && pcmSame === total && loopsOk === total ? 0 : 1);
