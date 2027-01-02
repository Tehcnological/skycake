import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AirspaceFile } from "./airspace.js";
import { airportList, findAirports, proceduresAt, search } from "./search.js";

const { airports }: AirspaceFile = JSON.parse(readFileSync(new URL("../data/phoenix/area.json", import.meta.url), "utf8"));

test("airports: by id with or without its K, by the start of any word of the name, best first", () => {
  const ids = (q: string) => findAirports(q, airports).map((a) => a.id);
  assert.equal(ids("kiwa")[0], "KIWA");
  assert.equal(ids(" IWA ")[0], "KIWA");
  assert.ok(ids("scottsdale").includes("KSDL"));
  assert.ok(ids("gate").includes("KIWA"));
  assert.deepEqual(ids("25L"), []);
  assert.deepEqual(ids("k"), []);
  assert.deepEqual(ids("zzz"), []);
  const usa: AirspaceFile = JSON.parse(readFileSync(new URL("../maps/usa/area.json", import.meta.url), "utf8"));
  assert.equal(findAirports("kjfk", usa.airports)[0].id, "KJFK");
  assert.equal(findAirports("san", usa.airports)[0].id, "KSAN");
  assert.ok(findAirports("san", usa.airports).length === 8);
});

test("procedures match on any part of the name, grouped by airport and type in the spec's order", () => {
  const g = search("25L", airports);
  assert.ok(g.length > 0 && g.every((x) => x.hits.every((h) => h.procedure.name.includes("25L"))));
  assert.deepEqual(g.filter((x) => x.airport === "KPHX").map((x) => x.type), ["IAP"]);
  const b = search("bnyrd", airports);
  assert.ok(b.length >= 5 && b.every((x) => x.type === "SID" && x.hits[0].procedure.name === "BNYRD6"));
});

test("nothing matches nothing", () => {
  assert.deepEqual(search("qqqq", airports), []); // not "zzz": IZZZO8 is a real departure
  assert.deepEqual(search("   ", airports), []);
});

test("the airport list: every airport with procedures, by id", () => {
  const list = airportList(airports);
  assert.ok(list.length > 0 && list.every((a) => a.procedures.length > 0));
  assert.deepEqual(list.map((a) => a.id), [...list.map((a) => a.id)].sort());
  assert.ok(list.some((a) => a.id === "KPHX"));
});

test("an airport's procedures: all of them, grouped Approaches, Arrivals, Departures", () => {
  const kphx = airports.find((a) => a.id === "KPHX")!;
  const g = proceduresAt(kphx);
  assert.deepEqual(g.map((x) => x.type), ["IAP", "STAR", "SID"]);
  assert.equal(g.flatMap((x) => x.hits).length, kphx.procedures.length);
});

test("W8: cached search stays consistent across repeated calls and freshly reordered airport arrays", () => {
  const reversed = [...airports].reverse();
  assert.deepEqual(
    findAirports("phx", airports).map((a) => a.id),
    findAirports("phx", reversed).map((a) => a.id),
  );
  const g1 = search("25L", airports);
  const g2 = search("25L", airports);
  assert.deepEqual(g1, g2);
  const gRev = search("25L", reversed);
  assert.ok(gRev.length > 0 && gRev.every((x) => x.hits.every((h) => h.procedure.name.includes("25L"))));
});
