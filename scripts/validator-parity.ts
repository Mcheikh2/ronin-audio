/**
 * Validator parity: the same preset files read by the TypeScript validator (exactly as
 * `ronin-audio validate` and `batch` read them) and by the Godot runtime (exactly as
 * RoninAudio.load_stream() reads them), compared case by case.
 *
 *   node scripts/validator-parity.ts [--keep] [--list] [--all] [--godot-project=<folder>]
 *
 * --keep leaves the corpus in scratch/validator-parity/ (it is deleted otherwise); --list prints every case;
 * --all prints every difference (the first 60 otherwise); --godot-project runs another copy of the Godot
 * project (it needs addons/ronin_audio/ and tests/validator_parity.gd), for example an older release of
 * the addon, to measure how far it was from the TypeScript validator.
 *
 * Needs Godot 4.5. In the RONIN workspace, source tools/env.sh first: Godot then runs through
 * tools/godot-iso.sh ($GODOT_ISO). Elsewhere set GODOT to a Godot 4.5 binary.
 *
 * The corpus is written fresh on every run and is the same every time (seeded): the bundled and example
 * presets, the same presets written in other layouts and number spellings, JSON syntax at and past the
 * edges of the grammar, every schema field at and past its limits, invalid UTF-8, size limits, numbers
 * crafted to land on both sides of the 1/10000 snapping grid, long random numbers, and seeded random edits
 * of the bundled presets. For each file the test compares:
 *   1. the decision (accepted or refused);
 *   2. for a preset both accept, the normalised preset, field by field, every number as its IEEE-754 bits;
 *   3. for a preset both refuse for its content, the fields the errors name.
 * A preset refused for its JSON by one runtime and for its content by the other is a difference too, except
 * for three kinds of input that a Godot string or the GDScript reader cannot hold (a \u0000 escape, a lone
 * UTF-16 surrogate, nesting past 64 levels); those cases are tagged in the corpus, and the decision must
 * still agree. Exit code 0 only when nothing differs.
 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dmath, PRESET_SCHEMA, type Field } from "../src/core/index.ts";
import { readPreset } from "../src/cli/batch.ts";
import { runGodot } from "./godot.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = join(root, "scratch", "validator-parity");
const casesDir = join(scratch, "cases");
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const list = args.includes("--list");
const all = args.includes("--all");
const projectArg = args.find((a) => a.startsWith("--godot-project="));
const godotProject = projectArg ? resolve(root, projectArg.slice("--godot-project=".length)) : join(root, "godot");

/** Inputs a Godot string or the GDScript reader cannot hold: refused at the JSON stage in Godot. */
type StageTag = "nul-escape" | "lone-surrogate" | "deep-nesting";
interface Case {
  group: string;
  label: string;
  bytes: Uint8Array;
  stage?: StageTag;
}

const cases: Case[] = [];
const utf8 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "utf8"));
const add = (group: string, label: string, content: string | Uint8Array, stage?: StageTag): void => {
  cases.push({ group, label, bytes: typeof content === "string" ? utf8(content) : content, stage });
};

// ------------------------------------------------------------------------------------------------ helpers

/** Deterministic xorshift32, so the corpus is the same on every run. */
function rng(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

function bitsOf(x: number): bigint {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x, false);
  return b.getBigUint64(0, false);
}

function fromBits(bits: bigint): number {
  const b = new DataView(new ArrayBuffer(8));
  b.setBigUint64(0, bits, false);
  return b.getFloat64(0, false);
}

const nextUp = (x: number): number => fromBits(bitsOf(x) + 1n); // positive x only
const nextDown = (x: number): number => fromBits(bitsOf(x) - 1n);

/** x = m * 2^e exactly, for a positive finite double. */
function decompose(x: number): { m: bigint; e: number } {
  const bits = bitsOf(x);
  const be = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  return be === 0 ? { m: frac, e: -1074 } : { m: frac | (1n << 52n), e: be - 1075 };
}

/** A decimal string strictly above the exact midpoint of the adjacent positive doubles a < b, by less
 * than one part in 10^(digits - 1): JSON.parse rounds it up to b, while a parser that keeps fewer digits
 * sees a value at or below the midpoint. */
function aboveMidpoint(a: number, b: number, digits = 30): string {
  const A = decompose(a);
  const B = decompose(b);
  const e = Math.min(A.e, B.e);
  const sum = (A.m << BigInt(A.e - e)) + (B.m << BigInt(B.e - e));
  const e2 = e - 1; // midpoint = sum * 2^e2
  let s: string;
  let pointExp: number; // value = 0.s * 10^pointExp
  if (e2 >= 0) {
    s = (sum << BigInt(e2)).toString();
    pointExp = s.length;
  } else {
    s = (sum * 5n ** BigInt(-e2)).toString();
    pointExp = s.length + e2; // sum * 5^-e2 / 10^-e2
  }
  const padded = s.length >= digits ? s.slice(0, digits) : s + "0".repeat(digits - s.length);
  const kept = (BigInt(padded) + 1n).toString();
  const exp10 = pointExp - digits + (kept.length - digits);
  return `${kept.length > digits ? kept.slice(0, digits) : kept}e${exp10}`;
}

