# Route planner

Status: draft for Chris's approval, 2026-12-22. Approach A (inside the map) and a ForeFlight-like layout are Chris's
choices. Everything marked "call" is a proposal. Built after the USA map (`2026-12-22-us-map-design.md`), so a route can
cross the country.

## Why

instrumentready.com is no longer being developed, so skycake grows as a general tool in SkyCake Viewer. A route planner
lets a student plan a flight in 3D and lets an instructor walk through it as an example.

## Goals

- Plan a VFR or IFR route on the map: points, altitude, airspeed, wind, fuel burn.
- See what the route crosses: a profile with terrain, airspace and the planned altitude.
- Walk through it leg by leg, with the airplane flying each leg.
- Open a prepared route from a link.

## Non-goals

- Scoring, accounts, saved route lists, filing, live weather, NOTAMs, aircraft profiles, weight and balance.
- Routes from one map to another (USA to Alaska). In a downloaded region, a route stays inside it.
- Approach guidance (localizer, glideslope, LPV, LNAV) and FAF markings: the next design.

## Anti-goals

- Looking fit for real flight planning. "Not for navigation" stays on screen with the drawer open.
- Copying ForeFlight's art, icons, colors, code or text. The arrangement is the only thing taken from it.

## Approaches

- **A. Inside free roam (picked by Chris).** Reuses search, airspace, procedures, the airplane and the link's area.
  Tight on phones, so one drawer shows one tab at a time.
- **B. A separate planner page.** More room, but a second app away from the 3D view.
- **C. Prewritten example routes only.** Smallest, but nobody can plan a route.

## Layout

A `route` button sits beside `airspace` on desktop. On phones it takes the `diagram` tab, and `diagram` moves into the
`view` sheet (call). It opens a drawer at the top of the map:

- **Points:** one chip per point, in order, each with a remove button, then a box to type an airport, VOR or fix.
- **Tabs:** `edit` (altitude, airspeed, wind, fuel burn), `navlog` (one row per leg), `profile`.
- **Totals:** distance, time and fuel, always visible, beside `walk through`.

All words are drafts until Chris rewrites them, and all go through `labels`.

## Behaviour

- **Adding points:** type an identifier, or tap the map while the drawer is open. A tap within reach of an airport, VOR or
  fix takes it; anywhere else adds a point named by its distance and direction from the nearest airport. While the drawer
  is open a tap adds a point and does not pick airspace (call).
- **Moving points:** drag a leg to insert a point, drag a point to move it. Keyboard: chips are focusable, arrow keys
  reorder, Delete removes. Every action has a non-drag way.
- **Altitude:** one cruise altitude for the route, with an optional altitude per leg.
- **Climb and descent:** drawn at a fixed gradient, stated on screen as an estimate. Time and fuel use cruise figures.
- **Heading:** magnetic, from true course, wind and variation. If wind exceeds airspeed so no heading works, the leg shows
  no result instead of a number.
- **VFR cruising altitude:** a note when the altitude does not fit 14 CFR 91.159 for the magnetic course, more than
  3,000 ft above the ground. IFR rules use 91.179.
- **IFR:** consecutive fixes on one airway take that leg's MEA, drawn in the profile, with a note when the altitude is
  below it.
- **Typed routes:** the box takes a whole route, such as `PDZ V186 VNY`, and expands each airway into its fixes. A part it
  cannot place is marked and left out, never guessed.
- **Procedures in a route:** a departure, arrival and approach can join the route's ends, by name in the box or from search.
  Their altitudes and speeds stay as published.
- **Preferred routes:** with a departure and destination set, the FAA's preferred routes between them are listed with their
  type, altitude and aircraft limits. One tap loads one. With none, nothing shows.
- **Airspace crossed:** every class B, C, D, surface E and special use area the planned line enters, at its planned
  altitude, with what `needs()` says that class requires.
- **Terrain:** a note where the line is below 1,000 ft above terrain. It is not an obstacle check, and says so.
- **Walk through:** one step per leg. The camera frames the leg, the airplane flies it, and a card gives heading,
  distance, time and airspace entered. Back, next, close. Accessibility mode places the airplane without motion.
- **Link:** `?area=phoenix&route=...` holds points, altitudes, airspeed, wind and fuel burn. It is untrusted input: check
  every value, cap the point count, ignore what is not valid. Opening it shows the route; editing updates the link.

## Data

- **Airports without instrument procedures:** from the FAA's US_Airport layer, already the airspace source's host.
  Public-use airports only (call), kept apart from `airports` so procedure code and quizzes do not see them.
- **VORs and NDBs:** all inside the bounds, not only those on airways. From the CIFP.
- **Variation:** from the CIFP airport record, stored per airport. A leg uses the airport nearest its middle.
- **Preferred routes:** the FAA's 28 day PFR file (13,197 routes in the 2026-11-26 cycle), stored per departure airport. Radial
  and distance points, such as `EMI321`, need working out. High altitude routes need jet routes, which are left out.
- New `area.json` fields are optional. Without them the planner offers what the area has.
- Needs a rebuild of every area, in the same PR or the next data cycle.

## Code

- `src/route.ts`: pure, no DOM. Legs, wind, time, fuel, airspace crossed (from `classAt`), terrain, link reading and writing.
- `src/routeui.ts`: the drawer and profile (SVG).
- `src/viewer.ts`: draws the route and lets the airplane fly a plain line. It flies only procedures today.
- `classAt` returns one area at a point, and special use airspace is not in it, so the crossing list samples both.

## Order of work

1. `route.ts` with tests, on today's data.
2. Route on the map, drawer, points, `edit` and `navlog`.
3. `profile`.
4. `walk through` and the link.
5. Data: more airports, VORs, variation.
6. Typed airways, then procedures joining the route.
7. Preferred routes.

Until step 5, headings are true and labelled so.

## Tests

- Wind triangle against hand-worked cases, including no solution.
- KCHD, KCGZ, KTUS on the Phoenix data: 84.3 NM, Chandler Class D and Tucson Class C crossed, no Class B at 5,500 ft.
- 91.159 and 91.179 at course and altitude edges.
- Link round trip, and bad links ignored.
- `PDZ V186 VNY` expands to the published fixes; an unknown fix is marked.
- How many of the low altitude and TEC preferred routes load whole, reported as a number.
- By hand: phone at 390 px with touch, keyboard only, accessibility mode.
