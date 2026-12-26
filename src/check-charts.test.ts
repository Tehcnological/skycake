import { test } from "node:test";
import assert from "node:assert/strict";
import { editionAt, thinLine, tilesOut } from "../scripts/check-charts.js";

test("the chart edition in effect changes every 56 days", () => {
  assert.equal(editionAt(Date.parse("2026-12-24T00:00Z")), "2026-12-24");
  assert.equal(editionAt(Date.parse("2027-02-17T23:59Z")), "2026-12-24");
  assert.equal(editionAt(Date.parse("2027-02-18T11:00Z")), "2027-02-18");
});

test("the FAA's tiles count as an edition's from a few days before it, not from the last one", () => {
  assert.equal(tilesOut("2026-12-24", "Wed, 23 Dec 2026 18:28:42 GMT"), true);
  assert.equal(tilesOut("2027-02-18", "Wed, 23 Dec 2026 18:28:42 GMT"), false);
});

test("a thin white line is found, white areas and print are not", () => {
  const N = 512, tile = (f: (x: number, y: number) => boolean) => Uint8Array.from({ length: N * N }, (_, i) => +f(i % N, Math.floor(i / N)));
  assert.equal(thinLine(tile((x, y) => y >= 100 && y < 104 && x >= 50 && x < 350)), 300);
  assert.equal(thinLine(tile((_, y) => y > 200)), 0); // paper or a glacier
  assert.ok(thinLine(tile((x, y) => y >= 100 && y < 104 && x % 40 > 5)) < 40); // broken by print
});
