import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { drapeRing } from "./drape.js";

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
