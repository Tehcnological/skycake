import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { inPoly, type AirspaceFile, type Area } from "./airspace.js";
import { farFloorFt, farLayer, thin } from "./far.js";
import { projectionOf } from "./projection.js";

const square = (x: number, z: number, d: number) => [[x, z], [x + d, z], [x + d, z + d], [x, z + d]];
const area = (id: string): Area => ({ id, kind: "D", name: id, floor: 0, ceiling: 2500, rings: [] });

test("thin keeps the shape and drops what is too close to see", () => {
  const circle = Array.from({ length: 120 }, (_, i) => [5 * Math.cos((i * Math.PI) / 60), 5 * Math.sin((i * Math.PI) / 60)]);
  const t = thin(circle);
  assert.ok(t.length >= 12 && t.length < 40);
  const xs = t.map((p) => p[0]);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 9.5);
  assert.deepEqual(thin(square(0, 0, 4)), square(0, 0, 4));
  assert.equal(thin(circle.map(([x, z]) => [x / 50, z / 50])).length, 3);
});

test("a layer draws the areas asked for and no others", () => {
  const layer = farLayer([{ area: area("a"), rings: [square(0, 0, 4)] }, { area: area("b"), rings: [square(100, 0, 4)] }], { color: 1, roof: 0.1, wall: 0.2, walls: true, over: true, turn: 0 }, () => 0, () => 1);
  const [roof, side, line] = layer.group.children as [THREE.Mesh, THREE.Mesh, THREE.LineSegments];
  const at = (o: THREE.Mesh | THREE.LineSegments, n: number) => {
    const all = [...o.geometry.index!.array], out = [];
    for (let i = 0; i < all.length; i += n) if (new Set(all.slice(i, i + n)).size === n) out.push(...all.slice(i, i + n));
    return out;
  };
  const corners = (o: THREE.Mesh | THREE.LineSegments) => at(o, o === line ? 2 : 3);
  const xs = (o: THREE.Mesh | THREE.LineSegments) => corners(o).map((i) => o.geometry.attributes.position.getX(i));
  assert.equal(layer.group.visible, false);
  layer.show((a) => a.id === "b");
  assert.ok(layer.group.visible && [...xs(roof), ...xs(side)].every((x) => x >= 100) && xs(line).every((x) => x >= 100));
  // Two triangles of roof and two a side; an edge a side.
  assert.deepEqual([corners(roof).length, corners(side).length], [3 * 2, 3 * 8]);
  assert.equal(corners(line).length, 2 * 4);
  layer.show(() => true);
  assert.equal(corners(roof).length + corners(side).length, 2 * 3 * 10);
  layer.show(() => false);
  assert.equal(layer.group.visible, false);
});

test("a type that is only a line has no fill to take pixels from others", () => {
  const layer = farLayer([{ area: area("veil"), rings: [square(0, 0, 4)] }], { color: 1, roof: 0, wall: 0, walls: false, over: false, turn: 0 }, () => 0, () => 1);
  assert.deepEqual(layer.group.children.map((o) => o.type), ["LineSegments"]);
});

test("a solid type finds its nearest surface before it draws; a see-through one lies over the rest", () => {
  const orders = (over: boolean) => farLayer([{ area: area("a"), rings: [square(0, 0, 4)] }], { color: 1, roof: 0.1, wall: 0.2, walls: true, over, turn: 0 }, () => 0, () => 1).group.children.map((o) => o.renderOrder);
  assert.deepEqual(orders(false), [1, 1, 2, 2, 0]);
  assert.deepEqual(orders(true), [3, 3, 0]);
});

