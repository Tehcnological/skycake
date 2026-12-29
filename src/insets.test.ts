import { test } from "node:test";
import assert from "node:assert/strict";
import { insetsIn } from "./insets.js";
import { box } from "./tiles.js";

test("insets by tile: found where one lies, none over land or on the other map", () => {
  const tile = (z: number, lat: number, lon: number) => {
    const s = Math.sin((lat * Math.PI) / 180);
    return box({ z, x: Math.floor(((lon + 180) / 360) * 2 ** z), y: Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z) });
  };
  assert.equal(insetsIn("usa", tile(10, 29, -86.4)).length, 1);
  assert.equal(insetsIn("usa", tile(10, 33.4, -112)).length, 0);
  assert.equal(insetsIn("usa", tile(10, 55.5, -166)).length, 0);
  assert.equal(insetsIn("alaska", tile(9, 55.5, -166)).length, 1);
});
