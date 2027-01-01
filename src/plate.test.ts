import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AirspaceFile } from "./airspace.js";
import type { Context } from "./freeroam.js";
import { chartFor, fitChart, keepIn, pageArrows, pickOrder, pickRefs, platePageTarget, plateView, zoomAbout } from "./plate.js";
import type { ProcedureRef } from "./scene.js";
import type { ChartEntry } from "./tpp.js";

const e = (name: string, procedures: string[], pages = 1): ChartEntry => ({ name, kind: "IAP", pages: Array.from({ length: pages }, (_, i) => `${i}.png`), procedures });
const ils07L = e("ILS OR LOC/DME RWY 07L", ["ILS RWY 07L", "LOC RWY 07L"]);
const ils07R = e("ILS OR LOC RWY 07R", ["ILS RWY 07R", "LOC RWY 07R"]), bxk = e("BUCKEYE FOUR", ["BXK4"], 2), visual = e("RIVER VISUAL RWY 19", []);
const sdl = e("RNAV (RNP) Z RWY 03", ["RNAV (RNP) Z RWY 03"]);
const idx = new Map([["KPHX", [ils07L, ils07R, bxk, visual]], ["KSDL", [sdl]]]);

test("the picker: charts of what is shown first, then the airport's others in FAA order", () => {
  const names = (refs: ProcedureRef[], at: string | null) => pickOrder(idx, refs, at).map((p) => `${p.airport} ${p.entry.name}`);
  assert.deepEqual(names([{ airport: "KPHX", name: "BXK4" }, { airport: "KPHX", name: "ILS RWY 07R" }, { airport: "KPHX", name: "LOC RWY 07R" }], "KPHX"),
    ["KPHX BUCKEYE FOUR", "KPHX ILS OR LOC RWY 07R", "KPHX ILS OR LOC/DME RWY 07L", "KPHX RIVER VISUAL RWY 19"]);
  assert.deepEqual(names([{ airport: "KSDL", name: "RNAV (RNP) Z RWY 03" }], "KPHX")[0], "KSDL RNAV (RNP) Z RWY 03");
  assert.deepEqual(names([{ airport: "KFFZ", name: "X" }], null), []);
});
test("a shown procedure's chart, keeping the one picked when it draws it", () => {
  assert.equal(chartFor(idx.get("KPHX")!, "LOC RWY 07R", ils07R), ils07R); // picking ILS OR LOC RWY 07R re-enters with its refs
  assert.equal(chartFor(idx.get("KPHX")!, "ILS RWY 07L", null), ils07L);
  assert.equal(chartFor(idx.get("KPHX")!, "ILS RWY 07L", bxk), ils07L);
  assert.equal(chartFor(idx.get("KPHX")!, "TFD4", null), null);
});
test("picking shows the chart's procedures; arrows only for several pages", () => {
  assert.deepEqual(pickRefs({ airport: "KPHX", entry: ils07R }), [{ airport: "KPHX", name: "ILS RWY 07R" }, { airport: "KPHX", name: "LOC RWY 07R" }]);
  assert.deepEqual(pickRefs({ airport: "KPHX", entry: visual }), []);
  assert.equal(pageArrows(1, 1), null);
  assert.deepEqual(pageArrows(2, 1), { back: false, next: true });
  assert.deepEqual(pageArrows(2, 2), { back: true, next: false });
});
test("fit and zoom", () => {
  const f = fitChart({ w: 1700, h: 2200 }, { w: 400, h: 600 });
  assert.ok(Math.abs(f.s - 400 / 1700) < 1e-9 && Math.abs(f.x) < 1e-9 && Math.abs(f.y - (600 - 2200 * f.s) / 2) < 1e-9);
  assert.deepEqual(zoomAbout({ x: 0, y: 0, s: 1 }, 2, [100, 50], 0.5, 3), { x: -100, y: -50, s: 2 });
  assert.deepEqual(zoomAbout({ x: 0, y: 0, s: 2 }, 4, [0, 0], 0.5, 3), { x: 0, y: 0, s: 3 });
  assert.equal(zoomAbout({ x: 0, y: 0, s: 1 }, 0.1, [0, 0], 0.5, 3).s, 0.5);
  // A chart can't be dragged away: zoomed in it covers the box, fitted it stays inside it.
  assert.deepEqual(keepIn({ x: 500, y: -5000, s: 1 }, { w: 1000, h: 1000 }, { w: 400, h: 600 }), { x: 0, y: -400, s: 1 });
  assert.deepEqual(keepIn({ x: -50, y: 900, s: 0.4 }, { w: 1000, h: 1000 }, { w: 400, h: 600 }), { x: 0, y: 200, s: 0.4 });
});

test("page targets: relative files and hosted PNGs render inline; external PDFs stay links", () => {
  const resolve = (rel: string) => `https://skycake.app/viewer/maps/usa/${rel}`;
  assert.deepEqual(platePageTarget("00322il7r.png", resolve), { kind: "img", url: "https://skycake.app/viewer/maps/usa/charts/00322il7r.png" });
  assert.deepEqual(platePageTarget("../../../data/phoenix/charts/00322il7r.png", resolve), { kind: "img", url: "https://skycake.app/viewer/maps/usa/charts/../../../data/phoenix/charts/00322il7r.png" });
  assert.deepEqual(platePageTarget("https://skycake-plates.pages.dev/2026-12-24/00556il18l.png", resolve), { kind: "img", url: "https://skycake-plates.pages.dev/2026-12-24/00556il18l.png" });
  assert.deepEqual(platePageTarget("https://aeronav.faa.gov/d-tpp/2613/00556IL18L.PDF", resolve), { kind: "pdf", url: "https://aeronav.faa.gov/d-tpp/2613/00556IL18L.PDF" });
});

const data: AirspaceFile = JSON.parse(readFileSync(new URL("../data/phoenix/area.json", import.meta.url), "utf8"));
test("an area without charts has no panel", () => {
  const p = plateView({ data: { ...data, plates: undefined } } as unknown as Context, { show: () => {} });
  assert.equal(p.has, false);
  assert.equal(p.el, null);
  assert.equal(p.mode(), null);
});