test("H-3: farLayer preserves interior cutout holes (zero roof triangles inside holes) and emits inner cutout walls/rims", () => {
  const outer = square(0, 0, 20);
  const hole = square(6, 6, 8);
  const layer = farLayer(
    [{ area: area("holed"), rings: [outer], holes: [[hole]] }],
    { color: 1, roof: 0.2, wall: 0.3, walls: true, over: true, turn: 0 },
    () => 0,
    () => 2,
  );
  layer.show(() => true);
  const [roof, side, line] = layer.group.children as [THREE.Mesh, THREE.Mesh, THREE.LineSegments];
  const pos = roof.geometry.attributes.position as THREE.BufferAttribute;
  const rIdx = [...roof.geometry.index!.array];
  assert.equal(rIdx.length / 3, 8, "square with square hole triangulates to 8 roof triangles");
  for (let i = 0; i < rIdx.length; i += 3) {
    const cx = (pos.getX(rIdx[i]) + pos.getX(rIdx[i + 1]) + pos.getX(rIdx[i + 2])) / 3;
    const cz = (pos.getZ(rIdx[i]) + pos.getZ(rIdx[i + 1]) + pos.getZ(rIdx[i + 2])) / 3;
    assert.ok(inPoly([cx, cz], outer, [hole]), `roof triangle centroid (${cx}, ${cz}) fell inside cutout hole`);
  }
  // 4 outer edges + 4 hole edges = 8 wall quads (16 tris = 48 indices) and 8 rim segments (16 indices).
  assert.equal(side.geometry.index!.array.length, 8 * 6);
  assert.equal(line.geometry.index!.array.length, 8 * 2);

  // Real national holed areas: Kansas City Class B and Powder River MOA.
  const usa = JSON.parse(readFileSync(new URL("../maps/usa/area.json", import.meta.url), "utf8")) as AirspaceFile;
  const proj = projectionOf(usa);
  for (const id of ["b-kansas-city-class-b-24-80", "moa-powder-river-1d-low-moa-33-120"]) {
    const a = usa.areas.find((x) => x.id === id)!;
    assert.ok(a && a.holes?.[0]?.length, `expected holed area ${id}`);
    const rings = a.rings.map((r) => r.map(([la, lo]) => proj.toMap(la, lo)));
    const holes = a.rings.map((_, idx) => (a.holes?.[idx] ?? []).map((h) => h.map(([la, lo]) => proj.toMap(la, lo))));
    const fl = farLayer(
      [{ area: a, rings, holes }],
      { color: 1, roof: 0.2, wall: 0.3, walls: true, over: true, turn: 0 },
      () => 0,
      () => 2,
    );
    fl.show(() => true);
    const [mRoof] = fl.group.children as [THREE.Mesh];
    const mPos = mRoof.geometry.attributes.position as THREE.BufferAttribute;
    const idxArr = [...mRoof.geometry.index!.array];
    const thinnedOuter = thin(rings[0]);
    const thinnedHoles = holes[0].map((h) => thin(h));
    assert.ok(idxArr.length >= 9);
    for (let i = 0; i < idxArr.length; i += 3) {
      const mx = (mPos.getX(idxArr[i]) + mPos.getX(idxArr[i + 1]) + mPos.getX(idxArr[i + 2])) / 3;
      const mz = (mPos.getZ(idxArr[i]) + mPos.getZ(idxArr[i + 1]) + mPos.getZ(idxArr[i + 2])) / 3;
      assert.ok(inPoly([mx, mz], thinnedOuter, thinnedHoles), `${id}: roof triangle centroid inside cutout hole`);
    }
  }
});

test("H-3: farFloorFt honors SFC (-1000 ft Z-fight guard), AGL (local ground + floorAgl), and MSL", () => {
  const groundAt = (x: number, z: number) => 2000 + x * 100 + z * 50;
  assert.equal(farFloorFt({ floor: 0, floorRef: "SFC" }, 0, groundAt, 5, 5), -1000);
  assert.equal(farFloorFt({ floor: 2500, floorRef: "AGL", floorAgl: 500 }, 2000, groundAt, 5, 2), groundAt(5, 2) + 500);
  assert.equal(farFloorFt({ floor: 4000, floorRef: "MSL" }, 1000, groundAt, 5, 2), 4000);
  assert.equal(farFloorFt({ floor: 0 }, 0, groundAt, 0, 0), -1000);
});
