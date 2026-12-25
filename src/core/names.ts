/**
 * A file-name stem from untrusted text: lower-case ASCII letters, digits and single hyphens, at most
 * 48 characters, never empty. Separators, dots and control characters cannot survive, so a preset name
 * can never point outside an output folder. Used by the CLI and by the web tool's downloads.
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
