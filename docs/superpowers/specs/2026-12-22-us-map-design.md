# USA and Alaska maps

Status: draft for Chris's approval, 2026-12-22. "Chris" marks his decisions; "call" marks a proposal.

## Why

Regions stop at their edges. One map of the whole country lets any airport be home, lets a route cross the country, and
shows how the airspace fits together.

## Decisions (Chris, 2026-12-22)

- The start screen lists USA, then Alaska, then Hawaii, then the 16 regions, which stay as they are.
- USA and Alaska are streamed. Hawaii is an ordinary built region (PR #72).
- The country fades out at its border and coast like the regions do at their edges.
- Airspace, procedures and controls are SkyCake's own, not the throwaway test's.
- Alaska starts without IFR low charts.

## Goals

- Everything free roam does in a region works anywhere in the US: airspace, procedures, airways, search, diagram where there
  is one, tags, height, rules.
- Charts as sharp on a phone as on a desktop.
- The 16 regions and Hawaii draw and save exactly as before.

## Non-goals

- Saving USA or Alaska offline, or a "save this region" tool. Regions cover offline.
- Quizzes, practice and walkthroughs on the USA and Alaska maps. They need a whole area's data at once.
- IFR high charts and jet routes.
- The route planner. It is the next project and uses this map.

## Anti-goals

- A second viewer. One renderer draws regions and the US.
- Hosting FAA charts for the whole country, or anything that can bill.

## Facts from the test (2026-12-22)

- The FAA's ArcGIS tile services answer browser requests from other sites and are marked "For public use": `VFR_Sectional`
  (zoom 8 to 12), `VFR_Terminal` (10 to 12), `IFR_AreaLow` (7 to 12), at `tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ`.
- Alaska: sectional and terminal tiles exist; `IFR_AreaLow` is blank there.
- Sectionals have no tiles below zoom 8. Bare terrain past the chart left a hard seam across the view, so zooms 5 to 7 are shrunk
  from zoom 8 and hosted: 589 tiles, 9 MB, for the USA and Alaska.
- New tiles that snapped in looked like blurry patches while moving. They have to fade in over the tile they replace, and loading
  has to run ahead of the drag.
- Tiles can change a few days before a cycle takes effect: the terminal and IFR tiles were dated 2026-12-21, ahead of the
  2026-12-24 cycle. The service's own "updated" note was out of date, so the edition on screen cannot be known.
- The USGS live elevation service timed out repeatedly. Terrain must be ours.
- The FAA's plate PDFs do not allow other sites to read them.
- Tile sharpness has to count the screen's pixel density. Without that, phones look blurry.
- Nationwide data, compressed: Class B, C and D 0.2 MB, special use 0.1 MB, all Class E 0.7 MB, airways and fixes 0.3 MB,
  procedures 4.3 MB (14,251 at 3,058 airports).

## Approaches

- **A. One flat map in the charts' own projection (pick).** Lambert conformal conic, as on FAA sectionals: parallels 33 and 45
  for the USA, 55 and 65 for Alaska. Scale is off by 2.6% at Key West, about 1% or less across most of the country, and 1.8%
  at Utqiagvik. The viewer stays flat with height up, so airspace, picking, touch and procedures keep working. Distances
  shown in words come from latitude and longitude, never from the map.
- **B. A round Earth, as in the test.** Exact, but the viewer, picking, height scale and touch all assume flat ground.
- **C. A far view plus today's viewer up close, handing over between them.** Least change to the viewer, but two
  renderers and a visible switch.

## Design

### Projection

`viewer.ts` places everything through `X(lon)`, `Z(lat)` and `latLon(x, z)`. They become one pair, `toMap(lat, lon)` and
`toLatLon(x, z)`, given by the area: today's for regions, Lambert for the USA and Alaska. North on a Lambert map leans up to 17
degrees at the coasts, so the opening view and any camera azimuth are corrected at the view's center.

Alaska crosses the date line (Shemya is at 174 E). Longitudes there run past -180.

### Ground

- **Tiles:** a quadtree of web mercator tiles, each a small mesh bent to the map and the terrain. A tile splits when it would be
  drawn at more than about 1.6 times its own pixels, screen density included. A tile
  fades in over its parent, which draws without depth so its rougher ground can't poke through. Tiles where a drag or glide
  is heading load next, after what is on screen.
- **Far view:** our own shrunken sectional at zooms 5 to 7, rebuilt with each chart edition. With the whole country in view it
  gives way to shaded terrain, by one amount for the whole view so no seam shows.
- **Charts:** VFR is the terminal tiles where they exist over the sectional, or the sectional alone. IFR is `IFR_AreaLow`. The
  chart button lists what the map has; Alaska has no IFR chart, so IFR rules there show shaded terrain.
- **Terrain:** our own files in 2 degree blocks from USGS 3DEP, spaced like the regions, about 75 MB for the lower 48. Loaded
  near the view.
- **Fade:** a coverage mask from the USGS state outlines plus a margin over the coast and border.
- **No tiles** (offline, or the service is down): shaded terrain stays, with a short message.

### Data

`data/usa/` and `data/alaska/`, built by `npm run data`:

- `area.json`: bounds, projection, cycle, a tile source in place of chart files, and an index of airports.
- `cells/`: airspace, airways and fixes in 2 degree cells, loaded near the view. An area crossing cells has one id.
- `procedures/<id>.json`: as now, one per airport, loaded when picked. Nothing runs off this map, so no airport is left out.
- `terrain/` and one far-view elevation file.

About 4,200 files on top of today's 5,000, under Cloudflare's 20,000. Terrain is written once, not every cycle.

"Surface" in area data is one ground height per area (`ground`). Across the US that has to be each airspace's own ground, so
cell data stores it per area.

### Airspace

Near the view, as now. Farther than about 150 NM, class B and C only, as outlines (call). Loading by cell keeps the number of
drawn volumes near what a region has.

### Plates and diagrams

An airport inside a built region uses that region's plates and diagram. Elsewhere, Plate lists the airport's charts and
opens the FAA's PDF in a new tab, and Diagram does the same.

### Start screen

USA and Alaska first, without a Save button and with a word that they need a connection. All words are drafts.

### Privacy and security

- The content policy allows `connect-src https://tiles.arcgis.com`, nothing else new.
- The privacy page says that the USA and Alaska maps send map requests, with the IP address, to the FAA's map host, run by
  Esri. Regions send nothing there.
- The service worker leaves other sites' requests alone. Today it would ask for every tile again each time.

### Not for navigation

Stays on screen. The caption gives our data's cycle, and says charts are streamed from the FAA without naming an edition.

## Order of work

Each step is its own PR and leaves the regions unchanged.

1. Projection pair in the viewer, with regions pixel for pixel the same.
2. Tiles, terrain blocks, far view and fade, behind a test page.
3. Data build for USA and Alaska.
4. Loading by cell, search across the country, procedures, plates as links.
5. Start screen, privacy page, content policy, service worker.

## Checks

- Regions: screenshots before and after each step, at desktop and phone size.
- Projection: known airports against hand-worked coordinates; there and back within 1 ft; scale error within 3%.
- A region's airport, airspace and procedures, compared with the same ones on the USA map.
- Frame time on the test tour with the processor slowed: 95th percentile under 17 ms at phone size.
- On a 12 Mbps connection, quick drags at phone size show no seam and no blurry patch 120 ms after a finger lifts.
- Tiles blocked: the map still opens and says so.
- File count under 15,000 and no file over 24 MiB, checked in CI.
- Chris on a real phone after steps 2 and 4.

## Risks

- **The tile service** can slow, change or stop. The regions do not depend on it.
- **Charts ahead of our data** for a few days each cycle.
- **Repo size:** about 75 MB once for terrain, plus growth each cycle. Sites that install skycake download it too. If that
  hurts, USA data moves to the skycake.app build alone.
