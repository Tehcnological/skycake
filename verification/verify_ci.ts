// Layer 1 CI-safe geospatial verification gate across all 17 SkyCake regions.
// Zero proprietary dependencies. Exits non-zero if any geospatial invariant fails.
// Run: npx tsx verification/verify_ci.ts
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classAt, groundFt } from "../src/airclass.js";
import { circle, inArea, inRing, isSurface, type AirspaceFile, type Ring } from "../src/airspace.js";
import { decodeDem, isCompressedDem } from "../src/dem.js";
import { geodesicNm } from "../src/geodesic.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data");

function ringSelfIntersects(ring: Ring): boolean {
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
      if (Math.abs(d1) < 1e-12 && Math.abs(d2) < 1e-12) {
        if ((onSeg(a, b, c) && !(c[0] === a[0] && c[1] === a[1]) && !(c[0] === b[0] && c[1] === b[1])) ||
            (onSeg(a, b, d) && !(d[0] === a[0] && d[1] === a[1]) && !(d[0] === b[0] && d[1] === b[1]))) return true;
      }
    }
  }
  return false;
}

const failures: string[] = [];
let regions = 0, totalAreas = 0, totalOuter = 0, totalHoles = 0, totalDemBytes = 0, totalMaxBytes = 0;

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

  for (const a of data.areas) {
    totalAreas++;
    if (!a.floorRef || !a.ceilRef) failures.push(`${name}/${a.id}: missing explicit floorRef/ceilRef`);
    if (a.floor < data.ground && a.floorRef === "SFC") failures.push(`${name}/${a.id}: floor < ground unexpectedly marked SFC`);
    for (let i = 0; i < a.rings.length; i++) {
      totalOuter++;
      if (ringSelfIntersects(a.rings[i])) failures.push(`${name}/${a.id}: self-intersecting outer ring[${i}]`);
      for (let k = 0; k < (a.holes?.[i]?.length ?? 0); k++) {
        totalHoles++;
        const h = a.holes![i][k];
        if (ringSelfIntersects(h)) failures.push(`${name}/${a.id}: self-intersecting hole[${i}][${k}]`);
      }
    }
    // Check SFC Class B/C/D/E areas for ghost Class G gap at centroid + 200 ft AGL
    if (["B", "C", "D", "E"].includes(a.kind) && isSurface(a, data.ground)) {
      const r0 = a.rings[0];
      const lat = r0.reduce((s, p) => s + p[0], 0) / r0.length;
      const lon = r0.reduce((s, p) => s + p[1], 0) / r0.length;
      if (inArea(a, lat, lon)) {
        const g = groundFt(data, grid, lat, lon);
        const testFt = g + 200;
        if (testFt < a.ceiling) {
          const c = classAt(data, grid, lat, lon, testFt);
          if (c.kind === "G") failures.push(`${name}/${a.id}: ghost Class G gap at ${Math.round(testFt)} MSL (+200 AGL over ${Math.round(g)} ft)`);
        }
      }
    }
  }

  // Cloudflare < 24 MiB check on every file in the region
  for (const f of readdirSync(dir, { recursive: true }) as string[]) {
    const p = join(dir, f);
    if (statSync(p).isFile() && statSync(p).size > 24 * 1024 * 1024) failures.push(`${name}/${f}: exceeds 24 MiB`);
  }
}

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
  totalDemMB: Number((totalDemBytes / 1e6).toFixed(2)),
  totalMaxDemMB: Number((totalMaxBytes / 1e6).toFixed(2)),
  failuresCount: failures.length,
  failures: failures.slice(0, 30),
}, null, 2));

if (failures.length) process.exit(1);
