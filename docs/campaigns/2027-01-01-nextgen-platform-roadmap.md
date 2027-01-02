# SkyCake Next-Generation Platform Roadmap, Route Planner Plan, and Ecosystem Architecture

**Date:** 2027-01-01  
**Baseline:** `skycake` `main` @ `db287e8a` (v1.3.0, FAA edition/cycle `2026-12-24`)  
**Scope:** Route Planner implementation plan and owner decision ledger, cross-repository compatibility contracts (`openflightnav`, `sightline`, `webglass`, `skycake-site`), authorized FAA SWIM non-operational research replay architecture, and prioritized P0-P3 roadmap.  
**Notice:** Public-domain FAA and USGS data only (`17 U.S.C. 105`). Not for navigation. Nothing in this document authorizes paid cloud infrastructure or replaces owner-approved UI designs.

---

## 1. Route Planner Implementation Plan & Owner Decision Ledger

This plan strictly follows Chris DeFoe's draft specification (`docs/superpowers/specs/2026-12-22-route-planner-design.md`), national map parity design (`docs/superpowers/specs/2026-12-22-us-map-design.md`), UI audit constraints (`UI_AUDIT.md`), and repository rules (`CLAUDE.md`).

### 1.1 Approved Owner Decisions (Locked Baseline)

The following requirements are already approved by Chris and must be preserved unchanged:

1. **Integration approach (Approach A):** Lives inside free roam (`src/freeroam.ts` / `src/viewer.ts`) rather than a separate page, reusing search, airspace, procedures, the 3D airplane, and `?area=` links. On phones, one drawer shows one tab at a time (`edit`, `navlog`, `profile`).
2. **Layout inspiration boundary:** ForeFlight-like structural arrangement only (points chip strip, tabs, persistent totals next to `walk through`). Zero ForeFlight art, icons, colors, code, or text.
3. **Copy and theming:** All on-screen strings route through `labels` and remain drafts until Chris rewrites them. Keep the default blue accent (`#3d7bc2`) with `var(--red, #3d7bc2)` fallback for `instrumentready.com`. No Garmin or G1000 names anywhere.
4. **Safety notice:** "Not for navigation" stays visible on screen while the route drawer is open. Terrain clearance warnings explicitly state they are not an obstacle check.
5. **Non-goals (excluded from this project):** Scoring, user accounts, saved route lists, flight plan filing, live weather, live NOTAMs, aircraft profiles, weight and balance, cross-map routes (USA to Alaska), and approach guidance / FAF markings (reserved for the next design).
6. **Hosting constraint:** Zero-cost Cloudflare free tier only (`< 25 MiB` per file, CI fail at `24 MiB`, `< 20,000` files per Pages site). No R2 or billed services without Chris's explicit approval.
7. **Phone/UI audit invariants (`UI_AUDIT.md`):** Preserve 44 px minimum touch rows, one reachable Close control at the leading edge of the phone header for touch and mouse alike, Split as the initial phone plate view, and both the header search shortcut and Procedure tab.

### 1.2 Open `"call"` Decisions Requiring Chris's Approval

Every item below is marked `"call"` in the existing specs or surfaced as an owner-facing product question during the Track A/B audits. None of these are decided unilaterally by engineering; UI implementation (Steps 2-4) should confirm them with Chris before shipping:

