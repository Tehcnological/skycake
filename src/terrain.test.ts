import { test } from "node:test";
import assert from "node:assert/strict";
import { FAR, blockShape, openTerrain, type Terrain } from "./terrain.js";

const at = (t: Terrain, lat: number, lon: number, ft: number) => assert.ok(Math.abs(t.at(lat, lon) - ft) < 0.01, `${lat} ${lon}: ${t.at(lat, lon)} is not ${ft}`);
/** A far grid at 100 ft everywhere, and the blocks given: a height by row from the north and column from the west. */
const serve = (blocks: Record<string, (row: number, col: number) => number>, broken = new Set<string>()) => {
  const asked: string[] = [], { cols, rows } = blockShape("usa");
  const get = (async (url: string) => {
    asked.push(url);
    const name = url.split("/").pop()!.replace(".bin", "");
    if (broken.has(name)) throw new TypeError("network");
    if (name === "far") return new Response(new Int16Array((Math.round((FAR.usa.e - FAR.usa.w) * 20) + 1) * (Math.round((FAR.usa.n - FAR.usa.s) * 20) + 1)).fill(100));
    const f = blocks[name];
    return f ? new Response(Int16Array.from({ length: cols * rows }, (_, k) => f(Math.floor(k / cols), k % cols))) : new Response(null, { status: 404 });
  }) as typeof fetch;
  return { get, asked, count: (name: string) => asked.filter((u) => u.endsWith(`/${name}.bin`)).length };
};
const box = (s: number, w: number) => ({ s: s + 0.1, w: w + 0.1, n: s + 1.9, e: w + 1.9 });

test("a block beats the far grid, and is read evenly between its points", async () => {
  const { get } = serve({ "34_-114": (row, col) => row * 10 + col });
  const t = await openTerrain("maps/usa/", "usa", get);
  at(t, 35, -113, 100);
  await t.near(box(34, -114));
  at(t, 36 - 1e-9, -114, 0);
  at(t, 35, -113, 120 * 10 + 120);
  at(t, 35 + 0.5 / 120, -113 + 0.25 / 120, 119.5 * 10 + 120.25);
  at(t, 33, -113, 100);
});

test("off the map is sea level", async () => {
  const t = await openTerrain("maps/usa/", "usa", serve({}).get);
  at(t, 10, -100, 0);
  at(t, 40, -10, 0);
});

test("edges agree: two blocks hold the same heights along the side they share", async () => {
  const { get } = serve({ "34_-114": (row, col) => (col === 240 ? row : 5000), "34_-112": (row, col) => (col === 0 ? row : 9000) });
  const t = await openTerrain("maps/usa/", "usa", get);
  await t.near({ s: 34.5, w: -113, n: 35.5, e: -111 });
  at(t, 35, -112, 120);
  at(t, 35, -112 - 1e-9, 120);
});

test("a missing block is asked for once; a failed one again next time", async () => {
  const broken = new Set(["36_-114"]), { get, count } = serve({ "36_-114": () => 7 }, broken);
  const t = await openTerrain("maps/usa/", "usa", get);
  await t.near(box(30, -114));
  await t.near(box(30, -114));
  assert.equal(count("30_-114"), 1);
  assert.equal(await t.near(box(36, -114)), false);
  at(t, 37, -113, 100);
  broken.clear();
  assert.equal(await t.near(box(36, -114)), true);
  at(t, 37, -113, 7);
  assert.equal(count("36_-114"), 2);
});

test("asks for a block once while it loads", async () => {
  const { get, count } = serve({ "34_-114": () => 1 });
  const t = await openTerrain("maps/usa/", "usa", get);
  await Promise.all([t.near(box(34, -114)), t.near(box(34, -114))]);
  assert.equal(count("34_-114"), 1);
});

test("keeps the 40 last used", async () => {
  const blocks = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`${24 + 2 * (i % 12)}_${-124 + 2 * Math.floor(i / 12)}`, () => 9]));
  const { get, count } = serve(blocks), t = await openTerrain("maps/usa/", "usa", get);
  for (const name of Object.keys(blocks)) await t.near(box(...(name.split("_").map(Number) as [number, number])));
  at(t, 25, -123, 100);
  await t.near(box(26, -124));
  assert.equal(count("26_-124"), 1);
  await t.near(box(24, -124));
  assert.equal(count("24_-124"), 2);
  at(t, 25, -123, 9);
});

