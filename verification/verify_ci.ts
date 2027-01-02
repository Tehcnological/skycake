// Layer 1 CI-safe geospatial verification gate across all 17 SkyCake regions and both national maps (USA, Alaska).
// Zero proprietary dependencies. Exits non-zero if any geospatial invariant fails.
// Run: npx tsx verification/verify_ci.ts
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classAt, groundFt } from "../src/airclass.js";
import { circle, groundOf, inArea, inPoly, inRing, isSurface, type AirspaceFile, type Area, type Ring } from "../src/airspace.js";
import { decodeDem, isCompressedDem } from "../src/dem.js";
import { drapeRing } from "../src/drape.js";
import { FT_PER_NM, geodesicArcPoints, geodesicDirect, geodesicNm, geodesicRayCircleIntersection, geodesicRayIntersection } from "../src/geodesic.js";
import { decodeObstacles } from "../src/obstacles.js";
import { projectionOf } from "../src/projection.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data");
const MAPS = join(ROOT, "maps");

const ccw = (a: [number, number], b: [number, number], c: [number, number]) =>
  (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
const onSeg = (a: [number, number], b: [number, number], p: [number, number]) =>
  Math.min(a[0], b[0]) - 1e-12 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-12 &&
  Math.min(a[1], b[1]) - 1e-12 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-12;
const samePt = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];