/** Serialise a value, numbers written by fmt; keys in insertion order (or reversed). */
function serialize(v: unknown, fmt: (n: number) => string, indent = "", eol = "\n", reverse = false, depth = 0): string {
  const pad = (d: number): string => (indent ? eol + indent.repeat(d) : "");
  const sep = indent ? ": " : ":";
  if (typeof v === "number") return fmt(v);
  if (typeof v === "string" || typeof v === "boolean" || v === null) return JSON.stringify(v);
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    return "[" + v.map((x) => pad(depth + 1) + serialize(x, fmt, indent, eol, reverse, depth + 1)).join(",") + pad(depth) + "]";
  }
  const keys = Object.keys(v as object);
  if (reverse) keys.reverse();
  if (keys.length === 0) return "{}";
  return "{" + keys.map((k) => pad(depth + 1) + JSON.stringify(k) + sep + serialize((v as Record<string, unknown>)[k], fmt, indent, eol, reverse, depth + 1)).join(",") + pad(depth) + "}";
}

function presetFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (lstatSync(p).isDirectory()) out.push(...presetFiles(p));
    else if (name.endsWith(".json")) out.push(p);
  }
  return out;
}

/** Every leaf field of the schema with its path, e.g. ["voices", 0, "env", "attack"]. */
function leaves(field: Field, path: (string | number)[] = []): { path: (string | number)[]; field: Field }[] {
  if (field.kind === "object") return Object.entries(field.fields).flatMap(([k, f]) => leaves(f, [...path, k]));
  if (field.kind === "array" && field.of.kind === "object") return leaves(field.of, [...path, 0]);
  return [{ path, field }];
}

