import { test } from "node:test";
import assert from "node:assert/strict";
import { gaps, withWaters } from "../scripts/gaps.js";

test("14,500 ft Class E: land no lower area covers, without slivers", async () => {
  const box = (w: number, s: number, e: number, n: number): [number, number][] => [[w, s], [e, s], [e, n], [w, n], [w, s]];
  // Land 4 degrees square; the areas leave one degree in the middle and a hair between them on the east.
  const found = await gaps([[box(-110, 30, -106, 34)]], [[box(-111, 29, -109, 35)], [box(-108, 29, -106.99, 35)], [box(-106.98, 29, -105, 35)], [box(-109, 29, -108, 31)], [box(-109, 32, -108, 35)]]);
  assert.equal(found.length, 1);
  assert.deepEqual([Math.min(...found[0].map((p) => p[0])), Math.min(...found[0].map((p) => p[1])), Math.max(...found[0].map((p) => p[0])), Math.max(...found[0].map((p) => p[1]))], [-109, 31, -108, 32]);
});

test("land with the 12 NM of water round it, but not over the neighbor", async () => {
  const at = await withWaters([[[[-150, 60], [-148, 60], [-148, 61], [-150, 61], [-150, 60]]]], 12, [[[[-148, 50], [-140, 50], [-140, 70], [-148, 70], [-148, 50]]]]);
  assert.equal(at.length, 1);
  assert.equal(at[0].length, 1); // no hole
  const lons = at[0][0].map((p) => p[0]), lats = at[0][0].map((p) => p[1]);
  assert.ok(Math.abs(Math.min(...lats) - 59.8) < 0.001 && Math.abs(Math.max(...lats) - 61.2) < 0.001);
  assert.ok(Math.abs(Math.min(...lons) + 150 + 0.2 / Math.cos((60.5 * Math.PI) / 180)) < 0.01);
  assert.equal(Math.max(...lons), -148);
});
