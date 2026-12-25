/**
 * WAV (RIFF) encoder and decoder.
 *
 * Encoder: mono 16-bit PCM, little endian, with an optional `smpl` chunk carrying one forward loop.
 * Decoder: PCM 8/16/24/32-bit and IEEE float 32/64, plain or WAVE_FORMAT_EXTENSIBLE, 1 to 8 channels.
 * It checks every chunk size against the buffer, refuses NaN and infinite float samples, and throws
 * WavError (never anything else) on bad input.
 */

export class WavError extends Error {
  override name = "WavError";
}

/** Float sample in [-1, 1] to a 16-bit integer: round half up of x * 32767, clamped. */
export function toInt16(x: number): number {
  let v = Math.floor(x * 32767 + 0.5);
  if (v > 32767) v = 32767;
  if (v < -32768) v = -32768;
  return v;
}

export interface EncodeOptions {
  /** One forward loop, in samples: start inclusive, end exclusive. */
  loop?: { start: number; end: number } | null;
}

function writeTag(view: DataView, offset: number, tag: string): void {
  for (let i = 0; i < 4; i++) view.setUint8(offset + i, tag.charCodeAt(i));
}

/** Encode mono samples as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float64Array, sampleRate: number, options: EncodeOptions = {}): Uint8Array {
  if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 4294967295) {
    throw new WavError(`invalid sample rate ${sampleRate}`);
  }
  const loop = options.loop ?? null;
  if (loop && (!(loop.start >= 0) || !(loop.end > loop.start) || loop.end > samples.length)) {
    throw new WavError(`invalid loop ${loop.start}..${loop.end} for ${samples.length} samples`);
  }
  const dataBytes = samples.length * 2;
  const smplBytes = loop ? 8 + 60 : 0;
  const total = 12 + 8 + 16 + smplBytes + 8 + dataBytes;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  writeTag(view, 0, "RIFF");
  view.setUint32(4, total - 8, true);
  writeTag(view, 8, "WAVE");
  writeTag(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  let at = 36;
  if (loop) {
    writeTag(view, at, "smpl");
    view.setUint32(at + 4, 60, true);
    view.setUint32(at + 8, 0, true); // manufacturer
    view.setUint32(at + 12, 0, true); // product
    view.setUint32(at + 16, Math.floor(1e9 / sampleRate), true); // sample period, ns
    view.setUint32(at + 20, 60, true); // MIDI unity note
    view.setUint32(at + 24, 0, true); // pitch fraction
    view.setUint32(at + 28, 0, true); // SMPTE format
    view.setUint32(at + 32, 0, true); // SMPTE offset
    view.setUint32(at + 36, 1, true); // loop count
    view.setUint32(at + 40, 0, true); // sampler data
    view.setUint32(at + 44, 0, true); // cue point id
    view.setUint32(at + 48, 0, true); // type: forward
    view.setUint32(at + 52, loop.start, true);
    view.setUint32(at + 56, loop.end - 1, true); // the smpl chunk stores the last sample, inclusive
    view.setUint32(at + 60, 0, true); // fraction
    view.setUint32(at + 64, 0, true); // play count: infinite
    at += 68;
  }
  writeTag(view, at, "data");
  view.setUint32(at + 4, dataBytes, true);
  at += 8;
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(at, toInt16(samples[i]!), true);
    at += 2;
  }
  return bytes;
}

export interface DecodedWav {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** 1 = PCM integer, 3 = IEEE float. */
  format: 1 | 3;
  frames: number;
  /** One array per channel, values scaled to [-1, 1). */
  channelData: Float64Array[];
  /** Forward loop from a smpl chunk (end exclusive), if present. */
  loop: { start: number; end: number } | null;
}

/** Largest file the decoder accepts (bytes). */
export const MAX_WAV_BYTES = 512 * 1024 * 1024;

