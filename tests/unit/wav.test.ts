import assert from "node:assert/strict";
import { test } from "node:test";
import wavefile from "wavefile";
import { decodeWav, encodeWav, int16Samples, toInt16, WavError } from "../../src/core/index.ts";
import { Rng } from "../../src/core/index.ts";

const { WaveFile } = wavefile;
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

test("toInt16 rounds half up and clamps", () => {
  assert.equal(toInt16(0), 0);
  assert.equal(toInt16(1), 32767);
  assert.equal(toInt16(-1), -32767);
  assert.equal(toInt16(0.5), 16384);
  assert.equal(toInt16(-0.5), -16383);
  assert.equal(toInt16(2), 32767);
  assert.equal(toInt16(-2), -32768);
  assert.equal(toInt16(1 / 32767 / 2), 1);
});

test("16-bit header bytes are exact at 44.1 kHz and 48 kHz", () => {
  const samples = new Float64Array([0, 0.5, -1]);
  // RIFF size 42, fmt chunk 16 bytes, PCM, mono, rate, byte rate, block align 2, 16 bits, data 6 bytes.
  assert.equal(
    hex(encodeWav(samples, 44100)),
    "52494646" + "2a000000" + "57415645" + "666d7420" + "10000000" + "0100" + "0100" + "44ac0000" + "88580100" +
      "0200" + "1000" + "64617461" + "06000000" + "0000" + "0040" + "0180",
  );
  assert.equal(
    hex(encodeWav(samples, 48000)),
    "52494646" + "2a000000" + "57415645" + "666d7420" + "10000000" + "0100" + "0100" + "80bb0000" + "00770100" +
      "0200" + "1000" + "64617461" + "06000000" + "0000" + "0040" + "0180",
  );
});

test("the smpl chunk stores one forward loop with an inclusive end", () => {
  const samples = new Float64Array(10);
  const bytes = encodeWav(samples, 48000, { loop: { start: 2, end: 10 } });
  assert.equal(bytes.length, 44 + 68 + 20);
  const smpl = hex(bytes.subarray(36, 36 + 68));
  assert.equal(
    smpl,
    "736d706c" + "3c000000" + "00000000" + "00000000" + "61510000" /* 20833 ns */ + "3c000000" + "00000000" +
      "00000000" + "00000000" + "01000000" + "00000000" + "00000000" + "00000000" + "02000000" + "09000000" +
      "00000000" + "00000000",
  );
  assert.deepEqual(decodeWav(bytes).loop, { start: 2, end: 10 });
  assert.throws(() => encodeWav(samples, 48000, { loop: { start: 5, end: 5 } }), WavError);
  assert.throws(() => encodeWav(samples, 48000, { loop: { start: 0, end: 11 } }), WavError);
  assert.throws(() => encodeWav(samples, 0), WavError);
  assert.throws(() => encodeWav(samples, 44100.5), WavError);
});

test("encode then decode returns the 16-bit values", () => {
  const rng = new Rng(5);
  const x = new Float64Array(5000);
  for (let i = 0; i < x.length; i++) x[i] = rng.range(-1, 1);
  const bytes = encodeWav(x, 44100);
  const ints = int16Samples(bytes);
  for (let i = 0; i < x.length; i++) assert.equal(ints[i], toInt16(x[i]!));
  const d = decodeWav(bytes);
  assert.equal(d.sampleRate, 44100);
  assert.equal(d.channels, 1);
  assert.equal(d.bitsPerSample, 16);
  assert.equal(d.frames, 5000);
  assert.equal(d.loop, null);
});

