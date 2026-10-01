import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

test("builds a GitHub Pages-ready static site", async () => {
  await access(new URL("../dist/.nojekyll", import.meta.url));
  await access(new URL("../dist/og.png", import.meta.url));

  const html = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  assert.match(html, /Dome Motion — Artwork Animator/);
  assert.match(html, /\/Dome-Ring-Motion-Art\/assets\//);
  assert.match(html, /\/Dome-Ring-Motion-Art\/og\.png/);
  assert.doesNotMatch(html, /localhost|codex-preview/i);
});
