/**
 * Writes godot/tests/fixtures/core.json: exact expected values (IEEE-754 bit patterns as hex) of the
 * deterministic building blocks, computed by the TypeScript core. godot/tests/run_tests.gd checks that
 * the GDScript port reproduces every one of them bit for bit.
 *
 *   node scripts/gen-godot-fixtures.ts           write the file
 *   node scripts/gen-godot-fixtures.ts --check   exit 1 if the file is out of date
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { dmath, hash32, kWeighting, loudness, parsePreset, PRESET_FORMAT, PRESET_VERSION, render, Rng } from "../src/core/index.ts";

export const FIXTURE_PATH = fileURLToPath(new URL("../godot/tests/fixtures/core.json", import.meta.url));

function hex(x: number): string {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x, false);
  return b.getBigUint64(0, false).toString(16).padStart(16, "0");
}

type Case = [string, string]; // [input bits, output bits]

/** x = m * 2^e exactly, for a positive finite double. */
function decompose(x: number): { m: bigint; e: number } {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x, false);
  const bits = b.getBigUint64(0, false);
  const be = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  return be === 0 ? { m: frac, e: -1074 } : { m: frac | (1n << 52n), e: be - 1075 };
}

/**
 * Number texts and the double JavaScript's JSON.parse reads from each (correctly rounded, ties to even).
 * The GDScript reader (godot/addons/ronin_audio/rjson.gd) must read the same double from every text.
 */
function jsonNumbers(): Case[] {
  const texts: string[] = [
    "0", "-0", "0.0", "-0.0", "0e-999", "1", "-1", "0.1", "0.2", "0.3", "1e23", "1e22", "9007199254740993", "9007199254740995",
    "1.7976931348623157e308", "1.7976931348623158e308", "1.7976931348623159e308", "2e308", "1e309", "8.98846567431158e307",
    "4.9e-324", "5e-324", "2.4703282292062328e-324", "2.4703282292062327e-324", "1e-324", "2.2250738585072011e-308",
    "2.2250738585072012e-308", "2.2250738585072014e-308", "7.038531e-26", "123456789012345678901234567890", "1e-400",
    "1.00000000000000011102230246251565404236316680908203125", "1.00000000000000011102230246251565404236316680908203124",
    "1.00000000000000011102230246251565404236316680908203126", "440.00005", "0.00005", "19999.99995", "1E2", "1e+2", "-1e-2",
    "4.4e999999999999", "1e-999999999999", "0.000000000000000000000000000000000001", "100000000000000000000000000000000000000",
  ];
  // Exact midpoints between neighbouring doubles (ties: round half to even), and decimals just above and
  // just below them, for doubles from the smallest subnormal up to about 2^60.
  const rng = new Rng(20261226, 9);
  const u32 = (): number => rng.nextU32();
  const tie = (x: number): void => {
    const { m, e } = decompose(x);
    const odd = 2n * m + 1n; // midpoint = odd * 2^(e - 1)
    let digits: string;
    let exp10: number;
    if (e - 1 >= 0) {
      digits = (odd << BigInt(e - 1)).toString();
      exp10 = 0;
    } else {
      digits = (odd * 5n ** BigInt(1 - e)).toString();
      exp10 = e - 1;
    }
    texts.push(`${digits}e${exp10}`, `${digits}1e${exp10 - 1}`, `${(BigInt(digits) - 1n).toString()}9e${exp10 - 1}`);
  };
  for (const x of [Number.MIN_VALUE, 2 * Number.MIN_VALUE, 2.2250738585072009e-308, 2.2250738585072014e-308, 1, 0.1, 440]) tie(x);
  for (let i = 0; i < 120; i++) {
    const b = new DataView(new ArrayBuffer(8));
    b.setUint32(0, ((1023 - 60 + (u32() % 120)) << 20) | (u32() & 0xfffff), false);
    b.setUint32(4, u32(), false);
    tie(b.getFloat64(0, false));
  }
  // Random decimals: 1 to 25 significant digits, exponents across the whole range, several spellings.
  for (let i = 0; i < 600; i++) {
    const nd = 1 + (u32() % 25);
    let digits = String(1 + (u32() % 9));
    for (let k = 1; k < nd; k++) digits += String(u32() % 10);
    const sign = u32() % 4 === 0 ? "-" : "";
    const e = (u32() % 660) - 340;
    const form = u32() % 3;
    if (form === 0 || Math.abs(e) > 30) texts.push(`${sign}${digits[0]}${nd > 1 ? "." + digits.slice(1) : ""}e${e}`);
    else if (form === 1) texts.push(`${sign}${digits}e${e - nd}`);
    else {
      const point = e + 1; // digits[0] sits at 10^e
      const text = point <= 0 ? "0." + "0".repeat(-point) + digits : point >= nd ? digits + "0".repeat(point - nd) : digits.slice(0, point) + "." + digits.slice(point);
      texts.push(sign + text);
    }
  }
  return texts.map((t) => [t, hex(JSON.parse(t) as number)]);
}

function cases(inputs: number[], f: (x: number) => number): Case[] {
  return inputs.map((x) => [hex(x), hex(f(x))]);
}