test("an independent decoder (wavefile) reads our files, and we read its files", () => {
  const x = new Float64Array([0, 0.25, -0.25, 0.999, -1, 0.1]);
  const ours = encodeWav(x, 48000, { loop: { start: 1, end: 6 } });
  const wf = new WaveFile(ours);
  const fmt = wf.fmt as { numChannels: number; sampleRate: number; bitsPerSample: number; audioFormat: number };
  assert.equal(fmt.numChannels, 1);
  assert.equal(fmt.sampleRate, 48000);
  assert.equal(fmt.bitsPerSample, 16);
  assert.equal(fmt.audioFormat, 1);
  assert.deepEqual(Array.from(wf.getSamples(false, Int16Array) as unknown as Int16Array), Array.from(x, toInt16));
  const smpl = wf.smpl as { loops: { dwStart: number; dwEnd: number }[] };
  assert.equal(smpl.loops[0]!.dwStart, 1);
  assert.equal(smpl.loops[0]!.dwEnd, 5);

  const theirs = new WaveFile();
  theirs.fromScratch(2, 22050, "24", [
    [0, 4194304, -8388608],
    [8388607, -4194304, 0],
  ]);
  const d24 = decodeWav(theirs.toBuffer());
  assert.equal(d24.channels, 2);
  assert.equal(d24.sampleRate, 22050);
  assert.deepEqual(Array.from(d24.channelData[0]!), [0, 0.5, -1]);
  assert.deepEqual(Array.from(d24.channelData[1]!), [8388607 / 8388608, -0.5, 0]);

  const f32 = new WaveFile();
  f32.fromScratch(1, 8000, "32f", [0.5, -0.25, 1]);
  assert.deepEqual(Array.from(decodeWav(f32.toBuffer()).channelData[0]!), [0.5, -0.25, 1]);

  const u8 = new WaveFile();
  u8.fromScratch(1, 8000, "8", [128, 255, 0]);
  assert.deepEqual(Array.from(decodeWav(u8.toBuffer()).channelData[0]!), [0, 127 / 128, -1]);
});

test("hostile and broken files are refused with WavError", () => {
  const good = encodeWav(new Float64Array([0.1, 0.2, 0.3, 0.4]), 48000);
  const cases: [string, Uint8Array][] = [
    ["empty", new Uint8Array(0)],
    ["too short", good.subarray(0, 10)],
    ["not RIFF", Uint8Array.from(good, (b, i) => (i === 0 ? 0x58 : b))],
    ["no data chunk", good.subarray(0, 36)],
  ];
  const withU32 = (offset: number, value: number): Uint8Array => {
    const copy = good.slice();
    new DataView(copy.buffer).setUint32(offset, value, true);
    return copy;
  };
  const withU16 = (offset: number, value: number): Uint8Array => {
    const copy = good.slice();
    new DataView(copy.buffer).setUint16(offset, value, true);
    return copy;
  };
  cases.push(["data size past the end", withU32(40, 1000)]);
  cases.push(["data size 4 GiB", withU32(40, 0xffffffff)]);
  cases.push(["fmt size past the end", withU32(16, 0x7fffffff)]);
  cases.push(["fmt too short", withU32(16, 8)]);
  cases.push(["zero channels", withU16(22, 0)]);
  cases.push(["nine channels", withU16(22, 9)]);
  cases.push(["format code 2", withU16(20, 2)]);
  cases.push(["12 bits", withU16(34, 12)]);
  cases.push(["block align mismatch", withU16(32, 4)]);
  cases.push(["zero sample rate", withU32(24, 0)]);
  for (const [name, bytes] of cases) {
    assert.throws(() => decodeWav(bytes), WavError, name);
  }
  // A missing fmt chunk: rename it.
  const noFmt = good.slice();
  noFmt.set([0x6a, 0x75, 0x6e, 0x6b], 12);
  assert.throws(() => decodeWav(noFmt), /no fmt chunk/);
});

test("float files with NaN or infinite samples are refused", () => {
  const f = new WaveFile();
  f.fromScratch(1, 8000, "32f", [0.5, Number.NaN, 1]);
  assert.throws(() => decodeWav(f.toBuffer()), /not a finite number/);
  const g = new WaveFile();
  g.fromScratch(1, 8000, "64", [0.5, Number.POSITIVE_INFINITY]);
  assert.throws(() => decodeWav(g.toBuffer()), /not a finite number/);
});

test("random corruption never throws anything but WavError", () => {
  const base = encodeWav(new Float64Array(64).map((_, i) => Math.sin(i)), 44100, { loop: { start: 0, end: 64 } });
  const rng = new Rng(99);
  let refused = 0;
  for (let n = 0; n < 3000; n++) {
    const bytes = base.slice(0, 12 + rng.int(0, base.length - 12));
    const flips = rng.int(1, 8);
    for (let f = 0; f < flips; f++) bytes[rng.int(0, bytes.length - 1)] = rng.int(0, 255);
    try {
      const d = decodeWav(bytes);
      assert.ok(d.frames >= 0 && d.channelData.every((c) => c.every(Number.isFinite)));
    } catch (e) {
      assert.ok(e instanceof WavError, `case ${n}: ${String(e)}`);
      refused++;
    }
  }
  assert.ok(refused > 0);
});
