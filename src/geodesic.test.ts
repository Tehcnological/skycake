import { test } from "node:test";
import assert from "node:assert/strict";
import {
  geodesicArcPoints,
  geodesicDirect,
  geodesicInverse,
  geodesicNm,
  geodesicRayCircleIntersection,
  geodesicRayIntersection,
} from "./geodesic.js";

test("geodesicDirect and geodesicInverse match MATLAB R2026b WGS84 reference", () => {
  // MATLAB: reckon(38.85944, -77.03644, 60*1852, 45, wgs84Ellipsoid('meter'))
  const [la, lo] = geodesicDirect(38.85944, -77.03644, 45, 60);
  assert.ok(Math.abs(la - 39.56362556) < 1e-7, `lat ${la}`);
  assert.ok(Math.abs(lo - -76.12210800) < 1e-7, `lon ${lo}`);

  // Inverse round-trip back to 60.000000 NM, azimuth 45.0000 deg
  const inv = geodesicInverse(38.85944, -77.03644, la, lo);
  assert.ok(Math.abs(inv.nm - 60) < 1e-7, `nm ${inv.nm}`);
  assert.ok(Math.abs(inv.azimuth - 45) < 1e-5, `az ${inv.azimuth}`);

  // MATLAB: distance(38.85944, -77.03644, 39.56655, -76.12687, wgs84Ellipsoid('meter')) / 1852
  const d = geodesicNm(38.85944, -77.03644, 39.56655, -76.12687);
  assert.ok(Math.abs(d - 59.96556363) < 1e-6, `dist ${d}`);
});

test("geodesic handles antimeridian (Alaska) and zero distance cleanly", () => {
  assert.equal(geodesicNm(33.4, -112.0, 33.4, -112.0), 0);
  const [la, lo] = geodesicDirect(52.71, 179.5, 90, 60);
  assert.ok(lo < -178 && lo > -180, `crossed date line: ${lo}`);
  const back = geodesicNm(52.71, 179.5, la, lo);
  assert.ok(Math.abs(back - 60) < 1e-6, `date line round-trip ${back}`);
});

test("C-1: antimeridian continuity preserves western-extended longitudes (Shemya and -180 westward crossing)", () => {
  // Shemya (52.71222, -185.88639) heading 100 true for 5 NM stays in western-extended branch (~-185.7515).
  const [shLat, shLon] = geodesicDirect(52.71222, -185.88639, 100, 5.0);
  assert.ok(Math.abs(shLat - 52.697693) < 1e-4, `Shemya lat ${shLat}`);
  assert.ok(shLon < -185 && shLon > -186, `Shemya lon jumped east: ${shLon}`);
  assert.ok(Math.abs(shLon - -185.751499) < 1e-4, `Shemya lon ${shLon}`);

  // Crossing -180 westward with continuous=true stays below -180 (-180.3045 instead of +179.6955).
  const [wLat, wLon] = geodesicDirect(52.0, -179.9, 270, 15.0, true);
  assert.ok(Math.abs(wLat - 51.999306) < 1e-4, `west crossing lat ${wLat}`);
  assert.ok(wLon < -180.2 && wLon > -180.4, `west crossing lon ${wLon}`);

  // Arc west of -180 around Shemya stays monotonically in western-extended domain with zero 360-deg jumps.
  const arc = geodesicArcPoints(52.71, -185.89, 52.71, -185.75, 52.80, -185.89, "L", 15);
  assert.ok(arc.length >= 6);
  for (let i = 0; i < arc.length; i++) {
    assert.ok(arc[i][1] < -185 && arc[i][1] > -187, `arc[${i}] lon ${arc[i][1]}`);
    if (i > 0) assert.ok(Math.abs(arc[i][1] - arc[i - 1][1]) < 1, `arc jump at ${i}`);
  }

  // Ray-ray and ray-circle intersections west of -180 stay in western-extended domain.
  const rayHit = geodesicRayIntersection(52.71, -185.89, 45, 52.71, -185.75, 315);
  assert.ok(rayHit && rayHit[1] < -185 && rayHit[1] > -186, `rayHit ${rayHit}`);
  const circHit = geodesicRayCircleIntersection(52.71, -185.89, 90, 52.71, -185.89, 5.0);
  assert.ok(circHit && circHit[1] < -185 && circHit[1] > -186, `circHit ${circHit}`);
  assert.ok(Math.abs(geodesicNm(52.71, -185.89, circHit![0], circHit![1]) - 5.0) < 1e-3);
});
