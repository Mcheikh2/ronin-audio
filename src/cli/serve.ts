/**
 * A small static server for the built web tool (dist-app). It listens on 127.0.0.1 only, answers GET and
 * HEAD only, accepts only Host headers naming 127.0.0.1 or localhost (a guard against DNS rebinding),
 * never serves a file whose real path is outside its folder (a symbolic link to a file is refused, and
 * a directory link or junction cannot lead out of the folder), and sends a strict
 * Content-Security-Policy. The web tool never uploads anything: there is nothing to receive.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { CSP } from "./csp.ts";
import { CliError } from "./files.ts";

export const DEFAULT_PORT = 47340;
export const HOST = "127.0.0.1";

export { CSP } from "./csp.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".wav": "audio/wav",
};

const MAX_URL = 2048;

function send(res: ServerResponse, status: number, body: string, head: boolean): void {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": CSP,
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  res.end(head ? undefined : body);
}

/** Resolve a request path to a file inside root, or null. Exported for tests. */
export function resolveRequest(root: string, rawUrl: string): string | null {
  if (rawUrl.length > MAX_URL) return null;
  const q = rawUrl.indexOf("?");
  const pathPart = q >= 0 ? rawUrl.slice(0, q) : rawUrl;
  let path: string;
  try {
    path = decodeURIComponent(pathPart);
  } catch {
    return null;
  }
  if (!path.startsWith("/") || path.includes("\0") || path.includes("\\")) return null;
  const segments = path.split("/").filter((s) => s.length > 0);
  if (segments.some((s) => s === "." || s === ".." || s.includes(":"))) return null;
  if (segments.length === 0) segments.push("index.html");
  const file = resolve(root, ...segments);
  const rel = relative(root, file);
  if (rel === "" || rel.startsWith("..") || rel.includes(`..${sep}`) || resolve(root, rel) !== file) return null;
  return file;
}

function allowedHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return host === `${HOST}:${port}` || host === `localhost:${port}`;
}

export interface ServeOptions {
  root: string;
  port?: number;
  log?: (line: string) => void;
}

export function handler(root: string, port: number) {
  const realRoot = realpathSync(root);
  return (req: IncomingMessage, res: ServerResponse): void => {
    const head = req.method === "HEAD";
    if (req.method !== "GET" && !head) {
      res.setHeader("Allow", "GET, HEAD");
      send(res, 405, "method not allowed\n", false);
      return;
    }
    if (!allowedHost(req.headers.host, port)) {
      send(res, 421, "wrong host: open http://127.0.0.1:" + port + "/\n", head);
      return;
    }
    const url = req.url ?? "/";
    if (url.length > MAX_URL) {
      send(res, 414, "address too long\n", head);
      return;
    }
    const file = resolveRequest(root, url);
    if (!file) {
      send(res, 400, "bad path\n", head);
      return;
    }
    let st;
    try {
      st = lstatSync(file);
    } catch {
      send(res, 404, "not found\n", head);
      return;
    }
    if (!st.isFile() || st.isSymbolicLink()) {
      send(res, 404, "not found\n", head);
      return;
    }
    // lstat sees only the last part of the path: a directory link or junction on the way could lead
    // out of the folder, so the real path must be inside it too.
    let real: string;
    try {
      real = realpathSync(file);
    } catch {
      send(res, 404, "not found\n", head);
      return;
    }
    if (!real.startsWith(realRoot + sep)) {
      send(res, 404, "not found\n", head);
      return;
    }
    const body = readFileSync(real);
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": body.length,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": CSP,
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cache-Control": "no-cache",
    });
    res.end(head ? undefined : body);
  };
}

/** Start serving root on 127.0.0.1:port. Resolves once listening. */
export async function serve(options: ServeOptions): Promise<Server> {
  const port = options.port ?? DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new CliError(`invalid port ${port}`, 2);
  if (!existsSync(join(options.root, "index.html"))) {
    throw new CliError(`the web tool is not built: ${options.root} has no index.html (run "npm run build" first)`);
  }
  const root = realpathSync(options.root);
  const server = createServer(handler(root, port));
  server.headersTimeout = 10000;
  server.requestTimeout = 10000;
  return new Promise((resolvePromise, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) => {
      reject(err.code === "EADDRINUSE" ? new CliError(`port ${port} on ${HOST} is already in use`) : err);
    });
    server.listen(port, HOST, () => resolvePromise(server));
  });
}