function setPath(obj: Record<string, unknown>, path: (string | number)[], value: unknown): void {
  let cur: Record<string | number, unknown> = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i]!;
    if (cur[k] === undefined || cur[k] === null || typeof cur[k] !== "object") cur[k] = typeof path[i + 1] === "number" ? [] : {};
    cur = cur[k] as Record<string | number, unknown>;
  }
  cur[path[path.length - 1]!] = value;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const pathText = (path: (string | number)[]): string => path.map((p) => (typeof p === "number" ? `[${p}]` : p)).join(".").replace(/\.\[/g, "[");

// ------------------------------------------------------------------------------------------------ corpus

const bundled = presetFiles(join(root, "presets"));
const examples = presetFiles(join(root, "examples", "presets"));
for (const f of [...bundled, ...examples]) add("bundled", f.slice(root.length + 1).replace(/\\/g, "/"), new Uint8Array(readFileSync(f)));

// The same presets in other layouts and number spellings (each must give the same preset as the file).
const firstOfEach = new Map<string, string>();
for (const f of bundled) {
  const cat = f.split(/[\\/]/).at(-2)!;
  if (!firstOfEach.has(cat)) firstOfEach.set(cat, f);
}
const spellings: [string, (n: number) => string][] = [
  ["exponent", (n) => n.toExponential()],
  ["upper-E", (n) => n.toExponential().toUpperCase().replace("E+", "E")],
  ["trailing zeros", (n) => (Number.isInteger(n) ? n.toFixed(1) : n.toFixed(12))],
  ["10-digit precision", (n) => n.toPrecision(10)],
  ["shifted exponent", (n) => (n === 0 ? "0e5" : `${Math.round(n * 1e4)}e-4`)],
];
for (const [cat, f] of firstOfEach) {
  const text = readFileSync(f, "utf8");
  const obj = JSON.parse(text) as unknown;
  const plain = (n: number): string => String(n);
  add("layout", `${cat}: minified`, serialize(obj, plain));
  add("layout", `${cat}: four spaces`, serialize(obj, plain, "    "));
  add("layout", `${cat}: tabs`, serialize(obj, plain, "\t"));
  add("layout", `${cat}: CRLF`, text.replace(/\n/g, "\r\n"));
  add("layout", `${cat}: byte order mark`, "\ufeff" + text);
  add("layout", `${cat}: keys reversed`, serialize(obj, plain, "  ", "\n", true));
  for (const [name, fmt] of spellings) add("layout", `${cat}: numbers in ${name}`, serialize(obj, fmt, "  "));
}

// JSON syntax at and past the edges of the grammar, inside an otherwise valid preset.
const BASE = '{"format":"ronin-audio-preset","version":1,"name":"Edge","voices":[{"freq":440,"gain":-6,"arp":{"steps":[0,4,7]}}],"master":{"loop":false}}';
const at = (find: string, replace: string): string => {
  if (!BASE.includes(find)) throw new Error(`corpus: ${find} not in BASE`);
  return BASE.replace(find, replace);
};
add("syntax", "base preset", BASE);
add("syntax", "trailing comma, top object", BASE.slice(0, -1) + ",}");
add("syntax", "trailing comma, voices list", at("}}],", "}},],"));
add("syntax", "trailing comma, arp steps", at("[0,4,7]", "[0,4,7,]"));
add("syntax", "trailing comma, nested object", at('"loop":false}', '"loop":false,}'));
add("syntax", "two commas in an object", at('"version":1,', '"version":1,,'));
add("syntax", "two commas in a list", at("[0,4,7]", "[0,,4,7]"));
add("syntax", "leading comma in an object", at('{"format"', '{,"format"'));
add("syntax", "leading comma in a list", at("[0,4,7]", "[,0,4,7]"));
add("syntax", "missing comma in an object", at('"version":1,', '"version":1 '));
add("syntax", "missing comma in a list", at("[0,4,7]", "[0 4,7]"));
add("syntax", "missing colon", at('"version":1', '"version" 1'));
add("syntax", "comma for a colon", at('"version":1', '"version",1'));
for (const [name, ch] of [
  ["vertical tab", "\u000b"], ["form feed", "\u000c"], ["NUL", "\u0000"], ["U+0001", "\u0001"], ["U+001F", "\u001f"],
  ["DEL", "\u007f"], ["no-break space", "\u00a0"], ["line separator", "\u2028"], ["paragraph separator", "\u2029"],
  ["byte order mark", "\ufeff"], ["ideographic space", "\u3000"], ["U+0085", "\u0085"],
] as const) {
  add("whitespace", `${name} before the value`, ch + BASE);
  add("whitespace", `${name} between tokens`, at('"version":1', `"version":${ch}1`));
  add("whitespace", `${name} after the value`, BASE + ch);
}
add("whitespace", "space, tab, CR, LF everywhere", BASE.replace(/([{}[\],:])/g, " \t\r\n$1 \t\r\n"));
add("whitespace", "two byte order marks", "\ufeff\ufeff" + BASE);
add("whitespace", "byte order mark and spaces", "\ufeff  \n" + BASE);
add("whitespace", "empty file", "");
add("whitespace", "only spaces", "   \n");
add("whitespace", "only a byte order mark", "\ufeff");

const numberSpellings: [string, string, string][] = [
  // label, field, number text
  ["leading zero", "freq", "0440"], ["two zeros", "gain", "00"], ["minus leading zero", "gain", "-06"],
  ["trailing point", "freq", "440."], ["point first", "freq", ".5e3"], ["minus point", "gain", "-.5"],
  ["plus sign", "freq", "+440"], ["exponent without digits", "freq", "4.4e"], ["exponent sign only", "freq", "4.4e+"],
  ["hex", "freq", "0x1B8"], ["Infinity", "freq", "Infinity"], ["-Infinity", "gain", "-Infinity"], ["NaN", "freq", "NaN"],
  ["upper E", "freq", "4.4E2"], ["E plus", "freq", "4.4e+2"], ["point zero", "freq", "440.0"], ["many zeros", "freq", "440.000000000000000000000000000"],
  ["just above 440", "freq", "440.000000000000000000000000001"], ["exponent form", "freq", "44000e-2"], ["minus zero", "gain", "-0"],
  ["minus zero point", "gain", "-0.0"], ["minus zero exponent", "gain", "-0e9"], ["1e400", "freq", "1e400"], ["-1e400", "gain", "-1e400"],
  ["1e-400", "gain", "1e-400"], ["smallest subnormal", "gain", "4.9e-324"], ["largest subnormal", "gain", "2.2250738585072011e-308"],
  ["smallest normal", "gain", "2.2250738585072014e-308"], ["7.038531e-26", "gain", "7.038531e-26"], ["huge exponent", "freq", "4.4e999999999999"],
  ["huge negative exponent", "gain", "1e-999999999999"], ["800 digits", "freq", "440" + "0".repeat(797) + "e-797"],
  ["1000 digits, last one 1", "freq", "44" + "0".repeat(997) + "1e-997"], ["exponent 0", "freq", "440e0"], ["exponent -0", "freq", "440e-0"],
];
for (const [label, field, text] of numberSpellings) {
  const find = field === "freq" ? '"freq":440' : '"gain":-6';
  add("numbers", label, at(find, `"${field}":${text}`));
}
for (const [label, lit] of [["TRUE", "TRUE"], ["True", "True"], ["tru", "tru"], ["nul", "nul"], ["NULL", "NULL"], ["undefined", "undefined"], ["true then letters", "truex"], ["false", "false"], ["null", "null"]] as const) {
  add("literals", `master.loop = ${label}`, at('"loop":false', `"loop":${lit}`));
}
add("strings", "single quotes", at('"name":"Edge"', "'name':'Edge'"));
add("strings", "unquoted key", at('"name":"Edge"', 'name:"Edge"'));
add("strings", "escaped key (freq)", at('"freq":440', '"fre\\u0071":440'));
add("strings", "escapes in name", at('"name":"Edge"', '"name":"caf\\u00e9 \\u00E9 \\/ \\" \\\\ ok"'));
add("strings", "raw tab in name", at('"name":"Edge"', '"name":"a\tb"'));
add("strings", "raw line break in name", at('"name":"Edge"', '"name":"a\nb"'));
add("strings", "raw CR in name", at('"name":"Edge"', '"name":"a\rb"'));
add("strings", "escaped tab in name", at('"name":"Edge"', '"name":"a\\tb"'));
add("strings", "escaped ESC in name", at('"name":"Edge"', '"name":"a\\u001bb"'));
add("strings", "escaped DEL in name", at('"name":"Edge"', '"name":"a\\u007fb"'));
add("strings", "raw DEL in name", at('"name":"Edge"', '"name":"a\u007fb"'));
add("strings", "raw U+0085 in name", at('"name":"Edge"', '"name":"a\u0085b"'));
add("strings", "\\x escape", at('"name":"Edge"', '"name":"\\x41"'));
add("strings", "\\' escape", at('"name":"Edge"', "\"name\":\"\\'\""));
add("strings", "\\U escape", at('"name":"Edge"', '"name":"\\U00e9"'));
add("strings", "short \\u escape", at('"name":"Edge"', '"name":"\\u00e"'));
add("strings", "bad hex in \\u", at('"name":"Edge"', '"name":"\\u00g9"'));
add("strings", "unterminated text", '{"format":"ronin-audio-preset","version":1,"name":"Edge');
add("strings", "backslash at the end", '{"format":"ronin-audio-preset","version":1,"name":"Edge\\');
add("strings", "\\u0000 in name", at('"name":"Edge"', '"name":"a\\u0000b"'), "nul-escape");
add("strings", "\\u0000 in a key", at('"name":"Edge"', '"name\\u0000":"Edge"'), "nul-escape");
add("strings", "\\u0000 in a category", at('"name":"Edge"', '"category":"hit\\u0000"'), "nul-escape");
add("strings", "lone high surrogate", at('"name":"Edge"', '"name":"a\\ud800b"'), "lone-surrogate");
add("strings", "lone low surrogate", at('"name":"Edge"', '"name":"a\\udc00b"'), "lone-surrogate");
add("strings", "high surrogate then A", at('"name":"Edge"', '"name":"\\ud800\\u0041"'), "lone-surrogate");
add("strings", "two high surrogates", at('"name":"Edge"', '"name":"\\ud83d\\ud83d"'), "lone-surrogate");
add("strings", "surrogate pair escaped", at('"name":"Edge"', '"name":"\\ud83d\\ude00 grin"'));
add("strings", "emoji raw", at('"name":"Edge"', '"name":"\ud83d\ude00 grin"'));
add("strings", "64 emoji", at('"name":"Edge"', `"name":"${"\ud83d\ude00".repeat(64)}"`));
add("strings", "65 emoji", at('"name":"Edge"', `"name":"${"\ud83d\ude00".repeat(65)}"`));
add("strings", "64 letters", at('"name":"Edge"', `"name":"${"n".repeat(64)}"`));
add("strings", "65 letters", at('"name":"Edge"', `"name":"${"n".repeat(65)}"`));
add("strings", "replacement character", at('"name":"Edge"', '"name":"a\ufffdb"'));
add("strings", "right-to-left override", at('"name":"Edge"', '"name":"evil\u202e"'));
add("strings", "left-to-right isolate", at('"name":"Edge"', '"name":"a\u2066b"'));
add("strings", "zero-width joiner", at('"name":"Edge"', '"name":"a\u200db"'));
add("strings", "noncharacter U+FFFF", at('"name":"Edge"', '"name":"a\uffffb"'));
add("strings", "private use U+E000", at('"name":"Edge"', '"name":"a\ue000b"'));
add("strings", "C1 control U+0090", at('"name":"Edge"', '"name":"a\u0090b"'));
add("strings", "long unknown key with emoji", at('"name":"Edge"', `"${"\ud83d\ude00".repeat(30)}x":1,"name":"Edge"`));
add("strings", "long unknown key", at('"name":"Edge"', `"${"k".repeat(60)}":1,"name":"Edge"`));
add("structure", "a list", "[1,2,3]");
add("structure", "a string", '"ronin-audio-preset"');
add("structure", "a number", "42");
add("structure", "null", "null");
add("structure", "true", "true");
add("structure", "empty object", "{}");
add("structure", "two objects", BASE + BASE);
add("structure", "text after the object", BASE + " x");
add("structure", "line comment", BASE + " // note");
add("structure", "block comment", "/* note */" + BASE);
add("structure", "unclosed object", BASE.slice(0, -1));
add("structure", "unclosed list", at("[0,4,7]", "[0,4,7"));
add("structure", "extra closing brace", BASE + "}");
for (const depth of [6, 63, 64, 65, 100, 2000, 20000]) {
  const nested = "[".repeat(depth - 1) + "]".repeat(depth - 1); // plus the outer object: depth levels
  add("nesting", `${depth} levels under an unknown key`, at('"name":"Edge"', `"extra":${nested},"name":"Edge"`), depth > 64 ? "deep-nesting" : undefined);
}
for (const depth of [10, 70]) {
  const nested = "[".repeat(depth - 2) + "1" + "]".repeat(depth - 2);
  add("nesting", `${depth} levels under voices`, at('"voices":[{"freq":440,"gain":-6,"arp":{"steps":[0,4,7]}}]', `"voices":${nested}`), depth > 64 ? "deep-nesting" : undefined);
}
add("keys", "duplicate freq, last invalid", at('"freq":440', '"freq":440,"freq":"x"'));
add("keys", "duplicate freq, last valid", at('"freq":440', '"freq":"x","freq":440'));
add("keys", "duplicate voices", at('"master"', '"voices":[{"wave":"sine"},{"wave":"saw"}],"master"'));
for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty", "1", "0", "", " freq", "FREQ"]) {
  add("keys", `unknown key ${JSON.stringify(key)}`, at('"name":"Edge"', `${JSON.stringify(key)}:1,"name":"Edge"`));
}
add("keys", "__proto__ object", at('"name":"Edge"', '"__proto__":{"freq":1},"name":"Edge"'));
add("keys", "integer-like keys in mixed order", at('"name":"Edge"', '"b":1,"2":1,"a":1,"1":1,"name":"Edge"'));

