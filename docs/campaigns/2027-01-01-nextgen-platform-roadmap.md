# SkyCake Next-Generation Platform Roadmap and Ecosystem Architecture

**Date:** 2027-01-01 (Product Direction Updated 2027-01-02)  
**Baseline:** `skycake` `main` @ `db287e8a` (v1.3.0, FAA edition/cycle `2026-12-24`)  
**Scope:** Owner product direction, Route Planner archive status, cross-repository compatibility contracts (`openflightnav`, `sightline`, `webglass`, `skycake-site`), authorized FAA SWIM non-operational research replay architecture, and prioritized P0-P3 roadmap.  
**Notice:** Public-domain FAA and USGS data only (`17 U.S.C. 105`). Not for navigation. Nothing in this document authorizes paid cloud infrastructure or replaces owner-approved UI designs.

> **Owner Product Direction Update (2027-01-02):**  
> SkyCake is an aviation teaching and visualization tool, not an electronic flight bag (EFB) or operational flight planning application. Following owner review, **Route Planner `1.5.0` has been cancelled and archived** on experimental branch `feat/route-planner-1.5.0` @ `0f303c17` outside production. Release candidate `rc/1.4.0` and future production releases contain zero Route Planner code, dependencies, assets, controls, or functionality. Future SkyCake development prioritizes:
> - Interactive airspace education and accurate, accessible explanations of aviation concepts
> - 3D procedure visualization (SIDs, STARs, approaches, and chart/plate pairing)
> - Airport and airspace exploration across regional and national maps
> - Educational walkthroughs and interactive quizzes
> - Performance, usability, and mobile accessibility

---

## 1. Route Planner Status (Cancelled and Archived)

Route Planner `1.5.0` was prototyped experimentally and subsequently cancelled by the owner so SkyCake remains focused on aviation education and 3D airspace/procedure visualization rather than EFB or flight planning workflows.

- **Archived branch:** `feat/route-planner-1.5.0` @ `0f303c17` is preserved strictly as an archived experimental reference branch outside production.
- **Production isolation:** `rc/1.4.0` contains zero Route Planner source files, compiled outputs, CSS rules, UI controls, data bundles, or runtime dependencies.
- **Historical spec:** The pre-existing draft design note (`docs/superpowers/specs/2026-12-22-route-planner-design.md`) remains in git history as historical context only and is not scheduled for implementation.
- **Closed decisions and scope:** All previously drafted Route Planner UI decisions, preferred-route bundles, and phased flight-planning steps are closed as cancelled. SkyCake continues to exclude flight plan filing, live weather, live NOTAMs, aircraft profiles, weight and balance, and EFB trip planning.

### Core Product Invariants Preserved for Educational Features

1. **Hosting constraint:** Zero-cost Cloudflare free tier only (`< 25 MiB` per file, CI fail at `24 MiB`, `< 20,000` files per Pages site). No R2 or billed services without explicit owner approval.
2. **Copy and theming:** All on-screen strings route through `labels` and remain drafts until Chris rewrites them. Keep the default blue accent (`#3d7bc2`) with `var(--red, #3d7bc2)` fallback for `instrumentready.com`.
3. **Safety notice:** SkyCake is strictly educational ("Not for navigation").
4. **Phone and accessibility invariants (`UI_AUDIT.md`):** Preserve 44 px minimum touch rows, one reachable Close control at the leading edge of the phone header for touch and mouse alike, Split as the initial phone plate view, and both the header search shortcut and Procedure tab.

---

## 2. SightLine, OpenFlightNav, WebGlass & `skycake-site` Integration Contracts

All cross-repository interfaces treat `openflightnav` as the upstream public-domain aeronautical data compiler (Apache-2.0) and keep `skycake`, `sightline`, `webglass`, and `skycake-site` cleanly decoupled via explicit versioned contracts.

### 2.1 Contract Matrix

