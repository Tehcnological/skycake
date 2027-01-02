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