test("Review H6: conservativeMax near() awaits terrain-max/ blocks before resolving and keeps them distinct from at()", async () => {
  const { cols, rows } = blockShape("usa");
  const farLen = (Math.round((FAR.usa.e - FAR.usa.w) * 20) + 1) * (Math.round((FAR.usa.n - FAR.usa.s) * 20) + 1);
  const get = (async (url: string) => {
    if (url.endsWith("/far.bin")) return new Response(new Int16Array(farLen).fill(100));
    if (url.endsWith("/max-far.bin")) return new Response(new Int16Array(farLen).fill(200));
    if (url.endsWith("/terrain/34_-114.bin")) return new Response(new Int16Array(cols * rows).fill(1100));
    if (url.endsWith("/terrain-max/34_-114.bin")) {
      // Simulate slightly slower terrain-max response so non-awaited fetches would miss it.
      await new Promise((r) => setTimeout(r, 25));
      return new Response(new Int16Array(cols * rows).fill(1850));
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  const t = await openTerrain("maps/usa/", "usa", get, { conservativeMax: true });
  assert.equal(t.at(35, -113), 100);
  assert.equal(t.maxAt?.(35, -113), 200);
  await t.near(box(34, -114));
  assert.equal(t.at(35, -113), 1100);
  assert.equal(t.maxAt?.(35, -113), 1850);
});

test("H-5 & H-2: openTerrain().near() normalizes positive east & dateline-spanning boxes and notifies onLoad", async () => {
  const { cols, rows } = blockShape("alaska");
  const farLen = (Math.round((FAR.alaska.e - FAR.alaska.w) * 20) + 1) * (Math.round((FAR.alaska.n - FAR.alaska.s) * 20) + 1);
  const loadedBoxes: { s: number; n: number; w: number; e: number }[] = [];
  const get = (async (url: string) => {
    if (url.endsWith("/far.bin")) return new Response(new Int16Array(farLen).fill(24));
    if (url.endsWith("/max-far.bin")) return new Response(new Int16Array(farLen).fill(40));
    if (url.endsWith("/terrain/52_-186.bin")) return new Response(new Int16Array(cols * rows).fill(45));
    if (url.endsWith("/terrain-max/52_-186.bin")) return new Response(new Int16Array(cols * rows).fill(180));
    if (url.endsWith("/terrain/50_-182.bin")) return new Response(new Int16Array(cols * rows).fill(310));
    if (url.endsWith("/terrain-max/50_-182.bin")) return new Response(new Int16Array(cols * rows).fill(920));
    if (url.endsWith("/terrain/50_-180.bin")) return new Response(new Int16Array(cols * rows).fill(210));
    if (url.endsWith("/terrain-max/50_-180.bin")) return new Response(new Int16Array(cols * rows).fill(640));
    return new Response(null, { status: 404 });
  }) as typeof fetch;

  const t = await openTerrain("maps/alaska/", "alaska", get, {
    conservativeMax: true,
    onLoad: (b) => loadedBoxes.push(b),
  });
  assert.equal(t.at(52.71, 174.11), 24);
  assert.equal(t.maxAt?.(52.71, 174.11), 40);

  // Positive east longitude box around Shemya (+174.11 E = -185.89 W) loads 52_-186 cleanly.
  await t.near({ s: 52.1, n: 53.5, w: 174.05, e: 175.5 });
  assert.equal(t.at(52.71, 174.11), 45);
  assert.equal(t.at(52.71, -185.89), 45);
  assert.equal(t.maxAt?.(52.71, 174.11), 180);
  assert.equal(loadedBoxes.length, 1);
  assert.deepEqual(loadedBoxes[0], { s: 52, n: 54, w: -186, e: -184 });

  // Dateline-spanning box (w = 179 E, e = -179 W) loads both 50_-182 and 50_-180.
  await t.near({ s: 50.5, n: 51.5, w: 179.0, e: -179.0 });
  assert.equal(t.at(51.0, 179.5), 310);
  assert.equal(t.maxAt?.(51.0, 179.5), 920);
  assert.equal(t.at(51.0, -179.5), 210);
  assert.equal(t.maxAt?.(51.0, -179.5), 640);
  assert.equal(loadedBoxes.length, 2);
});