| ID | Topic | Proposal in Spec | Alternative(s) | Objective Engineering Tradeoffs |
|---|---|---|---|---|
| **D-1** | Mobile `diagram` tab placement (`route-planner-design.md`, `call`) | Put `route` in the phone tab bar in place of `diagram`, moving `diagram` into the `view` sheet. | Keep `diagram` in the tab bar and put `route` in `view`, or add a 5th tab. | `UI_AUDIT.md` explicitly cautions against adding tabs on 390 px phones (44 px tap target density and narrow header budget). Moving `diagram` keeps the tab count constant and makes `route` one tap away, at the cost of one extra tap for airport diagrams on phones. |
| **D-2** | Map tap behavior while drawer is open (`route-planner-design.md`, `call`) | Tapping the map adds a route point and does not pick airspace while the drawer is open. | Require a dedicated "Add point" toggle or long-press so airspace tapping stays active. | Direct tap-to-add matches ForeFlight workflow and minimizes touch steps on phones, but requires a clear visual state and fast drawer collapse so pilots can still inspect airspace volumes without frustration. |
| **D-3** | Non-IAP airport scope (`route-planner-design.md`, `call`) | Include **public-use** non-IAP airports only from FAA `US_Airport`, stored separately from `airports`. | Include all ~19,600 FAA landing facilities (private strips, heliports, seaplane bases). | Public-use only adds ~2,200 CONUS + ~350 Alaska fields (~260 KB raw / ~75 KB gz) vs ~16,500 extra private/heliport records (~1.0 MB raw) that clutter VFR route search. Keeping them in a separate optional field guarantees zero impact on procedure pickers and quizzes. |
| **D-4** | Climb/descent gradient controls (`route-planner-design.md`) | Draw climb and descent at a fixed gradient (stated on screen as an estimate); compute time/fuel from cruise figures. | Add optional climb/descent fpm inputs inside `edit`. | Fixed default gradients (400 ft/NM climb, 300 ft/NM descent) keep `edit` uncluttered on 390 px phones while accurately clearing terminal shelves (e.g. `KCHD -> KCGZ -> KTUS` climbing under Phoenix Class B). `src/route.ts` already supports optional `climbFpm` / `descentFpm` overrides if Chris wants them exposed later. |
| **D-5** | Far-zoom airspace display during route editing (`us-map-design.md`, `call` vs 2026-12-25 parity note) | Show all airspace kinds via `farLayer` at national scale (2026-12-25 parity) vs Class B/C outlines only past 150 NM (`call`). | Filter far-view airspace to crossed/nearby volumes while the route drawer is open. | Showing all 3,467 drawn USA areas in `farLayer` currently costs 85.9 ms build and 159.7k triangles; highlighting crossed areas improves legibility on long cross-country routes while preserving full parity when the drawer is closed. |
| **D-6** | Unconstrained SID vertical profile (`Track A M-4`) | 148 national CIFP SIDs publish zero altitude constraints (e.g. `KSEA SUMMA2`: 255.5 NM flat at 429 ft MSL). | Keep raw field elevation vs draw an explicitly labeled `conditional`/`approx` nominal climb when joined to a route (Step 6). | Rendering raw field elevation causes terrain tunneling through mountains; a nominal climb line clearly marked as an approximation avoids misleading 3D profiles without fabricating charted fix altitudes. |

### 1.3 Phased Implementation Plan (Steps 1-7) & Data-Budget Analysis

| Step | Scope & Modules | Status / Dependencies | Cloudflare Pages File & Size Budget Impact |
|---|---|---|---|
| **Step 1** | **Pure headless core (`src/route.ts`, `src/route.test.ts`):** Zero DOM. Point resolution (`airport`, `waypoint`, 3-letter US ICAO), typed airway expansion, WGS84 geodesic legs, exact wind triangle (with no-solution guard), 14 CFR 91.159/91.179 + MEA checks, `classAt()` + SUA crossing sampler, terrain clearance profile (`notObstacleCheck: true`), and untrusted `?route=...` base64url codec. Headings labeled `true` until Step 5. | **Implemented on branch `t3/it_c819a3f9-route-planner-core-roadmap`** (isolated, zero edits to `viewer.ts`/`ui.ts`/`index.ts`). | `+0` static data files; `+~5 KB` gz JS once wired into `viewer`. |
| **Step 2** | **Map route line + drawer (`src/routeui.ts`, `src/viewer.ts`, `src/freeroam.ts`):** Route line over 3D terrain/charts, point chips (keyboard arrow reorder, Delete remove, drag insert/move), `edit` and `navlog` tabs, persistent totals bar. | Blocked on **D-1, D-2** and Chris's visual direction; benefits from Track B spatial index (`W4`). | `+0` data files; `+~6-8 KB` gz JS/CSS. |
| **Step 3** | **Vertical SVG `profile` tab (`src/routeui.ts`):** Consumes `sampleRouteProfile().tuples` (`[distNm, groundFt, maxGroundFt, plannedFt, meaFt]`) and `sampleRouteCrossings()` slabs; draws terrain, conservative max-terrain envelope, airspace walls, airway MEAs, climb/descent estimate, and `< 1,000 ft AGL` warning with "not an obstacle check" notice. | Depends on Step 2 and **D-4**. | `+0` data files; `+~4 KB` gz JS. |
| **Step 4** | **`walk through` playback & URL link sync (`src/viewer.ts`, `src/routeui.ts`, `src/freeroam.ts`):** Extend `viewer.ts` so the 3D airplane flies plain geodesic route legs (today it flies procedures only); leg-by-leg camera framing, back/next/close card, reduced-motion accessibility placement, and live `?area=...&route=...` read/write. | Depends on Steps 2-3. | `+0` data files. |
| **Step 5** | **Data expansion (`scripts/build-area.ts`):** Add optional `vfrAirports` (FAA `US_Airport` public-use non-IAP fields, gated on **D-3**), standalone CIFP VORs/NDBs not on airways, and per-airport CIFP magnetic variation (`variation: number`, switching leg headings from `true` to `magnetic`). | Depends on **D-3**; triggers area data rebuild (`npm run data`). | **Measured budget:** ~2,550 public-use non-IAP airports (~260 KB raw / ~75 KB gz) + ~1,100 standalone VORs/NDBs (~95 KB raw / ~30 KB gz) + variation on ~5,600 airports (~45 KB raw / ~12 KB gz) = **~400 KB raw (~117 KB gz), `+0` to `+2` files**. More than offset by Track B `W6` removing `4.19 MB` raw (`1.36 MB` gz) of undrawn `E700`/`EFLOOR` from `maps/usa/area.json`. |
| **Step 6** | **Typed routes & procedure joins (`src/routeui.ts`, `src/route.ts`):** Connect `parseTypedRoute()` (already verified on `PDZ V186 VNY` and `TUS V105 PXR`) to the route input box, highlighting `unresolved` tokens without guessing; allow joining departure (SID), arrival (STAR), and approach (IAP) procedures onto route ends with published altitudes/speeds intact. | Depends on Steps 2 & 5; **D-6** for unconstrained SIDs. | `+0` data files (reuses existing `procedures/<id>.json`). |
| **Step 7** | **FAA 28-day Preferred Routes (`scripts/build-area.ts`, `src/route.ts`, `src/routeui.ts`):** Parse FAA PFR CSV (`13,197` total routes in the 2026-11-26 cycle), filter to low-altitude + TEC routes (excluding high-altitude jet routes per spec), resolve radial/distance points (e.g. `EMI321`), and report exact whole-route load coverage in CI tests. | Depends on Step 6. | **Critical Cloudflare constraint:** `www/` currently uses `12,152 / 20,000` files (`60.8%`). Do **not** store one PFR file per departure airport (+300-600 files). Store low-altitude + TEC PFR routes in a single lazy-loaded `pfr.json` (`+1` file, ~`500 KB` raw / ~`120 KB` gz) or 16-36 prefix buckets (`+16-36` files, ~`5-15 KB` gz each), well under both the 25 MiB file limit and 20,000-file site quota. |

