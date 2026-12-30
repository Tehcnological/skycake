# USA and Alaska maps

Status: look approved by Chris on the test page (v12), 2026-12-25. Chart hosting awaits his word. "Chris" marks his decisions; "call" marks a proposal.

## Why

Regions stop at their edges. One map of the whole country lets any airport be home, lets a route cross the country, and
shows how the airspace fits together.

## Decisions (Chris, 2026-12-22)

- The start screen lists USA, then Alaska, then Hawaii, then the 16 regions, which stay as they are.
- USA and Alaska are streamed. Hawaii is an ordinary built region (PR #72).
- The country fades out at its border and coast like the regions do at their edges.
- Airspace, procedures and controls are SkyCake's own, not the throwaway test's.
- ~~Alaska starts without IFR low charts.~~ Replaced 2026-12-25 by parity, below.

After trying the test page (2026-12-25):

- USA and Alaska load separately; the picker chooses one.
- The chart stays on at every distance. Bare terrain never shows. The farthest view is the whole map.
- Ground past the FAA's charts is white, water is plain water. No terrain colors there.
- The Gulf keeps all the chart the FAA has, insets included (the second Tampa stays).
- Land is never darkened; the fade is smooth at every distance; airspace fades with it.

Parity (Chris, 2026-12-25, after the ground was merged): "i want all of the features to have parity". This replaces anything
below that gives the USA and Alaska less than a region:

- **Airspace from far out:** every kind a region shows, not only Class B and C. Far away it is drawn from one joined, simplified
  shape per kind.
- **Plates and diagrams:** built in for every airport, in the plate panel and on the map. No links out to PDFs. The 2026-12-24
  d-TPP has 15,320 procedure PDFs and 932 diagrams; at the regions' 83 KB a page that is about 1.5 GB.
- **IFR low in Alaska:** the tile service is blank there, but the FAA publishes the sheets as files (ENR_AKL01 to 04), which
  the region build already knows how to read.
- **Quizzes, practice and walkthroughs:** work on the maps, drawing on the airspace around the airport or view in question.
- **Offline:** regions only. "for now, only the regions get downloads. the usa is live only" (Chris, 2026-12-25).
- **Hosting:** more free Cloudflare Pages sites as needed (Chris, 2026-12-25).

## Goals

- Everything free roam does in a region works anywhere in the US: airspace, procedures, airways, search, diagram where there
  is one, tags, height, rules.
- Charts as sharp on a phone as on a desktop.
- The 16 regions and Hawaii draw and save exactly as before.

## Non-goals

- IFR high charts and jet routes.
- The route planner. It is the next project and uses this map.

## Anti-goals

- A second viewer. One renderer draws regions and the US.
- Anything that can bill.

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
- The FAA's tiles below zoom 12 are shrunk by dropping pixels, so lettering is speckled. Only zoom 12 is clean. Tiles averaged
  down from it are clean at every distance, and that is what Chris approved. Ours, 512 pixels, webp quality 82: about 16,000
  files and 1 GB for zooms 4 to 10 of the lower 48, none over 150 KB.
- See-through ground shows every overlap: tile edges and tiles being swapped flashed on 20 to 25% of the screen at the coast.
  Darkening to the page color, drawn solid, brought that to 0%.
- Showing a sharper level sooner cost up to 40% more data and looked no better.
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

- **Tiles:** a quadtree of web mercator tiles from zoom 4, each 512 pixels on a small mesh bent to the map and the terrain. A
  tile splits when it would be drawn wider than 614 of the screen's own pixels, density included, up to 3x; density drops to
  2x if frames stay slow. A tile fades in over its parent in 0.22 s. Quarters of the parent already covered sink below the
  finer ground, so the parent keeps its depth. Tiles where a drag or glide is heading load next.
- **Where they come from:** zooms 4 to 10 are ours, built from the FAA's sectional files and hosted (below). Zoom 11 is four
  of the FAA's own zoom 12 tiles, straight from its service. A missing FAA tile means no chart there; any other failure keeps
  what is drawn and tries again.
- **Memory:** a download nobody needs for 20 frames stops. Past 110 tiles held, the longest unseen go first.
- **Charts:** VFR is the terminal tiles where they exist over the sectional, or the sectional alone. IFR is `IFR_AreaLow`. The
  chart button lists what the map has; Alaska has no IFR chart, so IFR rules there keep the sectional.
- **Terrain:** our own files in 2 degree blocks from USGS GMTED2010, 30 arc-seconds apart, under 50 MB for both
  maps. Loaded near the view. Regions keep their finer terrain; the approved test page used coarser than this.
- **Fade:** a small picture per map with two values a point, sampled per pixel. Strength: full to 12 NM off land, gone by 70,
  measured in the Gulf from the end of the FAA's chart instead of from land. Markings: full on US land, easing out over the
  last 30 NM of chart (10 in the Gulf). Land comes from the USGS state outlines. The ground is mixed toward the page color
  and drawn solid, never see-through. Airspace takes the same strength.
- **No tiles** (offline, or the service is down): white ground and plain water stay, with a short message.

### Data

`data/usa/` and `data/alaska/`, built by `npm run data`:

- `area.json`: bounds, projection, cycle, a tile source in place of chart files, and an index of airports.
- `cells/`: airspace, airways and fixes in 2 degree cells, loaded near the view. An area crossing cells has one id.
- `procedures/<id>.json`: as now, one per airport, loaded when picked. Nothing runs off this map, so no airport is left out.
- `terrain/`, one far-view elevation file and the fade picture.

About 4,200 files on top of today's 5,000, under Cloudflare's 20,000. Terrain is written once, not every cycle.

"Surface" in area data is one ground height per area (`ground`). Across the US that has to be each airspace's own ground, so
cell data stores it per area.

### Chart hosting

Our tiles go to a second free Cloudflare Pages site, charts only, because with SkyCake Viewer's 5,000 files they would pass the
20,000 a site may hold. They are built and uploaded by a workflow every 56 days and are never committed. Alaska stops at zoom 9,
which that far north is as sharp as zoom 10 in the south.

The build reads the FAA's sectional files, not its tiles, and cuts each chart at its neatline. That also removes the thin white
lines where two charts meet.

### Airspace

Near the view, as now. Farther than about 150 NM, class B and C only, as outlines (call). Loading by cell keeps the number of
drawn volumes near what a region has.

### Plates and diagrams

An airport inside a built region uses that region's plates and diagram. Elsewhere, Plate lists the airport's charts and
opens the FAA's PDF in a new tab, and Diagram does the same.

### Start screen

USA and Alaska first, without a Save button and with a word that they need a connection. All words are drafts.

### Privacy and security

- The content policy allows `connect-src` to `https://tiles.arcgis.com` and the chart site, nothing else new.
- The privacy page says that the USA and Alaska maps send map requests, with the IP address, to the FAA's map host, run by
  Esri. Regions send nothing there.
- The service worker leaves other sites' requests alone. Today it would ask for every tile again each time.

### Not for navigation

Stays on screen. The caption gives our data's cycle and our charts' edition. The closest view's charts come from the FAA's service,
whose edition cannot be known.

## Order of work

Each step is its own PR and leaves the regions unchanged.

1. Projection pair in the viewer, with regions pixel for pixel the same.
2. Chart tiles, terrain blocks, fade and the ground that draws them, behind a test page.
3. Data build for USA and Alaska.
4. Loading by cell, search across the country, procedures, plates as links.
5. Start screen, privacy page, content policy, service worker.

## Checks

- Regions: screenshots before and after each step, at desktop and phone size.
- Projection: known airports against hand-worked coordinates; there and back within 1 ft; scale error within 3%.
- A region's airport, airspace and procedures, compared with the same ones on the USA map.
- Loading at identical camera positions, slowed connection, against the same frames fully loaded: brightness off by more than 18
  of 255 for under 0.2% of screen-time, coast included.
- Frame time on the test tour with the processor slowed: 95th percentile under 17 ms at phone size.
- On a 12 Mbps connection, quick drags at phone size show no seam and no blurry patch 120 ms after a finger lifts.
- Tiles blocked: the map still opens and says so.
- File count under 15,000 and no file over 24 MiB, checked in CI.
- Chris on a real phone after steps 2 and 4.

## Risks

- **The tile service** can slow, change or stop. The regions do not depend on it.
- **Charts ahead of our data** for a few days each cycle.
- **Chart uploads:** about 1 GB every 56 days. If the site's file limit is reached, zoom 10 becomes one 1,024 pixel tile per four.
- **Repo size:** under 50 MB once for terrain, plus growth each cycle. Sites that install skycake download it too. If that
  hurts, USA data moves to the skycake.app build alone.
