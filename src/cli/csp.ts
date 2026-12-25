/**
 * The web tool's Content-Security-Policy, shared by "ronin-audio serve" (as a header) and the Vite
 * build (as a <meta> tag in dist-app/index.html, which cannot carry frame-ancestors). Everything is
 * served from the tool's own origin: no inline script or style, no remote fonts, no network calls.
 */
export const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
] as const;

export const CSP = CSP_DIRECTIVES.join("; ");

/** The same policy for a <meta http-equiv> tag (browsers ignore frame-ancestors there). */
export const CSP_META = CSP_DIRECTIVES.filter((d) => !d.startsWith("frame-ancestors")).join("; ");
