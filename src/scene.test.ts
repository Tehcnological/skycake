import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chartsOf, drawn, LEGACY_AREA_IDS, resolveAreaId, type AirspaceFile } from "./airspace.js";
import { SceneError, firstScene, framedOnly, freeRoamScene, inheritedPlate, resolve, shorthand, stripPlayback, usable } from "./scene.js";

const data: AirspaceFile = JSON.parse(readFileSync(new URL("../data/phoenix/area.json", import.meta.url), "utf8"));

test("free roam starts with every type drawn in the area raised, framed on the whole chart", () => {
  const r = resolve(freeRoamScene(data), data);
  assert.equal(r.camera, "fit");
  assert.equal(r.raised.size, data.areas.filter((a) => drawn(a.kind)).length);
  assert.deepEqual([r.diagram, r.height, r.tags, r.procedures], [null, 1, true, []]);
});

test("raise takes kinds and single areas; an unknown area, diagram or procedure throws", () => {
  const r = resolve({ raise: ["D", { area: "b-phoenix-class-b-sfc-90" }] }, data);
  assert.ok(r.raised.has("d-chandler-municipal-airport-class-d") && r.raised.has("b-phoenix-class-b-sfc-90"));
  assert.ok(![...r.raised].some((id) => id.startsWith("e700-") || id.startsWith("r-")));
  assert.throws(() => resolve({ raise: [{ area: "nope" }] }, data), SceneError);
  assert.throws(() => resolve({ diagram: "P08" }, data), SceneError);
  assert.throws(() => resolve({ procedures: [{ airport: "KPHX", name: "NOPE 1" }] }, data), SceneError);
  assert.deepEqual(resolve({ procedures: [{ airport: "KPHX", name: "EAGUL6", draw: true }] }, data).procedures, [{ airport: "KPHX", name: "EAGUL6", draw: true }]);
});

test("the old options still work as a first scene", () => {
  assert.equal(shorthand({}, data), undefined);
  const s = shorthand({ types: ["B"], airport: "KSDL", approach: "RNAV (RNP) Z RWY 03" }, data)!;
  assert.deepEqual(s.raise, ["B"]);
  assert.deepEqual(s.procedures, [{ airport: "KSDL", name: "RNAV (RNP) Z RWY 03" }]);
});

test("the approach shorthand frames the approach", () => {
  const s = shorthand({ approach: "ILS RWY 25L" }, data)!;
  assert.deepEqual(s.camera, { frame: [{ procedure: { airport: "KPHX", name: "ILS RWY 25L" } }] });
});

test("a first scene with a name the data no longer has falls back to free roam and says why", () => {
  const said: string[] = [];
  const s = firstScene({ approach: "ILS OR LOC RWY 25L" }, data, (m) => said.push(m));
  assert.deepEqual(s, freeRoamScene(data));
  assert.match(said[0], /ILS OR LOC RWY 25L/);
  assert.deepEqual(firstScene({ types: ["D"] }, data, () => assert.fail("no warning")).raise, ["D"]);
  assert.equal(resolve({ camera: null }, data).camera, null);
});

test("camera targets are checked like every other name", () => {
  assert.throws(() => resolve({ camera: { frame: [{ area: "nope" }] } }, data), SceneError);
  assert.throws(() => resolve({ camera: { frame: [{ diagram: "P08" }] } }, data), SceneError);
  assert.throws(() => resolve({ camera: { frame: [{ procedure: { airport: "KPHX", name: "NOPE 1" } }] } }, data), SceneError);
  assert.doesNotThrow(() => resolve({ camera: { frame: [{ area: "b-phoenix-class-b-sfc-90" }, { diagram: "KPHX" }, { point: [33.4, -112] }] } }, data));
  const said: string[] = [];
  assert.deepEqual(firstScene({ scene: { camera: { frame: [{ area: "gone" }] } } }, data, (m) => said.push(m)), freeRoamScene(data));
  assert.match(said[0], /gone/);
});

test("procedures the camera frames but the scene does not show are listed for loading", () => {
  const ils = { airport: "KPHX", name: "ILS RWY 25L" }, eagul = { airport: "KPHX", name: "EAGUL6" };
  assert.deepEqual(framedOnly({ camera: { frame: [{ procedure: ils }] } }), [ils]);
  assert.deepEqual(framedOnly({ procedures: [ils], camera: { frame: [{ procedure: ils }, { procedure: eagul }, { diagram: "KPHX" }] } }), [eagul]);
  assert.deepEqual(framedOnly({ camera: "fit" }), []);
  assert.deepEqual(framedOnly({}), []);
});

test("the chart: the TAC (sectional outside it) unless a scene asks for the sectional, or the area has no TAC", () => {
  assert.equal(resolve({}, data).chart, "tac");
  assert.equal(resolve({ chart: "sectional" }, data).chart, "sectional");
  assert.equal(resolve({ chart: "tac" }, { ...data, charts: { sectional: "s.webp" } }).chart, "sectional");
});

