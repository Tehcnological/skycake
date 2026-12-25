# USA and Alaska Map: Projection and Ground Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A test page in this repo that draws the whole lower 48, or Alaska, from our own chart tiles over real terrain in SkyCake's flat viewer space, looking as Chris approved on 2026-12-25.

**Architecture:** One projection pair replaces the viewer's private `X`, `Z` and `latLon`; regions keep today's formula. Two build scripts make chart tiles and terrain blocks. A pure module decides which tiles to draw and load, and a renderer module draws them. Nothing in the regions or SkyCake Viewer changes for the person using it.

**Tech Stack:** TypeScript, three.js 0.180, node:test via tsx, sharp, geotiff, proj4 (build and tests only).

**Spec:** `docs/superpowers/specs/2026-12-22-us-map-design.md`, steps 1 and 2. Steps 3 to 5 (airspace data, loading by cell, start screen) get their own plan once these interfaces exist.

**Reference:** the approved test page is `.cache/us-map-test/v12.js` on Chris's PC (throwaway, dense). Take behavior and numbers from it, not structure: it draws a round Earth.

## Global Constraints

- TypeScript, MPL-2.0. Public domain FAA and USGS data only. No outside code. No new dependencies.
- No em dashes in code, comments, docs or commit messages.
- `npm test`, `npm run typecheck` and `npm run build` pass; commit `dist/` with the change. Never commit `www/` or chart tiles.
- Regions and Hawaii draw pixel for pixel as before.
- Nothing that bills. The chart site is a free Cloudflare Pages site: under 20,000 files, each under 25 MiB.
- "Not for navigation" stays on screen.
- Chart tiles: 512 px webp, quality 82. Zooms 4 to 10 (Alaska 4 to 9) ours, zoom 11 from four FAA zoom 12 tiles.
- A tile splits past 614 device pixels. Fade-in 0.22 s. Pixel ratio up to 3, down to 2 when the median of 120 frames is over 24 ms.
- Page color behind the map: `#0c0c0c`.
- Commit as `git -c user.name="Christopher DeFoe" -c user.email="243516562+Tehcnological@users.noreply.github.com"`.

## Review Focus

- The connection drops mid-drag: what is drawn stays, no hole opens, and tiles load once it returns (Task 2 test `failed tile keeps its parent`, Task 6 check with requests blocked).
- Alaska past the date line: Shemya (174.1 E) lands west of Adak, not across the map (Task 1 test `date line`).
- Zooming out quickly before coarser tiles have arrived: the finer ones stay (Task 2 test `keeps finer tiles`).
- Swapping tiles over a dark, faded coast must not flash (Task 6 `check-ground`).
- A chart edition that moves a sheet's layout: the build stops and names the chart, rather than publishing a map collar (Task 3 test `collar is caught`).

## Files

| File | Holds |
|---|---|
| `src/projection.ts` | flat and conic projection pairs |
| `src/tiles.ts` | tile math and the choice of what to draw and load; no three.js |
| `src/terrain.ts` | heights from 2 degree blocks, with the far-view grid behind them |
| `src/ground.ts` | the streamed ground: meshes, textures, fade |
| `scripts/build-charts.ts` | sectionals to tiles, and the fade picture |
| `scripts/build-terrain.ts` | USGS GMTED2010 to blocks |
| `scripts/check-ground.mjs` | headless check for flashing and gaps |
| `demo/usa.html` | the test page |

PR 1 is Task 1. PR 2 is Tasks 2 to 6.

---

### Task 1: Projection pair

**Files:** Create `src/projection.ts`, `src/projection.test.ts`. Modify `src/viewer.ts:182-185` and its uses, `src/airspace.ts` (`AirspaceFile`).

**Interfaces:**
- Produces:
  - `type Projection = { toMap(lat: number, lon: number): [x: number, z: number]; toLatLon(x: number, z: number): [lat: number, lon: number]; north(x: number, z: number): number }`. x east and z south in NM; `north` is the angle of true north from map up, radians, clockwise positive.
  - `flat(b: Bounds): Projection`
  - `conic(p1: number, p2: number, lat0: number, lon0: number): Projection`, ellipsoidal (GRS80). Longitude is taken within 180 of `lon0`, so `toLatLon` may return less than -180.
  - `const USA = conic(33, 45, 39, -96)`, `const ALASKA = conic(55, 65, 60, -154)`
  - `AirspaceFile.projection?: "usa" | "alaska"`; absent means `flat(bounds)`.

- [ ] **Step 1: Screenshots before.** With `npm run build && npm run demo`, save the canvas of Phoenix, Miami and Hawaii at 1280x800 and 390x844 (device emulation), reduced motion on.
- [ ] **Step 2: Failing tests** in `src/projection.test.ts`:

