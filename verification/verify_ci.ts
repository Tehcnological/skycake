// Layer 1 CI-safe geospatial verification gate across all 17 SkyCake regions.
// Zero proprietary dependencies. Exits non-zero if any geospatial invariant fails.
// Run: npx tsx verification/verify_ci.ts
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classAt, groundFt } from "../src/airclass.js";
import { circle, inArea, inPoly, inRing, isSurface, type AirspaceFile, type Ring } from "../src/airspace.js";
import { decodeDem, isCompressedDem } from "../src/dem.js";
import { drapeRing } from "../src/drape.js";
import { geodesicNm } from "../src/geodesic.js";
import { decodeObstacles } from "../src/obstacles.js";
import { projectionOf } from "../src/projection.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data");
const MAPS = join(ROOT, "maps");
const FT_PER_NM = 6076.115485564304;

const ccw = (a: [number, number], b: [number, number], c: [number, number]) =>
  (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
const onSeg = (a: [number, number], b: [number, number], p: [number, number]) =>
  Math.min(a[0], b[0]) - 1e-12 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-12 &&
  Math.min(a[1], b[1]) - 1e-12 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-12;
const samePt = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];

function segsIntersect(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const d1 = ccw(a, b, c), d2 = ccw(a, b, d), d3 = ccw(c, d, a), d4 = ccw(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (Math.abs(d1) < 1e-12 && onSeg(a, b, c)) return true;
  if (Math.abs(d2) < 1e-12 && onSeg(a, b, d)) return true;
  if (Math.abs(d3) < 1e-12 && onSeg(c, d, a)) return true;
  if (Math.abs(d4) < 1e-12 && onSeg(c, d, b)) return true;
  return false;
}

function ringSelfIntersects(ring: Ring): boolean {
  const n = ring.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j], d = ring[(j + 1) % n];
      if (samePt(a, c) || samePt(a, d) || samePt(b, c) || samePt(b, d)) return true;
      if (segsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function ringsIntersect(r1: Ring, r2: Ring): boolean {
  for (let i = 0; i < r1.length; i++) {
    const a = r1[i], b = r1[(i + 1) % r1.length];
    for (let j = 0; j < r2.length; j++) {
      if (segsIntersect(a, b, r2[j], r2[(j + 1) % r2.length])) return true;
    }
  }
  return false;
}

const failures: string[] = [];
let regions = 0, totalAreas = 0, totalOuter = 0, totalHoles = 0, totalDemBytes = 0, totalMaxBytes = 0;
let totalRunways = 0, totalObstacles = 0, totalObstacleBytes = 0, cifpAirportsMatched = 0, cifpAirportsTotal = 0;
let efloorChecks = 0, drapeChecks = 0;
let builtDcaMaxErrFt: number | null = null, builtDisneyMaxErrFt: number | null = null;

for (const name of readdirSync(DATA).sort()) {
  const dir = join(DATA, name);
  const jsonPath = join(dir, "area.json");
  if (!existsSync(jsonPath)) continue;
  regions++;
  const data = JSON.parse(readFileSync(jsonPath, "utf8")) as AirspaceFile;
  const demPath = join(dir, data.dem.url);
  const demBytes = readFileSync(demPath);
  totalDemBytes += demBytes.byteLength;
  if (!isCompressedDem(demBytes)) failures.push(`${name}: dem.bin is not lossless SCD1 compressed`);
  const grid = await decodeDem(demBytes);
  if (grid.length !== data.dem.nx * data.dem.ny) failures.push(`${name}: dem grid length mismatch`);

  if (!data.maxDem) {
    failures.push(`${name}: missing separate maxDem product`);
  } else {
    const maxPath = join(dir, data.maxDem.url);
    if (!existsSync(maxPath)) {
      failures.push(`${name}: missing ${data.maxDem.url}`);
    } else {
      const maxBytes = readFileSync(maxPath);
      totalMaxBytes += maxBytes.byteLength;
      const maxGrid = await decodeDem(maxBytes);
      if (maxGrid.length !== grid.length) failures.push(`${name}: maxDem length mismatch`);
      for (let i = 0; i < grid.length; i++) {
        if (maxGrid[i] < grid[i]) {
          failures.push(`${name}: maxDem[${i}] (${maxGrid[i]}) < dem[${i}] (${grid[i]})`);
          break;
        }
      }
    }
  }

  const proj = projectionOf(data);
  const [x0, z0] = proj.toMap(data.bounds.n, data.bounds.w), [x1, z1] = proj.toMap(data.bounds.s, data.bounds.e);
  const width = Math.abs(x1 - x0), depth = Math.abs(z1 - z0);
  const cx = Math.ceil((data.dem.nx - 1) / 2), cz = Math.ceil((data.dem.ny - 1) / 2);
  const drapeGrid = { width, depth, cx, cz, cw: width / cx, cd: depth / cz, lift: () => 1 };

  for (const a of data.areas) {
    totalAreas++;
    if (!a.floorRef || !a.ceilRef) failures.push(`${name}/${a.id}: missing explicit floorRef/ceilRef`);
    if (a.floor < data.ground && a.floorRef === "SFC") failures.push(`${name}/${a.id}: floor < ground unexpectedly marked SFC`);
    if (a.ceilRef === "MSL" && a.ceiling % 100 === 98) failures.push(`${name}/${a.id}: TNI double-subtracted ceiling ${a.ceiling}`);
    if (a.kind === "E700" || a.kind === "DC60") {
      if (a.ceiling !== a.floor) failures.push(`${name}/${a.id}: sheet/line ceiling ${a.ceiling} != floor ${a.floor}`);
    } else if (a.ceiling <= a.floor) {
      failures.push(`${name}/${a.id}: non-positive volume thickness (${a.floor}..${a.ceiling})`);
    }

    for (let i = 0; i < a.rings.length; i++) {
      totalOuter++;
      const outer = a.rings[i];
      if (ringSelfIntersects(outer)) failures.push(`${name}/${a.id}: self-intersecting outer ring[${i}]`);
      const hs = a.holes?.[i] ?? [];
      for (let k = 0; k < hs.length; k++) {
        totalHoles++;
        const h = hs[k];
        if (ringSelfIntersects(h)) failures.push(`${name}/${a.id}: self-intersecting hole[${i}][${k}]`);
        if (ringsIntersect(outer, h)) failures.push(`${name}/${a.id}: hole[${i}][${k}] intersects outer ring[${i}]`);
        if (!h.every((p) => inRing(p, outer))) failures.push(`${name}/${a.id}: hole[${i}][${k}] vertex outside outer ring[${i}]`);
        for (let m = k + 1; m < hs.length; m++) {
          if (ringsIntersect(h, hs[m])) failures.push(`${name}/${a.id}: hole[${i}][${k}] intersects sibling hole[${i}][${m}]`);
        }
      }
    }

    // Check SFC Class B/C/D/E areas for ghost Class G gap at centroid +200 AGL (and +800 AGL for surface Class E)
    if (["B", "C", "D", "E"].includes(a.kind) && isSurface(a, data.ground)) {
      const r0 = a.rings[0];
      const lat = r0.reduce((s, p) => s + p[0], 0) / r0.length;
      const lon = r0.reduce((s, p) => s + p[1], 0) / r0.length;
      if (inArea(a, lat, lon)) {
        const g = groundFt(data, grid, lat, lon);
        const testFt = g + 200;
        if (testFt < a.ceiling) {
          const c = classAt(data, grid, lat, lon, testFt);
          if (c.kind === "G") failures.push(`${name}/${a.id}: ghost Class G gap at ${Math.round(testFt)} MSL (+200 AGL)`);
        }
        if (a.kind === "E") {
          const c800 = classAt(data, grid, lat, lon, g + 800);
          if (c800.kind === "G") failures.push(`${name}/${a.id}: ghost Class G above surface Class E at ${Math.round(g + 800)} MSL (+800 AGL)`);
        }
      }
    }

    // Verify EFLOOR class resolution on clear interior points (under EFLOOR floor must not jump to E at 1,200 AGL if EFLOOR > g + 1200)
    if (a.kind === "EFLOOR" && a.floorRef === "MSL" && a.floor >= 4000) {
      const r = a.rings[0];
      const lats = r.map((p) => p[0]), lons = r.map((p) => p[1]);
      const [s, n, w, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
      let checked = false;
      for (let gi = 1; gi < 20 && !checked; gi++) for (let gj = 1; gj < 20 && !checked; gj++) {
        const p: [number, number] = [s + ((n - s) * gi) / 20, w + ((e - w) * gj) / 20];
        if (!inArea(a, p[0], p[1])) continue;
        const g = groundFt(data, grid, p[0], p[1]);
        if (a.floor <= g + 1500) continue;
        const blocked = data.areas.some((o) => o !== a && (["B", "C", "D", "E", "E700"].includes(o.kind) || (o.kind === "EFLOOR" && o.floor < a.floor)) && inArea(o, p[0], p[1]));
        if (blocked) continue;
        efloorChecks++;
        checked = true;
        const above = classAt(data, grid, p[0], p[1], a.floor + 200);
        if (above.kind !== "E") failures.push(`${name}/${a.id}: above EFLOOR (${a.floor + 200} MSL) returned ${above.kind}`);
      }
    }

    // Verify drapeRing fidelity on every holed area and concave Seattle E700 (zero stray triangles inside holes or outside outer)
    if (a.holes?.some((hs) => hs.length > 0) || (name === "seattle" && a.id === "e700-seattle-class-e5")) {
      for (let rIdx = 0; rIdx < a.rings.length; rIdx++) {
        const outerM = a.rings[rIdx].map(([lat, lon]) => proj.toMap(lat, lon));
        const holesM = (a.holes?.[rIdx] ?? []).map((h) => h.map(([lat, lon]) => proj.toMap(lat, lon)));
        const res = drapeRing(outerM, holesM, drapeGrid);
        drapeChecks++;
        let stray = 0;
        for (let k = 0; k < res.verts.length; k += 9) {
          const ax = res.verts[k], az = res.verts[k + 2];
          const bx = res.verts[k + 3], bz = res.verts[k + 5];
          const cxp = res.verts[k + 6], czp = res.verts[k + 8];
          const area2 = Math.abs((bx - ax) * (czp - az) - (cxp - ax) * (bz - az));
          if (area2 < 1e-8) continue;
          const mx = (ax + bx + cxp) / 3, mz = (az + bz + czp) / 3;
          if (!inPoly([mx, mz], outerM, holesM)) stray++;
        }
        if (stray > 0) failures.push(`${name}/${a.id}[${rIdx}]: drapeRing emitted ${stray} stray triangles`);
      }
    }

    // Verify built DC60 and Disneyland TFR WGS84 radial accuracy
    if (a.kind === "DC60") {
      const b = data.bounds;
      const errs = a.rings[0]
        .filter(([la, lo]) => Math.abs(la - b.s) > 1e-3 && Math.abs(la - b.n) > 1e-3 && Math.abs(lo - b.w) > 1e-3 && Math.abs(lo - b.e) > 1e-3)
        .map(([la, lo]) => Math.abs(geodesicNm(38.85944, -77.03644, la, lo) - 60) * FT_PER_NM);
      builtDcaMaxErrFt = errs.length ? Number(Math.max(...errs).toFixed(2)) : null;
      if (builtDcaMaxErrFt === null || builtDcaMaxErrFt > 15) failures.push(`${name}/DC60: max radial error ${builtDcaMaxErrFt} ft > 15 ft`);
    }
    if (a.name === "DISNEYLAND THEME PARK TFR") {
      const errs = a.rings[0].map(([la, lo]) => Math.abs(geodesicNm(33 + 48 / 60 + 5 / 3600, -(117 + 55 / 60 + 17 / 3600), la, lo) - 3) * FT_PER_NM);
      builtDisneyMaxErrFt = errs.length ? Number(Math.max(...errs).toFixed(2)) : null;
      if (builtDisneyMaxErrFt === null || builtDisneyMaxErrFt > 15) failures.push(`${name}/Disneyland TFR: max radial error ${builtDisneyMaxErrFt} ft > 15 ft`);
    }
  }

  // Verify surveyed FAA runway polygons (WP-6 Priority 1)
  if (!data.runways?.length) {
    failures.push(`${name}: missing surveyed FAA runway polygons`);
  } else {
    const rwyCenters: [number, number][] = [];
    for (let i = 0; i < data.runways.length; i++) {
      const rwy = data.runways[i];
      totalRunways++;
      if (rwy.ring.length < 3 || ringSelfIntersects(rwy.ring)) failures.push(`${name}/runway[${i}] (${rwy.id}): invalid or self-intersecting ring`);
      const clat = rwy.ring.reduce((s, p) => s + p[0], 0) / rwy.ring.length;
      const clon = rwy.ring.reduce((s, p) => s + p[1], 0) / rwy.ring.length;
      if (clat < data.bounds.s - 1e-4 || clat > data.bounds.n + 1e-4 || clon < data.bounds.w - 1e-4 || clon > data.bounds.e + 1e-4) {
        failures.push(`${name}/runway[${i}] (${rwy.id}): centroid outside bounds`);
      }
      rwyCenters.push([clat, clon]);
    }
    for (const apt of data.airports) {
      cifpAirportsTotal++;
      if (rwyCenters.some(([la, lo]) => geodesicNm(apt.lat, apt.lon, la, lo) <= 2.5)) cifpAirportsMatched++;
    }
  }

  // Verify optional FAA DOF obstacle binary layer (WP-6 Priority 2)
  if (data.obstacles) {
    const obsPath = join(dir, data.obstacles.url);
    if (!existsSync(obsPath)) {
      failures.push(`${name}: missing ${data.obstacles.url}`);
    } else {
      const obsBytes = readFileSync(obsPath);
      totalObstacleBytes += obsBytes.byteLength;
      const dec = decodeObstacles(obsBytes);
      if (dec.items.length !== data.obstacles.count) failures.push(`${name}: obstacles.bin count ${dec.items.length} != metadata ${data.obstacles.count}`);
      if (dec.minAgl < 500) failures.push(`${name}: obstacles.bin minAgl ${dec.minAgl} < 500`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.obstacles.date)) failures.push(`${name}: invalid obstacles date ${data.obstacles.date}`);
      totalObstacles += dec.items.length;
      for (const o of dec.items) {
        if (o.agl < 500) {
          failures.push(`${name}: obstacle AGL ${o.agl} < 500`);
          break;
        }
        if (o.lat < data.bounds.s - 1e-3 || o.lat > data.bounds.n + 1e-3 || o.lon < data.bounds.w - 1e-3 || o.lon > data.bounds.e + 1e-3) {
          failures.push(`${name}: obstacle (${o.lat}, ${o.lon}) outside bounds`);
          break;
        }
      }
    }
  }
}

// Cloudflare < 24 MiB file size and < 20,000 total static files check across data/ and maps/
let totalSiteFiles = 0;
for (const base of [DATA, MAPS]) {
  if (!existsSync(base)) continue;
  for (const rel of readdirSync(base, { recursive: true }) as string[]) {
    const p = join(base, rel);
    const st = statSync(p);
    if (!st.isFile()) continue;
    totalSiteFiles++;
    if (st.size > 24 * 1024 * 1024) failures.push(`${p}: exceeds 24 MiB (${(st.size / 1e6).toFixed(2)} MB)`);
  }
}
if (totalSiteFiles >= 20000) failures.push(`static file count ${totalSiteFiles} >= Cloudflare 20,000 limit`);

// Verify WGS84 geodesic circle accuracy (DCA 60 NM + Alaska 65N 60 NM)
for (const [label, lat, lon, rNm] of [["DCA", 38.85944, -77.03644, 60], ["Alaska65N", 65.0, -148.0, 60]] as const) {
  for (const [la, lo] of circle(lat, lon, rNm)) {
    const err = Math.abs(geodesicNm(lat, lon, la, lo) - rNm);
    if (err > 0.002) {
      failures.push(`geodesic circle ${label}: radial error ${err.toFixed(5)} NM > 0.002 NM`);
      break;
    }
  }
}

console.log(JSON.stringify({
  regions,
  totalAreas,
  totalOuterRings: totalOuter,
  totalHoleRings: totalHoles,
  efloorChecks,
  drapeChecks,
  builtDcaMaxErrFt,
  builtDisneyMaxErrFt,
  totalDemMB: Number((totalDemBytes / 1e6).toFixed(2)),
  totalMaxDemMB: Number((totalMaxBytes / 1e6).toFixed(2)),
  totalRunways,
  cifpAirportsWithRunway: `${cifpAirportsMatched}/${cifpAirportsTotal}`,
  totalObstacles,
  totalObstaclesKB: Number((totalObstacleBytes / 1024).toFixed(1)),
  totalSiteFiles,
  failuresCount: failures.length,
  failures: failures.slice(0, 30),
}, null, 2));

if (failures.length) process.exit(1);