test("the IFR charts: asked for by name, in the button's order, and an area without them falls back to its first chart", () => {
  const over = { url: "o.webp", bounds: data.bounds };
  const all = { sectional: "s.webp", tac: over, low: "l.webp", area: over };
  assert.equal(resolve({ chart: "area" }, { ...data, charts: all }).chart, "area");
  assert.equal(resolve({ chart: "low" }, { ...data, charts: all }).chart, "low");
  assert.equal(resolve({ chart: "low" }, { ...data, charts: { sectional: "s.webp", tac: over } }).chart, "tac");
  assert.equal(resolve({ chart: "area" }, { ...data, charts: { sectional: "s.webp" } }).chart, "sectional");
  assert.deepEqual(chartsOf(all), ["tac", "sectional", "area", "low"]);
  assert.deepEqual(chartsOf({ sectional: "s.webp" }), ["sectional"]);
  // The area chart only covers its own map, so it needs the low around it.
  assert.deepEqual(chartsOf({ sectional: "s.webp", area: over }), ["sectional"]);
});

test("highlight and airplane resolve; unknown names in them throw", () => {
  const r = resolve({ highlight: [{ area: "b-phoenix-class-b-sfc-90" }, { airport: "KPHX" }], airplane: { at: [33.43, -112.01, 4500] } }, data);
  assert.deepEqual(r.highlight, [{ area: "b-phoenix-class-b-sfc-90" }, { airport: "KPHX" }]);
  assert.deepEqual(r.airplane, { at: [33.43, -112.01, 4500] });
  assert.throws(() => resolve({ highlight: [{ area: "nope" }] }, data), SceneError);
  assert.throws(() => resolve({ highlight: [{ airport: "KZZZ" }] }, data), SceneError);
  assert.throws(() => resolve({ airplane: { along: { airport: "KPHX", name: "NOPE" }, seconds: 10 } }, data), SceneError);
  assert.throws(() => resolve({ airplane: { at: [0, 0, 4500] } }, data), SceneError); // outside the area's bounds
});

test("draw is kept per procedure and stripPlayback removes playback", () => {
  const name = data.airports.find((a) => a.id === "KPHX")!.procedures[0].name;
  const scene = { procedures: [{ airport: "KPHX", name, draw: true }], highlight: [{ airport: "KPHX" }], airplane: { at: [33.43, -112.01, 4500] as [number, number, number] } };
  assert.equal(resolve(scene, data).procedures[0].draw, true);
  assert.deepEqual(stripPlayback(scene), { procedures: [{ airport: "KPHX", name }] });
  assert.equal(resolve({}, data).airplane, null);
  assert.equal("plate" in stripPlayback({ plate: { airport: "KPHX", chart: "X" } }), false);
});

test("usable leaves out each field naming something missing, and keeps the rest", () => {
  const said: string[] = [];
  const scene = {
    raise: [{ area: "nope" }],
    procedures: [{ airport: "KPHX", name: "EAGUL6" }],
    highlight: [{ fix: "GONE" }],
    camera: { frame: [{ fix: "BXK" }] },
    diagram: "P08",
    tags: false,
  };
  const out = usable(scene, data, (f) => f === "BXK", (m) => said.push(m));
  assert.deepEqual(out, { procedures: scene.procedures, camera: scene.camera, tags: false });
  assert.deepEqual(said, ["no area nope; leaving out the scene's raise", "no fix GONE; leaving out the scene's highlight", "no diagram for P08; leaving out the scene's diagram"]);
  assert.doesNotThrow(() => resolve(out, data));
});

test("plate: an airport the area has, a whole page from 1, or null", () => {
  assert.doesNotThrow(() => resolve({ plate: { airport: "KPHX", chart: "ILS OR LOC RWY 07R" } }, data));
  assert.doesNotThrow(() => resolve({ plate: null }, data));
  assert.throws(() => resolve({ plate: { airport: "KZZZ", chart: "X" } }, data), /no airport KZZZ/);
  assert.throws(() => resolve({ plate: { airport: "KPHX", chart: "X", page: 0 } }, data), /plate page 0 is not a page number/);
  assert.throws(() => resolve({ plate: { airport: "KPHX", chart: "X", page: 1.5 } }, data), /plate page 1.5/);
});