```ts
test("flat is today's formula", () => {
  const p = flat({ s: 31.8, w: -113, n: 34.25, e: -110.27 }), k = Math.cos((33.025 * Math.PI) / 180);
  const [x, z] = p.toMap(33.4, -112);
  assert.ok(Math.abs(x - (-112 - -111.635) * 60 * k) < 1e-9 && Math.abs(z - -(33.4 - 33.025) * 60) < 1e-9);
});
// Expected from proj4: +proj=lcc +ellps=GRS80, meters / 1852, z = -y.
test("conic matches proj4", () => { /* USA at KEYW, KSEA, KBOS, KSAN, KDEN; ALASKA at PANC, PABR, PAKT: within 0.0002 NM */ });
test("there and back", () => { /* every whole degree 24..50, -126..-66 and 51..72, -190..-129: within 0.0002 NM */ });
test("scale within 3%", () => { /* 1 NM north and east at the same grid: 0.97..1.03 */ });
test("north", () => { /* USA.north matches a 0.01 degree step north within 0.001 rad; 0 on lon0 */ });
test("date line", () => {
  assert.ok(ALASKA.toMap(52.71, 174.11)[0] < ALASKA.toMap(51.88, -176.65)[0]);
  assert.ok(Math.abs(ALASKA.toLatLon(...ALASKA.toMap(52.71, 174.11))[1] - (174.11 - 360)) < 1e-6);
});
```

