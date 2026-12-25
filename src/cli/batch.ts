/**
 * Batch generation: a folder of presets, a seed range of one category, or seeded mutations of one
 * preset, rendered to WAV files plus manifest.json. Same inputs give byte-identical files and manifest.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  canonicalJson,
  encodeWav,
  generatePreset,
  GENERATOR_CATEGORIES,
  MAX_PRESET_BYTES,
  measure,
  mutatePreset,
  parsePresetText,
  presetToJson,
  render,
  safeText,
  VERSION,
  type Category,
  type Preset,
} from "../core/index.ts";
import { CliError, ensureFolder, sha256Hex, slug, uniqueStems, writeAtomic } from "./files.ts";

/** Most sounds one batch may render. */
export const MAX_BATCH = 10000;
/** Most preset files one folder batch reads. */
export const MAX_FOLDER_FILES = 10000;
/** Deepest sub-folder level a folder batch looks into. */
export const MAX_DEPTH = 8;

export interface BatchJob {
  preset: Preset;
  stem: string;
  /** Source preset file relative to the batch folder, or null for generated presets. */
  source: string | null;
  /** Also write the preset as <stem>.json (generated presets have no file of their own). */
  writePreset: boolean;
  /** The seed that reproduces this item: the --seeds value for generated items, else the preset's own seed. */
  seed: number;
}

export interface Failure {
  preset: string;
  errors: string[];
}

export interface ManifestItem {
  file: string;
  preset: string | null;
  presetFile: string | null;
  name: string;
  category: Category;
  /** Seed that reproduces the item: the --seeds value for generated items, else the preset's seed. */
  seed: number;
  /** The noise seed stored in the preset. */
  presetSeed: number;
  /** "sha256:" + SHA-256 of the preset's canonical JSON (sorted keys, defaults filled in). */
  presetHash: string;
  sampleRate: number;
  samples: number;
  seconds: number;
  loop: { start: number; end: number } | null;
  peakDbfs: number;
  loudnessLufs: number | null;
  wavSha256: string;
}

export interface Manifest {
  format: "ronin-audio-batch";
  formatVersion: 1;
  tool: string;
  sampleRate: number;
  source: { kind: "folder" } | { kind: "random"; category: string; seeds: string } | { kind: "mutate"; base: string; seeds: string; amount: number };
  items: ManifestItem[];
  failures: Failure[];
}

/** "7", "1-20" or "3,9,27": whole numbers from 0 to 2^32 - 1, at most MAX_BATCH of them. */
export function parseSeeds(spec: string): number[] {
  const text = spec.trim();
  const isSeed = (s: string): boolean => /^\d{1,10}$/.test(s) && Number(s) <= 4294967295;
  const range = /^(\d{1,10})-(\d{1,10})$/.exec(text);
  if (range) {
    const [from, to] = [Number(range[1]), Number(range[2])];
    if (!isSeed(range[1]!) || !isSeed(range[2]!) || to < from) throw new CliError(`invalid seed range "${safeText(spec, 40)}"`, 2);
    if (to - from + 1 > MAX_BATCH) throw new CliError(`a batch may render at most ${MAX_BATCH} sounds; the range has ${to - from + 1}`, 2);
    const out: number[] = [];
    for (let s = from; s <= to; s++) out.push(s);
    return out;
  }
  const parts = text.split(",").map((s) => s.trim());
  if (parts.length === 0 || !parts.every(isSeed)) throw new CliError(`invalid seeds "${safeText(spec, 40)}": use 7, 1-20 or 3,9,27`, 2);
  if (parts.length > MAX_BATCH) throw new CliError(`a batch may render at most ${MAX_BATCH} sounds`, 2);
  return parts.map(Number);
}

/** Read and validate one preset file (size-limited). */
export function readPreset(path: string): { ok: true; preset: Preset } | { ok: false; errors: string[] } {
  let size: number;
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) return { ok: false, errors: ["symbolic links are not followed"] };
    if (!st.isFile()) return { ok: false, errors: ["not a file"] };
    size = st.size;
  } catch (err) {
    return { ok: false, errors: [`cannot read: ${(err as NodeJS.ErrnoException).code ?? "error"}`] };
  }
  if (size > MAX_PRESET_BYTES) return { ok: false, errors: [`larger than ${MAX_PRESET_BYTES} bytes`] };
  return parsePresetText(readFileSync(path, "utf8"));
}

/** Every *.json below folder (sorted, symbolic links skipped, manifest.json skipped), at most MAX_DEPTH deep. */
function listJson(folder: string, base = folder, out: string[] = [], depth = 0): string[] {
  for (const name of readdirSync(folder).sort()) {
    const p = join(folder, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      if (depth < MAX_DEPTH) listJson(p, base, out, depth + 1);
    } else if (name.toLowerCase().endsWith(".json") && name !== "manifest.json") {
      out.push(relative(base, p));
      if (out.length > MAX_FOLDER_FILES) throw new CliError(`more than ${MAX_FOLDER_FILES} preset files in ${folder}`);
    }
  }
  return out;
}

