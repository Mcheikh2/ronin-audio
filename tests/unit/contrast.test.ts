/**
 * Text contrast of the web tool and the Godot demo, computed with the WCAG 2.x formula from the colours
 * written in app/src/style.css and godot/demo/demo.gd (read from the files, not copied here). Every
 * colour used for text must reach 4.5:1 on every surface that text is drawn on.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT } from "../helpers.ts";

const AA = 4.5;

function luminance(hex: string): number {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const css = readFileSync(join(ROOT, "app/src/style.css"), "utf8");

/** The body of the CSS rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `no rule "${selector}" in style.css`);
  return css.slice(start, css.indexOf("}", start));
}

test("web tool: every text colour reaches 4.5:1 on every surface", () => {
  const vars = new Map([...rule(":root").matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!]));
  const text = ["cream", "cream-2", "cream-3", "signal", "danger"].map((n) => [n, vars.get(n)!] as const);
  const surfaces: [string, string][] = ["page", "panel", "panel-2", "panel-3", "screen"].map((n) => [n, vars.get(n)!]);
  for (const selector of [".btn", ".btn:hover"]) {
    const m = rule(selector).match(/background:\s*linear-gradient\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/i);
    assert.ok(m, `${selector} has no two-stop gradient`);
    surfaces.push([`${selector} top`, m[1]!], [`${selector} bottom`, m[2]!]);
  }
  for (const selector of ['.btn:active,\n.btn[aria-pressed="true"]', ".alert"]) {
    const m = rule(selector).match(/background:\s*(#[0-9a-f]{6})/i);
    assert.ok(m, `${selector} has no plain background`);
    surfaces.push([selector.replace(/\n/g, " "), m[1]!]);
  }
  for (const [name, colour] of text) {
    assert.ok(colour, `--${name} is not defined`);
    for (const [where, bg] of surfaces) {
      const ratio = contrast(colour, bg);
      assert.ok(ratio >= AA, `--${name} ${colour} on ${where} ${bg}: ${ratio.toFixed(2)}:1`);
    }
  }
  // Dark text on the lit (cream) segments and tabs.
  assert.ok(contrast("#141513", vars.get("cream")!) >= AA);
});

test("web tool: the dimmest cream is never used for text except on disabled buttons", () => {
  const uses = [...css.matchAll(/(?:^|[\s;{])color:\s*var\(--cream-4\)/gm)];
  assert.equal(uses.length, 1, "color: var(--cream-4) should appear once, on .btn:disabled");
  assert.match(rule(".btn:disabled"), /color:\s*var\(--cream-4\)/);
  assert.doesNotMatch(rule(".text-input::placeholder"), /cream-4/, "placeholders are text too");
});

test("Godot demo: text colours reach 4.5:1 on its panels; the dimmest cream draws no text", () => {
  const gd = readFileSync(join(ROOT, "godot/demo/demo.gd"), "utf8");
  const colours = new Map([...gd.matchAll(/^const (\w+) := Color\("([0-9a-f]{6})"\)/gim)].map((m) => [m[1]!, `#${m[2]!}`]));
  for (const name of ["CREAM", "CREAM_2", "CREAM_3", "DANGER"]) {
    for (const bg of ["PAGE", "PANEL", "SCREEN", "ROW", "PAD"]) {
      const ratio = contrast(colours.get(name)!, colours.get(bg)!);
      assert.ok(ratio >= AA, `${name} on ${bg}: ${ratio.toFixed(2)}:1`);
    }
  }
  assert.ok(contrast(colours.get("PAGE")!, colours.get("SIGNAL")!) >= AA, "key number on a lit key");
  const textCalls = gd.split("\n").filter((line) => /\b_text\(/.test(line) && !/^\s*func /.test(line));
  assert.ok(textCalls.length > 20, `found only ${textCalls.length} _text() calls`);
  for (const line of textCalls) assert.doesNotMatch(line, /CREAM_4/, line.trim());
});
