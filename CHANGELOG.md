# Changelog

Notable changes. Sites install skycake from GitHub, so a version here is the `version` in `package.json`, not an npm release.

## 1.5.0 (2027-01-02)

- Route Planner 1.5.0 UI & 3D visualization (`src/route-ui.ts`, `src/route-scene.ts`, `src/freeroam.ts`, `src/viewer.ts`, `style.css`, `app/main.ts`):
  - **Phone & desktop navigation:** replaced `Diagram` with `Route` in the 5-tab phone bottom bar and moved `Diagram` cleanly into the phone `View` sheet (preserving full airport diagram access, disabled states, and accessibility labels); added a `Route` toggle to the desktop tool rail alongside `Diagram`, opening a scrollable docked Route panel without colliding with search, header, or procedure plates.
  - **Explicit `Add Point` map picking:** normal airspace click/tap inspection stays intact by default; toggling `Add point` enters crosshair picking mode with a `"Tap map to add point"` banner that snaps taps to matching facilities/waypoints or inserts custom coordinates, and turns off cleanly on Done, Escape, panel close, or walkthrough start.
  - **Landing facility filters & access restriction labels (`src/airport.ts`):** defaults to public-use airports only, with explicit `Private`, `Heliports`, `Other`, and `Military` filters and clear access restriction badges (`Private`, `Military`, `PPR`, `Heliport`, `Seaplane Base`) on search results, waypoint rows, and 3D pins.
  - **Climb, cruise & descent performance model (`src/route.ts`):** added educational GA presets (`Light Single ~115 KT`, `High-Performance Single ~155 KT`, `Light Twin ~180 KT`) with `"Educational preset, verify POH."` notice, editable climb/cruise/descent rate/TAS/GPH and reserve controls, full navigation log table (courses, wind/WCA, GS, ETE, trip/reserve/total fuel, TOC/TOD, short-hop peak altitude, MEA, entered airspace), and honest `"No solution (headwind >= TAS)"` handling.
  - **3D route path & airspace emphasis:** renders geodesic climb/cruise/descent paths honoring 1x/4x height exaggeration and antimeridian continuity, waypoint pins, TOC/TOD markers, and clean GPU disposal; dims non-intersecting airspace and emphasizes route-intersecting airspace while in Route mode, restoring exact original raised state and opacities on exit or clear.
  - **Interactive SVG vertical profile & procedure joins:** pure DOM SVG (`createElementNS`, strict CSP with zero `innerHTML`) showing representative terrain, conservative `maxDem`, airspace slabs, airway MEAs, planned vertical path, TOC/TOD, hover/focus clearance readout, click-to-pan 3D focus, and permanent `"Not for navigation. Terrain profile is not an obstacle check."` footer; optional SID/STAR/IAP joining renders separate dotted `"Illustrative climb profile (not a published constraint)"` ribbons with explicit terrain conflict markers for unconstrained SIDs without fabricating published constraints.
  - **Route walkthrough, offline persistence & share links (`src/route-store.ts`):** `"Fly route"` steps the 3D airplane leg-by-leg along antimeridian-safe bounds; Save/Load/Rename/Delete routes work 100% offline in browser storage; `"Copy link"` shares compact `?route=` links (v1/v2 compatible) decoded safely on startup in `app/main.ts`.
- Synced non-route fixes from `1.4.0` (`src/obstacles.ts`, `src/quizui.ts`) so `1.5.0` is a complete superset of `1.4.0`.

## 1.4.0 (2027-01-01)

