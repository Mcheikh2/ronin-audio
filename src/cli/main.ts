#!/usr/bin/env node
/**
 * ronin-audio command line: render presets to WAV, batch-generate folders or seed ranges with a
 * manifest, validate and measure presets, and serve the built web tool on 127.0.0.1.
 *
 * Exit codes: 0 done, 1 something failed (invalid preset, file error), 2 the command line was wrong.
 */
import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  encodeWav,
  GENERATOR_CATEGORIES,
  MAX_SAMPLE_RATE,
  measure,
  MIN_SAMPLE_RATE,
  render,
  safeText,
  VERSION,
  type Preset,
} from "../core/index.ts";
import { jobsFromFolder, jobsFromMutations, jobsFromRandom, parseSeeds, readPreset, runBatch, type Failure } from "./batch.ts";
import { CliError, slug, writeAtomic } from "./files.ts";
import { DEFAULT_PORT, HOST, serve } from "./serve.ts";

const HELP = `ronin-audio ${VERSION}: deterministic procedural game sound effects

Usage:
  ronin-audio render <preset.json> [-o out.wav] [--rate 48000] [--force]
  ronin-audio batch <preset-folder> -o <out-folder> [--rate 48000] [--force]
  ronin-audio batch --random <category> --seeds 1-50 -o <out-folder>
  ronin-audio batch --mutate <preset.json> --seeds 1-20 [--amount 0.15] -o <out-folder>
  ronin-audio validate <preset.json | folder>...
  ronin-audio measure <preset.json | folder>... [--rate 48000] [--json]
  ronin-audio serve [--port ${DEFAULT_PORT}]

Options:
  -o, --out <path>     output file (render) or folder (batch)
  -r, --rate <hz>      sample rate, ${MIN_SAMPLE_RATE} to ${MAX_SAMPLE_RATE} (default 48000)
  -f, --force          overwrite existing output files
  --seeds <list>       seeds for --random and --mutate: 7, 1-20 or 3,9,27 (at most 10000)
  --amount <0..1>      how far --mutate moves each parameter (default 0.15)
  --json               measure: print JSON instead of a table
  -q, --quiet          batch: no line per sound
  -p, --port <n>       serve: port on 127.0.0.1 (default ${DEFAULT_PORT})
  -h, --help           this help
  -v, --version        print the version

Categories: ${GENERATOR_CATEGORIES.join(", ")}
Batch output: one 16-bit mono WAV per sound plus manifest.json (seed, preset hash, loudness, file hash).
The same inputs always give byte-identical files.`;