test("a step without a plate shows the nearest earlier step's chart, whatever way the student came", () => {
  const ils = { airport: "KPHX", chart: "ILS OR LOC RWY 07R" };
  const star = { airport: "KPHX", chart: "EAGUL SIX (RNAV)", page: 2 };
  const steps = [{}, { plate: ils }, { raise: ["B" as const] }, { plate: star }, undefined, { plate: null }, {}];
  assert.equal(inheritedPlate(steps, 0), null); // nothing before it: closed
  assert.equal(inheritedPlate(steps, 1), ils); // its own
  assert.equal(inheritedPlate(steps, 2), ils); // after a plate step
  assert.equal(inheritedPlate(steps, 3), star);
  assert.equal(inheritedPlate(steps, 4), star); // a question with no scene
  assert.equal(inheritedPlate(steps, 6), null); // after a null
  // The player and the quiz (DOM only, so read, not run) both show each step's or item's scene through it.
  for (const f of ["player.ts", "quizui.ts"]) assert.match(readFileSync(new URL(f, import.meta.url), "utf8"), /plate: inheritedPlate\(/, f);
});

test("a scene that shows or flies a procedure and names no chart is on the IFR chart, its raised areas still shown", () => {
  const over = { url: "o.webp", bounds: data.bounds };
  const d = { ...data, charts: { sectional: "s.webp", tac: over, low: "l.webp", area: over } };
  const ils = { airport: "KPHX", name: "ILS RWY 07L" };
  const r = resolve({ raise: ["B"], procedures: [ils] }, d);
  assert.deepEqual([r.chart, r.keepRaised], ["area", true]);
  assert.equal(resolve({ airplane: { along: ils, seconds: 10 } }, d).chart, "area");
  assert.deepEqual([resolve({ procedures: [ils], chart: "tac" }, d).chart, resolve({ procedures: [ils], chart: "tac" }, d).keepRaised], ["tac", false]);
  assert.deepEqual([resolve({ raise: ["B"] }, d).chart, resolve({ raise: ["B"] }, d).keepRaised], ["tac", false]);
  // An area without IFR charts stays on its VFR one.
  assert.equal(resolve({ procedures: [ils] }, { ...data, charts: { sectional: "s.webp" } }).chart, "sectional");
});

test("a highlighted area is raised too", () => {
  const r = resolve({ highlight: [{ area: "d-chandler-municipal-airport-class-d" }, { airport: "KPHX" }] }, data);
  assert.deepEqual([...r.raised], ["d-chandler-municipal-airport-class-d"]);
});

test("a malformed scene from a link falls back to free roam with a warning, never a crash", () => {
  const bad = ["x", [], null, 5, { raise: 5 }, { procedures: "KPHX" }, { camera: { frame: 7 } }, { raise: [null] }];
  for (const scene of bad) {
    const said: string[] = [];
    assert.deepEqual(firstScene({ scene: scene as never }, data, (m) => said.push(m)), freeRoamScene(data), JSON.stringify(scene));
    assert.equal(said.length, 1, JSON.stringify(scene));
  }
});

test("all 15 legacy Alaska offshore airspace IDs resolve cleanly to their canonical 1.4.0 IDs", () => {
  const alaska: AirspaceFile = JSON.parse(readFileSync(new URL("../maps/alaska/area.json", import.meta.url), "utf8"));
  const known = new Set(alaska.areas.map((a) => a.id));
  const entries = Object.entries(LEGACY_AREA_IDS);
  assert.equal(entries.length, 15, "expected exactly 15 migrated Alaska offshore IDs");

  for (const [oldId, newId] of entries) {
    assert.equal(known.has(oldId), false, `legacy ID ${oldId} should no longer be a primary ID in maps/alaska/area.json`);
    assert.equal(known.has(newId), true, `canonical ID ${newId} must exist in maps/alaska/area.json`);
    assert.equal(resolveAreaId(oldId, known), newId);
    // Unrelated datasets (like Phoenix) do not alias when the canonical ID is absent.
    const phxKnown = new Set(data.areas.map((a) => a.id));
    assert.equal(resolveAreaId(oldId, phxKnown), oldId);

    // Scene resolve(), raise, highlight, camera.frame, and usable() all accept the legacy ID seamlessly.
    const resolved = resolve(
      {
        raise: [{ area: oldId }],
        highlight: [{ area: oldId }],
        camera: { frame: [{ area: oldId }] },
      },
      alaska,
    );
    assert.ok(resolved.raised.has(newId), `raise should resolve ${oldId} -> ${newId}`);
    assert.deepEqual(resolved.highlight, [{ area: newId }]);
    assert.deepEqual(resolved.camera, { frame: [{ area: newId }] });

    const warnings: string[] = [];
    const cleaned = usable(
      { raise: [{ area: oldId }], highlight: [{ area: oldId }], camera: { frame: [{ area: oldId }] } },
      alaska,
      () => false,
      (m) => warnings.push(m),
    );
    assert.deepEqual(warnings, [], `usable() should not warn for migrated legacy ID ${oldId}`);
    assert.deepEqual(cleaned.raise, [{ area: oldId }]);
  }
});
