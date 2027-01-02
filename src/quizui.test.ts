import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AirspaceFile } from "./airspace.js";
import { MAX_QUIZ_AIRPORTS, selectQuizAirports } from "./quizui.js";

test("W7: selectQuizAirports caps unfiltered national map fetches while preserving regional and explicit filters", () => {
  const phx: AirspaceFile = JSON.parse(readFileSync(new URL("../data/phoenix/area.json", import.meta.url), "utf8"));
  const usa: AirspaceFile = JSON.parse(readFileSync(new URL("../maps/usa/area.json", import.meta.url), "utf8"));
  const ak: AirspaceFile = JSON.parse(readFileSync(new URL("../maps/alaska/area.json", import.meta.url), "utf8"));

  // Regional map keeps all airports with procedures.
  const phxAll = phx.airports.filter((a) => a.procedures.length > 0).map((a) => a.id);
  assert.deepEqual(selectQuizAirports(phx), phxAll);

  // Explicit filter is always honored verbatim.
  assert.deepEqual(selectQuizAirports(usa, ["KPHX", "KJFK"]), ["KPHX", "KJFK"]);

  // National maps cap procedure fetches to MAX_QUIZ_AIRPORTS distinct valid airport IDs.
  let seed = 12345;
  const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const usaPicked = selectQuizAirports(usa, undefined, rng);
  assert.equal(usaPicked.length, MAX_QUIZ_AIRPORTS);
  assert.equal(new Set(usaPicked).size, MAX_QUIZ_AIRPORTS);
  const usaValid = new Set(usa.airports.filter((a) => a.procedures.length > 0).map((a) => a.id));
  for (const id of usaPicked) assert.ok(usaValid.has(id), `invalid airport ${id}`);

  const akPicked = selectQuizAirports(ak, undefined, rng);
  assert.equal(akPicked.length, MAX_QUIZ_AIRPORTS);
  assert.equal(new Set(akPicked).size, MAX_QUIZ_AIRPORTS);
});

test("selectQuizAirports always retains generator-specified airports on large national maps", () => {
  const usa: AirspaceFile = JSON.parse(readFileSync(new URL("../maps/usa/area.json", import.meta.url), "utf8"));
  const requested = ["KPHX", "KSDL", "KDEN", "KSEA"];

  // Fixed quiz where all procedure generators specify airports (outer mode has no airport filter):
  // returns only the requested airports without dropping any or firing random extra fetches.
  let seed = 42;
  const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const onlyExplicit = selectQuizAirports(usa, undefined, rng, MAX_QUIZ_AIRPORTS, [
    { generate: "procedure", count: 2, airports: ["KPHX", "KSDL"] },
    { generate: "find", count: 2, airports: ["KDEN", "KSEA", "KPHX"] },
  ]);
  assert.deepEqual(onlyExplicit, requested);

  // Mixed fixed quiz (explicit generator airports + an unfiltered procedure generator):
  // ALL requested airports are always retained across many seeds, plus random sample up to MAX_QUIZ_AIRPORTS.
  for (let trial = 0; trial < 20; trial++) {
    const picked = selectQuizAirports(usa, undefined, rng, MAX_QUIZ_AIRPORTS, [
      { generate: "procedure", count: 1, airports: ["KPHX", "KSDL"] },
      { generate: "find", count: 1, airports: ["KDEN", "KSEA"] },
      { generate: "find", count: 2 },
    ]);
    assert.equal(picked.length, MAX_QUIZ_AIRPORTS);
    assert.equal(new Set(picked).size, MAX_QUIZ_AIRPORTS);
    for (const id of requested) {
      assert.ok(picked.includes(id), `trial ${trial}: missing explicitly requested airport ${id}`);
    }
  }

  // If explicit generator airports exceed MAX_QUIZ_AIRPORTS, none are dropped.
  const many = usa.airports.filter((a) => a.procedures.length > 0).slice(0, MAX_QUIZ_AIRPORTS + 6).map((a) => a.id);
  const keptMany = selectQuizAirports(usa, undefined, rng, MAX_QUIZ_AIRPORTS, [
    { generate: "procedure", count: 1, airports: many },
    { generate: "find", count: 1 },
  ]);
  assert.equal(keptMany.length, many.length);
  for (const id of many) assert.ok(keptMany.includes(id));

  // Airspace-only generators with no airport filter return empty fetch set.
  assert.deepEqual(
    selectQuizAirports(usa, undefined, rng, MAX_QUIZ_AIRPORTS, [
      { generate: "find", count: 2, kinds: ["B"] },
      { generate: "read", count: 2 },
    ]),
    [],
  );
});
