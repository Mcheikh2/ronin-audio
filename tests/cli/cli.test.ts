/** End-to-end tests of the command line: real processes, real files under .scratch/. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  canonicalJson,
  decodeWav,
  encodeWav,
  generatePreset,
  int16Samples,
  mutatePreset,
  parsePresetText,
  render,
  toInt16,
} from "../../src/core/index.ts";
import { presetFiles, PRESETS_DIR, ROOT, scratchDir } from "../helpers.ts";

const { dir, cleanup } = scratchDir("cli");
after(cleanup);

function cli(...args: string[]): { code: number | null; out: string; err: string } {
  const r = spawnSync(process.execPath, [join(ROOT, "src/cli/main.ts"), ...args], { cwd: dir, encoding: "utf8", timeout: 120000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const sha = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");

function snapshot(folder: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const name of readdirSync(folder).sort()) m.set(name, sha(readFileSync(join(folder, name))));
  return m;
}

interface Item {
  file: string;
  preset: string | null;
  presetFile: string | null;
  name: string;
  category: string;
  seed: number;
  presetSeed: number;
  presetHash: string;
  sampleRate: number;
  samples: number;
  loop: { start: number; end: number } | null;
  loudnessLufs: number | null;
  wavSha256: string;
}

test("help, version and usage errors", () => {
  const help = cli("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /ronin-audio batch --random <category>/);
  assert.match(cli("--version").out.trim(), /^\d+\.\d+\.\d+$/);
  assert.equal(cli().code, 2);
  for (const args of [
    ["frobnicate"],
    ["batch", PRESETS_DIR, "--bogus"],
    ["batch", PRESETS_DIR],
    ["batch", PRESETS_DIR, "--random", "laser", "--seeds", "1", "-o", "x"],
    ["batch", "--random", "laser", "-o", "x"],
    ["batch", "--random", "lasr", "--seeds", "1", "-o", "x"],
    ["batch", "--random", "laser", "--seeds", "5-1", "-o", "x"],
    ["batch", "--random", "laser", "--seeds", "1-10001", "-o", "x"],
    ["batch", "--random", "laser", "--seeds", "4294967296", "-o", "x"],
    ["batch", "--random", "laser", "--seeds", "a,b", "-o", "x"],
    ["batch", "--mutate", "p.json", "--seeds", "1", "--amount", "2", "-o", "x"],
    ["render", join(PRESETS_DIR, "ui/tick.json"), "--rate", "7999"],
    ["render", join(PRESETS_DIR, "ui/tick.json"), "--rate", "44100.5"],
    ["render"],
    ["validate"],
    ["validate", "--json", "x"],
    ["serve", "--port", "http"],
  ]) {
    const r = cli(...args);
    assert.equal(r.code, 2, `${args.join(" ")}: exit ${r.code}\n${r.err}`);
    assert.ok(r.err.length > 0 && !/\n\s+at /.test(r.err), `${args.join(" ")}: needs a message and no stack trace`);
  }
  assert.ok(!existsSync(join(dir, "x")), "a refused command must not create its output folder");
});

test("batch from the preset folder: one WAV per preset, manifest with seeds and hashes, exact samples", () => {
  const out = join(dir, "all-48k");
  const r = cli("batch", PRESETS_DIR, "-o", out, "--rate", "48000");
  assert.equal(r.code, 0, r.err);
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as { format: string; sampleRate: number; items: Item[]; failures: unknown[] };
  assert.equal(manifest.format, "ronin-audio-batch");
  assert.equal(manifest.sampleRate, 48000);
  assert.deepEqual(manifest.failures, []);
  const files = presetFiles();
  assert.equal(manifest.items.length, files.length);
  assert.equal(readdirSync(out).filter((f) => f.endsWith(".wav")).length, files.length);
  const byPreset = new Map(manifest.items.map((i) => [i.preset, i]));
  for (const [file, text] of files) {
    const item = byPreset.get(file);
    assert.ok(item, `no manifest item for ${file}`);
    if (!item) continue;
    const parsed = parsePresetText(text);
    assert.ok(parsed.ok);
    if (!parsed.ok) continue;
    assert.equal(item.presetHash, "sha256:" + sha(canonicalJson(parsed.preset)));
    assert.equal(item.seed, parsed.preset.seed);
    const wav = readFileSync(join(out, item.file));
    assert.equal(item.wavSha256, sha(wav));
    const expected = render(parsed.preset, 48000);
    const ints = int16Samples(wav);
    assert.equal(ints.length, expected.samples.length);
    for (let i = 0; i < ints.length; i++) {
      if (ints[i] !== toInt16(expected.samples[i]!)) assert.fail(`${file}: sample ${i} differs`);
    }
    assert.deepEqual(decodeWav(wav).loop, expected.loop, `${file}: loop points`);
    assert.equal(item.samples, expected.samples.length);
  }
});

test("batches are byte-identical when repeated", () => {
  const a = join(dir, "rep-a");
  const b = join(dir, "rep-b");
  assert.equal(cli("batch", PRESETS_DIR, "-o", a, "-q", "--rate", "44100").code, 0);
  assert.equal(cli("batch", PRESETS_DIR, "-o", b, "-q", "--rate", "44100").code, 0);
  assert.deepEqual(snapshot(a), snapshot(b));
});

test("existing files are never overwritten without --force", () => {
  const out = join(dir, "guard");
  assert.equal(cli("batch", "--random", "hit", "--seeds", "1-3", "-o", out, "-q").code, 0);
  writeFileSync(join(out, "hit-2.wav"), "my own file");
  const before = snapshot(out);
  const r = cli("batch", "--random", "hit", "--seeds", "1-3", "-o", out, "-q");
  assert.equal(r.code, 1);
  assert.match(r.err, /already exist.*--force/);
  assert.deepEqual(snapshot(out), before, "a refused batch must not touch any file");
  assert.equal(cli("batch", "--random", "hit", "--seeds", "1-3", "-o", out, "-q", "--force").code, 0);
  assert.notEqual(readFileSync(join(out, "hit-2.wav"), "utf8"), "my own file");
  const one = join(out, "one.wav");
  writeFileSync(one, "keep");
  assert.equal(cli("render", join(PRESETS_DIR, "ui/tick.json"), "-o", one).code, 1);
  assert.equal(readFileSync(one, "utf8"), "keep");
  assert.equal(cli("render", join(PRESETS_DIR, "ui/tick.json"), "-o", one, "--force").code, 0);
  assert.ok(readdirSync(out).every((f) => !f.includes(".tmp-")), "no temporary files left behind");
});

test("seeded random batches write their presets; re-rendering those presets gives the same WAVs", () => {
  const out = join(dir, "random");
  const r = cli("batch", "--random", "laser", "--seeds", "10-14,", "-o", out, "-q");
  assert.equal(r.code, 2, "a trailing comma is a usage error");
  assert.equal(cli("batch", "--random", "laser", "--seeds", "10-14", "-o", out, "-q").code, 0);
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as { items: Item[]; source: unknown };
  assert.deepEqual(manifest.source, { kind: "random", category: "laser", seeds: "10-14" });
  assert.deepEqual(manifest.items.map((i) => i.seed), [10, 11, 12, 13, 14]);
  for (const item of manifest.items) {
    const preset = generatePreset("laser", item.seed);
    assert.equal(item.presetHash, "sha256:" + sha(canonicalJson(preset)));
    const saved = parsePresetText(readFileSync(join(out, item.presetFile!), "utf8"));
    assert.ok(saved.ok);
    if (saved.ok) assert.equal(canonicalJson(saved.preset), canonicalJson(preset));
    assert.equal(item.wavSha256, sha(encodeWav(render(preset, 48000).samples, 48000)));
  }
  const again = join(dir, "random-again");
  assert.equal(cli("batch", out, "-o", again, "-q").code, 0);
  const second = JSON.parse(readFileSync(join(again, "manifest.json"), "utf8")) as { items: Item[] };
  assert.deepEqual(second.items.map((i) => i.wavSha256).sort(), manifest.items.map((i) => i.wavSha256).sort());
});

test("seeded mutations of one preset", () => {
  const out = join(dir, "mutate");
  const base = join(PRESETS_DIR, "pickup/coin-bright.json");
  assert.equal(cli("batch", "--mutate", base, "--seeds", "1,2,3", "--amount", "0.3", "-o", out, "-q").code, 0);
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as { items: Item[] };
  const parsed = parsePresetText(readFileSync(base, "utf8"));
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  manifest.items.forEach((item, i) => {
    const m = mutatePreset(parsed.preset, i + 1, 0.3);
    m.name = `${parsed.preset.name} m${i + 1}`;
    assert.equal(item.seed, i + 1);
    assert.equal(item.presetHash, "sha256:" + sha(canonicalJson(m)));
    assert.equal(item.file, `coin-bright-m${i + 1}.wav`);
  });
});

test("invalid presets in a folder are reported, the valid ones still render, exit code 1", () => {
  const src = join(dir, "mixed");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "good.json"), readFileSync(join(PRESETS_DIR, "jump/spring-hop.json")));
  writeFileSync(join(src, "broken.json"), "{ not json");
  writeFileSync(join(src, "evil.json"), JSON.stringify({ format: "ronin-audio-preset", version: 1, name: "\u001b[2Jwipe", __proto__x: 1 }));
  writeFileSync(join(src, "huge.json"), " ".repeat(70 * 1024));
  writeFileSync(join(src, "notes.txt"), "ignored");
  const out = join(dir, "mixed-out");
  const r = cli("batch", src, "-o", out, "-q");
  assert.equal(r.code, 1);
  assert.ok(!r.err.includes("\u001b"), "control characters from a preset must not reach the terminal");
  assert.match(r.err, /3 preset\(s\) refused/);
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as { items: Item[]; failures: { preset: string; errors: string[] }[] };
  assert.equal(manifest.items.length, 1);
  assert.deepEqual(manifest.failures.map((f) => f.preset).sort(), ["broken.json", "evil.json", "huge.json"]);
  const v = cli("validate", src);
  assert.equal(v.code, 1);
  assert.match(v.out, /1 valid, 3 invalid/);
});

test("preset names cannot steer files out of the output folder", () => {
  const src = join(dir, "names");
  mkdirSync(src, { recursive: true });
  const names = ["../../escape", "..\\..\\escape", "CON", "a/b:c*d?e", "", "...", "名前"];
  names.forEach((name, i) => {
    writeFileSync(join(src, `p${i}.json`), JSON.stringify({ format: "ronin-audio-preset", version: 1, name, category: "ui", seed: i }));
  });
  const out = join(dir, "names-out");
  assert.equal(cli("batch", src, "-o", out, "-q").code, 0);
  const written = readdirSync(out).sort();
  for (const f of written) assert.match(f, /^[a-z0-9-]+\.(wav|json)$/);
  assert.equal(written.filter((f) => f.endsWith(".wav")).length, names.length);
  assert.ok(!existsSync(join(dir, "escape.wav")) && !existsSync(join(ROOT, "escape.wav")));
});

test("measure prints loudness and peak; --json is machine-readable", () => {
  const r = cli("measure", join(PRESETS_DIR, "ui"), "--json", "--rate", "44100");
  assert.equal(r.code, 0, r.err);
  const data = JSON.parse(r.out) as { presets: { loudnessLufs: number; peakDbfs: number; clipped: number }[] };
  assert.ok(data.presets.length >= 5);
  for (const p of data.presets) {
    assert.ok(Math.abs(p.loudnessLufs + 18) < 0.05 || p.peakDbfs <= -0.99);
    assert.equal(p.clipped, 0);
  }
  const table = cli("measure", join(PRESETS_DIR, "laser/coil-snap.json"));
  assert.equal(table.code, 0);
  assert.match(table.out, /coil-snap\.json\s+0\.\d{3}\s+-18\.0/);
});

test("output to a path that is a file is refused", () => {
  const file = join(dir, "plain-file");
  writeFileSync(file, "x");
  const r = cli("batch", "--random", "ui", "--seeds", "1", "-o", file);
  assert.equal(r.code, 1);
  assert.match(r.err, /is a file, not a folder/);
  assert.equal(statSync(file).size, 1);
});

test("folders are read 8 levels deep and no deeper; oversized preset files are refused unread", () => {
  const root = join(dir, "deep");
  const level8 = join(root, "1", "2", "3", "4", "5", "6", "7", "8");
  const level9 = join(level8, "9");
  mkdirSync(level9, { recursive: true });
  const preset = (name: string): string => JSON.stringify({ format: "ronin-audio-preset", version: 1, name, category: "ui", seed: 3 });
  writeFileSync(join(level8, "eight.json"), preset("Eight"));
  writeFileSync(join(level9, "nine.json"), preset("Nine"));
  writeFileSync(join(root, "huge.json"), preset("Huge") + " ".repeat(64 * 1024));
  const out = join(dir, "deep-out");
  const r = cli("batch", root, "-o", out, "-q");
  assert.equal(r.code, 1, "the oversized file is a failure");
  assert.match(r.err, /huge\.json:\s+larger than 65536 bytes/);
  const written = readdirSync(out).filter((f) => f.endsWith(".wav"));
  assert.deepEqual(written, ["ui-eight.wav"]);
});

test("a directory link or junction inside an input folder is skipped", () => {
  const root = join(dir, "linked-in");
  const outside = join(dir, "linked-target");
  mkdirSync(root, { recursive: true });
  mkdirSync(outside, { recursive: true });
  const preset = (name: string): string => JSON.stringify({ format: "ronin-audio-preset", version: 1, name, category: "ui", seed: 5 });
  writeFileSync(join(root, "inside.json"), preset("Inside"));
  writeFileSync(join(outside, "outside.json"), preset("Outside"));
  // A junction on Windows (no administrator rights needed); a directory symbolic link elsewhere.
  symlinkSync(outside, join(root, "linked"), "junction");
  const v = cli("validate", root);
  assert.equal(v.code, 0, v.err);
  assert.match(v.out, /1 valid/);
  const out = join(dir, "linked-out");
  const r = cli("batch", root, "-o", out, "-q");
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(readdirSync(out).filter((f) => f.endsWith(".wav")), ["ui-inside.wav"]);
});

test("a folder of 10000 preset files is read; one more file and the folder is refused before any file is read", () => {
  const root = join(dir, "ten-thousand");
  mkdirSync(root, { recursive: true });
  const text = JSON.stringify({ format: "ronin-audio-preset", version: 1 });
  for (let i = 0; i < 10000; i++) writeFileSync(join(root, `p${String(i).padStart(5, "0")}.json`), text);
  const run = (...args: string[]): { code: number | null; out: string; err: string } => {
    const r = spawnSync(process.execPath, [join(ROOT, "src/cli/main.ts"), ...args], { cwd: dir, encoding: "utf8", timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const ok = run("validate", root);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.out, /^10000 valid, 0 invalid\r?$/m);
  writeFileSync(join(root, "p10000.json"), text);
  const v = run("validate", root);
  assert.equal(v.code, 1);
  assert.match(v.err, /more than 10000 preset files/);
  assert.doesNotMatch(v.out, /valid/, "no file was read");
  const out = join(dir, "ten-thousand-out");
  const b = run("batch", root, "-o", out, "-q");
  assert.equal(b.code, 1);
  assert.match(b.err, /more than 10000 preset files/);
  assert.equal(existsSync(join(out, "manifest.json")), false, "nothing was rendered");
});

