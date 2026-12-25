/**
 * Measures every bundled preset and writes docs/PRESETS.md (a table per category) and
 * docs/measurements.json.
 *
 *   node scripts/measure-presets.ts [--rate 48000] [--runs 7]
 *
 * For each preset: length, loop, peak, loudness, what limited the level, DC offset, the largest step at
 * the start and the end (click check) and the render time. Render time: one warm-up render, then `runs`
 * renders timed with performance.now(); the median is reported. Memory: process.resourceUsage().maxRSS
 * (peak resident set of this process) and heapUsed after the last render.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, release, totalmem } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { measure, parsePresetText, render, VERSION, type Preset } from "../src/core/index.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const presetsDir = join(root, "presets");
const args = process.argv.slice(2);
const option = (name: string, fallback: number): number => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = Number(args[i + 1]);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} needs a positive integer`);
  return value;
};
const rate = option("--rate", 48000);
const runs = option("--runs", 7);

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
  file: string;
  name: string;
  category: string;
  seconds: number;
  loop: boolean;
  peakDbfs: number;
  loudnessLufs: number;
  limitedBy: "loudness target" | "ceiling" | "peak target" | "gain only";
  dc: number;
  maxStepStart: number;
  maxStepEnd: number;
  clipped: number;
  renderMs: number;
  realTime: number;
}

function limitedBy(p: Preset, peakDbfs: number, lufs: number): Row["limitedBy"] {
  if (p.master.normalize === "none") return "gain only";
  if (p.master.normalize === "peak") return "peak target";
  if (Math.abs(lufs - p.master.target) <= 0.05) return "loudness target";
  return Math.abs(peakDbfs - p.master.ceiling) <= 0.05 ? "ceiling" : "loudness target";
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

const rows: Row[] = [];
for (const file of presetFiles(presetsDir)) {
  const rel = relative(presetsDir, file).replace(/\\/g, "/");
  const parsed = parsePresetText(readFileSync(file, "utf8"));
  if (!parsed.ok) throw new Error(`${rel}: ${parsed.errors.join("; ")}`);
  const p = parsed.preset;
  const result = render(p, rate);
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    render(p, rate);
    times.push(performance.now() - t0);
  }
  const stats = measure(result.samples, rate);
  const renderMs = median(times);
  rows.push({
    file: rel,
    name: p.name,
    category: p.category,
    seconds: stats.seconds,
    loop: result.loop !== null,
    peakDbfs: stats.peakDbfs,
    loudnessLufs: stats.loudnessLufs,
    limitedBy: limitedBy(p, stats.peakDbfs, stats.loudnessLufs),
    dc: stats.dc,
    maxStepStart: stats.maxStepStart,
    maxStepEnd: stats.maxStepEnd,
    clipped: stats.clipped,
    renderMs,
    realTime: (stats.seconds * 1000) / renderMs,
  });
}

const usage = process.resourceUsage();
const memory = process.memoryUsage();
const audioSeconds = rows.reduce((s, r) => s + r.seconds, 0);
const renderSeconds = rows.reduce((s, r) => s + r.renderMs, 0) / 1000;
const environment = {
  date: new Date().toISOString().slice(0, 10),
  tool: `ronin-audio ${VERSION}`,
  node: process.version,
  os: `${platform()} ${release()} ${arch()}`,
  cpu: cpus()[0]?.model.trim() ?? "unknown",
  logicalCpus: cpus().length,
  memoryGb: Math.round(totalmem() / 2 ** 30),
};
const summary = {
  presets: rows.length,
  sampleRate: rate,
  runsPerPreset: runs,
  audioSeconds: Number(audioSeconds.toFixed(2)),
  medianRenderSecondsTotal: Number(renderSeconds.toFixed(3)),
  realTimeFactor: Number((audioSeconds / renderSeconds).toFixed(1)),
  samplesPerSecond: Math.round((audioSeconds * rate) / renderSeconds),
  peakRssMb: Number((usage.maxRSS / 1024).toFixed(1)),
  heapUsedMb: Number((memory.heapUsed / 2 ** 20).toFixed(1)),
  clippedSamples: rows.reduce((s, r) => s + r.clipped, 0),
  maxAbsDc: Math.max(...rows.map((r) => Math.abs(r.dc))),
  ceilingLimited: rows.filter((r) => r.limitedBy === "ceiling").length,
};

writeFileSync(join(root, "docs", "measurements.json"), JSON.stringify({ environment, summary, rows }, null, 2) + "\n");

const fmt = (x: number, digits: number): string => (Number.isFinite(x) ? x.toFixed(digits).replace(/^-/, "−") : "−∞");
const lines: string[] = [];
lines.push("# Bundled presets");
lines.push("");
lines.push(`Generated by \`npm run measure\` (scripts/measure-presets.ts) on ${environment.date}: Node ${environment.node}, ${environment.os}, ${environment.cpu}. Do not edit by hand; run the script again.`);
lines.push("");
lines.push(`All ${rows.length} presets are original, written for Ronin Audio. Rendered at ${rate} Hz. Render time is the median of ${runs} renders after one warm-up render, on one thread.`);
lines.push("");
lines.push("| Total | Value |");
lines.push("| --- | --- |");
lines.push(`| Audio | ${audioSeconds.toFixed(1)} s |`);
lines.push(`| Render time (sum of medians) | ${(renderSeconds * 1000).toFixed(0)} ms |`);
lines.push(`| Speed | ${summary.realTimeFactor}× real time, ${(summary.samplesPerSecond / 1e6).toFixed(2)} M samples/s |`);
lines.push(`| Clipped samples | ${summary.clippedSamples} |`);
lines.push(`| Largest DC offset | ${summary.maxAbsDc.toExponential(1)} |`);
lines.push(`| Held below target by the ceiling | ${summary.ceilingLimited} of ${rows.length} |`);
lines.push(`| Peak resident memory of the measuring process | ${summary.peakRssMb} MB |`);
lines.push("");
lines.push("Columns: **Peak** in dBFS; **Loudness** BS.1770-style integrated loudness in LUFS; **Level set by** says what decided the gain (the loudness target, the peak ceiling, a peak target, or the preset's gain alone); **Start/end step** is the largest sample-to-sample step in the first 2 ms and the last 5 ms (the click check: one-shots fade in and out, loops cross-fade).");
for (const category of [...new Set(rows.map((r) => r.category))]) {
  lines.push("");
  lines.push(`## ${category}`);
  lines.push("");
  lines.push("| Preset | File | Length | Loop | Peak | Loudness | Level set by | DC | Start/end step | Render | Speed |");
  lines.push("| --- | --- | ---: | :---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |");
  for (const r of rows.filter((x) => x.category === category)) {
    lines.push(
      `| ${r.name} | \`${r.file}\` | ${r.seconds.toFixed(3)} s | ${r.loop ? "yes" : ""} | ${fmt(r.peakDbfs, 1)} | ${fmt(r.loudnessLufs, 1)} | ${r.limitedBy} | ${r.dc.toExponential(0)} | ${r.maxStepStart.toFixed(3)} / ${r.maxStepEnd.toFixed(3)} | ${r.renderMs.toFixed(2)} ms | ${r.realTime.toFixed(0)}× |`,
    );
  }
}
lines.push("");
writeFileSync(join(root, "docs", "PRESETS.md"), lines.join("\n"));

console.log(`${rows.length} presets at ${rate} Hz: ${audioSeconds.toFixed(1)} s of audio, ${(renderSeconds * 1000).toFixed(0)} ms of rendering (median of ${runs}), ${summary.realTimeFactor}x real time`);
console.log(`clipped samples ${summary.clippedSamples}, largest |DC| ${summary.maxAbsDc.toExponential(1)}, ceiling-limited ${summary.ceilingLimited}, peak RSS ${summary.peakRssMb} MB`);
console.log("wrote docs/PRESETS.md and docs/measurements.json");