| Producer -> Consumer | Contract / Interface ID | Schema / Version | Transport / Format | Operational Boundary |
|---|---|---|---|---|
| **OpenFlightNav -> SkyCake** | `openflightnav.procedure_geometry.v2` | `SCHEMA_VERSION = "2.1.0"` (`SUPPORTED_SCHEMA_MAJORS = (1, 2)`) | RFC 7946 GeoJSON `FeatureCollection` (`export_skycake_procedures`) -> `src/ofn-procedures.ts` | Public-domain FAA/IGRF data; not for navigation; strict separation of `RESOLVED`/`RESOLVED_NOMINAL` vs opt-in `CONDITIONAL` approximations. |
| **OpenFlightNav -> SightLine** | `nav_schema_v1`, `openflightnav.sightline.context_graph.v1`, `ofn_tile_cache.v3` | SQLite Schema v1/v2 via `NavDatabase` + `SightLineAdapter` | In-process Python API + gzipped local spatial tile cache | Strictly **`OFFLINE_RESEARCH_ONLY`** (`operational_use_prohibited: true`); zero `gt_offline_*` leakage; causal `t <= t0` extraction only. |
| **OpenFlightNav -> WebGlass** | `openflightnav.webglass_procedures.v1` | `2.0.0` | JSON (`export_webglass_procedures`) grouped into `runways`, `common`, `transitions`, `missed` | Preserves non-fix conditional legs (`CA`/`VA`/`VI`/`VM`/`VD` with `fix_ident: null`) and exact `MAP` vs `MISSED` separation (`123` `KPHX`+`KDEN` procs bridged, `80/80` WebGlass tests passing). |
| **SkyCake -> `skycake-site`** | `npm run app` -> `www/` (`manifest.json`, `area.json`, `sw.js`) | `skycake` `1.4.0` (`main` clone) | Cloudflare Pages static deploy (`dist/viewer/`) + root `site/_headers` | `< 25 MiB` per file, `< 20,000` files per Pages project, strict CSP allowlisting only FAA ArcGIS tiles and free `*.pages.dev` chart/plate hosts. |

### 2.2 OpenFlightNav v2 Contract Validation & Importer Fixes

