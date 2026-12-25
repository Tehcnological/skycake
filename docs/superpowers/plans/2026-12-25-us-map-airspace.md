# USA and Alaska Maps: Airspace, Search, Procedures and the Start Screen

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** USA and Alaska open from SkyCake Viewer's start screen and do what a region does: airspace, airways, fixes, procedures, search, tags, height, rules.

**Architecture:** A map is an `AirspaceFile` with a `projection` and `cells` instead of full `areas`, `airways` and `waypoints`. The viewer builds each area, airway and fix through one add and remove pair; a region adds everything once, a map adds cells near the view and removes far ones. The ground is `streamGround()` for maps and today's mesh for regions, behind one small interface.

**Spec:** `docs/superpowers/specs/2026-12-22-us-map-design.md`, steps 3 to 5.
**Done before this:** projection (#76), ground, chart site and `check-ground` (#77).

## Global Constraints

- TypeScript, MPL-2.0. Public domain FAA and USGS data only. No new dependencies, nothing that bills.
- Regions draw and behave as before: pictures differ no more than two runs of old code do.
- Map files go in `maps/<map>/`, never `data/`. SkyCake Viewer stays under 20,000 files, each under 24 MiB.
- On-screen words are drafts for Chris: no articles, no pronouns, no "raise", VFR and IFR equal.
- "Not for navigation" stays on screen.
- Never deployed to skycake.app until Chris says so.

## Review Focus

- A long fast drag across the country: memory and drawn volumes stay level, and nothing removed is still pickable or tagged.
- An airspace that spans cells (a big MOA, the ADIZ) appears once and does not vanish while part of it is in view.
- An area raised or a procedure shown stays when its cell goes out of view.
- Alaska: a warning area across 180 is one shape, not a band around the world.
- A new data cycle arriving while the page is open: old and new cells never mix.

## Tasks

PR 3 is Tasks 1 and 2. PR 4 is Tasks 3 to 5. PR 5 is Tasks 6 to 8.

### Task 1: Map data

**Files:** Create `scripts/build-map.ts`, `src/cells.ts`, `src/cells.test.ts`. Modify `scripts/build-area.ts` (move the airspace, CIFP and procedure parts both need into `scripts/faa.ts`), `src/airspace.ts`.

**Produces:**
- `Area.ground?: number`: the ground heights above it are measured from; absent means the file's.
- `AirspaceFile.cells?: { size: 2; names: string[]; rev: string }`. With it `areas`, `airways` and `waypoints` are empty and come by cell.
- `maps/<map>/area.json`: bounds, projection, cycle, every airport with its procedure names, `cells`.
- `maps/<map>/cells/<s>_<w>.json`: `{ rev, areas, airways, waypoints }`. An area is written whole into every cell it touches, with one id.
- `maps/<map>/procedures/<id>.json`, as regions have.
- in `src/cells.ts`: `cellsOf(ring, projection)`, `cellsNear(names, x, z, radius, projection)`.

- [ ] Failing tests: an area across two cells is in both under one id; a ring across 180 stays one shape; a cell holding only the middle of a big area still lists it; `cellsNear` finds the cells under a view and nothing across the map.
- [ ] Move the shared build code. `npm run data -- phoenix --no-chart` gives the same bytes as before.
- [ ] Write the build. Heights above ground use `openTerrain` heights under each area.
- [ ] Compare with a region: every area, procedure and fix of Phoenix, Miami and Boston is on the map with the same shape and heights, apart from ground, and clipping at the region's edge.
- [ ] Expected sizes: under 6,000 files and 40 MB for both maps; no cell over 400 KB.

### Task 2: Data cycle

**Files:** Modify `.github/workflows/data.yml`, `scripts/app.mjs`, `README.md`.

- [ ] The 28-day workflow builds `maps/*` with `data/`. Its PR says how many airports and procedures each map has.
- [ ] `scripts/app.mjs` copies `maps/` and lists the maps in the manifest, without files to save.

### Task 3: One ground interface

**Files:** Create `src/surface.ts`. Modify `src/viewer.ts`.

**Produces:** `type Surface = { height(x, z): number; update(camera, moving): boolean; strength(x, z): number; charts: ChartName[]; setChart(name): Promise<void>; edge: Bounds | null; dispose(): void }`. Region: today's mesh, charts, fade and `drape`. Map: `streamGround`.

- [ ] Regions pass the picture check. `demo/usa.html` is replaced by the real viewer on `maps/usa/`.
- [ ] The viewer's farthest distance, pan limits and depth range come from the surface.
- [ ] Azimuths given and shown are from true north through `projection.north`.

### Task 4: Areas, airways and fixes that come and go

**Files:** Modify `src/viewer.ts`. Create `src/layers.ts`, `src/layers.test.ts`.

**Produces:** `add(part: { areas; airways; waypoints; airports })` and `remove(ids)`, which free every mesh, tag, pick entry and edge they made.

- [ ] Failing tests on the bookkeeping: an id held by two cells goes only when both have; a raised area or shown procedure holds its cell.
- [ ] Regions call `add` once. Pictures as before.
- [ ] A check that adds and removes all of the USA's cells ends with the geometry, texture and tag counts it began with.

### Task 5: Cells near the view

**Files:** Modify `src/viewer.ts`, `src/ui.ts`.

- [ ] Load the cells within the view's reach, nearest first, at most four at once and one built a frame; keep the 30 last used.
- [ ] Past 150 NM: Class B and C outlines only, from one small file loaded at opening. They ease in and out.
- [ ] Airspace takes the ground's `strength`.
- [ ] A cell whose `rev` is not the map's makes the page ask to be reloaded.
- [ ] `check-ground` runs on the real viewer, airspace on: same limits, 95th percentile frame under 17 ms at phone size.

### Task 6: Free roam on a map

**Files:** Modify `src/freeroam.ts`, `src/search.ts`, `src/roam.ts`, `src/plate.ts`.

- [ ] Search finds airports by id, name or city as well as procedures; with an airport picked, procedures there come first. Nationwide "25L" alone lists airports in view first.
- [ ] Opening an airport loads its procedures and moves there.
- [ ] Diagram and Plate: an airport in a built region uses that region's. Elsewhere they open the FAA's PDF in a new tab, marked as leaving SkyCake.
- [ ] Charts: sectional, TAC where there is one, IFR low; Alaska has no IFR chart and says so.

### Task 7: Start screen, privacy, security

**Files:** Modify `app/main.ts`, `app/index.html`, `app/privacy.html`, `app/_headers`, `app/sw.js`; the viewer's headers in the private skycake-site repo.

- [ ] USA and Alaska first, then Hawaii, then the 16 regions. No Save on the first two; they say they need a connection.
- [ ] `connect-src` gains `https://tiles.arcgis.com` and `https://skycake-charts.pages.dev`, nothing else.
- [ ] The privacy page says what a streamed map asks of whom. The service worker leaves other sites' requests alone.

### Task 8: Chart upkeep, then Chris's phone

- [ ] A workflow in the private skycake-site repo builds and uploads the charts for each 56-day edition, and checks a sample against what it built. It needs one Cloudflare key that can only deploy Pages, entered by Chris.
- [ ] One independent review of the whole branch.
- [ ] Chris tries both maps on his phone. Then the deploy, on his word.
