import { test } from "node:test";
import assert from "node:assert/strict";
import { box, choose, key, kids, latAt, type Slot, type Tile } from "./tiles.js";

const T = (z: number, x: number, y: number): Tile => ({ z, x, y });
const ready: Slot = { ready: true, blank: false, shown: 1, seen: false };
const root = T(4, 3, 6), [nw, ne, sw, se] = kids(root);
/** Draws root's quarter of the world: each zoom's size in device pixels, and what is held. */
const run = (pixels: Record<number, number>, held: Record<string, Partial<Slot>>, sees: (t: Tile) => boolean = () => true) => {
  const { draw, load } = choose([root], { sees, pixels: (t) => pixels[t.z] ?? 100, far: () => 1000 }, (t) => (held[key(t)] ? { ...ready, ...held[key(t)] } : undefined));
  return { draw, load, drawn: draw.map((d) => key(d.tile)).sort(), loads: load.map((l) => key(l.tile)).sort(), of: (t: Tile) => draw.find((d) => key(d.tile) === key(t)) };
};
const all = (...t: Tile[]) => Object.fromEntries(t.map((q) => [key(q), {}]));
const names = (...t: Tile[]) => t.map(key).sort();

test("box and latAt", () => {
  const b = box(T(8, 40, 96));
  assert.ok(Math.abs(b.w + 123.75) < 0.01 && Math.abs(b.n - 40.98) < 0.01 && b.e > b.w && b.s < b.n);
  assert.equal(b.s, latAt(97, 8));
  assert.deepEqual(kids(T(1, 1, 0)).map(key), ["2/2/0", "2/3/0", "2/2/1", "2/3/1"]);
});

test("splits past 614 device pixels", () => {
  const held = all(root, nw, ne, sw, se);
  assert.deepEqual(run({ 4: 614 }, held).drawn, names(root));
  assert.deepEqual(run({ 4: 615 }, held).drawn, names(nw, ne, sw, se));
});

test("stops at the finest zoom", () => {
  const t = T(11, 400, 800);
  const { draw } = choose([t], { sees: () => true, pixels: () => 9999, far: () => 1 }, () => ready);
  assert.deepEqual(draw.map((d) => key(d.tile)), [key(t)]);
});

test("parent stays under a missing kid", () => {
  const r = run({ 4: 700 }, all(root, nw, ne, sw));
  assert.deepEqual(r.drawn, names(root, nw, ne, sw));
  assert.deepEqual(r.of(root)!.sunk, [true, true, true, false]);
  assert.equal(r.of(root)!.over, false);
  assert.equal(r.of(nw)!.over, true);
  assert.deepEqual(r.loads, names(se));
});

test("a parent gives up depth only in the quarter where a kid is fading", () => {
  assert.deepEqual(run({ 4: 700 }, all(root, nw, ne, sw)).of(root)!.fading, [false, false, false, false]);
  const r = run({ 4: 700 }, { ...all(root, nw, ne, sw, se), [key(se)]: { shown: 0.4 } });
  assert.deepEqual(r.of(root)!.fading, [false, false, false, true]);
  assert.deepEqual(r.of(root)!.sunk, [true, true, true, false]);
  assert.equal(r.of(se)!.over, true);
});

test("a tile standing in for finer ones doesn't fade in itself, even over a coarser one", () => {
  // Root lacks sw entirely; nw stands in for its own kids, of which one is missing.
  const [a, b, c] = kids(nw);
  const r = run({ 4: 700, 5: 700 }, { ...all(root, a, b, c), [key(nw)]: { shown: 0 } });
  assert.equal(r.of(nw)!.over, false);
  assert.equal(r.of(a)!.over, true);
  assert.equal(r.of(root)!.sunk[0], true);
});

test("stands in first: a missing parent loads before its missing kids", () => {
  const r = run({ 4: 700 }, {});
  assert.equal(key([...r.load].sort((p, q) => p.pri - q.pri)[0].tile), key(root));
  assert.equal(r.loads.length, 5);
});

test("keeps finer tiles until the coarser one is there", () => {
  const [a, b] = kids(sw);
  const r = run({}, { [key(nw)]: { seen: true }, [key(ne)]: { seen: true }, [key(a)]: { seen: true }, [key(b)]: { seen: false } });
  assert.deepEqual(r.drawn, names(nw, ne, a));
  assert.ok(r.draw.every((d) => !d.over && !d.fading.includes(true) && !d.sunk.includes(true)));
  assert.deepEqual(r.loads, names(root));
});

test("no fade after finer tiles", () => {
  const r = run({}, { [key(root)]: { shown: 0 }, [key(nw)]: { seen: true } });
  assert.deepEqual(r.drawn, names(root));
  assert.equal(r.of(root)!.over, false);
});

test("a failed tile keeps its parent", () => {
  const held = { ...all(root, nw, ne, sw), [key(se)]: { ready: false } };
  const r = run({ 4: 700 }, held);
  assert.deepEqual(r.drawn, names(root, nw, ne, sw));
  assert.equal(r.of(root)!.sunk[3], false);
});

test("blank tiles count as covered", () => {
  const r = run({ 4: 700 }, { ...all(root, nw, ne), [key(sw)]: { blank: true, ready: false } });
  assert.deepEqual(r.drawn, names(root, nw, ne));
  assert.deepEqual(r.of(root)!.sunk, [true, true, true, false]);
  assert.deepEqual(r.loads, names(se));
});

test("unseen tiles neither draw nor load", () => {
  const r = run({ 4: 700 }, all(root, nw), (t) => key(t) === key(root) || key(t) === key(nw));
  assert.deepEqual(r.drawn, names(nw));
  assert.deepEqual(r.loads, []);
});