function segsIntersect(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  if (
    Math.max(a[0], b[0]) < Math.min(c[0], d[0]) - 1e-12 ||
    Math.max(c[0], d[0]) < Math.min(a[0], b[0]) - 1e-12 ||
    Math.max(a[1], b[1]) < Math.min(c[1], d[1]) - 1e-12 ||
    Math.max(c[1], d[1]) < Math.min(a[1], b[1]) - 1e-12
  ) {
    return false;
  }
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
let regions = 0, nationalMaps = 0;
let totalAreas = 0, totalOuter = 0, totalHoles = 0, totalDemBytes = 0, totalMaxBytes = 0;
let nationalAreas = 0, nationalOuter = 0, nationalHoles = 0, nationalBlocksChecked = 0;
let totalObstacles = 0, totalObstacleBytes = 0;
let efloorChecks = 0, drapeChecks = 0;
let builtDcaMaxErrFt: number | null = null, builtDisneyMaxErrFt: number | null = null;

// Optional FAA DOF obstacle binary layer: the regions' and the maps'.
function checkObstacles(name: string, dir: string, data: AirspaceFile) {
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

function checkDrapeArea(
  label: string,
  a: Area,
  proj: ReturnType<typeof projectionOf>,
  fixedGrid?: { width: number; depth: number; cx: number; cz: number; cw: number; cd: number; lift: () => number },
) {
  for (let rIdx = 0; rIdx < a.rings.length; rIdx++) {
    const outerM = a.rings[rIdx].map(([lat, lon]) => proj.toMap(lat, lon));
    const holesM = (a.holes?.[rIdx] ?? []).map((h) => h.map(([lat, lon]) => proj.toMap(lat, lon)));
    let res;
    let checkOuter = outerM;
    let checkHoles = holesM;
    if (fixedGrid) {
      res = drapeRing(outerM, holesM, fixedGrid);
    } else {
      // National map ring-local draping grid (mirrors src/viewer.ts drape()).
      const xs = outerM.map((p) => p[0]), zs = outerM.map((p) => p[1]);
      const x0 = Math.min(...xs), z0 = Math.min(...zs);
      const c = Math.max(1.5, (Math.max(...xs) - x0) / 16, (Math.max(...zs) - z0) / 16);
      const nx = Math.ceil((Math.max(...xs) - x0) / c) || 1;
      const nz = Math.ceil((Math.max(...zs) - z0) / c) || 1;
      const ox = x0 + (nx * c) / 2, oz = z0 + (nz * c) / 2;
      const shift = (r: number[][]) => r.map(([x, z]) => [x - ox, z - oz]);
      checkOuter = shift(outerM);
      checkHoles = holesM.map(shift);
      res = drapeRing(checkOuter, checkHoles, { width: nx * c, depth: nz * c, cx: nx, cz: nz, cw: c, cd: c, lift: () => 1 });
    }
    drapeChecks++;
    let stray = 0;
    for (let k = 0; k < res.verts.length; k += 9) {
      const ax = res.verts[k], az = res.verts[k + 2];
      const bx = res.verts[k + 3], bz = res.verts[k + 5];
      const cxp = res.verts[k + 6], czp = res.verts[k + 8];
      const area2 = Math.abs((bx - ax) * (czp - az) - (cxp - ax) * (bz - az));
      if (area2 < 1e-8) continue;
      const mx = (ax + bx + cxp) / 3, mz = (az + bz + czp) / 3;
      if (!inPoly([mx, mz], checkOuter, checkHoles)) stray++;
    }
    if (stray > 0) failures.push(`${label}[${rIdx}]: drapeRing emitted ${stray} stray triangles`);
  }
}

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
    if (a.kind === "EFLOOR" && a.floorRef === "SFC") {
      failures.push(`${name}/${a.id}: EFLOOR unexpectedly marked SFC`);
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
      checkDrapeArea(`${name}/${a.id}`, a, proj, drapeGrid);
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

  checkObstacles(name, dir, data);
}

// National maps (maps/usa, maps/alaska): full airspace topology, vertical refs, EFLOOR/ghost-G, drapeRing edge cases,
// lossless SCD1 far.bin/max-far.bin + terrain/ vs terrain-max/ blocks, and obstacles.
const NATIONAL_DRAPE_EDGE_IDS = new Set(["e700-missoula-class-e5-37-37", "e700-grand-marais-class-e5"]);
for (const name of readdirSync(MAPS).sort()) {
  const dir = join(MAPS, name);
  const jsonPath = join(dir, "area.json");
  if (!existsSync(jsonPath)) continue;
  nationalMaps++;
  const data = JSON.parse(readFileSync(jsonPath, "utf8")) as AirspaceFile;
  if (!data.obstacles) failures.push(`maps/${name}: no obstacles`);
  checkObstacles(`maps/${name}`, dir, data);

  // Coarse far.bin & max-far.bin + maxDem metadata presence
  const farPath = join(dir, data.dem.url);
  const farBytes = readFileSync(farPath);
  if (!isCompressedDem(farBytes)) failures.push(`maps/${name}: ${data.dem.url} is not lossless SCD1 compressed`);
  const farGrid = await decodeDem(farBytes);
  if (farGrid.length !== data.dem.nx * data.dem.ny) failures.push(`maps/${name}: far grid length mismatch`);

  if (!data.maxDem) {
    failures.push(`maps/${name}: missing maxDem metadata`);
  } else {
    const maxFarPath = join(dir, data.maxDem.url);
    if (!existsSync(maxFarPath)) {
      failures.push(`maps/${name}: missing ${data.maxDem.url}`);
    } else {
      const maxFarBytes = readFileSync(maxFarPath);
      if (!isCompressedDem(maxFarBytes)) failures.push(`maps/${name}: ${data.maxDem.url} is not lossless SCD1 compressed`);
      const maxFarGrid = await decodeDem(maxFarBytes);
      if (maxFarGrid.length !== farGrid.length) failures.push(`maps/${name}: maxDem length mismatch`);
      for (let i = 0; i < farGrid.length; i++) {
        if (maxFarGrid[i] < farGrid[i]) {
          failures.push(`maps/${name}: max-far[${i}] (${maxFarGrid[i]}) < far[${i}] (${farGrid[i]})`);
          break;
        }
      }
    }
  }

  // Fine 2-degree terrain/ vs terrain-max/ blocks: lossless SCD1 & max >= dem (batched in parallel for fast CI)
  const tDir = join(dir, "terrain"), tmaxDir = join(dir, "terrain-max");
  if (!existsSync(tDir) || !existsSync(tmaxDir)) {
    failures.push(`maps/${name}: missing terrain/ or terrain-max/ directory`);
  } else {
    const tFiles = readdirSync(tDir).filter((f) => f.endsWith(".bin")).sort();
    const BATCH = 32;
    for (let bi = 0; bi < tFiles.length; bi += BATCH) {
      await Promise.all(
        tFiles.slice(bi, bi + BATCH).map(async (f) => {
          const repBytes = readFileSync(join(tDir, f));
          const maxPath = join(tmaxDir, f);
          if (!existsSync(maxPath)) {
            failures.push(`maps/${name}: missing terrain-max/${f}`);
            return;
          }
          const maxBytes = readFileSync(maxPath);
          if (!isCompressedDem(repBytes) || !isCompressedDem(maxBytes)) {
            failures.push(`maps/${name}: terrain block ${f} is not lossless SCD1 compressed`);
          }
          const [rep, hi] = await Promise.all([decodeDem(repBytes), decodeDem(maxBytes)]);
          if (rep.length !== hi.length) {
            failures.push(`maps/${name}: terrain block ${f} length mismatch`);
            return;
          }
          nationalBlocksChecked++;
          for (let i = 0; i < rep.length; i++) {
            if (hi[i] < rep[i]) {
              failures.push(`maps/${name}: terrain-max/${f}[${i}] (${hi[i]}) < terrain/${f}[${i}] (${rep[i]})`);
              break;
            }
          }
        }),
      );
    }
  }

  const proj = projectionOf(data);
  const sfcAreas = data.areas.filter((a) => ["B", "C", "D", "E"].includes(a.kind) && isSurface(a, groundOf(a, data)));
  const efloorAreas = data.areas.filter((a) => a.kind === "EFLOOR" && a.floorRef === "MSL" && a.floor >= 4000);
  // Precompute bbox index for fast point queries across 6,244 areas.
  const boxes = data.areas.map((a) => {
    let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
    for (const r of a.rings) for (const [la, lo] of r) {
      if (la < s) s = la; if (la > n) n = la;
      if (lo < w) w = lo; if (lo > e) e = lo;
    }
    return { a, s, n, w, e };
  });
  const localSubset = (lat: number, lon: number): AirspaceFile => ({
    ...data,
    areas: boxes.filter((b) => lat >= b.s && lat <= b.n && lon >= b.w && lon <= b.e).map((b) => b.a),
  });

  for (const a of data.areas) {
    nationalAreas++;
    if (!a.floorRef || !a.ceilRef) failures.push(`maps/${name}/${a.id}: missing explicit floorRef/ceilRef`);
    if (a.ceilRef === "MSL" && a.ceiling % 100 === 98) failures.push(`maps/${name}/${a.id}: TNI double-subtracted ceiling ${a.ceiling}`);
    if (a.kind === "E700" || a.kind === "DC60") {
      if (a.ceiling !== a.floor) failures.push(`maps/${name}/${a.id}: sheet/line ceiling ${a.ceiling} != floor ${a.floor}`);
    } else if (a.ceiling <= a.floor) {
      failures.push(`maps/${name}/${a.id}: non-positive volume thickness (${a.floor}..${a.ceiling})`);
    }
    if (a.kind === "EFLOOR" && a.floorRef === "SFC") {
      failures.push(`maps/${name}/${a.id}: EFLOOR unexpectedly marked SFC`);
    }

    for (let i = 0; i < a.rings.length; i++) {
      nationalOuter++;
      const outer = a.rings[i];
      if (ringSelfIntersects(outer)) failures.push(`maps/${name}/${a.id}: self-intersecting outer ring[${i}]`);
      const hs = a.holes?.[i] ?? [];
      for (let k = 0; k < hs.length; k++) {
        nationalHoles++;
        const h = hs[k];
        if (ringSelfIntersects(h)) failures.push(`maps/${name}/${a.id}: self-intersecting hole[${i}][${k}]`);
        if (ringsIntersect(outer, h)) failures.push(`maps/${name}/${a.id}: hole[${i}][${k}] intersects outer ring[${i}]`);
        if (!h.every((p) => inRing(p, outer))) failures.push(`maps/${name}/${a.id}: hole[${i}][${k}] vertex outside outer ring[${i}]`);
        for (let m = k + 1; m < hs.length; m++) {
          if (ringsIntersect(h, hs[m])) failures.push(`maps/${name}/${a.id}: hole[${i}][${k}] intersects sibling hole[${i}][${m}]`);
        }
      }
    }

    if (a.holes?.some((hs) => hs.length > 0) || NATIONAL_DRAPE_EDGE_IDS.has(a.id)) {
      checkDrapeArea(`maps/${name}/${a.id}`, a, proj);
    }
  }

  // Ghost Class G check on national SFC B/C/D/E areas
  for (const a of sfcAreas) {
    const r0 = a.rings[0];
    const lat = r0.reduce((s, p) => s + p[0], 0) / r0.length;
    const lon = r0.reduce((s, p) => s + p[1], 0) / r0.length;
    if (!inArea(a, lat, lon)) continue;
    const sub = localSubset(lat, lon);
    const g = groundFt(data, farGrid, lat, lon);
    if (g + 200 < a.ceiling) {
      const c = classAt(sub, farGrid, lat, lon, g + 200);
      if (c.kind === "G") failures.push(`maps/${name}/${a.id}: ghost Class G gap at ${Math.round(g + 200)} MSL (+200 AGL)`);
    }
    if (a.kind === "E") {
      const c800 = classAt(sub, farGrid, lat, lon, g + 800);
      if (c800.kind === "G") failures.push(`maps/${name}/${a.id}: ghost Class G above surface Class E at ${Math.round(g + 800)} MSL (+800 AGL)`);
    }
  }

  // EFLOOR resolution checks on national maps
  for (const a of efloorAreas) {
    const r = a.rings[0];
    const lats = r.map((p) => p[0]), lons = r.map((p) => p[1]);
    const [s, n, w, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
    let checked = false;
    for (let gi = 1; gi < 12 && !checked; gi++) for (let gj = 1; gj < 12 && !checked; gj++) {
      const p: [number, number] = [s + ((n - s) * gi) / 12, w + ((e - w) * gj) / 12];
      if (!inArea(a, p[0], p[1])) continue;
      const g = groundFt(data, farGrid, p[0], p[1]);
      if (a.floor <= g + 1500) continue;
      const sub = localSubset(p[0], p[1]);
      const blocked = sub.areas.some((o) => o !== a && (["B", "C", "D", "E", "E700"].includes(o.kind) || (o.kind === "EFLOOR" && o.floor < a.floor)) && inArea(o, p[0], p[1]));
      if (blocked) continue;
      efloorChecks++;
      checked = true;
      const above = classAt(sub, farGrid, p[0], p[1], a.floor + 200);
      if (above.kind !== "E") failures.push(`maps/${name}/${a.id}: above EFLOOR (${a.floor + 200} MSL) returned ${above.kind}`);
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

// Verify antimeridian geodesic continuity invariant (Shemya western-extended domain & westward -180 crossing)
{
  const [, loShemya] = geodesicDirect(52.71222, -185.88639, 100, 5.0);
  if (!(loShemya < -185 && loShemya > -186)) failures.push(`antimeridian geodesicDirect(Shemya) jumped to ${loShemya}`);
  const [, loCross] = geodesicDirect(52.0, -179.9, 270, 15.0, true);
  if (!(loCross < -180 && loCross > -181)) failures.push(`antimeridian geodesicDirect(-179.9 W) jumped to ${loCross}`);
  const arc = geodesicArcPoints(52.71, -185.89, 52.71, -185.75, 52.80, -185.89, "L", 15);
  if (arc.some(([, lo]) => lo > -180)) failures.push(`antimeridian geodesicArcPoints(Shemya) jumped east of -180`);
  const ray = geodesicRayIntersection(52.71, -185.89, 45, 52.71, -185.75, 315);
  if (!ray || ray[1] > -180) failures.push(`antimeridian geodesicRayIntersection(Shemya) jumped to ${ray?.[1]}`);
  const circ = geodesicRayCircleIntersection(52.71, -185.89, 90, 52.71, -185.89, 5.0);
  if (!circ || circ[1] > -180) failures.push(`antimeridian geodesicRayCircleIntersection(Shemya) jumped to ${circ?.[1]}`);
}

console.log(JSON.stringify({
  regions,
  nationalMaps,
  totalAreas,
  totalOuterRings: totalOuter,
  totalHoleRings: totalHoles,
  nationalAreas,
  nationalOuterRings: nationalOuter,
  nationalHoleRings: nationalHoles,
  nationalBlocksChecked,
  efloorChecks,
  drapeChecks,
  builtDcaMaxErrFt,
  builtDisneyMaxErrFt,
  totalDemMB: Number((totalDemBytes / 1e6).toFixed(2)),
  totalMaxDemMB: Number((totalMaxBytes / 1e6).toFixed(2)),
  totalObstacles,
  totalObstaclesKB: Number((totalObstacleBytes / 1024).toFixed(1)),
  totalSiteFiles,
  failuresCount: failures.length,
  failures: failures.slice(0, 30),
}, null, 2));

if (failures.length) process.exit(1);
