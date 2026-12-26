import { test } from "node:test";
import assert from "node:assert/strict";
import { chartMask, fadeOf } from "../scripts/charts.js";
import { CELLS, cellAt, fadeSize, onMap, roots, strengthAt } from "./fade.js";
import { box, kids } from "./tiles.js";

// Cells 2 NM square; land on the left, sea to the right.
const W = 120, H = 60, NM = new Float32Array(H).fill(2);
const grid = (f: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, k) => +f(k % W, Math.floor(k / W)));
const none = grid(() => false), row = 30;
const strength = (o: Uint8Array, x: number) => o[(row * W + x) * 2], markings = (o: Uint8Array, x: number) => o[(row * W + x) * 2 + 1];

test("land is never darkened", () => {
  const land = grid((x, y) => x < 40 || (x === 80 && y === 30)), o = fadeOf(land, grid(() => true), none, W, H, NM);
  for (let k = 0; k < W * H; k++) if (land[k]) assert.equal(o[k * 2], 255);
});

test("strength is full near land, gone far off, and falls all the way between", () => {
  const o = fadeOf(grid((x) => x < 40), grid(() => true), none, W, H, NM);
  assert.ok(strength(o, 39 + 6) >= 250); // 12 NM off, less what smoothing takes
  for (let x = 39 + 43; x < W; x++) assert.equal(strength(o, x), 0); // 86 NM and on
  for (let x = 47; x < 81; x++) assert.ok(strength(o, x) <= strength(o, x - 1));
  assert.ok(strength(o, 60) > 60 && strength(o, 60) < 200);
});

test("the Gulf measures from the chart's end", () => {
  const land = grid((x) => x < 40), chart = grid((x) => x < 95), o = fadeOf(land, chart, grid(() => true), W, H, NM);
  assert.equal(strength(o, 39 + 50), 255); // 100 NM off land, still on the chart
  assert.equal(strength(fadeOf(land, chart, none, W, H, NM), 39 + 50), 0);
});

test("markings: whole on land beside the chart's end, easing out over sea", () => {
  const land = grid((x) => x < 40);
  assert.equal(markings(fadeOf(land, grid((x) => x < 41), none, W, H, NM), 38), 255);
  const sea = fadeOf(land, grid((x) => x < 70), none, W, H, NM);
  assert.equal(markings(sea, 70), 0);
  assert.ok(markings(sea, 67) > 0 && markings(sea, 67) < 255); // 4 NM in
  assert.equal(markings(sea, 64), 255); // 10 NM in
});

test("the ground goes dark toward land no chart shows, and only there", () => {
  const land = grid((x) => x < 40), chart = grid((x) => x < 70), dark = (o: Uint8Array, x: number, close = 0) => o[(W * H + row * W + x) * 2 + close];
  const o = fadeOf(land, chart, none, W, H, NM, grid((x) => x > 80 || x < 40));
  assert.equal(dark(o, 85), 0);
  assert.ok(dark(o, 70) > 0 && dark(o, 70) < 255);
  for (let x = 41; x < W; x++) assert.ok(dark(o, x) <= dark(o, x - 1));
  assert.equal(dark(o, 30), 255); // far from it
  assert.ok(dark(o, 75, 1) > dark(o, 75)); // up close, only the last few miles
  assert.equal(dark(fadeOf(land, chart, none, W, H, NM), 85), 255); // open sea past the chart
  const isle = fadeOf(land, grid((x) => x < 41), none, W, H, NM, grid((x, y) => x > 41 && x < 44 && Math.abs(y - row) < 2));
  assert.equal(dark(isle, 43), 255); // our own islet, off the chart
});

test("white inland is paper of the chart, white from the map's edge is not", () => {
  // Salt flats: a hole in the chart that no edge reaches.
  const o = fadeOf(grid((x) => x < 100), grid((x, y) => x < 100 && !(x > 20 && x < 30 && y > 20 && y < 40)), none, W, H, NM);
  assert.equal(markings(o, 25), 255);
  assert.equal(markings(o, 110), 0);
});

test("cells and tiles agree, past the date line too", () => {
  assert.deepEqual(fadeSize("usa"), { w: 25 * CELLS, h: 15 * CELLS });
  const [x, y] = cellAt("alaska", 52.71, 174.11 - 360), { w, h } = fadeSize("alaska");
  assert.ok(x > 0 && x < w && y > 0 && y < h);
  const fade = new Uint8Array(w * h * 2);
  fade[(Math.floor(y) * w + Math.floor(x)) * 2] = 255;
  const holds = roots("alaska").filter((t) => onMap(fade, "alaska", t));
  assert.equal(holds.length, 1);
  const b = box(holds[0]);
  assert.ok(b.s < 52.71 && b.n > 52.71 && b.w < 174.11 - 360 && b.e > 174.11 - 360);
  assert.equal(kids(holds[0]).filter((t) => onMap(fade, "alaska", t)).length, 1);
  // Paper there until the chart's markings show.
  assert.equal(onMap(fade, "alaska", holds[0], true), false);
  fade[(Math.floor(y) * w + Math.floor(x)) * 2 + 1] = 1;
  assert.equal(onMap(fade, "alaska", holds[0], true), true);
  assert.ok(strengthAt(fade, "alaska", 52.71, 174.11 - 360) > 0.2);
  assert.equal(strengthAt(fade, "alaska", 52.71, 174.11), strengthAt(fade, "alaska", 52.71, 174.11 - 360));
  assert.equal(strengthAt(fade, "alaska", 10, -150), 0);
});

test("a TAC's edge: paper reached from outside goes, white inside the chart stays", () => {
  // Two tiles of 16; a chart from x 4 to 27, with a white hole across the join; paper round it.
  const S = 16, chart = (x: number, y: number) => x >= 4 && x < 28 && y >= 3 && y < 13 && !(x >= 12 && x < 20 && y >= 6 && y < 9);
  const tile = (tx: number) => Uint8Array.from({ length: S * S }, (_, i) => +!chart(tx * S + (i % S), Math.floor(i / S)));
  const m = chartMask(new Map([["0/0", tile(0)], ["1/0", tile(1)]]), S), at = (x: number, y: number) => m.get(`${Math.floor(x / S)}/0`)![y * S + (x % S)];
  assert.equal(at(1, 8), 0); // paper
  assert.equal(at(15, 7), 1); // the hole, on both tiles
  assert.equal(at(16, 7), 1);
  assert.equal(at(4, 8), 0); // the chart's outermost pixel
  assert.equal(at(5, 8), 1);
  assert.equal(at(26, 8), 1);
  assert.equal(at(27, 8), 0);
});

test("a TAC's edge: small print on the paper goes, across tiles too", () => {
  // The chart as above, and a line of print 6 by 4 across the join, under it.
  const S = 16, ink = (x: number, y: number) => (x >= 4 && x < 28 && y >= 1 && y < 8) || (x >= 13 && x < 19 && y >= 11 && y < 15);
  const tile = (tx: number) => Uint8Array.from({ length: S * S }, (_, i) => +!ink(tx * S + (i % S), Math.floor(i / S)));
  const white = new Map([["0/0", tile(0)], ["1/0", tile(1)]]), at = (m: Map<string, Uint8Array>, x: number, y: number) => m.get(`${Math.floor(x / S)}/0`)![y * S + (x % S)];
  const all = chartMask(white, S), kept = chartMask(white, S, 20);
  for (const x of [15, 16]) {
    assert.equal(at(all, x, 12), 1);
    assert.equal(at(kept, x, 12), 0);
    assert.equal(at(kept, x, 4), 1);
  }
});