export function jobsFromFolder(folder: string): { jobs: BatchJob[]; failures: Failure[] } {
  if (!existsSync(folder) || !lstatSync(folder).isDirectory()) throw new CliError(`${safeText(folder, 120)} is not a folder`);
  const jobs: BatchJob[] = [];
  const failures: Failure[] = [];
  for (const rel of listJson(folder)) {
    const shown = rel.replace(/\\/g, "/");
    const result = readPreset(join(folder, rel));
    if (!result.ok) {
      failures.push({ preset: safeText(shown, 200), errors: result.errors });
      continue;
    }
    const stem = `${result.preset.category}-${slug(result.preset.name)}`;
    jobs.push({ preset: result.preset, stem, source: shown, writePreset: false, seed: result.preset.seed });
  }
  return { jobs, failures };
}

export function jobsFromRandom(category: string, seeds: number[]): BatchJob[] {
  if (!(GENERATOR_CATEGORIES as readonly string[]).includes(category)) {
    throw new CliError(`unknown category "${safeText(category, 40)}"; use one of ${GENERATOR_CATEGORIES.join(", ")}`, 2);
  }
  return seeds.map((seed) => ({
    preset: generatePreset(category as (typeof GENERATOR_CATEGORIES)[number], seed),
    stem: `${category}-${seed}`,
    source: null,
    writePreset: true,
    seed,
  }));
}

export function jobsFromMutations(base: Preset, seeds: number[], amount: number): BatchJob[] {
  return seeds.map((seed) => {
    const preset = mutatePreset(base, seed, amount);
    const suffix = ` m${seed}`;
    preset.name = [...base.name].slice(0, 64 - suffix.length).join("") + suffix;
    return { preset, stem: `${slug(base.name)}-m${seed}`, source: null, writePreset: true, seed };
  });
}

export interface BatchProgress {
  (line: { stem: string; seconds: number; loudness: number | null; peakDbfs: number; ms: number }): void;
}

/** Render jobs into outDir. Refuses (before writing anything) to overwrite unless force is set. */
export function runBatch(
  jobs: BatchJob[],
  failures: Failure[],
  outDir: string,
  sampleRate: number,
  force: boolean,
  source: Manifest["source"],
  progress?: BatchProgress,
): Manifest {
  if (jobs.length > MAX_BATCH) throw new CliError(`a batch may render at most ${MAX_BATCH} sounds`);
  ensureFolder(outDir);
  const stems = uniqueStems(jobs.map((j) => j.stem));
  const targets: string[] = [join(outDir, "manifest.json")];
  jobs.forEach((job, i) => {
    targets.push(join(outDir, `${stems[i]}.wav`));
    if (job.writePreset) targets.push(join(outDir, `${stems[i]}.json`));
  });
  if (!force) {
    const existing = targets.filter((t) => existsSync(t));
    if (existing.length > 0) {
      const shown = existing.slice(0, 3).map((p) => relative(outDir, p)).join(", ");
      throw new CliError(`${existing.length} output file(s) already exist (${shown}${existing.length > 3 ? ", ..." : ""}); use --force to overwrite`);
    }
  }
  const items: ManifestItem[] = [];
  jobs.forEach((job, i) => {
    const t0 = performance.now();
    const result = render(job.preset, sampleRate);
    const ms = performance.now() - t0;
    const wav = encodeWav(result.samples, sampleRate, { loop: result.loop });
    const file = `${stems[i]}.wav`;
    writeAtomic(join(outDir, file), wav);
    let presetFile: string | null = null;
    if (job.writePreset) {
      presetFile = `${stems[i]}.json`;
      writeAtomic(join(outDir, presetFile), presetToJson(job.preset));
    }
    const stats = measure(result.samples, sampleRate);
    const loudness = Number.isFinite(stats.loudnessLufs) ? Math.round(stats.loudnessLufs * 100) / 100 : null;
    const peakDbfs = Number.isFinite(stats.peakDbfs) ? Math.round(stats.peakDbfs * 100) / 100 : -999;
    items.push({
      file,
      preset: job.source,
      presetFile,
      name: job.preset.name,
      category: job.preset.category,
      seed: job.seed,
      presetSeed: job.preset.seed,
      presetHash: "sha256:" + sha256Hex(canonicalJson(job.preset)),
      sampleRate,
      samples: result.samples.length,
      seconds: Math.round((result.samples.length / sampleRate) * 10000) / 10000,
      loop: result.loop,
      peakDbfs,
      loudnessLufs: loudness,
      wavSha256: sha256Hex(wav),
    });
    progress?.({ stem: stems[i]!, seconds: result.samples.length / sampleRate, loudness, peakDbfs, ms });
  });
  const manifest: Manifest = {
    format: "ronin-audio-batch",
    formatVersion: 1,
    tool: `ronin-audio ${VERSION}`,
    sampleRate,
    source,
    items,
    failures,
  };
  writeAtomic(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}
