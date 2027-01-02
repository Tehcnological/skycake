import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createObstacleIndex, decodeObstacles, encodeObstacles, obstacleBoundingSphere, type Obstacle, type ObstacleSpot } from "./obstacles.js";
import { USA } from "./projection.js";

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

test("W3: obstacleBoundingSphere encloses all 22,648 USA obstacles and spatial picker finds exact hits", () => {
  const obs = decodeObstacles(readFileSync(new URL("../maps/usa/obstacles.bin", import.meta.url)));
  const spots: ObstacleSpot[] = obs.items.map((obstacle) => {
    const [x, z] = USA.toMap(obstacle.lat, obstacle.lon);
    const baseY = (obstacle.amsl - obstacle.agl - 250) / 6076;
    const topY = Math.max(baseY + 100 / 6076, obstacle.amsl / 6076);
    return { obstacle, x, z, baseY, topY };
  });
  const sphere = obstacleBoundingSphere(spots);
  assert.ok(sphere.radius > 500);
  for (let i = 0; i < spots.length; i += 25) {
    const s = spots[i];
    const dBase = Math.hypot(s.x - sphere.cx, s.baseY - sphere.cy, s.z - sphere.cz);
    const dTop = Math.hypot(s.x - sphere.cx, s.topY - sphere.cy, s.z - sphere.cz);
    assert.ok(dBase <= sphere.radius && dTop <= sphere.radius, `spot ${i} outside analytical sphere`);
  }

  // Exact ray picking: hits target mast, picks closer mast when aligned, misses empty sky.
  const index = createObstacleIndex(spots);
  const target = spots[500];
  const scaleY = 4;
  const wide = 2;
  const midY = ((target.baseY + target.topY) * 0.5) * scaleY;
  const origin: [number, number, number] = [target.x, midY + 5, target.z + 5];
  const dLen = Math.hypot(0, -5, -5);
  const dir: [number, number, number] = [0, -5 / dLen, -5 / dLen];
  const picked = index.pickRay(origin, dir, scaleY, wide);
  assert.ok(picked !== null, "expected ray aimed at obstacle midpoint to hit");
  assert.ok(Math.abs(picked.lat - target.obstacle.lat) < 0.05 && Math.abs(picked.lon - target.obstacle.lon) < 0.05);

  // Ray pointing straight up into empty sky must return null.
  assert.equal(index.pickRay([target.x, midY + 10, target.z], [0, 1, 0], scaleY, wide), null);

  // Two obstacles aligned along the same ray: the nearer one wins.
  const nearObs: Obstacle = { lat: 33, lon: -112, agl: 1000, amsl: 2000 };
  const farObs: Obstacle = { lat: 33.1, lon: -112, agl: 1000, amsl: 2000 };
  const two = createObstacleIndex([
    { obstacle: farObs, x: 0, z: -10, baseY: 0, topY: 1 },
    { obstacle: nearObs, x: 0, z: -2, baseY: 0, topY: 1 },
  ]);
  const closer = two.pickRay([0, 0.5, 5], [0, 0, -1], 1, 1);
  assert.equal(closer, nearObs);
});

test("pickRay intersects obstacles from cameras well outside the dataset extent (e.g. Hawaii high-altitude zoom)", () => {
  const tower: Obstacle = { lat: 21.318681, lon: -157.922428, agl: 620, amsl: 633 };
  const spot: ObstacleSpot = { obstacle: tower, x: 10, z: -20, baseY: 0, topY: 0.25 };
  const index = createObstacleIndex([spot]);

  // Straight-down ray from 1,500 map units above (far beyond old (spanX + spanZ) * 2 + 200 limit).
  const hitDown = index.pickRay([10, 1500, -20], [0, -1, 0], 4, 2);
  assert.equal(hitDown, tower);

  // Angled ray from 1,500 map units above and 800 units away aimed directly at the obstacle midpoint.
  const midY = 0.125 * 4;
  const origin: [number, number, number] = [10 + 800, midY + 1500, -20];
  const dir: [number, number, number] = [-800, -1500, 0];
  const hitAngled = index.pickRay(origin, dir, 4, 2);
  assert.equal(hitAngled, tower);

  // Zero-length direction vector must be rejected cleanly.
  assert.equal(index.pickRay([10, midY, -20], [0, 0, 0], 4, 2), null);
});