// Size limits (65 536 bytes of text; the file limit is the same number of bytes, byte order mark included).
{
  const head = '{"format":"ronin-audio-preset","version":1,"name":"Size"';
  const fill = (total: number): string => head + " ".repeat(total - head.length - 1) + "}";
  add("size", "65536 bytes", fill(65536));
  add("size", "65537 bytes", fill(65537));
  add("size", "65533 bytes and a byte order mark", "\ufeff" + fill(65533));
  add("size", "65534 bytes and a byte order mark", "\ufeff" + fill(65534));
  add("size", "65536 bytes and a byte order mark", "\ufeff" + fill(65536));
  // A name of 2-byte characters: 64 of them pass the length check; the file is padded to the limit.
  const named = '{"format":"ronin-audio-preset","version":1,"name":"' + "\u00e9".repeat(64) + '"';
  const named64k = (total: number): string => named + " ".repeat(total - Buffer.byteLength(named) - 1) + "}";
  add("size", "64 two-byte letters, 65536 bytes in all", named64k(65536));
  add("size", "64 two-byte letters, 65537 bytes in all", named64k(65537));
  // Invalid bytes each decode to U+FFFD (3 bytes of UTF-8): a 25 000-byte file can hold 75 000 bytes of text.
  const inflated = (extra: number[]): Uint8Array => new Uint8Array([...utf8('{"format":"ronin-audio-preset","version":1,"x":"'), ...Array(25000).fill(0xff), ...extra, ...utf8('"}')]);
  add("size", "25 000 invalid bytes (75 000 bytes of text)", inflated([]));
  add("size", "25 000 invalid bytes and a NUL byte", inflated([0x00]));
  add("size", "20 000 invalid bytes (60 000 bytes of text)", new Uint8Array([...utf8('{"format":"ronin-audio-preset","version":1,"x":"'), ...Array(20000).fill(0xff), ...utf8('"}')]));
  add("size", "20 000 invalid bytes and a NUL byte", new Uint8Array([...utf8('{"format":"ronin-audio-preset","version":1,"x":"'), ...Array(20000).fill(0xff), 0x00, ...utf8('"}')]));
}