- WebGL textures: fixed intermittent cold-load `GL INVALID_VALUE (1281)` black chart ground on desktop by decoding charts and airport diagrams into pinned `ImageBitmap` buffers (`src/texture.ts`), clamping images to `MAX_TEXTURE_SIZE`, retrying failed uploads, and recovering automatically after `webglcontextlost` / `webglcontextrestored`. Streamed ground tiles in `src/ground.ts` check GL upload errors and retry cleanly.
- Geospatial integrity: fixed WGS84 geodesic and procedure continuity across the Alaska antimeridian (including Shemya at `-185.886 deg` and `openTerrain().near()`), replaced per-cell `drapeRing()` clipping with a row-scanline clipper that eliminates stray triangles over uneven terrain, wired national `maxDem` (`max-far.bin` and `terrain-max/`) so mountainous AGL airspace stays clear of ridges, preserved interior cutout holes (such as Kansas City Class B) and SFC/AGL floors in `farLayer()`, corrected Alaska offshore `CLASS_E7` vertical references with backward-compatible `LEGACY_AREA_IDS` / `resolveAreaId()` aliases for all 15 renamed IDs, anchored obstacle bases cleanly, and expanded `npm run verify` to gate both national maps alongside the 17 regions.
- Performance and responsiveness: added a 1-degree spatial grid for `classAt()` and `nearBoundary()` (19.2x and 119x faster on the USA map), cached viewport dimensions and dirty-checked floating tag transforms while removing eager `will-change: transform` (smoother desktop and phone panning), moved obstacle mast scaling into a shader uniform with 2D grid DDA ray picking (100% reduction in drag GPU uploads and >100x faster phone hover on 22,648 USA obstacles), lazy-built national airways and dynamically loaded `plane.ts` (-37.7 KB raw initial viewer chunk), added adaptive DPR fallback and `View.dispose()` cleanup, capped unfiltered national quiz procedure fetches, and hardened offline saves with Web Locks multi-tab protection, orphan cache pruning, and cache-first immutable shell chunks (`DATA_FORMAT = 2`, keeping 1.2.0 and 1.3.0 saved areas working).
- OpenFlightNav Schema `2.1.0` (`v0.3.0`) procedure importer: anchored start-anchored path terminators (`FC`, `FD`, `FA`, `FM`, `PI`, `HA`, `HF`, `HM`) at their true starting fix, added extended-negative Alaska bounds unwrapping, kept conditional-only procedures intact, and added support for `airport_mag_var_deg`, `contract_minor`, `schema_version`, and `arinc_wp_desc_role` (`FACF`).
- Route planner core (`src/route.ts`, pure library only, not yet wired into the UI): added WGS84 geodesic leg planning, wind triangle solver, 14 CFR 91.159 and 91.179 cruising altitude checks, typed airway expansion, airspace and SUA crossing detection, terrain clearance profiling (`notObstacleCheck: true`), validated `?route=` link encoding, leg walkthrough step generation, SVG profile geometry projection, published SID/STAR/IAP procedure joining without fabricating altitudes, and FAA low-altitude/TEC preferred route CSV parsing.
- Security and local review preview: pinned all GitHub Actions by 40-char SHA, replaced floating `npx wrangler` with lockfile-pinned Wrangler separated from Cloudflare secrets, recorded immutable deploy provenance (`--commit-hash`, `--commit-dirty=false`), hardened tile and plate `_headers`, validated airport IDs and file paths before writing procedure JSON, enforced `https:`-only `diagramPdf` links, removed `innerHTML` from the AMDB demo, and added `npm run preview` (`scripts/preview.mjs`), a strictly loopback-only (`127.0.0.1`) hardened review server with full security headers and `X-Robots-Tag: noindex, nofollow`.

## 1.3.0 (2026-12-29)

