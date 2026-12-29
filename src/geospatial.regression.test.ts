// Regression tests reproducing every geospatial defect identified in the 17-region audit
// before implementing WP-1 through WP-5. Verified against independent WGS84 geodesy
// (cross-checked with MATLAB R2026b Mapping Toolbox and ArcGIS Pro 3.8 ArcPy) and FAA ADDS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { classAt, groundFt, needs } from "./airclass.js";
import { areaCeilingHundreds, areaFloorHundreds, circle, classKind, hundreds, inArea, inRing, type AirspaceFile, type Area, type Ring } from "./airspace.js";
import { nm } from "./cifp.js";
import { decodeDem } from "./dem.js";
import { generate, seeded } from "./generate.js";
import type { Procedure } from "./procedure.js";
import { LABELS } from "./ui.js";

async function loadRegion(name: string): Promise<{ data: AirspaceFile; grid: Int16Array; maxGrid: Int16Array | null }> {
  const data = JSON.parse(readFileSync(new URL(`../data/${name}/area.json`, import.meta.url), "utf8")) as AirspaceFile;
  const grid = await decodeDem(readFileSync(new URL(`../data/${name}/${data.dem.url}`, import.meta.url)));
  const maxUrl = data.maxDem ? new URL(`../data/${name}/${data.maxDem.url}`, import.meta.url) : null;
  const maxGrid = maxUrl && existsSync(maxUrl) ? await decodeDem(readFileSync(maxUrl)) : null;
  return { data, grid, maxGrid };
}

/** Independent check for proper segment-segment self-intersection inside a ring. */
function hasSelfIntersection(ring: Ring): boolean {
  const n = ring.length;
  if (n < 4) return false;
  const ccw = (a: [number, number], b: [number, number], c: [number, number]) =>
    (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
  const onSeg = (a: [number, number], b: [number, number], p: [number, number]) =>
    Math.min(a[0], b[0]) - 1e-12 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-12 &&
    Math.min(a[1], b[1]) - 1e-12 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-12;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j], d = ring[(j + 1) % n];
      const d1 = ccw(a, b, c), d2 = ccw(a, b, d), d3 = ccw(c, d, a), d4 = ccw(c, d, b);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
      // Collinear overlapping bridge along a clip edge (Sutherland-Hodgman zero-width bridge).
      if (Math.abs(d1) < 1e-12 && Math.abs(d2) < 1e-12) {
        if ((onSeg(a, b, c) && !(c[0] === a[0] && c[1] === a[1]) && !(c[0] === b[0] && c[1] === b[1])) ||
            (onSeg(a, b, d) && !(d[0] === a[0] && d[1] === a[1]) && !(d[0] === b[0] && d[1] === b[1]))) return true;
      }
    }
  }
  return false;
}

test("WP-1A: SFC Class D uses point-local terrain, not regional scalar data.ground (Bullhead City & Pueblo)", async () => {
  const lv = await loadRegion("las-vegas");
  const bullhead = lv.data.areas.find((a) => a.id === "d-bullhead-city-class-d")!;
  const clat = bullhead.rings[0].reduce((s, p) => s + p[0], 0) / bullhead.rings[0].length;
  const clon = bullhead.rings[0].reduce((s, p) => s + p[1], 0) / bullhead.rings[0].length;
  const g = groundFt(lv.data, lv.grid, clat, clon);
  assert.ok(g < 1000, `Bullhead City terrain expected < 1000 ft, got ${g}`);
  const c = classAt(lv.data, lv.grid, clat, clon, 1500);
  assert.equal(c.kind, "D", `1,500 MSL (${Math.round(1500 - g)} AGL) over Bullhead City must be Class D`);
  assert.equal(needs(c, 1500).radio, true);

  const den = await loadRegion("denver");
  const pueblo = den.data.areas.find((a) => a.id === "d-pueblo-class-d")!;
  const plat = pueblo.rings[0].reduce((s, p) => s + p[0], 0) / pueblo.rings[0].length;
  const plon = pueblo.rings[0].reduce((s, p) => s + p[1], 0) / pueblo.rings[0].length;
  const pg = groundFt(den.data, den.grid, plat, plon);
  const pc = classAt(den.data, den.grid, plat, plon, 5100);
  assert.equal(pc.kind, "D", `5,100 MSL (${Math.round(5100 - pg)} AGL) over Pueblo must be Class D`);
  assert.equal(needs(pc, 5100).radio, true);
});

test("WP-1B: non-SFC Las Vegas MOAs with floor <= data.ground are not labeled SFC", async () => {
  const lv = await loadRegion("las-vegas");
  for (const name of ["SILVER NORTH MOA", "SHOSHONE MOA", "DESERT MOA"]) {
    const matches = lv.data.areas.filter((a) => a.kind === "MOA" && a.name === name && a.floor < lv.data.ground);
    for (const a of matches) {
      assert.notEqual(a.floorRef, "SFC", `${a.id} has non-SFC floor ${a.floor} ft`);
      assert.notEqual(hundreds(a.floor, lv.data.ground, a.floorRef), "SFC", `${a.id} must not format as SFC`);
    }
  }
});