export function generate(): string {
  const phases: number[] = [];
  for (let i = 0; i < 200; i++) phases.push(i / 199 - 0.5 + i * 0.0137);
  phases.push(0, 0.25, 0.5, 0.75, 1, -0.25, 1e-9, 123.456);
  const exps: number[] = [];
  for (let i = 0; i < 200; i++) exps.push((i - 100) * 0.3711);
  exps.push(0, 0.5, -0.5, 63.9, -63.9, 70, -70);
  const logs: number[] = [];
  for (let i = 1; i <= 200; i++) logs.push(i * i * 0.0123 + 1e-7 * i);
  logs.push(1, 2, 0.5, 1e-12, 3.5e7);
  const tans = [0.001, 0.01, 0.05, 0.1, 0.2, 0.3, 0.4, 0.45, 0.49, 38.13547087602444 / 44100, 1681.974450955533 / 48000];
  const dbs = [-70, -48, -18, -1, 0, 3.999843853973347, 6, 12, 36, -0.691];
  const curves: Case[] = [];
  for (const c of [-1, -0.5, 0, 0.3, 1]) {
    const r = dmath.curveRatio(c);
    for (const t of [0, 0.1, 0.5, 0.9, 1]) curves.push([hex(c) + ":" + hex(t), hex(dmath.curve(t, r))]);
  }
  const constants: Record<string, string> = {
    TWO_PI: hex(dmath.TWO_PI),
    LN2: hex(dmath.LN2),
    LOG2E: hex(dmath.LOG2E),
    LOG2_10: hex(dmath.LOG2_10),
    SQRT2: hex(dmath.SQRT2),
    DB_TO_LOG2: hex(dmath.DB_TO_LOG2),
    LOG2_TO_DB: hex(dmath.LOG2_TO_DB),
  };
  const kw: Record<string, string[]> = {};
  for (const fs of [44100, 48000]) {
    const [s, h] = kWeighting(fs);
    kw[String(fs)] = [s.b0, s.b1, s.b2, s.a1, s.a2, h.b0, h.b1, h.b2, h.a1, h.a2].map(hex);
  }
  // A test signal for loudness: a decaying 1 kHz sine plus a deterministic ramp, 0.3 s and 1.3 s long.
  const loud: Record<string, string> = {};
  for (const [name, seconds] of [["short", 0.3], ["long", 1.3]] as const) {
    for (const fs of [44100, 48000]) {
      const n = Math.floor(seconds * fs);
      const x = new Float64Array(n);
      for (let i = 0; i < n; i++) x[i] = dmath.sin2pi((1000 * i) / fs) * (1 - i / n) * 0.5 + (i % 100) / 1000;
      loud[`${name}-${fs}`] = hex(loudness(x, fs));
    }
  }
  // Loudness normalisation whose gain moves quiet blocks across the absolute gate, so the gain is measured
  // again (the quiet sines of tests/unit/quality.test.ts; at -48 dB nothing passes the gate before the
  // gain): the final gain, bit for bit.
  const loudnessGain: Record<string, string> = {};
  for (const [db, fs] of [[-30, 44100], [-30, 48000], [-48, 48000]] as const) {
    const quiet = parsePreset({
      format: PRESET_FORMAT,
      version: PRESET_VERSION,
      voices: [{ wave: "sine", freq: 440, gain: db, env: { attack: 0.01, decay: 0.1, sustain: 0.5, sustainTime: 0.3, release: 0.2 } }],
      master: { gain: db },
    });
    if (!quiet.ok) throw new Error(quiet.errors.join("; "));
    loudnessGain[`sine${db}dB-${fs}`] = hex(render(quiet.preset, fs).normGain);
  }
  const rng: Record<string, number[]> = {};
  for (const [seed, stream] of [[0, 0], [1, 1], [4294967295, 7], [123456789, 3]] as const) {
    const r = new Rng(seed, stream);
    const vals: number[] = [];
    for (let i = 0; i < 8; i++) vals.push(r.nextU32());
    rng[`${seed}:${stream}`] = vals;
  }
  const hashes: [number, number][] = [0, 1, 2, 0xdeadbeef, 4294967295, 123456789].map((x) => [x, hash32(x)]);
  const fixture = {
    note: "Generated by scripts/gen-godot-fixtures.ts from the TypeScript core. Values are IEEE-754 bit patterns in hex.",
    constants,
    sin2pi: cases(phases, dmath.sin2pi),
    exp2: cases(exps, dmath.exp2),
    log2: cases(logs, dmath.log2),
    tanPi: cases(tans, dmath.tanPi),
    dbToGain: cases(dbs, dmath.dbToGain),
    snap: cases([0.37255, 1234.56789, -3.14159, 0.1 + 0.2, 19999.99996], dmath.snap),
    curve: curves,
    softClip: cases([-4, -3, -1.5, -0.2, 0, 0.7, 2.9, 3, 10], dmath.softClip),
    kWeighting: kw,
    loudness: loud,
    loudnessGain,
    rng,
    hash32: hashes,
    jsonNumbers: jsonNumbers(),
  };
  return JSON.stringify(fixture, null, 1) + "\n";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = generate();
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(FIXTURE_PATH, "utf8");
    } catch {
      current = "";
    }
    if (current !== text) {
      console.error("godot/tests/fixtures/core.json is out of date: run node scripts/gen-godot-fixtures.ts");
      process.exit(1);
    }
    console.log("core.json is current");
  } else {
    mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
    writeFileSync(FIXTURE_PATH, text);
    console.log("wrote", FIXTURE_PATH);
  }
}
