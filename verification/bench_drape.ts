// WP-5 reproducible benchmark comparing naive per-cell Sutherland-Hodgman + earcut
// against hole-aware spatial-bucketed drapeRing() across Boston, New York, Phoenix, and Dallas-Fort Worth.
// Run: npx tsx verification/bench_drape.ts
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import * as THREE from "three";
import { clipRing, type AirspaceFile } from "../src/airspace.js";
import { drapeRing } from "../src/drape.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const tri2d = (c: [number, number][], h: [number, number][][]) =>
  THREE.ShapeUtils.triangulateShape(
    c.map(([x, z]) => new THREE.Vector2(x, z)),
    h.map((r) => r.map(([x, z]) => new THREE.Vector2(x, z))),
  );

for (const region of ["boston", "new-york", "phoenix", "dallas-fort-worth"]) {
  const data = JSON.parse(readFileSync(join(ROOT, "data", region, "area.json"), "utf8")) as AirspaceFile;
  const { nx, ny } = data.dem, b = data.bounds;
  const cx = Math.ceil((nx - 1) / 2), cz = Math.ceil((ny - 1) / 2);
  const lat0 = (b.s + b.n) / 2, lon0 = (b.w + b.e) / 2, k = Math.cos((lat0 * Math.PI) / 180);
  const width = (b.e - b.w) * 60 * k, depth = (b.n - b.s) * 60, cw = width / cx, cd = depth / cz;

  let oldClips = 0, oldTris = 0;
  const t0 = performance.now();
  for (const a of data.areas) {
    if (a.kind !== "E700") continue;
    for (const r of a.rings) {
      const ring = r.map(([lat, lon]) => [(lon - lon0) * 60 * k, -(lat - lat0) * 60] as [number, number]);
      const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
      for (let j = Math.max(0, Math.floor((Math.min(...zs) + depth / 2) / cd)); j < Math.min(cz, Math.ceil((Math.max(...zs) + depth / 2) / cd)); j++) {
        for (let i = Math.max(0, Math.floor((Math.min(...xs) + width / 2) / cw)); i < Math.min(cx, Math.ceil((Math.max(...xs) + width / 2) / cw)); i++) {
          const x0 = -width / 2 + i * cw, z0 = -depth / 2 + j * cd;
          oldClips++;
          const cut = clipRing(ring, { s: x0, n: x0 + cw, w: z0, e: z0 + cd });
          if (cut.length >= 3) oldTris += tri2d(cut, []).length;
        }
      }
    }
  }
  const oldMs = performance.now() - t0;

  let newClips = 0, newDirect = 0, newTris = 0;
  const t1 = performance.now();
  for (const a of data.areas) {
    if (a.kind !== "E700") continue;
    a.rings.forEach((r, idx) => {
      const outer = r.map(([lat, lon]) => [(lon - lon0) * 60 * k, -(lat - lat0) * 60]);
      const holes = (a.holes?.[idx] ?? []).map((h) => h.map(([lat, lon]) => [(lon - lon0) * 60 * k, -(lat - lat0) * 60]));
      const res = drapeRing(outer, holes, { width, depth, cx, cz, cw, cd, lift: () => 0 }, tri2d);
      newClips += res.cellsClipped;
      newDirect += res.cellsInteriorDirect;
      newTris += res.verts.length / 9;
    });
  }
  const newMs = performance.now() - t1;
  console.log(`${region.padEnd(18)} | before: ${oldClips.toLocaleString().padStart(6)} clips, ${oldTris.toLocaleString().padStart(7)} tris, ${oldMs.toFixed(1).padStart(6)} ms | after: ${newClips.toLocaleString().padStart(5)} clips + ${newDirect.toLocaleString().padStart(6)} direct, ${newTris.toLocaleString().padStart(7)} tris, ${newMs.toFixed(1).padStart(5)} ms (${(oldMs / newMs).toFixed(1)}x faster)`);
}
