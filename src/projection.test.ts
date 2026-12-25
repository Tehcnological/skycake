import { test } from "node:test";
import assert from "node:assert/strict";
import proj4 from "proj4";
import { ALASKA, USA, flat, type Projection } from "./projection.js";

const NM = 1852;
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const CONICS: [string, Projection, string, lats: [number, number], lons: [number, number]][] = [
  ["USA", USA, "+proj=lcc +lat_1=33 +lat_2=45 +lat_0=39 +lon_0=-96 +ellps=GRS80", [24, 50], [-126, -66]],
  ["Alaska", ALASKA, "+proj=lcc +lat_1=55 +lat_2=65 +lat_0=60 +lon_0=-154 +ellps=GRS80", [51, 72], [-190, -129]],
];
const each = (f: (name: string, p: Projection, lat: number, lon: number, def: string) => void) => {
  for (const [name, p, def, [s, n], [w, e]] of CONICS) for (let lat = s; lat <= n; lat++) for (let lon = w; lon <= e; lon++) f(name, p, lat, lon, def);
};

test("flat is the regions' own formula", () => {
  const p = flat({ s: 31.8, w: -113, n: 34.25, e: -110.27 }), k = Math.cos((33.025 * Math.PI) / 180);
  const [x, z] = p.toMap(33.4, -112);
  near(x, (-112 - -111.635) * 60 * k, 1e-9, "x");
  near(z, -(33.4 - 33.025) * 60, 1e-9, "z");
  const [lat, lon] = p.toLatLon(x, z);
  near(lat, 33.4, 1e-9, "lat");
  near(lon, -112, 1e-9, "lon");
  assert.equal(p.north(x, z), 0);
});

test("the conics match proj4", () => {
  const airports: [Projection, string, number, number][] = [
    ...[[24.556, -81.76], [47.45, -122.309], [42.363, -71.006], [32.734, -117.19], [39.862, -104.673]].map(([lat, lon]) => [USA, CONICS[0][2], lat, lon] as [Projection, string, number, number]),
    ...[[61.174, -149.998], [71.285, -156.766], [55.356, -131.714]].map(([lat, lon]) => [ALASKA, CONICS[1][2], lat, lon] as [Projection, string, number, number]),
  ];
  for (const [p, def, lat, lon] of airports) {
    const [e, n] = proj4(def, [lon, lat]), [x, z] = p.toMap(lat, lon);
    near(x, e / NM, 0.0002, `x at ${lat} ${lon}`);
    near(z, -n / NM, 0.0002, `z at ${lat} ${lon}`);
  }
});

test("there and back", () => each((name, p, lat, lon) => {
  const [la, lo] = p.toLatLon(...p.toMap(lat, lon));
  near((la - lat) * 60, 0, 0.0002, `${name} lat ${lat} ${lon}`);
  near((lo - lon) * 60, 0, 0.0002, `${name} lon ${lat} ${lon}`);
}));

test("scale within 3%, the same north and east", () => each((name, p, lat, lon) => {
  // A nautical mile of latitude and of longitude on the ellipsoid.
  const f = 1 / 298.257222101, e2 = f * (2 - f), s = Math.sin((lat * Math.PI) / 180), w = 1 - e2 * s * s, a = 6378137 / NM, d = 0.001, r = (d * Math.PI) / 180;
  const [x0, z0] = p.toMap(lat, lon), [x1, z1] = p.toMap(lat + d, lon), [x2, z2] = p.toMap(lat, lon + d);
  const north = Math.hypot(x1 - x0, z1 - z0) / ((a * (1 - e2)) / w ** 1.5 * r), east = Math.hypot(x2 - x0, z2 - z0) / ((a * Math.cos((lat * Math.PI) / 180)) / Math.sqrt(w) * r);
  assert.ok(north > 0.97 && north < 1.03, `${name} ${lat} ${lon}: ${north}`);
  near(north, east, 1e-4, `${name} ${lat} ${lon}`);
}));

test("north leans the way a step north goes", () => {
  each((name, p, lat, lon) => {
    const [x0, z0] = p.toMap(lat, lon), [x1, z1] = p.toMap(lat + 0.01, lon);
    near(p.north(x0, z0), Math.atan2(x1 - x0, z0 - z1), 0.001, `${name} ${lat} ${lon}`);
  });
  near(USA.north(...USA.toMap(40, -96)), 0, 1e-12, "center");
});

test("date line: Shemya lies west of Adak", () => {
  assert.ok(ALASKA.toMap(52.71, 174.11)[0] < ALASKA.toMap(51.88, -176.65)[0]);
  near(ALASKA.toLatLon(...ALASKA.toMap(52.71, 174.11))[1], 174.11 - 360, 1e-6, "lon");
});
