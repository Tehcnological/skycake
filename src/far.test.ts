import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import type { Area } from "./airspace.js";
import { farLayer, thin } from "./far.js";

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
  const layer = farLayer([{ area: area("a"), rings: [square(0, 0, 4)] }, { area: area("b"), rings: [square(100, 0, 4)] }], { color: 1, roof: 0.1, wall: 0.2, walls: true }, () => 0, () => 1, () => {});
  const [fill, line] = layer.group.children as [THREE.Mesh, THREE.LineSegments];
  const at = (o: THREE.Mesh | THREE.LineSegments, n: number) => {
    const all = [...o.geometry.index!.array], out = [];
    for (let i = 0; i < all.length; i += n) if (new Set(all.slice(i, i + n)).size === n) out.push(...all.slice(i, i + n));
    return out;
  };
  const corners = (o: THREE.Mesh | THREE.LineSegments) => at(o, o === fill ? 3 : 2);
  const xs = (o: THREE.Mesh | THREE.LineSegments) => corners(o).map((i) => o.geometry.attributes.position.getX(i));
  assert.equal(layer.group.visible, false);
  layer.show((a) => a.id === "b");
  assert.ok(layer.group.visible && xs(fill).every((x) => x >= 100) && xs(line).every((x) => x >= 100));
  // Two triangles of roof and two a side; an edge a side.
  assert.equal(corners(fill).length, 3 * (2 + 8));
  assert.equal(corners(line).length, 2 * 4);
  layer.show(() => true);
  assert.equal(corners(fill).length, 2 * 3 * 10);
  layer.show(() => false);
  assert.equal(layer.group.visible, false);
});