- [ ] **Step 3:** `npx tsx --test src/projection.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 4: Write `src/projection.ts`** (Snyder's ellipsoidal conic, two parallels; the inverse iterates to 1e-12).
- [ ] **Step 5: Use it in the viewer.** `X(lon)` and `Z(lat)` go; every use becomes `toMap(lat, lon)`. `latLon` becomes `toLatLon`. No other behavior changes.
- [ ] **Step 6:** `npm test && npm run typecheck && npm run build`. Expected: PASS, and no `X(` or `Z(` left in `src/viewer.ts`.
- [ ] **Step 7: Screenshots after.** Expected: 0 differing pixels in all six.
- [ ] **Step 8: Commit** `Projection: one pair for every area`, open PR 1.

### Task 2: Tile math and choice

**Files:** Create `src/tiles.ts`, `src/tiles.test.ts`.

**Interfaces:**
- Produces:
  - `type Tile = { z: number; x: number; y: number }`, `key(t: Tile): string` (`"7/20/50"`), `kids(t: Tile): [Tile, Tile, Tile, Tile]` (NW, NE, SW, SE), `box(t: Tile): Bounds`, `latAt(y: number, z: number): number`
  - `type Slot = { ready: boolean; blank: boolean; shown: number; seen: boolean }`. shown: opacity 0 to 1. seen: drawn last frame. blank: nothing of the map there.
  - `type Draw = { tile: Tile; sunk: [boolean, boolean, boolean, boolean]; depth: boolean; over: boolean }`. sunk: quarters covered in full by finer tiles, in `kids` order. depth: writes depth. over: lies on a coarser tile, so it may fade in.
  - `choose(roots: Tile[], view: { sees(t: Tile): boolean; pixels(t: Tile): number; far(t: Tile): number }, slot: (t: Tile) => Slot | undefined, limit?: { split: number; max: number }): { draw: Draw[]; load: { tile: Tile; pri: number }[] }`, with `split` 614 and `max` 11 by default. Lower `pri` loads first: `far / size`, less 2 for a tile that stands in for missing finer ones.

- [ ] **Step 1: Failing tests**, with a small fake `slot` map and `pixels` set per zoom:
  - `splits past 614 device pixels`: at 614 the tile is drawn; at 615 its four kids are.
  - `parent stays under a missing kid`: three kids ready, one not: draw holds the parent with `sunk` true for the three, plus the three; load holds the fourth.
  - `parent keeps depth unless a kid is fading`: `depth` false only while a kid there has `shown < 1`.
  - `keeps finer tiles`: target tile not ready, two of its kids `seen`: both are drawn, and grandkids too when only they are held.
  - `no fade after finer tiles`: target just became ready while its kids were `seen`: drawn with `over` false.
  - `failed tile keeps its parent`: a tile with no slot never hides its parent.
  - `blank tiles count as covered`: a blank kid neither draws nor loads, and its quarter is sunk.
  - `unseen tiles neither draw nor load`.
  - `box and latAt`: tile 8/40/96 starts at 123.75 W and 40.98 N, within 0.01.
- [ ] **Step 2:** `npx tsx --test src/tiles.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write `src/tiles.ts`.** Recursive, from `pick` and `finer` in the reference.
- [ ] **Step 4:** Run again. Expected: PASS. **Step 5: Commit** `Map tiles: what to draw and load`.

### Task 3: Chart tiles and fade picture

**Files:** Create `scripts/build-charts.ts`, `scripts/charts.ts` (pure parts), `src/charts.test.ts`. Modify `package.json` (`"charts": "tsx scripts/build-charts.ts"`), `.gitignore` (`/charts/`), `README.md` (Data).

**Interfaces:**
- Consumes: `Tile`, `box` (Task 2); the GeoTIFF and projection reading in `scripts/build-area.ts` `chart()`, moved to a function both scripts call.
- Produces:
  - `charts/<usa|alaska>/<z>/<x>/<y>.webp` (git-ignored) and `charts/<map>/index.json`: `{ edition: string; tiles: string[] }`, tiles as `key()`
  - `data/<map>/fade.bin`: two bytes a cell (strength, markings), 32 cells per zoom 7 tile. USA: tiles x 18 to 42, y 42 to 56 (800x480 cells). Alaska: x 0 to 18, y 22 to 43 (608x704).
  - in `scripts/charts.ts`: `sheetAt(lat: number, lon: number, sheets: { name: string; box: Bounds }[]): string | null`, `hasCollar(rgb: Uint8Array, w: number, h: number): boolean`, `fadeOf(land: Uint8Array, chart: Uint8Array, gulf: Uint8Array, w: number, h: number, nmPerCell: Float32Array): Uint8Array`

- [ ] **Step 1: Measure the neatlines.** Download every current sectional (lower 48 and Alaska) through the existing `download()`. Record each one's box inside its neatline, whole pixels in, in a `SHEETS` table as `AREAS` does. Make a contact sheet of all four edges of each and look at every one.
- [ ] **Step 2: Failing tests:**
  - `sheetAt picks the sheet the point is deepest inside`, so seams stay clear of edges; null outside all.
  - `collar is caught`: a 512 px picture with a white band 3 px wide and at least 256 long returns true; a chart picture with white salt flats, false.
  - `land is never darkened`: strength 255 on every land cell.
  - `fade distances`: strength 255 at 12 NM or less off a straight coast, 0 at 85 NM or more, falling all the way between.
  - `gulf measures from the chart's end`: a cell 100 NM off land with chart in the Gulf has strength 255.
  - `markings`: 255 on land beside the chart's end; at sea 0 at the end, 255 from 30 NM in (10 in the Gulf).
- [ ] **Step 3:** `npx tsx --test src/charts.test.ts`. Expected: FAIL. **Step 4: Write `scripts/charts.ts`**; Expected: PASS.
- [ ] **Step 5: Write `scripts/build-charts.ts`.** Finest zoom: sample at 1,024 px from the sheet `sheetAt` names, white where none, shrink to 512 with lanczos3. Each coarser tile is its four kids shrunk by half. Skip tiles with no strength. Stop with the chart's name if `hasCollar` is true on a finest tile. Fade: US land from the USGS state outlines; `chart` is false for white reached from the map's edge, grown by one cell. Four tiles at a time.
- [ ] **Step 6: Run** `npm run charts -- usa` and `npm run charts -- alaska`. Expected: under 19,000 files and 1.5 GB together, no file over 200 KB, no white line at 40 N near 119 W.
- [ ] **Step 7: Commit** `Chart tiles for the USA and Alaska`. The tiles stay out of git.

**Hosting (needs Chris's yes first):** a free Pages site `skycake-charts`, sending `Access-Control-Allow-Origin: *` and one day of caching. The upload workflow lives in the private skycake-site repo, which already holds the Cloudflare key, and runs with each 56-day edition.

### Task 4: Terrain blocks

**Files:** Create `scripts/build-terrain.ts`, `src/terrain.ts`, `src/terrain.test.ts`. Modify `package.json` (`"terrain"`).

**Interfaces:**
- Produces:
  - `data/<map>/terrain/<s>_<w>.bin`: 2 degree blocks by south west corner (`34_-114.bin`), Int16 feet, 241x241 with shared edges; blocks all at sea are not written
  - `data/<map>/far.bin`: Int16 feet, cells of 0.025 degree
  - `type Terrain = { at(lat: number, lon: number): number; near(b: Bounds): Promise<void> }`, `openTerrain(base: string, map: "usa" | "alaska", get?: typeof fetch): Promise<Terrain>`. `at` is bilinear feet, from the block if held, else `far.bin`; never below 0 off land. `near` loads the blocks under a box and keeps the 40 last used.

- [ ] **Step 1: Failing tests** with made-up grids and a fake `get`: `block beats far grid`, `edges agree` (same height from both blocks on a shared edge), `missing block falls back` (404 is remembered, other failures are retried on the next `near`), `keeps 40`.
- [ ] **Step 2:** `npx tsx --test src/terrain.test.ts`. Expected: FAIL. **Step 3: Write `src/terrain.ts`.** Expected: PASS.
- [ ] **Step 4: Write and run `scripts/build-terrain.ts`** from USGS GMTED2010 30 arc-second means (ten 20 by 30 degree files, 17 MB each, public domain), lakes at their surface.
- [ ] **Step 5: Check** KPHX 1,135 ft, KDEN 5,434, KMSY 4, PANC 151: each within 60 ft of `at`. Expected: all pass, and all blocks together under 50 MB.
- [ ] **Step 6: Commit** `Terrain blocks for the USA and Alaska`.

### Task 5: The ground

**Files:** Create `src/ground.ts`, `demo/usa.html`. Modify `src/index.ts` (no export yet), `scripts/demo.mjs` (serve `charts/`).

**Interfaces:**
- Consumes: `Projection`, `USA`, `ALASKA` (1); `choose`, `Tile`, `Slot` (2); `index.json`, `fade.bin` (3); `Terrain` (4).
- Produces: `streamGround(o: { renderer: THREE.WebGLRenderer; world: THREE.Group; projection: Projection; charts: string; map: "usa" | "alaska"; terrain: Terrain; fade: Uint8Array; changed: () => void }): Ground`, with `type Ground = { update(camera: THREE.PerspectiveCamera, moving: [x: number, z: number]): boolean; strength(lat: number, lon: number): number; levels(): Map<string, number>; dispose(): void }`. `update` runs once a frame; true while anything is loading or fading. `levels` is for the check in Task 6.

- [ ] **Step 1: Meshes.** Each tile a grid of 48 cells a side under zoom 6, 24 under zoom 8, 20 above, corners through `toMap` and `terrain.at`, with a skirt `0.012 * 360 / 2 ** z * 60` NM deep. Positions relative to the tile's center.
- [ ] **Step 2: Material.** Unlit. Color is the chart where `markings` is up, else white on land and `rgb(214, 231, 247)` on water. After the color space step, mix toward the page color by `strength`, and leave alpha to the fade-in alone. Sunk quarters drop by the skirt's depth, their edges staying put.
- [ ] **Step 3: Loading.** Ten downloads at once, three uploads a frame. Zoom 11 from four FAA zoom 12 tiles. 404 means blank paper; anything else retries after 2 s. Stop a download unused for 20 frames; past 110 tiles held, drop those unseen for 60, oldest first. Every fifth frame of a drag or glide, also load where the view will be 28 frames on.
- [ ] **Step 4: Test page.** `demo/usa.html?map=usa|alaska`, with `src/gesture.ts` touch, the farthest view being the whole map, camera near and far following the distance, and the caption "Not for navigation".
- [ ] **Step 5: Look** at both maps, desktop and phone size: whole map, Fallon (39.62, -118.85, 78 NM), Childress (34.6, -100.5, 95 NM), Tampa, Maine, the 49th parallel. Compare with the reference page. Expected: same charts, fade and colors, and no error in the console.
- [ ] **Step 6: Commit** `Ground for the USA and Alaska maps`.

### Task 6: Checks, then Chris's phone

**Files:** Create `scripts/check-ground.mjs`. Modify `README.md` (one line).

**Interfaces:** Consumes `demo/usa.html`, `Ground.levels`.

- [ ] **Step 1: Write the check** from `flashmove.mjs` in the reference: step the camera through the same 240 positions twice, once loading at 1.5 MB/s and 120 ms, once loaded, and compare 26x56 brightness blocks. Routes: down the California coast, in to and out from Nevada, along Alaska's coast. Under a minute a route.
- [ ] **Step 2: Prove it catches the bug.** Make the fade see-through for one run. Expected: FAIL on the coast (the test page measured 22% of screen-time). Put it back.
- [ ] **Step 3: Run.** Expected: brightness off by more than 18 for under 0.2% of screen-time on every route, and no ground on screen without a tile.
- [ ] **Step 4: Blocked requests.** Block all chart requests mid-drag for 5 s. Expected: nothing drawn disappears, and tiles load within 3 s of unblocking.
- [ ] **Step 5: Speed.** Phone size, processor slowed 4 times, on a quiet PC. Expected: 95th percentile frame under 17 ms.
- [ ] **Step 6:** `npm test && npm run typecheck && npm run build`, commit `dist/`, open PR 2 with every number above in it.
- [ ] **Step 7: Chris tries both maps on his phone.** Merge only on his yes.
