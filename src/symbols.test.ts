import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_SVG } from "./symbols.js";

test("every fix kind has a 16 px symbol inked in currentColor", () => {
  for (const k of ["flyby", "flyover", "vor", "ndb", "int"] as const) {
    assert.ok(FIX_SVG[k].startsWith("<svg"), k);
    assert.ok(FIX_SVG[k].includes('viewBox="0 0 16 16"'), k);
    assert.ok(FIX_SVG[k].includes("currentColor"), k);
  }
});

test("VOR and NDB have a center dot; the others don't", () => {
  const dot = '<circle cx="8" cy="8" r="1.4"';
  assert.ok(FIX_SVG.vor.includes(dot));
  assert.ok(FIX_SVG.ndb.includes(dot));
  for (const k of ["flyby", "flyover", "int"] as const) assert.ok(!FIX_SVG[k].includes(dot), k);
});
