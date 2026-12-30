import { test } from "node:test";
import assert from "node:assert/strict";
import { geodesicDirect, geodesicInverse, geodesicNm } from "./geodesic.js";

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
