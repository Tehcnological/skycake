import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeObstacles, encodeObstacles, type Obstacle } from "./obstacles.js";

test("SCO1 obstacle binary round-trip preserves coordinates and heights", () => {
  const sample: Obstacle[] = [
    { lat: 33.434278, lon: -112.011583, agl: 512, amsl: 1647 },
    { lat: 38.859444, lon: -77.036444, agl: 1049, amsl: 1215 },
    { lat: 21.318681, lon: -157.922428, agl: 620, amsl: 633 },
  ];
  const raw = encodeObstacles(sample, 500);
  assert.equal(raw.byteLength, 12 + sample.length * 12);
  const dec = decodeObstacles(raw);
  assert.equal(dec.minAgl, 500);
  assert.equal(dec.items.length, sample.length);
  for (let i = 0; i < sample.length; i++) {
    assert.ok(Math.abs(dec.items[i].lat - sample[i].lat) < 1e-5);
    assert.ok(Math.abs(dec.items[i].lon - sample[i].lon) < 1e-5);
    assert.equal(dec.items[i].agl, sample[i].agl);
    assert.equal(dec.items[i].amsl, sample[i].amsl);
  }
});

test("decodeObstacles rejects corrupt magic and truncated payloads", () => {
  assert.throws(() => decodeObstacles(new Uint8Array([0, 0, 0, 0])), /truncated/);
  assert.throws(() => decodeObstacles(new Uint8Array(12)), /invalid SCO1 magic/);
});