// Invalid UTF-8 in a file (each runtime decodes the bytes first).
{
  const pre = utf8('{"format":"ronin-audio-preset","version":1,"name":"a');
  const post = utf8('b"}');
  const between = (bytes: number[]): Uint8Array => new Uint8Array([...pre, ...bytes, ...post]);
  for (const [label, bytes] of [
    ["lone continuation byte", [0x80]], ["overlong slash", [0xc0, 0xaf]], ["truncated 3-byte sequence", [0xe2, 0x82]],
    ["encoded surrogate (CESU)", [0xed, 0xa0, 0x80]], ["byte 0xFF", [0xff]], ["above U+10FFFF", [0xf4, 0x90, 0x80, 0x80]],
    ["truncated 4-byte sequence", [0xf0, 0x9f, 0x98]], ["overlong NUL", [0xc0, 0x80]], ["60 lone continuation bytes", Array(60).fill(0x80)],
    ["62 letters and 2 bad bytes", [...utf8("n".repeat(62)), 0xff, 0xfe]], ["63 letters and a truncated sequence", [...utf8("n".repeat(63)), 0xe2, 0x82]],
  ] as [string, number[]][]) {
    add("utf-8", `${label} in name`, between(bytes));
  }
  add("utf-8", "bad byte between tokens", new Uint8Array([...utf8('{"format":"ronin-audio-preset",'), 0xff, ...utf8('"version":1}')]));
  add("utf-8", "bad byte in a key", new Uint8Array([...utf8('{"format":"ronin-audio-preset","version":1,"na'), 0x80, ...utf8('me":"x"}')]));
  add("utf-8", "UTF-16 LE with BOM", new Uint8Array(Buffer.from("\ufeff" + BASE, "utf16le")));
  add("utf-8", "raw NUL byte in name", between([0x00]));
  add("utf-8", "invalid sequence then a NUL byte", between([0xe2, 0x82, 0x00, 0x80]));
  // Random bytes in a name: both runtimes must decode invalid UTF-8 to the same characters.
  const rand = rng(8);
  const pool = [0x41, 0x7a, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xec, 0xed, 0xee, 0xef, 0xf0, 0xf1, 0xf3, 0xf4, 0xf5, 0xf8, 0xfc, 0xfe, 0xff, 0xbb];
  for (let i = 0; i < 1500; i++) {
    const n = 1 + Math.floor(rand() * 10);
    const bytes = Array.from({ length: n }, () => (rand() < 0.5 ? pool[Math.floor(rand() * pool.length)]! : 0x80 + Math.floor(rand() * 0x80)));
    add("utf-8 fuzz", `name bytes ${bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ")}`, between(bytes));
  }
}