function readTag(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

export function decodeWav(input: Uint8Array): DecodedWav {
  const bytes = input;
  if (bytes.length > MAX_WAV_BYTES) throw new WavError("file too large");
  if (bytes.length < 12) throw new WavError("too short for a RIFF header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readTag(bytes, 0) !== "RIFF" || readTag(bytes, 8) !== "WAVE") throw new WavError("not a RIFF/WAVE file");
  let fmt: { format: number; channels: number; sampleRate: number; blockAlign: number; bits: number } | null = null;
  let data: { offset: number; length: number } | null = null;
  let loop: DecodedWav["loop"] = null;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const tag = readTag(bytes, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (size > bytes.length - body) {
      if (tag === "data") {
        throw new WavError("data chunk runs past the end of the file");
      }
      throw new WavError(`chunk "${tag.replace(/[^\x20-\x7e]/g, "?")}" runs past the end of the file`);
    }
    if (tag === "fmt ") {
      if (size < 16) throw new WavError("fmt chunk too short");
      let format = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const sampleRate = view.getUint32(body + 4, true);
      const blockAlign = view.getUint16(body + 12, true);
      const bits = view.getUint16(body + 14, true);
      if (format === 0xfffe) {
        if (size < 40) throw new WavError("extensible fmt chunk too short");
        format = view.getUint16(body + 24, true); // first two bytes of the sub-format GUID
      }
      fmt = { format, channels, sampleRate, blockAlign, bits };
    } else if (tag === "data") {
      data = { offset: body, length: size };
    } else if (tag === "smpl" && size >= 36) {
      const loops = view.getUint32(body + 28, true);
      if (loops >= 1 && size >= 36 + 24) {
        const start = view.getUint32(body + 36 + 8, true);
        const endInclusive = view.getUint32(body + 36 + 12, true);
        if (endInclusive >= start) loop = { start, end: endInclusive + 1 };
      }
    }
    at = body + size + (size % 2);
  }
  if (!fmt) throw new WavError("no fmt chunk");
  if (!data) throw new WavError("no data chunk");
  const { format, channels, sampleRate, bits, blockAlign } = fmt;
  if (format !== 1 && format !== 3) throw new WavError(`unsupported format code ${format}`);
  if (channels < 1 || channels > 8) throw new WavError(`unsupported channel count ${channels}`);
  if (sampleRate < 1) throw new WavError("sample rate is zero");
  const okBits = format === 1 ? [8, 16, 24, 32].includes(bits) : [32, 64].includes(bits);
  if (!okBits) throw new WavError(`unsupported bits per sample ${bits} for format ${format}`);
  const bytesPerSample = bits / 8;
  if (blockAlign !== bytesPerSample * channels) throw new WavError("block align does not match channels and bits");
  const frames = Math.floor(data.length / blockAlign);
  const channelData: Float64Array[] = [];
  for (let c = 0; c < channels; c++) channelData.push(new Float64Array(frames));
  let p = data.offset;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++) {
      let v: number;
      if (format === 3) {
        v = bits === 32 ? view.getFloat32(p, true) : view.getFloat64(p, true);
        if (!Number.isFinite(v)) throw new WavError(`sample ${f} of channel ${c} is not a finite number`);
      } else if (bits === 8) {
        v = (bytes[p]! - 128) / 128;
      } else if (bits === 16) {
        v = view.getInt16(p, true) / 32768;
      } else if (bits === 24) {
        const raw = bytes[p]! | (bytes[p + 1]! << 8) | (bytes[p + 2]! << 16);
        v = ((raw << 8) >> 8) / 8388608;
      } else {
        v = view.getInt32(p, true) / 2147483648;
      }
      channelData[c]![f] = v;
      p += bytesPerSample;
    }
  }
  if (loop && (loop.end > frames || loop.start >= frames)) loop = null;
  return { sampleRate, channels, bitsPerSample: bits, format: format as 1 | 3, frames, channelData, loop };
}

/** The raw 16-bit sample values of a mono 16-bit PCM file (for exact comparisons). */
export function int16Samples(input: Uint8Array): Int16Array {
  const decoded = decodeWav(input);
  if (decoded.format !== 1 || decoded.bitsPerSample !== 16 || decoded.channels !== 1) {
    throw new WavError("expected mono 16-bit PCM");
  }
  const out = new Int16Array(decoded.frames);
  const ch = decoded.channelData[0]!;
  for (let i = 0; i < out.length; i++) out[i] = Math.round(ch[i]! * 32768);
  return out;
}
