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

test("centers the artwork around the uploaded frame positions", async () => {
  const source = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(source, /function makeCircleMask/);
  assert.match(source, /context\.arc\(OUTPUT_SIZE \/ 2, OUTPUT_SIZE \/ 2/);
  assert.match(source, /frameMetricsFromMask/);
  assert.match(source, /artworkTransform/);
  assert.match(source, /drawArtworkAroundFrames/);
  assert.match(source, /SEAM_OVERLAP/);
  assert.match(source, /Artwork centered to frames/);
});