---

## 2. SightLine, OpenFlightNav, WebGlass & `skycake-site` Integration Contracts

All cross-repository interfaces treat `openflightnav` as the upstream public-domain aeronautical data compiler (Apache-2.0) and keep `skycake`, `sightline`, `webglass`, and `skycake-site` cleanly decoupled via explicit versioned contracts.

### 2.1 Contract Matrix

| Producer -> Consumer | Contract / Interface ID | Schema / Version | Transport / Format | Operational Boundary |
|---|---|---|---|---|
| **OpenFlightNav -> SkyCake** | `openflightnav.procedure_geometry.v2` | `SCHEMA_VERSION = "2.0.0"` (`SUPPORTED_SCHEMA_MAJORS = (1, 2)`) | RFC 7946 GeoJSON `FeatureCollection` (`export_skycake_procedures`) -> `src/ofn-procedures.ts` | Public-domain FAA/IGRF data; not for navigation; strict separation of `RESOLVED`/`RESOLVED_NOMINAL` vs opt-in `CONDITIONAL` approximations. |
| **OpenFlightNav -> SightLine** | `nav_schema_v1`, `openflightnav.sightline.context_graph.v1`, `ofn_tile_cache.v3` | SQLite Schema v1/v2 via `NavDatabase` + `SightLineAdapter` | In-process Python API + gzipped local spatial tile cache | Strictly **`OFFLINE_RESEARCH_ONLY`** (`operational_use_prohibited: true`); zero `gt_offline_*` leakage; causal `t <= t0` extraction only. |
| **OpenFlightNav -> WebGlass** | `openflightnav.webglass_procedures.v1` | `2.0.0` | JSON (`export_webglass_procedures`) grouped into `runways`, `common`, `transitions`, `missed` | Preserves non-fix conditional legs (`CA`/`VA`/`VI`/`VM`/`VD` with `fix_ident: null`) and exact `MAP` vs `MISSED` separation (`123` `KPHX`+`KDEN` procs bridged, `80/80` WebGlass tests passing). |
| **SkyCake -> `skycake-site`** | `npm run app` -> `www/` (`manifest.json`, `area.json`, `sw.js`) | `skycake` `1.3.0` (`main` clone) | Cloudflare Pages static deploy (`dist/viewer/`) + root `site/_headers` | `< 25 MiB` per file, `< 20,000` files per Pages project, strict CSP allowlisting only FAA ArcGIS tiles and Chris's free `*.pages.dev` chart/plate hosts. |

### 2.2 OpenFlightNav v2 Contract Validation & 5 Gaps Fixed in `it_4793d744`