const OPTIONS = {
  out: { type: "string", short: "o" },
  rate: { type: "string", short: "r" },
  force: { type: "boolean", short: "f" },
  random: { type: "string" },
  mutate: { type: "string" },
  seeds: { type: "string" },
  amount: { type: "string" },
  json: { type: "boolean" },
  quiet: { type: "boolean", short: "q" },
  port: { type: "string", short: "p" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

const out = (line = ""): void => {
  process.stdout.write(line + "\n");
};
const err = (line: string): void => {
  process.stderr.write(line + "\n");
};

function usage(message: string): never {
  throw new CliError(`${message}\nRun "ronin-audio --help" for usage.`, 2);
}

function sampleRate(values: Values): number {
  if (values.rate === undefined) return 48000;
  const rate = Number(values.rate);
  if (!/^\d+$/.test(values.rate) || rate < MIN_SAMPLE_RATE || rate > MAX_SAMPLE_RATE) {
    usage(`--rate must be a whole number from ${MIN_SAMPLE_RATE} to ${MAX_SAMPLE_RATE}`);
  }
  return rate;
}

function only(values: Values, command: string, allowed: (keyof Values)[]): void {
  for (const key of Object.keys(values) as (keyof Values)[]) {
    if (values[key] !== undefined && !allowed.includes(key)) usage(`--${key} does not apply to "${command}"`);
  }
}

const fmt = (v: number, digits: number, width: number): string => (Number.isFinite(v) ? v.toFixed(digits) : "-inf").padStart(width);

function printFailures(failures: Failure[]): void {
  for (const f of failures) {
    err(`  invalid ${f.preset}:`);
    for (const e of f.errors.slice(0, 8)) err(`    ${e}`);
    if (f.errors.length > 8) err(`    ... ${f.errors.length - 8} more`);
  }
}

/** Presets from files and folders: [label, preset] plus failures. */
function collect(paths: string[]): { presets: { label: string; preset: Preset }[]; failures: Failure[] } {
  const presets: { label: string; preset: Preset }[] = [];
  const failures: Failure[] = [];
  for (const p of paths) {
    if (existsSync(p) && lstatSync(p).isDirectory()) {
      const { jobs, failures: bad } = jobsFromFolder(p);
      for (const job of jobs) presets.push({ label: job.source ?? job.stem, preset: job.preset });
      failures.push(...bad);
    } else {
      const result = readPreset(p);
      if (result.ok) presets.push({ label: basename(p), preset: result.preset });
      else failures.push({ preset: safeText(p, 200), errors: result.errors });
    }
  }
  return { presets, failures };
}

function cmdRender(values: Values, positionals: string[]): number {
  only(values, "render", ["out", "rate", "force"]);
  if (positionals.length !== 1) usage(`render takes one preset file`);
  const file = positionals[0]!;
  const rate = sampleRate(values);
  const result = readPreset(file);
  if (!result.ok) {
    printFailures([{ preset: safeText(file, 200), errors: result.errors }]);
    return 1;
  }
  const target = values.out ?? `${slug(basename(file, extname(file)))}.wav`;
  if (existsSync(target)) {
    if (statSync(target).isDirectory()) throw new CliError(`${target} is a folder`);
    if (!values.force) throw new CliError(`${target} already exists; use --force to overwrite`);
  }
  const t0 = performance.now();
  const rendered = render(result.preset, rate);
  const ms = performance.now() - t0;
  writeAtomic(target, encodeWav(rendered.samples, rate, { loop: rendered.loop }));
  const s = measure(rendered.samples, rate);
  out(
    `${target}  ${result.preset.name}  ${(s.samples / rate).toFixed(3)} s  ${fmt(s.loudnessLufs, 1, 0)} LUFS  ` +
      `peak ${fmt(s.peakDbfs, 1, 0)} dBFS${rendered.loop ? "  loop" : ""}  ${ms.toFixed(1)} ms`,
  );
  return 0;
}

function cmdBatch(values: Values, positionals: string[]): number {
  only(values, "batch", ["out", "rate", "force", "random", "mutate", "seeds", "amount", "quiet"]);
  const rate = sampleRate(values);
  if (!values.out) usage("batch needs an output folder: -o <folder>");
  const modes = [positionals.length > 0, values.random !== undefined, values.mutate !== undefined].filter(Boolean).length;
  if (modes !== 1) usage("batch takes exactly one source: a preset folder, --random <category> or --mutate <preset.json>");
  if (positionals.length > 1) usage("batch takes one preset folder");
  if ((values.random !== undefined || values.mutate !== undefined) !== (values.seeds !== undefined)) {
    usage("--seeds goes with --random or --mutate, and they need it");
  }
  if (values.amount !== undefined && values.mutate === undefined) usage("--amount goes with --mutate");

  let jobs;
  let failures: Failure[] = [];
  let source;
  if (values.random !== undefined) {
    jobs = jobsFromRandom(values.random, parseSeeds(values.seeds!));
    source = { kind: "random" as const, category: values.random, seeds: values.seeds!.trim() };
  } else if (values.mutate !== undefined) {
    const amount = values.amount === undefined ? 0.15 : Number(values.amount);
    if (!(amount > 0 && amount <= 1)) usage("--amount must be a number above 0 and at most 1");
    const base = readPreset(values.mutate);
    if (!base.ok) {
      printFailures([{ preset: safeText(values.mutate, 200), errors: base.errors }]);
      return 1;
    }
    jobs = jobsFromMutations(base.preset, parseSeeds(values.seeds!), amount);
    source = { kind: "mutate" as const, base: basename(values.mutate), seeds: values.seeds!.trim(), amount };
  } else {
    ({ jobs, failures } = jobsFromFolder(positionals[0]!));
    source = { kind: "folder" as const };
  }
  if (jobs.length === 0) {
    printFailures(failures);
    throw new CliError("no valid presets to render");
  }
  const t0 = performance.now();
  let audio = 0;
  const manifest = runBatch(jobs, failures, values.out, rate, values.force === true, source, (line) => {
    audio += line.seconds;
    if (!values.quiet) {
      out(
        `  ${(line.stem + ".wav").padEnd(34)} ${line.seconds.toFixed(3).padStart(6)} s ` +
          `${(line.loudness === null ? "-inf" : line.loudness.toFixed(1)).padStart(6)} LUFS ` +
          `${line.peakDbfs.toFixed(1).padStart(6)} dBFS ${line.ms.toFixed(1).padStart(6)} ms`,
      );
    }
  });
  const seconds = (performance.now() - t0) / 1000;
  out(
    `${manifest.items.length} sounds (${audio.toFixed(1)} s of audio at ${rate} Hz) in ${seconds.toFixed(2)} s ` +
      `-> ${join(values.out, "manifest.json")}`,
  );
  if (failures.length > 0) {
    err(`${failures.length} preset(s) refused:`);
    printFailures(failures);
    return 1;
  }
  return 0;
}

function cmdValidate(values: Values, positionals: string[]): number {
  only(values, "validate", []);
  if (positionals.length === 0) usage("validate needs at least one preset file or folder");
  const { presets, failures } = collect(positionals);
  for (const p of presets) out(`  ok       ${p.label}  (${p.preset.category}, ${safeText(p.preset.name, 64)})`);
  printFailures(failures);
  out(`${presets.length} valid, ${failures.length} invalid`);
  return failures.length > 0 ? 1 : 0;
}

function cmdMeasure(values: Values, positionals: string[]): number {
  only(values, "measure", ["rate", "json"]);
  if (positionals.length === 0) usage("measure needs at least one preset file or folder");
  const rate = sampleRate(values);
  const { presets, failures } = collect(positionals);
  const rows = presets.map(({ label, preset }) => {
    const t0 = performance.now();
    const r = render(preset, rate);
    const ms = performance.now() - t0;
    const s = measure(r.samples, rate);
    return { label, name: preset.name, category: preset.category, loop: r.loop !== null, renderMs: ms, ...s };
  });
  if (values.json) {
    const round = (v: number, d: number): number | null => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
    const data = rows.map((r) => ({
      preset: r.label,
      name: r.name,
      category: r.category,
      sampleRate: rate,
      seconds: round(r.seconds, 4),
      loop: r.loop,
      peakDbfs: round(r.peakDbfs, 2),
      loudnessLufs: round(r.loudnessLufs, 2),
      dc: round(r.dc, 6),
      first: r.first,
      last: r.last,
      maxStepStart: round(r.maxStepStart, 6),
      maxStepEnd: round(r.maxStepEnd, 6),
      clipped: r.clipped,
      renderMs: round(r.renderMs, 2),
    }));
    out(JSON.stringify({ sampleRate: rate, presets: data, failures }, null, 2));
  } else {
    out(`${"preset".padEnd(34)} ${"sec".padStart(6)} ${"LUFS".padStart(6)} ${"peak".padStart(6)} ${"DC".padStart(8)} ${"clip".padStart(4)} ${"ms".padStart(6)}`);
    for (const r of rows) {
      out(
        `${r.label.slice(0, 34).padEnd(34)} ${r.seconds.toFixed(3).padStart(6)} ${fmt(r.loudnessLufs, 1, 6)} ` +
          `${fmt(r.peakDbfs, 1, 6)} ${r.dc.toFixed(5).padStart(8)} ${String(r.clipped).padStart(4)} ${r.renderMs.toFixed(1).padStart(6)}`,
      );
    }
    printFailures(failures);
  }
  return failures.length > 0 ? 1 : 0;
}

async function cmdServe(values: Values, positionals: string[]): Promise<number> {
  only(values, "serve", ["port"]);
  if (positionals.length > 0) usage("serve takes no file arguments");
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (values.port !== undefined && !/^\d{1,5}$/.test(values.port)) usage("--port must be a whole number");
  const root = resolve(fileURLToPath(new URL("../../dist-app/", import.meta.url)));
  const server = await serve({ root, port });
  out(`Ronin Audio web tool: http://${HOST}:${port}/  (Ctrl+C to stop)`);
  await new Promise<void>((done) => {
    const stop = (): void => {
      server.close(() => done());
      server.closeAllConnections();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    err(`ronin-audio: ${(e as Error).message}\nRun "ronin-audio --help" for usage.`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    out(VERSION);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help || command === "help" || command === undefined) {
    out(HELP);
    return command === undefined && !values.help ? 2 : 0;
  }
  try {
    switch (command) {
      case "render":
        return cmdRender(values, rest);
      case "batch":
        return cmdBatch(values, rest);
      case "validate":
        return cmdValidate(values, rest);
      case "measure":
        return cmdMeasure(values, rest);
      case "serve":
        return await cmdServe(values, rest);
      default:
        usage(`unknown command "${safeText(command, 40)}"`);
    }
  } catch (e) {
    if (e instanceof CliError) {
      err(`ronin-audio: ${e.message}`);
      return e.exitCode;
    }
    const code = (e as NodeJS.ErrnoException).code;
    err(`ronin-audio: ${code ? `${code}: ` : ""}${(e as Error).message}`);
    if (process.env.RONIN_AUDIO_DEBUG) err(String((e as Error).stack));
    return 1;
  }
}

/** True when this file is the program being run (npm links the bin, so compare real paths). */
function isEntry(): boolean {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isEntry()) {
  process.stdout.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EPIPE") process.exit(0);
  });
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      err(`ronin-audio: ${(e as Error).message}`);
      process.exitCode = 1;
    },
  );
}
