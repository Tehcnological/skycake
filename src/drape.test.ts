import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { inPoly, type AirspaceFile } from "./airspace.js";
import { drapeRing } from "./drape.js";
import { projectionOf } from "./projection.js";

const tri2d = (c: [number, number][], h: [number, number][][]) =>
  THREE.ShapeUtils.triangulateShape(
    c.map(([x, z]) => new THREE.Vector2(x, z)),
    h.map((r) => r.map(([x, z]) => new THREE.Vector2(x, z))),
  );

test("drapeRing skips strictly interior/exterior cells and excludes interior holes", () => {
  // Large 40x40 NM square with a 10x10 NM hole in the center on a 1 NM grid.
  const outer = [[-20, -20], [20, -20], [20, 20], [-20, 20]];
  const hole = [[-5, -5], [5, -5], [5, 5], [-5, 5]];
  const res = drapeRing(outer, [hole], { width: 60, depth: 60, cx: 60, cz: 60, cw: 1, cd: 1, lift: () => 1.5 }, tri2d);
  // Most interior cells should emit directly without clipping.
  assert.ok(res.cellsInteriorDirect > 1000, `expected >1000 direct interior cells, got ${res.cellsInteriorDirect}`);
  assert.ok(res.cellsClipped < res.cellsTested * 0.25, `clipped ${res.cellsClipped} / ${res.cellsTested}`);
  // Verify NO triangle centroid lies strictly inside the central hole (-4..4, -4..4).
  for (let i = 0; i < res.verts.length; i += 9) {
    const cx = (res.verts[i] + res.verts[i + 3] + res.verts[i + 6]) / 3;
    const cz = (res.verts[i + 2] + res.verts[i + 5] + res.verts[i + 8]) / 3;
    assert.ok(!(Math.abs(cx) < 4.5 && Math.abs(cz) < 4.5), `triangle emitted inside hole at (${cx}, ${cz})`);
  }
});

test("Review C2: drapeRing emits zero stray triangles inside DFW E700 hole or outside concave Seattle E700", () => {
  for (const [region, id] of [
    ["dallas-fort-worth", "e700-dallas-fort-worth-class-e5"],
    ["seattle", "e700-seattle-class-e5"],
  ] as const) {
    const data = JSON.parse(readFileSync(new URL(`../data/${region}/area.json`, import.meta.url), "utf8")) as AirspaceFile;
    const proj = projectionOf(data);
    const [x0, z0] = proj.toMap(data.bounds.n, data.bounds.w), [x1, z1] = proj.toMap(data.bounds.s, data.bounds.e);
    const width = Math.abs(x1 - x0), depth = Math.abs(z1 - z0);
    const cx = Math.ceil((data.dem.nx - 1) / 2), cz = Math.ceil((data.dem.ny - 1) / 2);
    const grid = { width, depth, cx, cz, cw: width / cx, cd: depth / cz, lift: () => 1 };
    const area = data.areas.find((a) => a.id === id)!;
    for (let rIdx = 0; rIdx < area.rings.length; rIdx++) {
      const outer = area.rings[rIdx].map(([lat, lon]) => proj.toMap(lat, lon));
      const holes = (area.holes?.[rIdx] ?? []).map((h) => h.map(([lat, lon]) => proj.toMap(lat, lon)));
      const res = drapeRing(outer, holes, grid, tri2d);
      assert.ok(res.verts.length > 0, `${region}/${id}[${rIdx}] emitted 0 vertices`);
      let stray = 0;
      for (let i = 0; i < res.verts.length; i += 9) {
        const ax = res.verts[i], az = res.verts[i + 2];
        const bx = res.verts[i + 3], bz = res.verts[i + 5];
        const cx = res.verts[i + 6], cz = res.verts[i + 8];
        const area2 = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az));
        if (area2 < 1e-8) continue;
        const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3;
        if (!inPoly([mx, mz], outer, holes)) stray++;
      }
      assert.equal(stray, 0, `${region}/${id}[${rIdx}] emitted ${stray} stray triangles outside polygon or inside hole`);
    }
  }
});

test("H-1: drapeRing emits zero stray triangles on national USA Missoula and Grand Marais E700 polygons", () => {
  const data = JSON.parse(readFileSync(new URL("../maps/usa/area.json", import.meta.url), "utf8")) as AirspaceFile;
  const proj = projectionOf(data);
  for (const id of ["e700-missoula-class-e5-37-37", "e700-grand-marais-class-e5"]) {
    const area = data.areas.find((a) => a.id === id);
    assert.ok(area, `missing ${id} in maps/usa/area.json`);
    for (let rIdx = 0; rIdx < area.rings.length; rIdx++) {
      const outerM = area.rings[rIdx].map(([lat, lon]) => proj.toMap(lat, lon));
      const holesM = (area.holes?.[rIdx] ?? []).map((h) => h.map(([lat, lon]) => proj.toMap(lat, lon)));
      // Ring-local grid matching src/viewer.ts drape() on national maps.
      const xs = outerM.map((p) => p[0]), zs = outerM.map((p) => p[1]);
      const x0 = Math.min(...xs), z0 = Math.min(...zs);
      const c = Math.max(1.5, (Math.max(...xs) - x0) / 16, (Math.max(...zs) - z0) / 16);
      const nx = Math.ceil((Math.max(...xs) - x0) / c) || 1;
      const nz = Math.ceil((Math.max(...zs) - z0) / c) || 1;
      const ox = x0 + (nx * c) / 2, oz = z0 + (nz * c) / 2;
      const shift = (r: number[][]) => r.map(([x, z]) => [x - ox, z - oz]);
      const outer = shift(outerM), holes = holesM.map(shift);
      const res = drapeRing(outer, holes, { width: nx * c, depth: nz * c, cx: nx, cz: nz, cw: c, cd: c, lift: () => 1 });
      assert.ok(res.verts.length > 0, `${id}[${rIdx}] emitted 0 vertices`);
      let stray = 0;
      for (let i = 0; i < res.verts.length; i += 9) {
        const ax = res.verts[i], az = res.verts[i + 2];
        const bx = res.verts[i + 3], bz = res.verts[i + 5];
        const cx = res.verts[i + 6], cz = res.verts[i + 8];
        const area2 = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az));
        if (area2 < 1e-8) continue;
        const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3;
        if (!inPoly([mx, mz], outer, holes)) stray++;
      }
      assert.equal(stray, 0, `${id}[${rIdx}] emitted ${stray} stray triangles`);
    }
  }
});