OpenFlightNav Schema v2 (`2.0.0`) is strictly additive over v1 (`1.0.0`), preserving all 16 v1 tables and 6 R-Trees while adding `localizers`, `procedure_leg_geometries`, `rtree_procedure_geoms`, split VOR/DME antenna fields, and 36 ARINC 424-18 columns. Crucially, Schema v2 fixed the v0.1.0 `is_missed_approach` erratum (ARINC 424-18 section 5.17 col 43 `wp_desc[3] == 'M'` MAPt vs col 42 `wp_desc[2] == 'M'` missed-approach start), correcting `10,165` procedures and `22,569` dropped missed-approach legs in AIRAC 2613 (`10,374` / `22,977` in 2601; `27` / `77` in SightLine's 6-airport subset).

Live validation of `src/ofn-procedures.ts` (`importOpenFlightNavProcedures`) against **20 frozen AIRAC 2613 airport exports** generated from `openflightnav_2613.sqlite` uncovered **5 contract gaps**, all remediated and regression-tested in parallel work item `it_4793d744`:

1. **Start-anchored terminator fix displacement (Critical):** For ARINC 424 start-anchored path terminators (`FC`, `FD`, `FA`, `FM`, `PI`, `HA`, `HF`, `HM`), `fix_ident` names the leg's **starting** anchor (`parts[0][0]`), not the terminating endpoint (`endPt`). Before `it_4793d744`, `13/13` `FC` legs placed VORs/fixes up to `222,994 ft` (`36.7 NM` at `PANC ENA`) and `106,333 ft` (`KJFK DPK`) away from the real fix. Anchoring start-anchored terminators at `parts[0][0]` and fix-terminating legs (`TF`, `CF`, `DF`, `RF`, `AF`) at `endPt` eliminates all displacements (`<= 5 ft` across all 20 frozen airports).
2. **Alaska extended-negative `bounds` clipping:** OpenFlightNav emits standard RFC 7946 longitudes in `[-180, +180]`, whereas `maps/alaska` uses western-extended longitudes (`bounds.w = -190`, Shemya `-185.886 deg`). `importOpenFlightNavProcedures` now unwraps `lon > bounds.e` by `-360` prior to `inside()` and `clipPath()` and keeps `MultiLineString` splits continuous across `+/-180 deg`.
3. **Conditional-only procedure retention:** Procedures such as `KBFL OILDA1` and `PANC POTTR3` whose legs are entirely `CONDITIONAL` (producing `paths: []` when `includeApproximations: false`) were previously dropped; preserving procedures with `conditionalLegs.length > 0` keeps full metadata parity with OpenFlightNav's non-fabrication guarantee.
4. **Metadata and property typing parity:** Added `approximation_assumptions?: Record<string, unknown>` on `OpenFlightNavFeatureProperties` and `effective_start_utc?: string` / `effective_end_utc?: string` on `OpenFlightNavProcedureCollection["metadata"]` to match OpenFlightNav `export.py` v2.0.0 exactly.
5. **Frozen-export regression suite:** Added automated unit tests covering `FC`/`FD` anchoring, Alaska antimeridian unwrapping, `MultiLineString` splits, conditional-only procedures, and `approximation_assumptions`, backed by cross-checking all 20 frozen AIRAC 2613 exports.

### 2.3 Confirmed OpenFlightNav Inter-Campaign Coordination (`OFN NG` Waves 1 & 2)

Live interface coordination with the concurrent OpenFlightNav Next-Generation (`OFN NG`) campaign locks in two strictly backward-compatible release waves that preserve SkyCake's importer without breaking changes:

- **Wave 1 (`v0.2.2`, Schema `2.0.0`, no schema break):**
  - `OFN-01`: Fixes `PI` (Procedure Turn) 90-degree geometry handling.
  - `OFN-02`: Fixes `PMDY` (Midway Atoll) antimeridian `MultiLineString` splitting while keeping RFC 7946 longitudes strictly in `[-180, 180]`. SkyCake's `importOpenFlightNavProcedures` owns the local western-extended projection shift (`lon > bounds.e` -> `lon - 360` when `bounds.w < -180`), keeping RFC 7946 compliance upstream and continuous Alaska geometry downstream.
  - `OFN-12`: Upgrades circular Special Use Airspace exports to exact WGS84 ellipsoidal circles, matching SkyCake's `geodesicDirect` / `circle()` precision.
- **Wave 2 (`v0.3.0`, Schema `2.1.0`, strictly additive over `2.0.0`):**
  - Preserves `metadata.contract: "openflightnav.procedure_geometry.v2"` with additive `contract_minor: 1` and `schema_version: "2.1.0"`.
  - Adds `metadata.airport_mag_var_deg`, `metadata.effective_start_utc`, and `metadata.effective_end_utc`, enabling accurate magnetic course resolution on **88.6% (`6,246 / 7,053`)** of `TF`-to-`MAP` instrument approaches (`DOWNSTREAM-03`) and directly supporting Route Planner Step 5 magnetic headings.
  - Tightens `RESOLVED_NOMINAL` classification semantics (`OFN-05`, `OFN-08`) while preserving epistemic non-fabrication (`CONDITIONAL` legs remain `geometry_geojson = NULL`).
  - Keeps `fix_role` strictly backward-compatible (`"IAF" | "IF" | "FAF" | "MAP"`) while exposing the full ARINC 424 waypoint description role via an additive `arinc_wp_desc_role` field (`OFN-15`).

### 2.4 SightLine Cache & Compatibility Contract

- **Verified compatibility:** `12/12` tests in SightLine's `experiments/phase5/04-openflightnav-context/test_ofn_adapter.py` pass unchanged against Schema v2 SQLite databases under both SightLine's `v0.1.0` wheel and the upgraded `v2` SDK.
- **Schema-version-aware tile cache (`ofn_tile_cache.v3`):** SightLine bumped `CACHE_SCHEMA_VERSION` from `ofn_tile_cache.v2` to `ofn_tile_cache.v3` in `ofn_context_adapter.py` so stale v0.1.0 `is_missed_approach` flags cached under `B:\sightline-work\phase5\cache\ofn\` cannot silently coexist with live Schema v2 queries. Any future schema minor/major bump must likewise include `db.schema_version` in the cache key.
- **No cross-repo coupling:** SightLine continues to call only OpenFlightNav's published APIs (`NavDatabase`, `SightLineAdapter`, `build_context_graph`, `get_procedure_geometries`, `nearby_procedure_geometries`, `get_localizers`), and never imports SkyCake runtime modules or `gt_offline_*` labels.

### 2.5 `skycake-site` Deployment & CSP Contract

- **Build pipeline (`skycake-site/build.mjs`):** Shallow-clones `Tehcnological/skycake` (`main`), injects OpenGraph/Twitter share tags from `site/index.html` into `app/index.html`, runs `npm ci` and `npm run app`, copies `www/` to `dist/viewer`, validates every file `< 25 MiB`, and reads `dist/viewer/data/manifest.json` plus each region's `area.json` to generate the homepage edition notice and `/environments/` directory.
- **Security headers (`skycake-site/site/_headers`):** Because Cloudflare Pages reads only the root `_headers` file, `/viewer/*` headers are maintained in `skycake-site/site/_headers` with `Cache-Control: no-cache` on `/viewer/sw.js`, `/viewer/main.js`, and `/viewer/index.html`, and strict CSP:
  - `img-src 'self' data: blob: https://skycake-plates.pages.dev`
  - `connect-src 'self' data: blob: https://skycake-charts.pages.dev https://skycake-alaska.pages.dev https://skycake-tac.pages.dev https://skycake-ifr.pages.dev https://tiles.arcgis.com`
  - `worker-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`
- **Contract safeguard:** Any new `skycake` data sidecar (`class-e.json`, `pfr.json`, 4-degree cells) must keep `manifest.json` and `area.json` keys backward-compatible with `skycake-site/build.mjs`, and `skycake-site` should optionally support pinning an explicit engine release tag (`SKYCAKE_REF`) so preview builds can be tested before advancing production.

---

## 3. Authorized FAA SWIM Research Integration Architecture (Non-Operational)

### 3.1 Public SCDS Governance & Relevant Feeds

The FAA SWIM Cloud Distribution Service (SCDS) provides public-interest and research access to selected National Airspace System (NAS) operational message streams via the **FAA SWIFT Portal** under an individual or organizational **Service Access Agreement (SAA)** (subject to annual renewal and FAA terms of use). Authorized SCDS subscribers receive Solace JMS topic streams including:

| SCDS Service | Primary Content | Potential Offline Research Value in SkyCake |
|---|---|---|
| **SFDPS** (SWIM Flight Data Publication Service) | Enroute flight plans, route amendments, track positions (FIXM / NAS extensions), sector/airspace handoffs | Post-hoc 4D trajectory visualization against 3D Class A/B/C/D/E airspace, airways, and SIDs/STARs. |
| **STDDS** (SWIM Terminal Data Distribution System) | Terminal surveillance (SMES), tower departure events (TDES), airport surface/approach tracks | Terminal airspace boundary analysis and approach procedure conformance visualization alongside SightLine trajectories. |
| **TFMData** (Traffic Flow Management Data) | Traffic management initiatives, reroutes, flow evaluation areas, airport arrival/departure demand | Research study of preferred-route utilization and weather/flow reroutes over national maps. |
| **AIM FNS** (Federal NOTAM System / Digital NOTAMs) | AIXM 5.1 digital NOTAMs, SUA activation schedules, TFR polygons | Historical replay of SUA activation windows and TFR volumes in 3D space-time. |

### 3.2 Hard Legal, Privacy, Zero-Cost, and Safety Boundaries

Any future SWIM research integration in SkyCake MUST obey four non-negotiable boundaries:

1. **Zero restricted or SAA-governed data in the repository:** Never commit SWIFT/SCDS credentials, Solace JMS connection URLs, raw SCDS XML/FIXM/AIXM captures, or identifiable live callsign/N-number traffic traces to `skycake` or `skycake-site`.
2. **Non-operational boundary ("Not for navigation"):** SkyCake is an educational and research visualization tool. Replay views never claim FAA certification, RTCA DO-200B LOA assurance, live ATC surveillance, or operational NOTAM/TFR briefing authority. Every replay screen keeps `"Not for navigation"` and a prominent `"RESEARCH REPLAY"` watermark on screen.
3. **Zero-cost static hosting & no public live redistribution:** Public `skycake.app` remains 100% static Cloudflare Pages with zero paid message brokers, zero egress/R2 billing, and zero live public rebroadcasting of SCDS feeds (which would violate SCDS/SAA redistribution limits and require server infrastructure).
4. **CSP and privacy isolation:** `skycake-site`'s CSP (`connect-src`) never adds live SWIM/Solace endpoints. Replay files are loaded strictly client-side from the researcher's local machine (browser `File` API / drag-and-drop / `URL.createObjectURL`), sending zero bytes over the network.

### 3.3 Decoupled Local/Offline Replay Adapter (`skycake.swim_research_replay.v1`)

Rather than coupling SkyCake to live JMS brokers, authorized researchers run a separate local preprocessing script (outside `skycake`'s static build, under their own SAA) that filters, time-bounds, and anonymizes locally captured SCDS messages into a self-contained JSON replay bundle:

```json
{
  "metadata": {
    "contract": "skycake.swim_research_replay.v1",
    "operational_use_prohibited": true,
    "disclaimer": "Offline research replay from locally captured FAA SCDS data. Not for navigation or live briefing.",
    "source_feeds": ["SFDPS", "AIM_FNS"],
    "airac_cycle": "2026-12-24",
    "time_window_utc": ["2026-12-28T16:00:00Z", "2026-12-28T17:00:00Z"],
    "anonymized": true
  },
  "tracks": [
    {
      "track_id": "anon-001",
      "aircraft_category": "single-piston",
      "rules": "IFR",
      "samples": [
        { "t_utc": "2026-12-28T16:02:10Z", "lat": 33.2691, "lon": -111.81112, "alt_ft": 3200, "gs_kt": 112, "heading_deg": 172, "source_feed": "STDDS" }
      ]
    }
  ],
  "notam_overlays": [
    {
      "notam_id": "replay-sua-01",
      "kind": "MOA",
      "name": "GLADDEN 1 MOA (REPLAY)",
      "effective_utc": "2026-12-28T16:00:00Z",
      "expires_utc": "2026-12-28T18:00:00Z",
      "floor_ft": 7000,
      "floor_ref": "MSL",
      "ceiling_ft": 17999,
      "ceiling_ref": "MSL",
      "rings": [[[34.1, -112.9], [34.1, -112.7], [34.0, -112.7], [34.0, -112.9]]]
    }
  ]
}
```

**Architectural separation:**
- **Public static build (`www/`):** Ships zero replay data and makes zero network requests to FAA SWIM.
- **Optional local replay loader (`src/swim-replay.ts`, future P3):** Strict schema validator (same untrusted-input discipline as `decodeRouteParam`, rejecting invalid coordinates, oversized files, or `operational_use_prohibited !== true`), projecting tracks via SkyCake's existing `toMap()` / Lambert Conformal Conic pipeline and rendering `notam_overlays` with distinct research-replay hatching so they cannot be mistaken for static charted airspace.
- **SightLine synergy:** Allows SightLine researchers to drop a locally exported `skycake.swim_research_replay.v1` file alongside frozen `openflightnav.procedure_geometry.v2` exports directly into a local SkyCake viewer to inspect 3D airspace/procedure encounters visually.

---

## 4. Prioritized Next-Generation SkyCake Roadmap (P0 / P1 / P2 / P3)

Synthesizes all verified Track A (Geospatial Integrity), Track B (Performance & Scalability), National Parity, Route Planner (Steps 2-7), and Ecosystem/SWIM items into an execution sequence with explicit effort, Cloudflare budget impact, and owner decision gates.

### P0: Immediate Campaign Integration & Verification Hardening (In Progress / Ready for Merge)

| Item | Track | Description & Evidence | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P0-1** | Geospatial (`it_4793d744`) | Land verified fixes: `C-1` antimeridian geodesic/procedure continuity, `H-1` `drapeRing()` Missoula/Grand Marais stray-triangle fix, `H-2` wire on-disk `max-far.bin`/`terrain-max/` on national maps (fixes up to `4,229 ft` ridge poke-through), `H-3` `farLayer()` holes + SFC/AGL floors, `H-4` Alaska offshore `CLASS_E7`, `H-5` `openTerrain().near()` antimeridian wrap, `M-5` obstacle base anchor, `L-1` national verification gate (`verify_ci.ts` + GDAL/ArcPy/MATLAB), and 5 OpenFlightNav v2 importer contract fixes. | Medium (active branch) | `+0` files, `< 1 KB` JSON (`maxDem` metadata) | Review & merge PR |
| **P0-2** | Route Planner (`it_c819a3f9`) | Land isolated Step 1 headless core (`src/route.ts` + `src/route.test.ts`), covering wind triangle, Phoenix `KCHD-KCGZ-KTUS` (`84.3 NM`, Chandler D + Tucson C, no Phoenix B), 14 CFR 91.159/91.179, untrusted link codec, airway expansion (`PDZ V186 VNY`, `TUS V105 PXR`), and Denver terrain/SUA checks. | Small (this branch) | `+0` data files | Review & merge PR |
| **P0-3** | Performance (`it_ed5b9ccf`, Track B `W1-W4`, `W7`) | Stack on `it_4793d744`: fix per-frame forced layout in `placeBadges()`/`place()` (`-8.8%` active JS CPU), add `customProgramCacheKey` + trim quadtree churn in `ground.ts`/`tiles.ts` (`-31%` shader lookup + quadtree overhead), fix 22,648-obstacle toggle spike (`57.1 ms -> <0.2 ms`), pan GPU upload thrash (`96-676 KB/f -> 0`), and `126.1 ms` 4x-CPU hover freeze (`>100x` win), add 1-degree spatial grid to `airspace.ts`/`airclass.ts` (`classAt` `19.2x`, `nearBoundary` `119x`), add `View.dispose()`, adaptive `3x -> 2x` DPR fallback, and guard `quizui.ts` against 2,889-request USA storms. | Medium | `+0` files, `0 B` data growth | Review & merge PR with before/after benchmarks |

### P1: Next Release - Payload Reduction, Smooth 60 FPS Phone Panning & Route Planner MVP (Steps 2-4)

| Item | Track | Description & Evidence | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P1-1** | Performance (Track B `W5`, `W6`, `W8`, `W9`) | Precompute `labelAt` at build time (eliminates `153.3 ms` desktop / `~600 ms` 4x-phone NYC `deepest()` stalls); split undrawn `E700`/`EFLOOR` (`4.19 MB` raw / `49.5%` gz of `maps/usa/area.json`) into lazy `class-e.json`; gzip/SCD1-compress `fade.bin` (`750 KB -> 24.7 KB` USA, `1,012 KB -> 52.9 KB` AK); lazy-build USA airways on IFR toggle (`-66.9 ms` desktop VFR startup); dynamic-import `plane.ts` (`-47 KB` raw from `viewer.js`); row-scanline `drapeRing()` (`5-10x`); fix `sw.js` `2,000 ms` offline timeout and resumable region saves. | Medium | **`+2` files** (`class-e.json` USA+AK), **`-2.1 MB` USA / `-1.1 MB` AK initial download** | Verify `skycake-site` & `maps.test.ts` parity |
| **P1-2** | Performance (Draw-Call Batching) | Merge per-kind static/standing airspace geometry (`pre`, `roof`, `wall`, `rims`, `ribs`) using per-area attributes/uniforms to cut draw calls from `258-428` down to `< 40`, targeting `< 16.7 ms` p95 frame time on 4x-throttled phones. | Large | `+0` files | Visual regression diff across all 17 regions + USA/AK |
| **P1-3** | Route Planner (Steps 2-4) | Build `src/routeui.ts` (points strip, `edit`, `navlog`, SVG `profile`), plain-line 3D route & airplane playback in `viewer.ts`, accessibility reduced-motion walkthrough, and live `?route=...` link sync. | Large | `+0` data files, `+~12 KB` gz JS | **Requires Chris's approval on D-1, D-2, D-4, copy/labels, and visual direction** |
| **P1-4** | Cloudflare Quota Reclaim | Pack `maps/usa/charts/*.json` (`2,886` tiny 703-byte files = `14.4%` of CF 20k limit) into ~36 prefix-bucketed JSON files. | Small | **`-2,850` files** (`www/` drops from `60.8%` to `46.5%` of 20k limit) | Coordinate with `scripts/build-area.ts` & `plate.ts` |

### P2: National Scale, Feature Parity & Full Route Planner Data (Steps 5-7)

| Item | Track | Description & Evidence | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P2-1** | Route Planner (Step 5 Data) | Add optional public-use non-IAP airports (`US_Airport`), standalone CIFP VORs/NDBs, and per-airport CIFP magnetic variation (`true -> magnetic` headings in `src/route.ts`). | Medium | `+0..2` files, `+~400 KB` raw (`~117 KB` gz) | **Requires Chris's approval on D-3** (public-use vs all airports) |
| **P2-2** | Route Planner (Steps 6-7) | Wire typed airway expansion (`parseTypedRoute`), procedure joins (SID/STAR/IAP onto route ends), and FAA 28-day low-altitude/TEC Preferred Routes (`pfr.json` with radial/distance fix resolution and load-coverage metric). | Medium-Large | `+1..36` files, `+~120-300 KB` gz | **Requires Chris's approval on D-6** (unconstrained SIDs) |
| **P2-3** | National Scale (Hybrid 4x4 deg Chunking) | Replace monolithic `maps/usa/area.json` load with lightweight national overview (~`450 KB` gz) + on-demand `4 deg x 4 deg` detail cells (`30.3 KB` avg gz, `108.5 KB` max, `1.19x` boundary duplication vs `1.42x` for 2 deg cells). | Large | `+109` files (well inside freed 20k quota after P1-4) | Benchmark cold-start & panning parity |
| **P2-4** | National Parity (Alaska IFR & Nationwide Quizzes/Walkthroughs) | Complete end-to-end verification of Alaska IFR low charts (`ENR_AKL01..04` strip mending & zoom 9->11 upscale) and wire streamed `Terrain`-backed `airclass.ts` (`Track A M-3`) + lazy `class-e.json` loading so quizzes, practice, and walkthroughs have full parity on USA and Alaska (`2026-12-22-us-map-design.md`). | Medium | `+0` files (uses existing `skycake-ifr.pages.dev` & `maps/*`) | Chris phone check on USA/Alaska quizzes |
| **P2-5** | Geospatial Polish (`Track A M-1`, `M-2`) | `M-1`: Align `camera.azimuth` true-north convention with `projection.north(x, z)` (up to `17.5 deg` USA / `27.7 deg` AK meridian convergence) with explicit scene-serialization migration; `M-2`: mask coastal GMTED2010 negative noise (`-43 ft` Martha's Vineyard, `-32 ft` Myrtle Beach) while preserving real below-sea-level basins (Death Valley `-268 ft`, Salton Sea `-227 ft`, Sacramento Delta) on both national and regional builds. | Medium | `+0` files (requires `npm run terrain` + `npm run data` cycle) | Confirm scene JSON compatibility for `M-1` |
| **P2-6** | Performance (Web Workers & Mobile Terrain LOD) | Move SCD1 `decodeDem()` (`4-12 ms`) and streamed tile `shape(t)` (`30-118 ms` during NYC drag) into a shared Web Worker returning transferable `Float32Array` buffers; downsample regional `PlaneGeometry` (`641k-954k` tris) by 2x on DPR>1 mobile GPUs while retaining full DEM for math. | Medium | `+1` worker JS chunk (covered by existing `worker-src 'self'` CSP) | Verify Safari/iOS WebKit worker behavior |

### P3: Mobile Apps, Corridor Offline Packs & Research Ecosystem

| Item | Track | Description & Evidence | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P3-1** | Corridor Offline Packs (USA/Alaska) | Let users save a selected `4 deg x 4 deg` box or planned route corridor into browser Cache Storage: local 4 deg cells (`~120 KB`) + `far.bin`/`fade.bin` (`~700 KB`) + 2 deg terrain (`~315 KB`) + z4-z10 chart tiles (`~8-16 MB`) + local procedures (`~1-3 MB`) = **~12-22 MB per corridor pack**. | Medium-Large | **`+0` Cloudflare files, `$0` cost** (reuses existing static assets) | **Requires Chris's go-ahead** (currently "for now, only the regions get downloads. the usa is live only", 2026-12-25) |
| **P3-2** | Mobile Wrappers (`skycake-viewer-design.md` Phases 3-4) | Capacitor Android build for F-Droid (verify F-Droid `npm ci` policy and zero Play Services) and iOS TestFlight / App Store build on GitHub macOS runners. | Large | `+0` Cloudflare files | **Requires Chris's go-ahead** & Apple Developer / F-Droid sign-off |
| **P3-3** | Ecosystem & Authorized FAA SWIM Local Replay | Ship opt-in local-only `skycake.swim_research_replay.v1` loader for authorized SCDS researchers (zero restricted data in repo, zero live network calls) and keep OpenFlightNav v2 / SightLine / WebGlass contract tests running on every AIRAC cycle. | Medium | `+0` data files, `0` CSP changes | Research scope approval; strict SAA & non-operational guardrails |
| **P3-4** | `skycake-site` Release Pinning | Add optional `SKYCAKE_REF` tag/SHA pinning in `skycake-site/build.mjs` so production `skycake.app` promotes audited release tags rather than tracking unreviewed `main` commits automatically. | Small | `+0` files | Owner approval on `skycake-site` repo |