test("WP-1C: EFLOOR nonstandard Class E floors are honored by classAt() (Hawaii & Phoenix)", async () => {
  const hi = await loadRegion("hawaii");
  const ef = hi.data.areas.find((a) => a.kind === "EFLOOR" && a.floor === 5500)!;
  const r = ef.rings[0];
  const lats = r.map((p) => p[0]), lons = r.map((p) => p[1]);
  const [s, n, w, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  let pt: [number, number] | null = null;
  for (let i = 1; i < 40 && !pt; i++) for (let j = 1; j < 40 && !pt; j++) {
    const p: [number, number] = [s + ((n - s) * i) / 40, w + ((e - w) * j) / 40];
    if (inArea(ef, p[0], p[1]) && !hi.data.areas.some((a) => a !== ef && (["B", "C", "D", "E", "E700"].includes(a.kind) || (a.kind === "EFLOOR" && a.floor < 5500)) && inArea(a, p[0], p[1]))) pt = p;
  }
  assert.ok(pt, "found clear Hawaii 5,500 MSL EFLOOR point");
  assert.equal(classAt(hi.data, hi.grid, pt![0], pt![1], 3000).kind, "G", "3,000 MSL under 5,500 MSL EFLOOR must be Class G");
  assert.equal(classAt(hi.data, hi.grid, pt![0], pt![1], 6000).kind, "E", "6,000 MSL above 5,500 MSL EFLOOR must be Class E");
});

test("WP-2A: DFW E700 interior cutout hole is excluded from E700 classification", async () => {
  const dfw = await loadRegion("dallas-fort-worth");
  const e700 = dfw.data.areas.find((a) => a.id === "e700-dallas-fort-worth-class-e5")!;
  // Coordinates of the published interior cutout inside DFW Class E5 (verified against FAA ADDS).
  const [hlat, hlon] = [32.4898, -97.4543];
  const g = groundFt(dfw.data, dfw.grid, hlat, hlon);
  assert.equal(classAt(dfw.data, dfw.grid, hlat, hlon, g + 900).kind, "G", "point inside DFW E700 hole at +900 AGL must be Class G");
  assert.ok(e700.holes && e700.holes.some((hs) => hs.length > 0), "DFW E700 must store its cutout in holes");
});

test("WP-4: separate representative DEM and conservative maxDem invariants across all 17 regions", async () => {
  for (const name of readdirSync(new URL("../data/", import.meta.url))) {
    const file = new URL(`../data/${name}/area.json`, import.meta.url);
    if (!existsSync(file)) continue;
    const { data, grid, maxGrid } = await loadRegion(name);
    assert.ok(data.maxDem && maxGrid, `${name}: missing separate maxDem product`);
    assert.equal(maxGrid.length, grid.length, `${name}: maxDem length mismatch`);
    for (let i = 0; i < grid.length; i++) {
      assert.ok(maxGrid[i] >= grid[i], `${name}: maxDem[${i}]=${maxGrid[i]} < dem[${i}]=${grid[i]}`);
    }
  }
});

test("WP-2B: no self-intersecting rings (outer or holes) exist across all 17 built regions", () => {
  const bad: string[] = [];
  for (const name of readdirSync(new URL("../data/", import.meta.url))) {
    const file = new URL(`../data/${name}/area.json`, import.meta.url);
    if (!existsSync(file)) continue;
    const f = JSON.parse(readFileSync(file, "utf8")) as AirspaceFile;
    for (const a of f.areas) {
      a.rings.forEach((r, i) => {
        if (hasSelfIntersection(r)) bad.push(`${name}/${a.id}[${i}]`);
      });
      a.holes?.forEach((hs, i) => {
        hs.forEach((h, k) => {
          if (hasSelfIntersection(h)) bad.push(`${name}/${a.id}.holes[${i}][${k}]`);
        });
      });
    }
  }
  assert.deepEqual(bad, [], `found self-intersecting rings: ${bad.join(", ")}`);
});

test("Review C1: Class E surface areas do not create ghost Class G at +800 AGL, and E2 with 700 SFC is E700", async () => {
  // CLASS_E2 with 700 ft SFC floor (Long Island MacArthur) must map to E700, not zero-thickness surface E.
  assert.equal(classKind("E", "CLASS_E2", 700, "SFC"), "E700");
  assert.equal(classKind("E", "CLASS_E2", 0, "SFC"), "E");

  for (const [region, id] of [
    ["las-vegas", "e-las-vegas-class-e4"],
    ["los-angeles", "e-san-nicolas-island-nolf-class-e4"],
    ["hawaii", "e-honolulu-international-airport-class-e3a"],
  ] as const) {
    const { data, grid } = await loadRegion(region);
    const a = data.areas.find((x) => x.id === id);
    assert.ok(a, `expected ${region}/${id}`);
    const r0 = a!.rings[0];
    const lat = r0.reduce((s, p) => s + p[0], 0) / r0.length;
    const lon = r0.reduce((s, p) => s + p[1], 0) / r0.length;
    if (inArea(a!, lat, lon)) {
      const g = groundFt(data, grid, lat, lon);
      assert.notEqual(classAt(data, grid, lat, lon, g + 800).kind, "G", `${region}/${id} must not be Class G at +800 AGL`);
    }
  }
});

test("Review H3/H4/H5: vertical refs preserved in generate.find(), hundreds() AGL tags, and no TNI 98-ft ceilings", async () => {
  // H5: hundreds() must display explicit AGL instead of raw MSL proxy numbers.
  const a685: Area = { id: "a-685", kind: "A", name: "A-685", floor: 1026, ceiling: 4500, floorRef: "SFC", ceilRef: "AGL", ceilAgl: 700, rings: [[[34, -84], [34.1, -84], [34.1, -83.9]]] };
  assert.equal(areaCeilingHundreds(a685, 1026), "700 AGL");
  assert.equal(areaFloorHundreds({ ...a685, floor: 1200, floorRef: "AGL", floorAgl: 100 }, 2181), "100 AGL");

  // H3: generate("find") must preserve UNLTD and AGL in answer facts.
  const lv = await loadRegion("las-vegas");
  const unltdR = lv.data.areas.find((a) => a.kind === "R" && a.ceilRef === "UNLTD");
  assert.ok(unltdR, "expected UNLTD restricted area in las-vegas");
  const singleData: AirspaceFile = { ...lv.data, areas: [unltdR!] };
  const q = generate("find", { data: singleData, grid: lv.grid, procedures: [], ask: LABELS.ask }, seeded(1));
  assert.ok(q?.facts?.includes("UNLTD"), `expected UNLTD in find() facts, got: ${q?.facts}`);

  // H4: no built MSL area across all 17 regions may have a TNI double-subtracted ceiling ending in 98.
  for (const name of readdirSync(new URL("../data/", import.meta.url))) {
    const file = new URL(`../data/${name}/area.json`, import.meta.url);
    if (!existsSync(file)) continue;
    const f = JSON.parse(readFileSync(file, "utf8")) as AirspaceFile;
    for (const a of f.areas) {
      if (a.ceilRef === "MSL") assert.notEqual(a.ceiling % 100, 98, `${name}/${a.id} has double-subtracted TNI ceiling ${a.ceiling}`);
    }
  }
});

test("WP-3: circle() and nm() match MATLAB R2026b WGS84 ellipsoidal reference within 0.002 NM", () => {
  // Reference points computed by MATLAB R2026b Mapping Toolbox wgs84Ellipsoid('meter') / reckon / distance:
  // reckon(38.85944, -77.03644, 60*1852, 45, wgs84Ellipsoid('meter')) -> [39.56362556, -76.12210800]
  const dca = circle(38.85944, -77.03644, 60);
  // Azimuth 45 deg is index 15 (15 * 3 deg = 45 deg)
  const [lat45, lon45] = dca[15];
  assert.ok(Math.abs(lat45 - 39.56362556) < 0.0001, `DCA az 45 lat ${lat45} vs MATLAB 39.56363`);
  assert.ok(Math.abs(lon45 - -76.12210800) < 0.0001, `DCA az 45 lon ${lon45} vs MATLAB -76.12211`);

  // Distance reference from MATLAB R2026b: distance(38.85944, -77.03644, 39.56655, -76.12687, wgs84Ellipsoid('meter')) / 1852 = 59.96556363 NM
  const d = nm(38.85944, -77.03644, 39.56655, -76.12687);
  assert.ok(Math.abs(d - 59.96556363) < 0.001, `nm() returned ${d}, MATLAB WGS84 reference is 59.96556363`);

  // High-latitude 60 NM ring (Alaska 65N): every vertex must be 60.000 +/- 0.002 NM from center
  const ak = circle(65.0, -148.0, 60);
  for (const [la, lo] of ak) {
    const r = nm(65.0, -148.0, la, lo);
    assert.ok(Math.abs(r - 60.0) < 0.002, `Alaska 65N radius ${r} NM deviates from 60.0 NM`);
  }
});

test("every region's procedure files are built by the v2 parser: curved legs and conditional legs are marked", () => {
  for (const id of readdirSync("data")) {
    const paths = readdirSync(`data/${id}/procedures`).flatMap((f) => (JSON.parse(readFileSync(`data/${id}/procedures/${f}`, "utf8")) as Procedure[]).flatMap((p) => p.paths));
    assert.ok(paths.some((p) => p.spans?.length) && paths.some((p) => p.status === "conditional" || p.spans?.some((s) => s.status === "conditional")), id);
  }
});