- Procedures: legs follow WGS84 geodesics, and curved legs (RF, DME arcs), holds and procedure turns are drawn as published. Legs that depend on the airplane or on ATC (climb to an altitude, headings, vectors, timed holds) draw dotted in light blue, with a `conditional` legend under the procedure. Every region and both national maps are rebuilt this way. A heading or course that intercepts the next course meets it where the two cross, and goes straight to the fix when they cross only past it. Departures start at the end of the runway: with a displaced threshold at the far end they started short of it, by up to 4,318 ft (KBFL). More NDB approaches are read (KCXO NDB RWY 14 and others on the USA map).
- `importOpenFlightNavProcedures()` reads OpenFlightNav Schema v2 procedure GeoJSON.
- Airspace: floors and ceilings keep their reference (surface, AGL, MSL, unlimited), cutouts inside an area are kept (Dallas-Fort Worth's 700 ft area), and floors written AGL over uneven ground follow the terrain. Tags give those as published: `UNL`, feet with a small `AGL`, and surface Class E with no published ceiling as `SFC` alone. Class E by its floor stays undrawn, but the class of a place counts it again.
- An area's altitude tag sits in the middle of its own airspace. Before, about a third could land over a neighbor's.
- The Airspace panel has an optional layer, off at first: FAA obstacles 500 ft AGL and higher, for looking only, not for clearance. The USA (22,648) and Alaska (8) have it as well as the regions.
- New labels: `obstacles`, `obstacle` and `conditional`.
- SkyCake Viewer: a saved area's files carry their format, so a viewer that can't read them never opens them. Copies saved by 1.2.0 still open.
- USA and Alaska maps: changing the chart no longer flashes squares of the one before as the view moves.
- Phone: an open sheet's rows no longer run under the caption.
- Terrain files are compressed without loss: the national maps' blocks are about half their size or less. A separate highest-ground grid keeps AGL sheets clear of ridges.
- `npm run verify` checks all of this in CI and before a data cycle's pull request. See `verification/README.md`.

## 1.2.0 (2026-12-26)

- Two maps of the whole USA and Alaska, streamed: sectional, TAC and IFR low, airspace, airports, airways, procedures, plates and diagrams. They need a connection.
- The Charts workflow builds, checks and uploads those maps' chart tiles with each 56-day edition.
- The final approach fix shows as a Maltese cross, except while a question is open.
- The ADIZ is no longer drawn; data that still holds it is fine.
- Class E by its floor (700 ft, 14,500 ft and others) is no longer drawn: the chart shows it. Surface Class E stays, and the class of a place still counts the 700 ft areas. A scene that raises `EFLOOR` or `E700` shows nothing for it.
- Where two types of airspace share an edge, its color no longer flips as the view moves.
- An area's label stays clear of fix and airport tags, and over a fix only the fix's tag shows.
- Mouse: a drag keeps the ground under the pointer at any tilt and stops when the button is let go; the wheel zooms about three times as fast, about the spot under the pointer. An area's label goes as soon as the view moves, and the camera never goes under the ground.
- Search finds airports by id or name as well as procedures, and moves the view to the one picked.
- New area: Hawaii, Niihau to Hilo, 17 in all. The sectional's Honolulu inset stands in for a TAC.
- Data build: surface Class E with a published ceiling (Honolulu, 3,300 ft; Aurora, up to 7,500) is drawn to it, not to 700 ft over the highest ground. Hawaii has it now, the other areas from the next cycle.
- Airport diagrams: placed by the tick lines on the page's frame, not by the middle of their labels, which the FAA pushes aside near a corner. 18 more airports have one (5B6, KAPF, KDEN, KENW, KFDK, KGXY, KHND, KLAX, KLGB, KNTD, KPAO, KSBD, KSDL, KSNA, KSQL, KSUU, KTIW, PHOG) and the rest sit closer: against the runway ends in the CIFP, the typical miss went from 17 ft to 6. 15 military airports have one too (KADW, KBKF, KCEF, KDAA, KHST, KLUF, KMGE, KNEL, KNFG, KNFW, KNQX, KNZY, KRIV, KTCM, KWRI): their font is read, and pages printed at an angle are turned square. Left out: KLVJ prints one longitude, and the printed grids of KNYG and KSLI don't match their own runways.
- Touch: the map glides on after a drag (not with reduced motion or accessibility mode), a pinch carries the map with the fingers, a drag near the horizon no longer throws the map or does nothing, a two-finger turn starts in about half the twist, two fingers zoom or turn but not both at once, and the view can go a little past the chart's edge.
- Drawing: see-through airspace draws in one pass, so three.js no longer sets its shaders up again every frame. In testing the opening view's slow frames went from 32 ms to 7; the picture is the same.
- Contributions: `CLA.md` version 2.2, adapted from the Harmony Individual Contributor License Agreement (HA-CLA-I 1.0, Option Five), replaces version 1.0, which had no signers (2.0 and 2.1 were replaced before anyone accepted them). Each used part of a contribution stays public under the license of its submission date, or the licenses for that part pause after sixty days until it is back. Contributors must be 18 or older, keep their copyright, cover their earlier contributions with the same acceptance, accept through CLA assistant (cla-assistant.io) from a link on their pull request, once for every project that uses the agreement, and do not accept again if the agreement passes to a company Christopher DeFoe forms or any other holder. Every version is kept unchanged in `cla/`, with hashes `npm test` checks. `docs/cla.md` covers CLA assistant, records, a fallback if it stops working, the move to a company and adoption in other projects.

## 1.1.0 (2026-12-14)

- License: MPL-2.0 in place of AGPL-3.0-only. Versions published before 2026-12-14, including 1.0.0 to 1.0.2, stay available under AGPL-3.0-only.
- Contributions: a contributor license agreement (`CLA.md`) in place of copyright assignment. Contributors keep their copyright and grant Christopher DeFoe a broad license, including the right to relicense.
- Procedure fixes show their FAA chart symbol (fly-by and fly-over waypoints, VOR, NDB, intersection), and fix tags add the CIFP speed limit after the altitude (`5000+ 210K-`). A fix's tag opens only when zoomed in (within 25 NM), on hover or tap, when a lesson highlights the fix, or while a question is open; fixes without a symbol, and data built before this change, keep an always-open tag. A tap on a fix opens its tag and no longer raises the airspace under it. Symbols are 22 px in accessibility mode. `Fix` gains `kind` and `speed`; procedure data was regenerated from the 2026-11-26 cycle.
- SkyCake Viewer: a "by Christopher DeFoe" link at the end of the start screen footer and of the help, privacy, terms and accessibility pages.
- skycake.app is built and deployed only from skycake-site; this repo's disabled Deploy workflow and its `wrangler` lockfile are gone.

## 1.0.2 (2026-11-25)

- Picking: a smaller airspace wins over a raised SFRA that overlaps it; the SFRA still picks where it is the best match.
- Pen: `Zoom in` and `Zoom out` show when a pen is detected, and pen zoom is button-only (no double-tap-and-drag, middle drag, wheel or map keyboard zoom). Switching back to a mouse brings back hover tags and wheel zoom.
- SkyCake Viewer on iPhone: the installed app keeps its bottom controls above the home indicator and the status bar blur off the headers.
- SkyCake Viewer: the public demo page and its screenshots are gone from the build. `npm run demo` still serves the sample walkthroughs and quizzes.

## 1.0.1 (2026-11-25)

- Data: the 2026-11-26 procedure cycle in all 16 areas, current through 2026-12-23. Boston leaves out KOQU, one of whose approaches now runs off the map.
- SkyCake Viewer's icons (install, Android, desktop, favicon) are the Liquid Glass render from `design/icon`, as the iPhone icon already was, in place of the flat `app/icon.png`.
- A standalone app (a site's `close`) no longer repeats Close at the bottom of the tool rail; the header's Close at top left leaves.

## 1.0.0 (2026-11-25)

First public release.

- Airspace: Mexican and Canadian airspace in the FAA data (Tijuana's TCA) is left out. The park, refuge, wilderness and marine sanctuary outlines are gone: they did not line up with the charts. New: the 60 NM ring around the DCA VOR/DME (`DC60`, a dashed line on the ground; its label `kinds.DC60`) and the Disneyland TFR, from FDC NOTAM 6/6925. Kind `PARK` is replaced by `DC60`.
- Drawing: areas from the surface no longer flicker over the sea (W-291, A-291D, W-107B), stacked sections such as R-2310A and B no longer tint their shared plane twice, and pointing at an airspace tag shows that area's tip even where another area is in front.
- SkyCake Viewer: an install button on the start screen. Chrome, Edge and Android open their install prompt; Safari and iOS show the steps (Share, then Add to Home Screen; File, then Add to Dock); Firefox, which cannot install, and an installed copy hide it. `?install` opens the steps. Its words are drafts.
- Procedure charts: a panned or zoomed chart stays on screen when the panel resizes (Plate to Split left it off screen), and picking a chart whose procedure is already on the map adds none of its others (ILS OR LOC RWY 11 with the ILS shown no longer adds the LOC).
- SkyCake Viewer: a terms of use page (`terms.html`), linked from the start screen, privacy page and demo page, and a privacy page that names Cloudflare's request logs and what the browser keeps on the device. Both reviewed by two models in place of a lawyer; the terms credit three.js and the airplane model. The help page no longer says a second tap lowers an area.
- Security review fixes. Workflows: the data build and the Cloudflare upload each run apart from the job holding their write token or secret, the token lives in a `production` environment only main can use, manual deploys run from main only and only main's newest commit ships, actions are pinned to commits (Dependabot keeps them current), and CODEOWNERS asks for Chris's review on main. App: a CSP and no-framing headers (`app/_headers`; the help pages' inline script and the demo page's style moved to files), a 404 page so a missing file is never saved as a page, and a saved area's card and map show the date its saved copy is current through. The data build refuses odd file names from FAA listings, a malformed `?scene=` falls back to free roam, a walkthrough's next link must be http(s), and `npm run demo` answers only requests addressed to localhost.

- Airspace: TRSAs, special air traffic rule areas (Luke, DCA), the DC SFRA with its flight restricted zone (orange, shown in IFR too), Class E from nonstandard floors (9,500 MSL in the mountains, offshore 2,000 MSL) as a sheet at that floor, permanent national defense TFRs, national security areas, the ADIZ, and national parks, wildlife refuges, wilderness and NOAA marine sanctuaries (outlines on the ground, from USGS PAD-US). Ceilings marked unlimited (R-4001A) reach the top. Heights above the ground (an alert area to 700 AGL, a MOA from 500 AGL) stand over the ground under the area, not the area's field elevation. Hatched areas and the SFRA no longer hide the airspace behind them, overlapping 700 ft Class E tints once, and overlapping Mode C veils draw only their outer edge.
- Airways at 18,000 and up are left out; no area has the high charts.
- Tapping a raised area no longer lowers it (the Airspace list does), removing a procedure leaves the camera where it is, and a standalone app's Close is also at the left of the header on desktop.
- 14 new areas, 16 in all: Atlanta, Boston, Chicago, Dallas-Fort Worth, Denver, Grand Forks, Houston, Las Vegas, Los Angeles, New York, San Diego, San Francisco, Seattle and Washington. The TAC and IFR area chart are optional; an area may span several sectionals or low sheets.
- Airport diagrams printed a quarter turn with only two latitude ticks now place (KATL, KJFK, KEWR, KDFW, KLAS, KHOU and others).
- Quizzes: a wrong first answer gets a second try with the question's optional `hint`, the wrong choice struck out; only the first answer scores and `onResult` reports it once. Labels add `tryAgain` and `rightSecondTry`.
- Quizzes: a 1x/4x height button in the top bar, kept for every question once picked. Explore before the end puts **Back to quiz** in free roam (label `backToQuiz`), back to the same question, or the next if it was answered.
- Quizzes: an area a question asks about stands up in 3D, four times as tall and seen at an angle; procedure scenes open on the IFR chart and keep raised areas; the airplane is drawn larger with a dashed line to a ring on the ground; a flown route grows in step with the airplane. Generated questions ask for the FAF or MAP by role.
- Plate questions: `plateRegions` on a choice question marks one box per choice on the plate, and a tap inside one picks it (the buttons stay for the keyboard). The plate can no longer be dragged off its panel.
- Class B, C and D ceilings charted "up to but not including" (the FAA's `TNI`) are stored one foot lower and shown as on the chart: 2,999 ft, charted -30.
- Pointer: the left mouse button pans and the right turns, as on a map app; a pen double-tap (or a pen button that sends a double-click) and drag zooms, and the pen keeps working after it.
- Demo: VFR and IFR example quizzes (`?quiz=vfr` on the TAC, `?quiz=ifr` on the IFR area chart, no airport diagram questions) and `demo/all.html`, a page of every mode and quiz type. Their words are drafts.
- The view loads under a progress screen, the first approach shown switches to IFR once, and the diagram button no longer zooms.

- SkyCake Viewer's start screen has faint contour lines at the top right of the window and of each card, with a slow ripple. The build draws them (`scripts/contours.mjs`); they hold still under reduced motion and in accessibility mode, and are off when more contrast is asked for.
- New look, from Chris's mockups and token sheet: a cooler dark palette, a header with the area's name (`mount({ title })`), a tool rail with each setting's value (Diagram, Tags, Height, Rules, Chart), a phone View sheet with switches and segmented picks, a phone search behind the header's search button, and restyled cards, player and quiz. SkyCake Viewer's start screen has area cards with Open area and a Save button that counts its progress. Both sites get it, through `style.css`. Labels add `on`, `off`, `plate`, `plateOpen`, `split` and `resize`; `height` reads Height and `mode` reads Rules.
- The procedure plate panel (`src/plate.ts`): beside the map on desktop and in phone landscape, over it in portrait, with a divider (drag or arrow keys), Full screen and Close.
- Fixes from the reviews of the new look and the chart viewer: Escape closes the plate panel only from inside it (and not from its chart picker); a phone's search closes after a pick; a failed chart list is tried again; switches and selected controls keep their state in Windows contrast themes; the search panel clears the taller tool rail in accessibility mode; panel ids are unique to each viewer on a page; SkyCake Viewer's Open area links name their area, and its pages open offline behind Cloudflare's redirects.
- Procedure chart viewer: the FAA's approach, departure and arrival charts in the plate panel, with a chart picker, continuation pages, pan, zoom and fit, and a Map / Plate / Split switch. `npm run data` renders every d-TPP page to `data/<area>/charts/` (cycle 2611: Phoenix 196 pages, 16.4 MB; Miami 333, 27.2 MB), writes `charts/<airport>.json` matched to the procedures, and sets `plates: true` in `area.json`. Scenes take `plate`; `validateWalkthrough` and `validateQuiz` take an optional `charts` loader. SkyCake Viewer saves an area's charts with it.
- SkyCake Viewer's how-to page, `help.html` (skycake.app/help): free roam on desktop and phone, the View settings, walkthroughs and practice, and accessibility mode. Linked from the start screen and the demo page; its words are drafts.
- Docs brought up to date with the new look: README, CLAUDE.md, CONTRIBUTING and `docs/accessibility.md`.
- Accessibility mode's own toggle on the map is a small button with the accessibility symbol, under the tool rail on desktop and in the header on a phone. It was a labeled switch row.
- Real words in place of "Placeholder: ..." wherever SkyCake Viewer shows them: accessibility mode's labels in free roam (`a11y`, `inView`, `summary`, `camera`, `facts`), `wake`, the start screen and `accessibility.html`. Walkthrough and quiz labels keep their Placeholder defaults.
- Accessibility mode: 48px controls, a taller header and tab bar, whole tab names, and the camera pad folds behind a Camera button on a phone.
- Accessibility mode: `mount({ a11y })`, or skycake's own switch in View when a site passes nothing. Higher contrast, a focus ring, a camera pad, In view with numbered badges, Check before scoring, Skip on find questions (`skipped: true` in `onResult`), walkthroughs that stop at each step, no motion. Every change: `docs/accessibility.md`. SkyCake Viewer has the switch on its start screen and an `accessibility.html` page.
- Walkthroughs: `mount({ mode: { walkthrough, next } })` plays steps like a video, with captions, highlights, procedures drawn leg by leg, an airplane flying them and quick checks; Explore leaves into free roam. Scenes take `highlight` and `airplane`.
- Quizzes: `mount({ mode: { quiz } })` asks written questions (find, read, airplane, procedure) and questions generated from the FAA data, with a running count, the answer revealed in 3D, and Again or Explore at the end. `quiz: "practice"` asks generated questions without end, filtered by `types`, `kinds` and `airports`. `onResult` reports each answer and the end; skycake stores nothing.
- SkyCake Viewer (`app/`): a standalone web app for skycake.app. Start screen with the areas, offline saves with a current-through date, full screen maps.
- SkyCake Viewer's demo page, `demo.html`: Phoenix and Miami in 3D, free roam, walkthroughs, quizzes and accessibility mode in screenshots, each opening its scene in the app.
- SkyCake Viewer's icon is the upside-down cake: Chris's art on the dark tile.
- Blue (`#3d7bc2`) is the default accent. Sites that set `--red` and `--redbg` keep their own, so instrumentready.com stays red.
- `mount()` takes `close`: the view fills the window from the start and its close button calls the site's function.
- `area.json` records its 28-day procedure `cycle`. `npm run data -- --cycle` prints the cycle in effect.
- Data cycle workflow: a PR with new FAA data every 28 days.
- GitHub Actions CI: type check, unit tests, stale `dist/` check, data file sizes, app build, install from git.
- Community docs: CONTRIBUTING, SECURITY, CHANGELOG, issue and PR templates, Dependabot for the workflow actions.

## 0.7.3 (2026-11-05)

- Two fingers never move the map, and a turn has to be clear.

## 0.7.2 (2026-11-05)

- Tilt and pinch correct themselves mid-gesture.

## 0.7.1 (2026-11-05)

- Tilt and pinch told apart by how the fingers move together.

## 0.7.0 (2026-11-05)

- Easier 3D navigation on phones; browser gestures blocked over the map.

## 0.6.0 (2026-11-05)

- IFR mode: VFR/IFR and map buttons, special use airspace only, low altitude airways at their MEA.

## 0.5.1 (2026-11-05)

- The height toggle keeps the camera; controls easier to see.

## 0.5.0 (2026-11-05)

- IFR area and low charts.

## 0.4.1 (2026-11-05)

- Airport diagram tick labels drawn as outlines are read.

## 0.4.0 (2026-11-05)

- Miami: Key West to Palm Beach.

## 0.3.1 (2026-11-04)

- Every approach fits on the map.

## 0.3.0 (2026-11-04)

- Phoenix to Tucson, chart toggle, airport tags and list, button names, 1x height.

## 0.2.0 (2026-11-04)

- Scenes and the new free-roam layout.

## 0.1.0 (2026-11-04)

- The 3D airspace viewer, moved in from instrumentready.com.