// Every schema field at and past its limits, and with values of the wrong type.
const SCHEMA_BASE = JSON.parse(BASE) as Record<string, unknown>;
for (const { path, field } of leaves(PRESET_SCHEMA)) {
  const label = pathText(path);
  const put = (what: string, value: unknown): void => {
    const p = clone(SCHEMA_BASE);
    setPath(p, path, value);
    add("schema", `${label} ${what}`, JSON.stringify(p));
  };
  const putRaw = (what: string, raw: string): void => {
    const p = clone(SCHEMA_BASE);
    setPath(p, path, "__RAW__");
    add("schema", `${label} ${what}`, JSON.stringify(p).replace('"__RAW__"', raw));
  };
  switch (field.kind) {
    case "number": {
      put("at min", field.min);
      put("at max", field.max);
      put("below min", field.min === 0 ? -Number.MIN_VALUE : field.min > 0 ? nextDown(field.min) : -nextUp(-field.min));
      put("above max", field.max > 0 ? nextUp(field.max) : field.max === 0 ? Number.MIN_VALUE : -nextDown(-field.max));
      put("as text", String(field.default));
      put("null", null);
      put("true", true);
      put("a list", [field.default]);
      putRaw("in exponent form", field.default === 0 ? "0e0" : field.default.toExponential(3));
      break;
    }
    case "int": {
      put("at min", field.min);
      put("at max", field.max);
      put("below min", field.min - 1);
      put("above max", field.max + 1);
      put("1.5", 1.5);
      putRaw("1.0", "1.0");
      putRaw("1e0", "1e0");
      putRaw("4294967295.0000000001", "4294967295.0000000001");
      put("as text", "1");
      put("null", null);
      break;
    }
    case "enum": {
      for (const v of field.values) put(`= ${v}`, v);
      put("unknown value", "organ");
      put("upper case", field.values[0]!.toUpperCase());
      put("a number", 1);
      put("null", null);
      break;
    }
    case "bool": {
      put("true", true);
      put("false", false);
      put("0", 0);
      put("text", "true");
      put("null", null);
      break;
    }
    case "string": {
      put("empty", "");
      put("a number", 7);
      put("null", null);
      break;
    }
    case "const": {
      if (typeof field.value === "number") {
        putRaw("1.0", "1.0");
        putRaw("1e0", "1e0");
        put("2 (newer)", 2);
        put("0", 0);
        put("1.5", 1.5);
        put("as text", "1");
      } else {
        put("wrong text", "ronin-audio");
        put("a number", 1);
      }
      break;
    }
    case "array": {
      put("empty", []);
      put("not a list", 3);
      if (path.at(-1) === "steps") {
        put("16 steps", Array.from({ length: 16 }, (_, i) => i));
        put("17 steps", Array.from({ length: 17 }, (_, i) => i));
        put("a step out of range", [0, 99]);
        put("a step 1.5", [0, 1.5]);
      }
      break;
    }
  }
}
for (const [label, voices] of [["no voices", []], ["three voices", [{}, {}, {}]], ["four voices", [{}, {}, {}, {}]], ["voices not a list", {}], ["a voice that is a list", [[]]], ["a voice that is null", [null]]] as const) {
  add("schema", label, JSON.stringify({ ...SCHEMA_BASE, voices }));
}
add("schema", "missing format", JSON.stringify({ version: 1 }));
add("schema", "missing version", JSON.stringify({ format: "ronin-audio-preset" }));
add("schema", "format and version only", JSON.stringify({ format: "ronin-audio-preset", version: 1 }));
add("schema", "unknown key in env", JSON.stringify({ format: "ronin-audio-preset", version: 1, voices: [{ env: { attak: 1 } }] }));
add("schema", "unknown keys at three levels", JSON.stringify({ format: "ronin-audio-preset", version: 1, x: 1, voices: [{ y: 2, env: { z: 3 } }], fx: { w: 4 } }));
add("schema", "exactly 30 s", JSON.stringify({ format: "ronin-audio-preset", version: 1, voices: [{ env: { attack: 10, decay: 10, sustainTime: 9.85, release: 0.15 } }] }));
add("schema", "30.0001 s", JSON.stringify({ format: "ronin-audio-preset", version: 1, voices: [{ env: { attack: 10, decay: 10, sustainTime: 9.8501, release: 0.15 } }] }));
add("schema", "30 s plus a delay tail", JSON.stringify({ format: "ronin-audio-preset", version: 1, voices: [{ env: { attack: 10, decay: 10, sustainTime: 9.85, release: 0.15 } }], fx: { delay: { time: 0.1, feedback: 0.5, mix: 0.5 } } }));
add("schema", "looping 30 s with a delay", JSON.stringify({ format: "ronin-audio-preset", version: 1, voices: [{ env: { attack: 0, decay: 10, sustainTime: 10, release: 0 } }], fx: { delay: { time: 1, feedback: 0.9, mix: 1 } }, master: { loop: true } }));

