/**
 * The static server behind "ronin-audio serve": loopback only, GET and HEAD only, Host header checked,
 * no file outside its folder, strict headers. Uses port 47341 (the project's range is 47340-47349).
 */
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CSP, resolveRequest, serve } from "../../src/cli/serve.ts";
import { CliError } from "../../src/cli/files.ts";
import { scratchDir } from "../helpers.ts";

const PORT = 47341;
const { dir, cleanup } = scratchDir("serve");
const root = join(dir, "site");
let server: Server;

before(async () => {
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(join(root, "index.html"), "<!doctype html><title>t</title>");
  writeFileSync(join(root, "assets", "app.js"), "console.log(1)");
  writeFileSync(join(dir, "secret.txt"), "SECRET");
  server = await serve({ root, port: PORT });
});
after(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  cleanup();
});

function get(path: string, options: { method?: string; host?: string } = {}): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: PORT, path, method: options.method ?? "GET", headers: { Host: options.host ?? `127.0.0.1:${PORT}` } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("serves the app with strict headers", async () => {
  const r = await get("/");
  assert.equal(r.status, 200);
  assert.match(r.body, /<title>t<\/title>/);
  assert.equal(r.headers["content-security-policy"], CSP);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.equal(r.headers["referrer-policy"], "no-referrer");
  assert.match(String(r.headers["content-type"]), /^text\/html/);
  const js = await get("/assets/app.js?v=1");
  assert.equal(js.status, 200);
  assert.match(String(js.headers["content-type"]), /^text\/javascript/);
  const head = await get("/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
  assert.equal((await get("/localhost-ok", { host: `localhost:${PORT}` })).status, 404);
});

test("only GET and HEAD", async () => {
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS", "TRACE"]) {
    const r = await get("/", { method });
    assert.equal(r.status, 405, method);
  }
});

test("a foreign Host header is refused (DNS rebinding)", async () => {
  for (const host of ["evil.example", `evil.example:${PORT}`, `127.0.0.1:${PORT + 1}`, `192.168.1.10:${PORT}`]) {
    const r = await get("/", { host });
    assert.equal(r.status, 421, host);
    assert.ok(!r.body.includes("<title>"));
  }
});

test("no path reaches a file outside the folder", async () => {
  for (const path of [
    "/../secret.txt",
    "/%2e%2e/secret.txt",
    "/%2E%2E%2Fsecret.txt",
    "/..%5csecret.txt",
    "/assets/../../secret.txt",
    "/assets/%2e%2e/%2e%2e/secret.txt",
    "/C:/Windows/win.ini",
    "/C%3A%5CWindows%5Cwin.ini",
    "/%00",
    "/index.html%00.js",
    "/%E0%A4%A",
    "//secret.txt",
    "/./index.html",
  ]) {
    const r = await get(path);
    assert.ok([400, 404].includes(r.status), `${path}: ${r.status}`);
    assert.ok(!r.body.includes("SECRET"), path);
  }
  assert.equal((await get("/assets")).status, 404, "folders are not listed");
  assert.equal((await get("/" + "a".repeat(3000))).status, 414);
});

test("a directory link or junction inside the folder does not lead out of it", async () => {
  // 0.1.0 checked only the last part of the path with lstat, so this served the file outside.
  const outside = join(dir, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "secret.txt"), "OUTSIDE");
  // A junction on Windows (no administrator rights needed); a directory symbolic link elsewhere.
  symlinkSync(outside, join(root, "linked"), "junction");
  const r = await get("/linked/secret.txt");
  assert.equal(r.status, 404);
  assert.ok(!r.body.includes("OUTSIDE"));
});

test("resolveRequest maps paths inside the root only", () => {
  assert.equal(resolveRequest(root, "/"), join(root, "index.html"));
  assert.equal(resolveRequest(root, "/assets/app.js"), join(root, "assets", "app.js"));
  assert.equal(resolveRequest(root, "/../x"), null);
  assert.equal(resolveRequest(root, "relative"), null);
  assert.equal(resolveRequest(root, "/a\\b"), null);
});

test("serve refuses a folder without index.html and a busy port", async () => {
  await assert.rejects(() => serve({ root: dir, port: PORT + 2 }), CliError);
  writeFileSync(join(dir, "index.html"), "x");
  await assert.rejects(() => serve({ root: dir, port: PORT }), /already in use/);
});
