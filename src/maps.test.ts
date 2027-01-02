import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { classAt } from "./airclass.js";
import type { AirspaceFile } from "./airspace.js";
import { decodeDem } from "./dem.js";
import { projectionOf } from "./projection.js";

const read = (path: string) => JSON.parse(readFileSync(new URL(`../maps/${path}`, import.meta.url), "utf8"));
const maps = ["usa", "alaska"].map((name) => [name, read(`${name}/area.json`) as AirspaceFile] as const);

for (const [name, f] of maps) {
  test(`${name}: every area is on the map, stands on its own ground and has its own id`, () => {
    assert.equal(f.projection, name);
    assert.equal(new Set(f.areas.map((a) => a.id)).size, f.areas.length);
    for (const a of f.areas) {
      assert.ok(typeof a.ground === "number" && a.ceiling >= a.floor && a.ceiling >= a.ground, `${a.id} ${a.ground} ${a.floor} ${a.ceiling}`);
      for (const r of a.rings) {
        const lons = r.map((p) => p[1]);
        assert.ok(r.length >= 3 && r.every(([lat, lon]) => lat >= f.bounds.s && lat <= f.bounds.n && lon >= f.bounds.w && lon <= f.bounds.e), a.id);
        assert.ok(Math.max(...lons) - Math.min(...lons) < 65, `${a.id} spans the world`);
      }
    }
  });
  test(`${name}: every procedure airport has its procedures, as area.json names them`, () => {
    for (const a of f.airports) {
      if (!a.procedures.length) continue;
      assert.deepEqual(read(`${name}/procedures/${a.id}.json`).map((p: { name: string }) => p.name).sort(), a.procedures.map((p) => p.name).sort(), a.id);
    }
  });
}

test("the USA has what a region has, and Alaska reaches past the date line", () => {
  const [usa, alaska] = maps.map(([, f]) => f), phoenix = JSON.parse(readFileSync(new URL("../data/phoenix/area.json", import.meta.url), "utf8")) as AirspaceFile;
  for (const a of phoenix.airports) {
    if (!a.procedures.length) continue;
    assert.deepEqual(usa.airports.find((x) => x.id === a.id)?.procedures, a.procedures, a.id);
  }
  for (const id of ["KSDL", "KJFK", "KEYW", "KSEA"]) assert.ok(existsSync(new URL(`../maps/usa/procedures/${id}.json`, import.meta.url)), id);
  const x = (id: string) => { const a = alaska.airports.find((q) => q.id === id)!; return projectionOf(alaska).toMap(a.lat, a.lon)[0]; };
  assert.ok(x("PADK") < x("PAAK") && x("PAAK") < x("PANC"));
});

test("surface Class E over high ground is Class E: Aberdeen, SD, at 1,594 ft", async () => {
  const usa = maps[0][1], grid = await decodeDem(readFileSync(new URL("../maps/usa/far.bin", import.meta.url)));
  assert.equal(classAt(usa, grid, 45.4509, -98.43019, 1594).kind, "E");
});