// Numbers crafted to fall on both sides of the 1/10000 grid: JSON.parse reads the next double up, which
// snaps one step higher than the double below it. A parser that drops digits can land on the other side.
{
  const fields: [string, number[]][] = [
    ["voices[0].freq", [440.00005, 1000.12345, 19999.99995, 20.00015]],
    ["voices[0].duty", [0.33335, 0.50005, 0.12345]],
    ["voices[0].start", [0.00005, 1.23455, 9.99995]],
    ["voices[0].env.attack", [0.00015, 0.01255, 2.50005]],
    ["voices[0].env.sustain", [0.40005, 0.99995, 0.00125]],
    ["voices[0].env.releaseCurve", [0.33335, 0.77775]],
    ["fx.delay.time", [0.12345, 0.25005]],
    ["master.crossfade", [0.05005]],
  ];
  for (const [field, targets] of fields) {
    for (const t of targets) {
      // b: the smallest double that snaps to the upper grid value; a: the double below it.
      const low = dmath.snap(t - 1e-7);
      let x = t;
      if (dmath.snap(x) !== low) {
        while (dmath.snap(nextDown(x)) !== low) x = nextDown(x);
      } else {
        while (dmath.snap(x) === low) x = nextUp(x);
      }
      const b = x;
      const a = nextDown(b);
      if (dmath.snap(a) === dmath.snap(b)) continue;
      const text = aboveMidpoint(a, b);
      if (Number(text) !== b) throw new Error(`corpus: ${text} does not read as ${b}`);
      const p = clone(SCHEMA_BASE) as Record<string, unknown>;
      p.fx = { delay: { time: 0.2, feedback: 0.3, mix: 0.4 } };
      p.master = { crossfade: 0.1 };
      const path = field.replace(/\[(\d+)\]/g, ".$1").split(".").map((s) => (/^\d+$/.test(s) ? Number(s) : s));
      setPath(p, path, "__RAW__");
      add("snap-grid", `${field} = ${text} (snaps to ${dmath.snap(b)}, the double below to ${dmath.snap(a)})`, JSON.stringify(p).replace('"__RAW__"', text));
    }
  }
}

// Long random numbers in random number fields (16 to 40 significant digits).
{
  const rand = rng(20261225);
  const numberLeaves = leaves(PRESET_SCHEMA).filter((l) => l.field.kind === "number");
  for (let i = 0; i < 200; i++) {
    const leaf = numberLeaves[Math.floor(rand() * numberLeaves.length)]!;
    const f = leaf.field as { min: number; max: number };
    const value = f.min + rand() * (f.max - f.min);
    const digits = 16 + Math.floor(rand() * 25);
    let text = value.toPrecision(Math.min(digits, 100));
    // Extend past 17 digits with random digits, so the decimal is not the shortest form of any double.
    if (digits > 17) {
      const m = /^(-?)(\d+)(?:\.(\d*))?(e[+-]\d+)?$/.exec(text);
      if (m && !m[4]) {
        let tail = "";
        for (let k = 17; k < digits; k++) tail += String(Math.floor(rand() * 10));
        text = `${m[1]}${m[2]}.${m[3] ?? ""}${tail}`;
      }
    }
    const p = clone(SCHEMA_BASE);
    setPath(p, leaf.path, "__RAW__");
    add("long-numbers", `${pathText(leaf.path)} = ${text}`, JSON.stringify(p).replace('"__RAW__"', text));
  }
}

// Seeded random edits of the bundled presets: delete, insert, replace or repeat a few characters.
{
  const rand = rng(31);
  const alphabet = ',:{}[]" \t\n\\u0123456789-+.eEtrufalsn\u0000\u000b\u00e9\ud83d\ude00\ufeffx';
  const texts = bundled.map((f) => readFileSync(f, "utf8"));
  for (let i = 0; i < 600; i++) {
    let t = texts[Math.floor(rand() * texts.length)]!;
    const edits = 1 + Math.floor(rand() * 3);
    const done: string[] = [];
    for (let e = 0; e < edits; e++) {
      const pos = Math.floor(rand() * (t.length + 1));
      const ch = alphabet[Math.floor(rand() * alphabet.length)]!;
      const kind = Math.floor(rand() * 4);
      if (kind === 0) t = t.slice(0, pos) + t.slice(pos + 1);
      else if (kind === 1) t = t.slice(0, pos) + ch + t.slice(pos);
      else if (kind === 2) t = t.slice(0, pos) + ch + t.slice(pos + 1);
      else t = t.slice(0, pos) + t.slice(pos, pos + 6) + t.slice(pos);
      done.push(["delete", "insert", "replace", "repeat"][kind]!);
    }
    // A lone surrogate half from the alphabet cannot be written as UTF-8; Buffer writes U+FFFD for it.
    add("fuzz", `edit ${i + 1} (${done.join(", ")})`, t);
  }
}

// ------------------------------------------------------------------------------------------------ run

rmSync(scratch, { recursive: true, force: true });
mkdirSync(casesDir, { recursive: true });
const fileNames = cases.map((c, i) => `${String(i + 1).padStart(5, "0")}.json`);
cases.forEach((c, i) => writeFileSync(join(casesDir, fileNames[i]!), c.bytes));

function encode(field: Field, v: unknown): string {
  switch (field.kind) {
    case "number":
      return "f" + bitsOf(v as number).toString(16).padStart(16, "0");
    case "int":
      return "i" + String(v);
    case "enum":
    case "string":
      return "s" + [...(v as string)].map((ch) => ch.codePointAt(0)!.toString(16)).join(".");
    case "bool":
      return v ? "b1" : "b0";
    case "const":
      return typeof v === "string" ? "s" + [...v].map((ch) => ch.codePointAt(0)!.toString(16)).join(".") : "i" + String(v);
    case "object":
      return "{" + Object.entries(field.fields).map(([k, f]) => k + "=" + encode(f, (v as Record<string, unknown>)[k])).join(",") + "}";
    case "array":
      return "[" + (v as unknown[]).map((x) => encode(field.of, x)).join(",") + "]";
  }
}

