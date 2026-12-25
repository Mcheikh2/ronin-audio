/**
 * Vite config for the web tool. Dev server and preview listen on 127.0.0.1:47340 only.
 * The production build (dist-app/) carries the same Content-Security-Policy as "ronin-audio serve",
 * as a <meta> tag, and never inlines assets (fonts stay same-origin files, as the policy requires).
 */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { CSP_META } from "../src/cli/csp.ts";

const appRoot = fileURLToPath(new URL(".", import.meta.url));
const projectRoot = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  root: appRoot,
  base: "./",
  publicDir: "public",
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 47340,
    strictPort: true,
    fs: { allow: [projectRoot] },
  },
  preview: { host: "127.0.0.1", port: 47340, strictPort: true },
  build: {
    outDir: fileURLToPath(new URL("../dist-app", import.meta.url)),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    // Every browser that runs module workers also supports modulepreload: ship no polyfill.
    modulePreload: { polyfill: false },
    sourcemap: false,
    reportCompressedSize: true,
  },
  worker: { format: "es" },
  plugins: [
    {
      name: "ronin-audio-csp",
      apply: "build",
      transformIndexHtml(html: string): string {
        return html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP_META}" />`);
      },
    },
  ],
});
