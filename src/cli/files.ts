/** File helpers for the CLI: safe names, atomic writes, hashing. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * A file-name stem from untrusted text: lower-case ASCII letters, digits and single hyphens, at most
 * 48 characters, never empty. Separators, dots and control characters cannot survive, so a preset name
 * can never point outside the output folder.
 */
export function slug(text: string): string {
  const s = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return s.length > 0 ? s : "sound";
}

/**
 * Distinct stems in order: a repeated stem becomes "a-2", "a-3", ..., skipping any name already taken
 * (so ["a", "a", "a-2"] gives "a", "a-2", "a-2-2"). Compared case-insensitively for Windows and macOS.
 */
export function uniqueStems(stems: string[]): string[] {
  const used = new Set<string>();
  return stems.map((stem) => {
    let name = stem;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem}-${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** Write through a temporary file and a rename, so a crash never leaves a half-written file under the real name. */
export function writeAtomic(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** Create the output folder, or refuse when the path is an existing file. */
export function ensureFolder(path: string): void {
  if (existsSync(path) && !statSync(path).isDirectory()) {
    throw new CliError(`output path ${path} is a file, not a folder`);
  }
  mkdirSync(path, { recursive: true });
}

/** An expected failure with a message for the user (exit code 1, no stack trace). */
export class CliError extends Error {
  override name = "CliError";
  readonly exitCode: number;
  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}