type Stage = "file" | "size" | "json" | "content";
function stageOf(errors: string[]): Stage {
  const first = errors[0] ?? "";
  if (/^(larger than|not a file|cannot read|symbolic links)/.test(first)) return "file";
  if (first.startsWith("preset: larger than")) return "size";
  if (first.startsWith("preset: not valid JSON")) return "json";
  return "content";
}
const fieldsOf = (errors: string[]): string[] => errors.map((e) => e.slice(0, e.indexOf(": ") < 0 ? e.length : e.indexOf(": "))).sort();

const t0 = performance.now();
const ts = fileNames.map((name) => readPreset(join(casesDir, name)));
const tsMs = performance.now() - t0;

const godotOut = join(scratch, "godot.json");
const run = runGodot(["--headless", "--quit-after", "100000", "--path", ".", "-s", "res://tests/validator_parity.gd", "--", `--cases=${casesDir.replace(/\\/g, "/")}`, `--out=${godotOut.replace(/\\/g, "/")}`], godotProject);
if (run.status !== 0 || !existsSync(godotOut)) {
  console.error(run.output);
  console.error(`godot exited with ${run.status}${existsSync(godotOut) ? "" : " without writing its results"}`);
  process.exit(1);
}
const gd = JSON.parse(readFileSync(godotOut, "utf8")) as { engine: string; usec: number; results: { name: string; ok: boolean; errors?: string[]; preset?: string }[] };
const byName = new Map(gd.results.map((r) => [r.name, r]));

let decisionsAgree = 0;
let bothAccepted = 0;
let presetsIdentical = 0;
let bothRefusedContent = 0;
let fieldsAgree = 0;
let expectedStage = 0;
const problems: string[] = [];
const groups = new Map<string, { n: number; bad: number }>();
cases.forEach((c, i) => {
  const name = fileNames[i]!;
  const t = ts[i]!;
  const g = byName.get(name);
  const group = groups.get(c.group) ?? { n: 0, bad: 0 };
  groups.set(c.group, group);
  group.n++;
  const fail = (why: string): void => {
    group.bad++;
    problems.push(`${name} [${c.group}] ${c.label}: ${why}`);
  };
  if (!g) return fail("no Godot result");
  const tsErrors = t.ok ? [] : t.errors;
  const gdErrors = g.ok ? [] : (g.errors ?? []);
  if (list) console.log(`${name} [${c.group}] ${c.label}: TypeScript ${t.ok ? "accepts" : "refuses (" + tsErrors[0] + ")"}; Godot ${g.ok ? "accepts" : "refuses (" + gdErrors[0] + ")"}`);
  if (t.ok !== g.ok) {
    return fail(`TypeScript ${t.ok ? "accepts" : "refuses: " + tsErrors.join("; ")} | Godot ${g.ok ? "accepts" : "refuses: " + gdErrors.join("; ")}`);
  }
  decisionsAgree++;
  if (t.ok) {
    bothAccepted++;
    const tsEnc = encode(PRESET_SCHEMA, t.preset);
    if (tsEnc === g.preset) presetsIdentical++;
    else {
      const a = tsEnc.split(",");
      const b = (g.preset ?? "").split(",");
      const k = a.findIndex((x, j) => x !== b[j]);
      return fail(`both accept, presets differ at ${a[k]} (TypeScript) / ${b[k]} (Godot)`);
    }
    return;
  }
  const sa = stageOf(tsErrors);
  const sb = stageOf(gdErrors);
  if (sa !== sb) {
    if (c.stage && sa === "content" && sb === "json") {
      expectedStage++;
      return;
    }
    return fail(`both refuse, at different stages: TypeScript ${sa} (${tsErrors[0]}) | Godot ${sb} (${gdErrors[0]})`);
  }
  if (sa === "content") {
    bothRefusedContent++;
    const fa = fieldsOf(tsErrors).join(" | ");
    const fb = fieldsOf(gdErrors).join(" | ");
    if (fa === fb) fieldsAgree++;
    else return fail(`both refuse, naming other fields: TypeScript ${fa} | Godot ${fb}`);
  }
});

const total = cases.length;
console.log(`validator parity: ${total} preset files, read by TypeScript (Node ${process.version}) and by the Godot runtime (${gd.engine})`);
for (const [group, s] of groups) console.log(`  ${group.padEnd(13)} ${String(s.n).padStart(4)} files, ${s.bad === 0 ? "all agree" : `${s.bad} differ`}`);
console.log(`decisions agree: ${decisionsAgree}/${total}`);
console.log(`accepted by both, normalised presets identical: ${presetsIdentical}/${bothAccepted}`);
console.log(`refused by both for their content, the same fields named: ${fieldsAgree}/${bothRefusedContent}`);
console.log(`refused by both at different stages, as tagged (\\u0000, lone surrogates, nesting past 64 levels): ${expectedStage}`);
console.log(`reading time: TypeScript ${tsMs.toFixed(0)} ms, Godot ${(gd.usec / 1000).toFixed(0)} ms`);
if (problems.length > 0) {
  console.log("");
  console.log(`${problems.length} differences:`);
  const shown = all ? problems : problems.slice(0, 60);
  for (const p of shown) console.log("  " + p);
  if (problems.length > shown.length) console.log(`  ... and ${problems.length - shown.length} more (--all prints them)`);
}
console.log(problems.length === 0 ? "validator parity: all agree" : `validator parity: ${problems.length} of ${total} differ`);
if (!keep) rmSync(scratch, { recursive: true, force: true });
process.exit(problems.length === 0 ? 0 : 1);