OpenFlightNav Schema v2 (`2.0.0`) is strictly additive over v1 (`1.0.0`), preserving all 16 v1 tables and 6 R-Trees while adding `localizers`, `procedure_leg_geometries`, `rtree_procedure_geoms`, split VOR/DME antenna fields, and 36 ARINC 424-18 columns. Crucially, Schema v2 fixed the v0.1.0 `is_missed_approach` erratum (ARINC 424-18 section 5.17 col 43 `wp_desc[3] == 'M'` MAPt vs col 42 `wp_desc[2] == 'M'` missed-approach start), correcting `10,165` procedures and `22,569` dropped missed-approach legs in AIRAC 2613 (`10,374` / `22,977` in 2601; `27` / `77` in SightLine's 6-airport subset).

Live validation of `src/ofn-procedures.ts` (`importOpenFlightNavProcedures`) against frozen AIRAC 2613 airport exports generated from `openflightnav_2613.sqlite` uncovered 5 contract gaps, all remediated and regression-tested on `rc/1.4.0`:

1. **Start-anchored terminator fix displacement:** For ARINC 424 start-anchored path terminators (`FC`, `FD`, `FA`, `FM`, `PI`, `HA`, `HF`, `HM`), `fix_ident` names the leg's **starting** anchor (`parts[0][0]`), not the terminating endpoint (`endPt`). Anchoring start-anchored terminators at `parts[0][0]` and fix-terminating legs (`TF`, `CF`, `DF`, `RF`, `AF`) at `endPt` eliminates all fix displacements across the verified airport set.
2. **Alaska extended-negative `bounds` clipping:** OpenFlightNav emits standard RFC 7946 longitudes in `[-180, +180]`, whereas `maps/alaska` uses western-extended longitudes (`bounds.w = -190`, Shemya `-185.886 deg`). `importOpenFlightNavProcedures` unwraps `lon > bounds.e` by `-360` prior to `inside()` and `clipPath()` and keeps `MultiLineString` splits continuous across `+/-180 deg`.
3. **Conditional-only procedure retention:** Procedures such as `KBFL OILDA1` and `PANC POTTR3` whose legs are entirely `CONDITIONAL` (producing `paths: []` when `includeApproximations: false`) are preserved when `conditionalLegs.length > 0`, keeping full metadata parity with OpenFlightNav's non-fabrication guarantee.
4. **Metadata and property typing parity:** Added `approximation_assumptions?: Record<string, unknown>` on `OpenFlightNavFeatureProperties` and `effective_start_utc?: string` / `effective_end_utc?: string` on `OpenFlightNavProcedureCollection["metadata"]` to match OpenFlightNav `export.py` v2 exactly.
5. **Frozen-export regression suite:** Added automated unit tests covering `FC`/`FD` anchoring, Alaska antimeridian unwrapping, `MultiLineString` splits, conditional-only procedures, and `approximation_assumptions`.

### 2.3 Confirmed OpenFlightNav Inter-Campaign Coordination (Waves 1 & 2)

Interface coordination with OpenFlightNav locks in two strictly backward-compatible release waves that preserve SkyCake's importer without breaking changes:

- **Wave 1 (`v0.2.2`, Schema `2.0.0`, no schema break):**
  - Fixes `PI` (Procedure Turn) 90-degree geometry handling.
  - Fixes `PMDY` (Midway Atoll) antimeridian `MultiLineString` splitting while keeping RFC 7946 longitudes strictly in `[-180, 180]`. SkyCake's `importOpenFlightNavProcedures` owns the local western-extended projection shift (`lon > bounds.e` -> `lon - 360` when `bounds.w < -180`), keeping RFC 7946 compliance upstream and continuous Alaska geometry downstream.
  - Upgrades circular Special Use Airspace exports to exact WGS84 ellipsoidal circles, matching SkyCake's `geodesicDirect` / `circle()` precision.
- **Wave 2 (`v0.3.0`, Schema `2.1.0`, strictly additive over `2.0.0`):**
  - Preserves `metadata.contract: "openflightnav.procedure_geometry.v2"` with additive `contract_minor: 1` and `schema_version: "2.1.0"`.
  - Adds `metadata.airport_mag_var_deg`, `metadata.effective_start_utc`, and `metadata.effective_end_utc`, enabling accurate magnetic course resolution on **88.6% (`6,246 / 7,053`)** of `TF`-to-`MAP` instrument approaches for clearer 3D procedure visualization.
  - Tightens `RESOLVED_NOMINAL` classification semantics while preserving epistemic non-fabrication (`CONDITIONAL` legs remain `geometry_geojson = NULL`).
  - Keeps `fix_role` strictly backward-compatible (`"IAF" | "IF" | "FAF" | "MAP"`) while exposing the full ARINC 424 waypoint description role via an additive `arinc_wp_desc_role` field.

### 2.4 SightLine Cache & Compatibility Contract

- **Verified compatibility:** `12/12` tests in SightLine's `experiments/phase5/04-openflightnav-context/test_ofn_adapter.py` pass unchanged against Schema v2 SQLite databases under both SightLine's `v0.1.0` wheel and the upgraded `v2` SDK.
- **Schema-version-aware tile cache (`ofn_tile_cache.v3`):** SightLine bumped `CACHE_SCHEMA_VERSION` from `ofn_tile_cache.v2` to `ofn_tile_cache.v3` in `ofn_context_adapter.py` so stale v0.1.0 `is_missed_approach` flags in its local OFN tile cache cannot silently coexist with live Schema v2 queries. Any future schema minor/major bump must likewise include `db.schema_version` in the cache key.
- **No cross-repo coupling:** SightLine continues to call only OpenFlightNav's published APIs (`NavDatabase`, `SightLineAdapter`, `build_context_graph`, `get_procedure_geometries`, `nearby_procedure_geometries`, `get_localizers`), and never imports SkyCake runtime modules or `gt_offline_*` labels.

### 2.5 `skycake-site` Deployment & CSP Contract

- **Build pipeline (`skycake-site/build.mjs`):** Shallow-clones `Tehcnological/skycake` (`main`), injects OpenGraph/Twitter share tags from `site/index.html` into `app/index.html`, runs `npm ci` and `npm run app`, copies `www/` to `dist/viewer`, validates every file `< 25 MiB`, and reads `dist/viewer/data/manifest.json` plus each region's `area.json` to generate the homepage edition notice and `/environments/` directory.
- **Security headers (`skycake-site/site/_headers`):** Because Cloudflare Pages reads only the root `_headers` file, `/viewer/*` headers are maintained in `skycake-site/site/_headers` with `Cache-Control: no-cache` on `/viewer/sw.js`, `/viewer/main.js`, and `/viewer/index.html`, and strict CSP:
  - `img-src 'self' data: blob: https://skycake-plates.pages.dev`
  - `connect-src 'self' data: blob: https://skycake-charts.pages.dev https://skycake-alaska.pages.dev https://skycake-tac.pages.dev https://skycake-ifr.pages.dev https://tiles.arcgis.com`
  - `worker-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`
- **Contract safeguard:** Any new `skycake` data sidecar (`class-e.json`, 4-degree cells) must keep `manifest.json` and `area.json` keys backward-compatible with `skycake-site/build.mjs`, and `skycake-site` should optionally support pinning an explicit engine release tag (`SKYCAKE_REF`) so preview builds can be tested before advancing production.

---

## 3. Authorized FAA SWIM Research Integration Architecture (Non-Operational)

### 3.1 Public SCDS Governance & Relevant Feeds

The FAA SWIM Cloud Distribution Service (SCDS) provides public-interest and research access to selected National Airspace System (NAS) operational message streams via the **FAA SWIFT Portal** under an individual or organizational **Service Access Agreement (SAA)** (subject to annual renewal and FAA terms of use). Authorized SCDS subscribers receive Solace JMS topic streams including:

| SCDS Service | Primary Content | Potential Offline Research Value in SkyCake |
|---|---|---|
| **SFDPS** (SWIM Flight Data Publication Service) | Enroute flight plans, route amendments, track positions (FIXM / NAS extensions), sector/airspace handoffs | Post-hoc 4D trajectory visualization against 3D Class A/B/C/D/E airspace, airways, and SIDs/STARs. |
| **STDDS** (SWIM Terminal Data Distribution System) | Terminal surveillance (SMES), tower departure events (TDES), airport surface/approach tracks | Terminal airspace boundary analysis and approach procedure conformance visualization alongside SightLine trajectories. |
| **TFMData** (Traffic Flow Management Data) | Traffic management initiatives, reroutes, flow evaluation areas, airport arrival/departure demand | Research study of national flow patterns and airspace transitions over national maps. |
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
- **Optional local replay loader (`src/swim-replay.ts`, future P3):** Strict untrusted-input schema validator (rejecting invalid coordinates, oversized files, or `operational_use_prohibited !== true`), projecting tracks via SkyCake's existing `toMap()` / Lambert Conformal Conic pipeline and rendering `notam_overlays` with distinct research-replay hatching so they cannot be mistaken for static charted airspace.
- **SightLine synergy:** Allows SightLine researchers to drop a locally exported `skycake.swim_research_replay.v1` file alongside frozen `openflightnav.procedure_geometry.v2` exports directly into a local SkyCake viewer to inspect 3D airspace/procedure encounters visually.

---

## 4. Prioritized Next-Generation SkyCake Roadmap (P0 / P1 / P2 / P3)

Synthesizes verified geospatial integrity, performance, educational tooling, 3D procedure visualization, mobile accessibility, national parity, and ecosystem items into an execution sequence aligned with SkyCake's aviation teaching and visualization mission.

### P0: `rc/1.4.0` Release Candidate Foundation (Complete, Awaiting Owner Approval)

| Item | Focus | Description & Evidence | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P0-1** | Geospatial Integrity & OpenFlightNav `2.1.0` | Landed antimeridian geodesic/procedure continuity, row-scanline `drapeRing()` clipping, national `maxDem` (`max-far.bin`/`terrain-max/`) ridge clearance, `farLayer()` holes and SFC/AGL floors, Alaska offshore `CLASS_E7` with 15-ID backward-compatible aliases, obstacle base anchoring, expanded 17-region + USA + Alaska verification gate, and OpenFlightNav `v0.3.0` (Schema `2.1.0`) importer upgrades. | Complete on `rc/1.4.0` | `+0` files, `< 1 KB` JSON (`maxDem` metadata) | Owner review & approval |
| **P0-2** | WebGL Reliability, Performance & Offline Hardening | Landed `ImageBitmap` texture decoding and context-loss recovery (eliminating cold-load `GL 1281` black ground), 1-degree spatial grid (`classAt` `19.2x`, `nearBoundary` `119x`), shader-uniform obstacle scaling with 2D grid DDA picking (`-100%` drag GPU uploads, `105x` faster phone hover), cached viewport metrics without eager `will-change`, lazy national airways and dynamic `plane.ts` split (`-37.7 KB` raw), `View.dispose()`, adaptive DPR, quiz fetch caps, Web Locks offline protection (`DATA_FORMAT = 2`), and hardened loopback preview. | Complete on `rc/1.4.0` | `+0` files, `0 B` data growth | Owner review & approval |
| **P0-3** | Product Direction Isolation & Security Hardening | Removed all Route Planner code, compiled outputs, and release-note items from `rc/1.4.0` (preserving `feat/route-planner-1.5.0` @ `0f303c17` strictly as an archived experimental branch), pinned all GitHub Actions and Wrangler deploys, hardened `_headers` and `diagramPdf` URL validation, and verified zero production Route Planner symbols or assets. | Complete on `rc/1.4.0` | `-4` tracked files, `0` Route Planner bytes in bundle | Owner review & approval |

### P1: Educational Core, Accessible Aviation Explanations & Smooth 60 FPS Phone Performance

| Item | Focus | Description & Value | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P1-1** | Interactive Airspace Education & Concept Explanations | Add clear, accurate, accessible explanations of aviation concepts directly alongside 3D airspace and procedures (airspace classes, SFC/AGL/MSL/UNL vertical boundaries, special use airspace rules, Mode C veils, and resolved vs conditional procedure legs), with plain-language copy routed through `labels` and full screen-reader / keyboard accessibility. | Medium | `+0` data files | Owner copy & pedagogical review |
| **P1-2** | Educational Walkthroughs & Quiz Expansion | Expand guided walkthroughs and interactive quizzes covering Class B/C/D shelves, IFR procedure legs (IAF/IF/FAF/MAP, holds, procedure turns, missed approaches), and airport/chart reading, keeping accessibility mode (step pauses, Check before scoring, Skip, camera pad, reduced motion) first-class. | Medium-Large | `+0` data files | Owner review of lesson content & UX |
| **P1-3** | Payload Reduction & Startup Speed | Precompute `labelAt` at build time (eliminating desktop and 4x-phone dense-label stalls); split undrawn `E700`/`EFLOOR` (`4.19 MB` raw of `maps/usa/area.json`) into lazy `class-e.json`; compress `fade.bin` (`750 KB -> 24.7 KB` USA, `1,012 KB -> 52.9 KB` AK); and support resumable offline region saves. | Medium | `+2` files (`class-e.json` USA+AK), `-2.1 MB` USA / `-1.1 MB` AK initial download | Verify `skycake-site` & `maps.test.ts` parity |
| **P1-4** | Draw-Call Batching for Mobile 60 FPS | Merge per-kind static/standing airspace geometry (`pre`, `roof`, `wall`, `rims`, `ribs`) using per-area attributes/uniforms to cut draw calls from `258-428` down to `< 40`, targeting `< 16.7 ms` p95 frame time on phones. | Large | `+0` files | Visual regression diff across all 17 regions + USA/AK |
| **P1-5** | Cloudflare Quota Reclaim | Pack `maps/usa/charts/*.json` (`2,886` tiny 703-byte files = `14.4%` of CF 20k limit) into ~36 prefix-bucketed JSON files to preserve free-tier headroom for future educational maps and cycles. | Small | `-2,850` files (`www/` drops from `60.8%` to `46.5%` of 20k limit) | Coordinate with `scripts/build-area.ts` & `plate.ts` |

### P2: 3D Procedure Visualization, Airport/Airspace Exploration & National Parity

| Item | Focus | Description & Value | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P2-1** | 3D Procedure Visualization Polish | Improve visual clarity of published SIDs, STARs, approaches, and paired procedure plates, including clear non-fabricated depiction and explanation of unconstrained departure procedures (148 national CIFP SIDs that publish no altitude constraints) and magnetic course display via OpenFlightNav `2.1.0` `airport_mag_var_deg`. | Medium | `+0` data files | Owner visual sign-off |
| **P2-2** | Airport & Airspace Exploration UX | Enhance search, discovery, and side-by-side inspection of airports, diagrams, airspace layers, and obstacles on both desktop and phone without crowding the 390 px touch layout or regressing `UI_AUDIT.md` invariants. | Medium | `+0` files | Owner UX & phone usability check |
| **P2-3** | National Scale (Hybrid 4x4 deg Chunking) | Replace monolithic `maps/usa/area.json` load with lightweight national overview (~`450 KB` gz) plus on-demand `4 deg x 4 deg` detail cells (`30.3 KB` avg gz, `108.5 KB` max) for faster nationwide airport and airspace exploration. | Large | `+109` files (well inside freed 20k quota after P1-5) | Benchmark cold-start & panning parity |
| **P2-4** | National Parity (Alaska IFR & Nationwide Quizzes/Walkthroughs) | Complete end-to-end verification of Alaska IFR low charts (`ENR_AKL01..04` strip mending & zoom 9->11 upscale) and wire streamed `Terrain`-backed `airclass.ts` + lazy `class-e.json` loading so quizzes, practice, and walkthroughs have full parity on USA and Alaska (`2026-12-22-us-map-design.md`). | Medium | `+0` files (uses existing `skycake-ifr.pages.dev` & `maps/*`) | Owner phone check on USA/Alaska quizzes |
| **P2-5** | Geospatial Polish | Align `camera.azimuth` true-north convention with `projection.north(x, z)` (with explicit scene-serialization migration), and mask coastal GMTED2010 negative noise (`-43 ft` Martha's Vineyard, `-32 ft` Myrtle Beach) while preserving real below-sea-level basins (Death Valley `-268 ft`, Salton Sea `-227 ft`, Sacramento Delta). | Medium | `+0` files (requires `npm run terrain` + `npm run data` cycle) | Confirm scene JSON compatibility |
| **P2-6** | Web Workers & Mobile Terrain LOD | Move SCD1 `decodeDem()` (`4-12 ms`) and streamed tile `shape(t)` (`30-118 ms` during dense drags) into a shared Web Worker returning transferable `Float32Array` buffers; downsample regional `PlaneGeometry` by 2x on high-DPR mobile GPUs while retaining full DEM for math. | Medium | `+1` worker JS chunk (covered by existing `worker-src 'self'` CSP) | Verify Safari/iOS WebKit worker behavior |

### P3: Mobile Accessibility, Regional Offline Exploration & Research Ecosystem

| Item | Focus | Description & Value | Effort | Cloudflare Budget Impact | Owner Gate |
|---|---|---|---|---|---|
| **P3-1** | Mobile Wrappers & Accessibility | Capacitor Android build for F-Droid (verify F-Droid `npm ci` policy and zero Play Services) and iOS TestFlight / App Store build on GitHub macOS runners, paired with ongoing keyboard, screen-reader, high-contrast, and small-screen usability refinements. | Large | `+0` Cloudflare files | Owner go-ahead & Apple Developer / F-Droid sign-off |
| **P3-2** | Selected-Area Offline Study Packs (USA/Alaska) | Let learners save a selected `4 deg x 4 deg` study area from national maps into browser Cache Storage (~12-22 MB per pack, reusing static assets) for offline airspace and procedure study. | Medium-Large | `+0` Cloudflare files, `$0` cost | Owner go-ahead (currently regional downloads only) |
| **P3-3** | Ecosystem & Authorized FAA SWIM Local Replay | Ship opt-in local-only `skycake.swim_research_replay.v1` loader for authorized SCDS researchers (zero restricted data in repo, zero live network calls) and keep OpenFlightNav v2 / SightLine / WebGlass contract tests running on every AIRAC cycle. | Medium | `+0` data files, `0` CSP changes | Research scope approval; strict SAA & non-operational guardrails |
| **P3-4** | `skycake-site` Release Pinning | Add optional `SKYCAKE_REF` tag/SHA pinning in `skycake-site/build.mjs` so production `skycake.app` promotes audited release tags rather than tracking unreviewed `main` commits automatically. | Small | `+0` files | Owner approval on `skycake-site` repo |
