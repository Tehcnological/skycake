import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { AirspaceFile } from "./airspace.js";
import { decodeDem } from "./dem.js";
import { along } from "./fly.js";
import { geodesicDirect, geodesicInverse, geodesicNm } from "./geodesic.js";
import type { Procedure } from "./procedure.js";
import {
  DEFAULT_ROUTE_PERFORMANCE,
  DEFAULT_SAMPLE_STEP_NM,
  ILLUSTRATIVE_CLIMB_LABEL,
  MAX_ROUTE_POINTS,
  MAX_ROUTE_SAMPLES,
  PERFORMANCE_PRESETS,
  buildIllustrativeSidClimb,
  buildRouteProfileGeometry,
  buildRouteWalkthroughSteps,
  computeRouteNavlog,
  cruisingAltitudeNote,
  decodeRouteParam,
  encodeRouteParam,
  joinRouteProcedures,
  parsePreferredRoutes,
  parseTypedRoute,
  planRoute,
  profileRoute,
  resolvePoint,
  sampleRouteCrossings,
  sampleRouteProfile,
  searchRoutePoints,
  windTriangle,
  type AirspaceCrossing,
  type RouteLookupData,
  type RoutePerformance,
  type RoutePlan,
  type RoutePoint,
} from "./route.js";

function loadArea(region: string): AirspaceFile {
  return JSON.parse(fs.readFileSync(`data/${region}/area.json`, "utf8")) as AirspaceFile;
}

async function loadDem(region: string, file = "dem.bin"): Promise<Int16Array> {
  return decodeDem(fs.readFileSync(`data/${region}/${file}`));
}

function toBase64Url(json: unknown): string {
  return Buffer.from(JSON.stringify(json), "utf8").toString("base64url");
}

test("windTriangle matches hand-worked aviation cases and returns null on no solution", () => {
  // Calm wind
  const calm = windTriangle(90, 110, 0, 0);
  assert.ok(calm);
  assert.equal(calm.wcaDeg, 0);
  assert.equal(calm.trueHeadingDeg, 90);
  assert.equal(calm.headingRef, "true");
  assert.equal(calm.magneticHeadingDeg, null);
  assert.equal(calm.gsKt, 110);

  // Direct headwind: course 360, TAS 120, wind 360/20 -> WCA 0, TH 0, GS 100
  const head = windTriangle(360, 120, 360, 20);
  assert.ok(head);
  assert.ok(Math.abs(head.wcaDeg) < 1e-9);
  assert.ok(Math.abs(head.trueHeadingDeg) < 1e-9);
  assert.ok(Math.abs(head.gsKt - 100) < 1e-9);
  assert.ok(Math.abs(head.headwindKt - 20) < 1e-9);

  // Direct tailwind: course 090, TAS 100, wind 270/25 -> WCA 0, TH 90, GS 125
  const tail = windTriangle(90, 100, 270, 25);
  assert.ok(tail);
  assert.ok(Math.abs(tail.wcaDeg) < 1e-9);
  assert.ok(Math.abs(tail.trueHeadingDeg - 90) < 1e-9);
  assert.ok(Math.abs(tail.gsKt - 125) < 1e-9);
  assert.ok(Math.abs(tail.headwindKt + 25) < 1e-9);

  // 90-degree crosswind from right (exact 3-4-5 triangle): course 000, TAS 100, wind 090/60 -> GS 80, WCA +36.8699
  const xRight = windTriangle(0, 100, 90, 60);
  assert.ok(xRight);
  const expectedWca = (Math.asin(0.6) * 180) / Math.PI;
  assert.ok(Math.abs(xRight.wcaDeg - expectedWca) < 1e-6);
  assert.ok(Math.abs(xRight.trueHeadingDeg - expectedWca) < 1e-6);
  assert.ok(Math.abs(xRight.gsKt - 80) < 1e-6);

  // 90-degree crosswind from left: course 000, TAS 100, wind 270/60 -> GS 80, WCA -36.8699, TH 323.1301
  const xLeft = windTriangle(0, 100, 270, 60);
  assert.ok(xLeft);
  assert.ok(Math.abs(xLeft.wcaDeg + expectedWca) < 1e-6);
  assert.ok(Math.abs(xLeft.trueHeadingDeg - (360 - expectedWca)) < 1e-6);
  assert.ok(Math.abs(xLeft.gsKt - 80) < 1e-6);

  // Oblique wind: course 090, TAS 120, wind 030/30 -> rel -60 deg, cross -25.9808, head +15
  const oblique = windTriangle(90, 120, 30, 30);
  assert.ok(oblique);
  const cross = -30 * Math.sin(Math.PI / 3);
  const headC = 30 * Math.cos(Math.PI / 3);
  const wcaRad = Math.asin(cross / 120);
  const expectedGs = 120 * Math.cos(wcaRad) - headC;
  assert.ok(Math.abs(oblique.wcaDeg - (wcaRad * 180) / Math.PI) < 1e-6);
  assert.ok(Math.abs(oblique.gsKt - expectedGs) < 1e-6);

  // Magnetic variation: +12 deg E (East is least: 000T -> 348M), -13 deg W (West is best: 000T -> 013M)
  const eastVar = windTriangle(0, 100, 0, 0, 12);
  assert.ok(eastVar);
  assert.equal(eastVar.headingRef, "magnetic");
  assert.equal(eastVar.magneticHeadingDeg, 348);
  assert.equal(eastVar.headingDeg, 348);

  const westVar = windTriangle(0, 100, 0, 0, -13);
  assert.ok(westVar);
  assert.equal(westVar.headingRef, "magnetic");
  assert.equal(westVar.magneticHeadingDeg, 13);
  assert.equal(westVar.headingDeg, 13);

  // No-solution cases
  assert.equal(windTriangle(0, 100, 0, 100), null, "direct headwind == TAS");
  assert.equal(windTriangle(0, 100, 90, 100), null, "90-deg crosswind == TAS");
  assert.equal(windTriangle(0, 100, 0, 120), null, "direct headwind > TAS");
  assert.equal(windTriangle(0, 100, 90, 105), null, "crosswind > TAS");
  assert.equal(windTriangle(0, 0, 0, 0), null, "zero TAS");
  assert.equal(windTriangle(0, -10, 0, 0), null, "negative TAS");
  assert.equal(windTriangle(0, 100, 0, -5), null, "negative wind speed");
});

test("Phoenix real data: KCHD -> KCGZ -> KTUS at 5,500 ft (84.3 NM, Chandler D & Tucson C, no Phoenix B)", async () => {
  const phx = loadArea("phoenix");
  const dem = await loadDem("phoenix", "dem.bin");
  const maxDem = await loadDem("phoenix", "max.bin");

  const parsed = parseTypedRoute("KCHD KCGZ KTUS", phx);
  assert.equal(parsed.unresolved.length, 0);
  assert.deepEqual(
    parsed.points.map((p) => p.id),
    ["KCHD", "KCGZ", "KTUS"],
  );

  const plan: RoutePlan = {
    points: parsed.points,
    rules: "vfr",
    cruiseFt: 5500,
    tasKt: 110,
    windDirDeg: 270,
    windKt: 10,
    gph: 8.5,
  };

  const planned = planRoute(plan, { data: phx });
  assert.equal(planned.valid, true);
  assert.equal(planned.headingRef, "magnetic");
  assert.equal(planned.legs.length, 2);
  assert.ok(
    Math.abs(planned.totalNm - 84.3) <= 0.2,
    `expected ~84.3 NM, got ${planned.totalNm.toFixed(3)} NM`,
  );
  assert.ok(planned.totalHours !== null && planned.totalHours > 0.5 && planned.totalHours < 1.2);
  assert.ok(planned.totalFuelGal !== null && Math.abs(planned.totalFuelGal - planned.totalHours * 8.5) < 1e-6);

  // Southeastbound courses (~173 deg, ~140 deg) at 5,500 ft VFR fit 14 CFR 91.159 (odd + 500)
  for (const leg of planned.legs) {
    assert.equal(leg.altitudeCheck.ok, true);
    assert.equal(leg.altitudeCheck.rule, "91.159");
    assert.equal(leg.altitudeCheck.hemisphere, "east");
  }

  const { crossings, profile } = sampleRouteCrossings(plan, phx, dem, { maxGrid: maxDem });

  // Must cross Chandler Class D and Tucson Class C, and must NOT cross Phoenix Class B at 5,500 ft
  const hasChandlerD = crossings.some(
    (c) => c.kind === "D" && /chandler/i.test(c.name),
  );
  const hasTucsonC = crossings.some(
    (c) => c.kind === "C" && /tucson/i.test(c.name),
  );
  const hasClassB = crossings.some((c) => c.kind === "B");

  assert.equal(hasChandlerD, true, `expected Chandler Class D in crossings: ${JSON.stringify(crossings)}`);
  assert.equal(hasTucsonC, true, `expected Tucson Class C in crossings: ${JSON.stringify(crossings)}`);
  assert.equal(hasClassB, false, `expected NO Class B at 5,500 ft, got: ${JSON.stringify(crossings)}`);

  const chandler = crossings.find((c) => c.kind === "D" && /chandler/i.test(c.name))!;
  assert.equal(chandler.requirements.radio, true);
  assert.equal(chandler.requirements.clearance, false);

  const tucson = crossings.find((c) => c.kind === "C" && /tucson/i.test(c.name))!;
  assert.equal(tucson.requirements.radio, true);
  assert.equal(tucson.requirements.transponder, true);
  assert.equal(tucson.requirements.clearance, false);

  // Clean terrain clearance along Phoenix-Tucson corridor at 5,500 ft
  assert.equal(profile.hasTerrainWarning, false);
  assert.equal(profile.notObstacleCheck, true);
  assert.ok(/not an obstacle check/i.test(profile.disclaimer));
  assert.ok(profile.tuples.length > 100);
});

test("14 CFR 91.159 (VFR) and 91.179 (IFR) at exact course and altitude edges", () => {
  // VFR 91.159: <= 3,000 ft AGL is exempt
  const exemptExact = cruisingAltitudeNote({ rules: "vfr", altitudeFt: 4200, courseDeg: 90, maxGroundFt: 1200 });
  assert.equal(exemptExact.ok, true);
  assert.equal(exemptExact.exempt, true);
  assert.equal(exemptExact.note, null);

  const aboveExempt = cruisingAltitudeNote({ rules: "vfr", altitudeFt: 4201, courseDeg: 90, maxGroundFt: 1200 });
  assert.equal(aboveExempt.ok, false);
  assert.equal(aboveExempt.exempt, false);

  // VFR course edges: 0 and 179.9 -> east (odd + 500); 180 and 359.9 -> west (even + 500)
  for (const eastCourse of [0, 179.9, 360]) {
    for (const goodAlt of [3500, 5500, 17500]) {
      const r = cruisingAltitudeNote({ rules: "vfr", altitudeFt: goodAlt, courseDeg: eastCourse, maxGroundFt: 0 });
      assert.equal(r.ok, true, `VFR east ${eastCourse} at ${goodAlt}`);
      assert.equal(r.hemisphere, "east");
    }
    for (const badAlt of [4500, 6500, 5000, 16500]) {
      const r = cruisingAltitudeNote({ rules: "vfr", altitudeFt: badAlt, courseDeg: eastCourse, maxGroundFt: 0 });
      assert.equal(r.ok, false, `VFR east ${eastCourse} at ${badAlt}`);
      assert.ok(r.note && r.note.includes("true course"));
    }
  }

  for (const westCourse of [180, 359.9]) {
    for (const goodAlt of [4500, 6500, 16500]) {
      const r = cruisingAltitudeNote({ rules: "vfr", altitudeFt: goodAlt, courseDeg: westCourse, maxGroundFt: 0 });
      assert.equal(r.ok, true, `VFR west ${westCourse} at ${goodAlt}`);
      assert.equal(r.hemisphere, "west");
    }
    for (const badAlt of [3500, 5500, 17500, 4000]) {
      const r = cruisingAltitudeNote({ rules: "vfr", altitudeFt: badAlt, courseDeg: westCourse, maxGroundFt: 0 });
      assert.equal(r.ok, false, `VFR west ${westCourse} at ${badAlt}`);
    }
  }

  // VFR at or above 18,000 ft MSL -> Class A (IFR only)
  for (const alt of [18000, 18500]) {
    const r = cruisingAltitudeNote({ rules: "vfr", altitudeFt: alt, courseDeg: 90, maxGroundFt: 0 });
    assert.equal(r.ok, false);
    assert.ok(r.note && /Class A/i.test(r.note));
  }

  // IFR 91.179 course and altitude edges
  for (const eastCourse of [0, 179.9]) {
    for (const goodAlt of [3000, 5000, 17000]) {
      const r = cruisingAltitudeNote({ rules: "ifr", altitudeFt: goodAlt, courseDeg: eastCourse });
      assert.equal(r.ok, true, `IFR east ${eastCourse} at ${goodAlt}`);
      assert.equal(r.rule, "91.179");
    }
    for (const badAlt of [2000, 4000, 5500, 16000, 18000]) {
      const r = cruisingAltitudeNote({ rules: "ifr", altitudeFt: badAlt, courseDeg: eastCourse });
      assert.equal(r.ok, false, `IFR east ${eastCourse} at ${badAlt}`);
    }
  }

  for (const westCourse of [180, 359.9]) {
    for (const goodAlt of [2000, 4000, 16000, 18000]) {
      const r = cruisingAltitudeNote({ rules: "ifr", altitudeFt: goodAlt, courseDeg: westCourse });
      assert.equal(r.ok, true, `IFR west ${westCourse} at ${goodAlt}`);
    }
    for (const badAlt of [3000, 5000, 4500, 17000]) {
      const r = cruisingAltitudeNote({ rules: "ifr", altitudeFt: badAlt, courseDeg: westCourse });
      assert.equal(r.ok, false, `IFR west ${westCourse} at ${badAlt}`);
    }
  }

  // IFR below airway MEA note
  const belowMea = cruisingAltitudeNote({
    rules: "ifr",
    altitudeFt: 5000,
    courseDeg: 90,
    airwayMeaFt: 8000,
  });
  assert.equal(belowMea.ok, false);
  assert.equal(belowMea.belowMea, true);
  assert.equal(belowMea.suggestedFt, 9000);
  assert.ok(belowMea.note && /MEA/i.test(belowMea.note));

  // M2: IFR wrong-hemisphere suggested altitude must stay >= MEA with valid 14 CFR 91.179 parity
  for (const [meaFt, expectedSuggested] of [
    [5000, 6000],
    [7000, 8000],
    [9000, 10000],
  ] as const) {
    const west = cruisingAltitudeNote({
      rules: "ifr",
      altitudeFt: meaFt,
      courseDeg: 270,
      airwayMeaFt: meaFt,
    });
    assert.equal(west.ok, false);
    assert.equal(west.belowMea, false);
    assert.equal(west.suggestedFt, expectedSuggested, `westbound MEA ${meaFt} must suggest ${expectedSuggested}`);
    assert.ok(west.suggestedFt! >= meaFt);
  }
  const eastEvenMea = cruisingAltitudeNote({
    rules: "ifr",
    altitudeFt: 6000,
    courseDeg: 90,
    airwayMeaFt: 6000,
  });
  assert.equal(eastEvenMea.ok, false);
  assert.equal(eastEvenMea.suggestedFt, 7000);
});

test("link encoding round-trip and adversarial/malformed rejection", () => {
  const plan: RoutePlan = {
    points: [
      { id: "KCHD", name: "CHANDLER MUNI", lat: 33.2691, lon: -111.81112, kind: "airport", elevFt: 1243, variationDeg: 10.5 },
      { id: "PXR", name: "PXR", lat: 33.43302, lon: -111.9702, kind: "waypoint" },
      { name: "SHEMYA WEST", lat: 52.71222, lon: -185.88639, kind: "custom" },
    ],
    rules: "ifr",
    cruiseFt: 7000,
    legAlts: [7000, 9000],
    tasKt: 125.5,
    windDirDeg: 315,
    windKt: 18.5,
    gph: 9.2,
    climbFpm: 600,
    descentFpm: 500,
  };

  const encoded = encodeRouteParam(plan);
  assert.ok(/^[A-Za-z0-9_-]+$/.test(encoded), "must be strictly URL-safe base64url");
  assert.equal(encoded, encodeRouteParam(plan), "encoding must be deterministic");

  const decoded = decodeRouteParam(encoded);
  assert.deepEqual(decoded, plan);

  // Oversized (> 32 points) must be rejected cleanly
  const tooManyPts = Array.from({ length: MAX_ROUTE_POINTS + 1 }, (_, i) => [
    "c",
    33 + i * 0.01,
    -111,
    `P${i}`,
  ]);
  assert.equal(
    decodeRouteParam(toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: tooManyPts })),
    null,
    "reject > 32 points",
  );

  // Adversarial payloads: must return null and never throw
  const badInputs: unknown[] = [
    "",
    "   ",
    null,
    undefined,
    12345,
    {},
    "not!valid@base64url",
    encoded.slice(0, Math.floor(encoded.length / 2)), // truncated
    "a".repeat(9000), // oversized string
    toBase64Url("just a string"),
    toBase64Url([]),
    toBase64Url({ v: 99, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, -111, "A"]] }),
    toBase64Url({ v: 1, r: "svfr", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, -111, "A"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 95, -111, "BADLAT"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, 185, "BADLON"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, -200, "BADLONW"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 0, wd: 0, ws: 0, g: 8, p: [["c", 33, -111, "ZEROTAS"]] }),
    toBase64Url({ v: 1, r: "v", a: 99999, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, -111, "HIGHALT"]] }),
    toBase64Url({ v: 1, r: "v", a: "5500", t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, -111, "STRALT"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: -5, g: 8, p: [["c", 33, -111, "NEGWIND"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: -1, p: [["c", 33, -111, "NEGGPH"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["x", 33, -111, "BADKIND"]] }),
    // M1: prototype keys must be rejected cleanly by Object.hasOwn
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["constructor", 33, -111, "PROTO1"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["toString", 33, -111, "PROTO2"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["__proto__", 33, -111, "PROTO3"]] }),
    toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, la: [5500], p: [["c", 33, -111, "BADLA"]] }),
    Buffer.from('{"v":1,"r":"v","a":NaN,"t":110,"wd":0,"ws":0,"g":8,"p":[["c",33,-111,"A"]]}', "utf8").toString("base64url"),
    Buffer.from('{"v":1,"r":"v","a":Infinity,"t":110,"wd":0,"ws":0,"g":8,"p":[["c",33,-111,"A"]]}', "utf8").toString("base64url"),
  ];

  for (const bad of badInputs) {
    assert.equal(decodeRouteParam(bad), null, `expected null for malformed payload: ${String(bad).slice(0, 60)}`);
  }
});

test("typed airway expansion on real LA (PDZ V186 VNY) and Phoenix (V105) data, plus unresolved token handling", () => {
  const la = loadArea("los-angeles");
  const laParsed = parseTypedRoute("PDZ V186 VNY", la);
  assert.deepEqual(laParsed.unresolved, []);
  assert.deepEqual(
    laParsed.points.map((p) => p.name),
    ["PDZ", "TIFNI", "BAYJY", "ADAMM", "PIRRO", "ITSME", "ELMOO", "PURMS", "DARTS", "VNY"],
  );
  assert.equal(laParsed.airwayMeaByLeg.length, 9);
  assert.equal(laParsed.airwayMeaByLeg[0], 4000);
  assert.ok(laParsed.airwayMeaByLeg.slice(1).every((m) => m === 5500));
  assert.ok(laParsed.airwayNameByLeg.every((n) => n === "V186"));

  // Unknown fix in typed route is marked in unresolved and never guessed
  const laBad = parseTypedRoute("PDZ V186 NOTAFIX VNY", la);
  assert.deepEqual(laBad.unresolved, ["V186", "NOTAFIX"]);
  assert.deepEqual(
    laBad.points.map((p) => p.name),
    ["PDZ", "VNY"],
  );

  // Phoenix real airway V105 in both forward and reverse order
  const phx = loadArea("phoenix");
  const fwd = parseTypedRoute("TUS V105 PXR", phx);
  assert.deepEqual(fwd.unresolved, []);
  assert.deepEqual(
    fwd.points.map((p) => p.name),
    ["TUS", "TORTS", "ZEKAP", "ALMON", "BASER", "TFD", "POPKE", "PXR"],
  );
  assert.deepEqual(fwd.airwayMeaByLeg, [8000, 8000, 8000, 8000, 8000, 5000, 5000]);

  const rev = parseTypedRoute("pxr v105 tus", phx);
  assert.deepEqual(rev.unresolved, []);
  assert.deepEqual(
    rev.points.map((p) => p.name),
    ["PXR", "POPKE", "TFD", "BASER", "ALMON", "ZEKAP", "TORTS", "TUS"],
  );
  assert.deepEqual(rev.airwayMeaByLeg, [5000, 5000, 8000, 8000, 8000, 8000, 8000]);

  // 3-letter US ICAO shorthand & unknown token marking
  const phxMixed = parseTypedRoute("chd NOFIX1 cgz", phx);
  assert.deepEqual(phxMixed.unresolved, ["NOFIX1"]);
  assert.deepEqual(
    phxMixed.points.map((p) => p.id),
    ["KCHD", "KCGZ"],
  );

  // Repeated waypoint name disambiguates nearest to previous point
  const dupData = {
    airports: [],
    waypoints: [
      { name: "DUPEX", lat: 33.0, lon: -112.0, ft: 5000 },
      { name: "DUPEX", lat: 40.0, lon: -105.0, ft: 9000 },
    ],
  };
  const nearDen = resolvePoint("DUPEX", dupData, { lat: 39.8, lon: -104.9 });
  assert.ok(nearDen);
  assert.equal(nearDen.lat, 40.0);
  const nearPhx = resolvePoint("DUPEX", dupData, { lat: 33.2, lon: -111.8 });
  assert.ok(nearPhx);
  assert.equal(nearPhx.lat, 33.0);
});

test("Denver mountainous terrain clearance warning (< 1,000 ft AGL, notObstacleCheck) and real SUA crossing detection", async () => {
  const den = loadArea("denver");
  const dem = await loadDem("denver", "dem.bin");
  const maxDem = await loadDem("denver", "max.bin");

  // KBJC (5,673 ft) westbound into high Front Range (~11,000+ ft terrain) at 9,500 ft MSL
  const bjc = resolvePoint("KBJC", den)!;
  const frontRange: RoutePoint = {
    name: "FRONT RANGE",
    lat: 39.9,
    lon: -105.75,
    kind: "custom",
  };
  const mtnPlan: RoutePlan = {
    points: [bjc, frontRange],
    rules: "vfr",
    cruiseFt: 9500,
    tasKt: 115,
    windDirDeg: 270,
    windKt: 15,
    gph: 9.0,
  };

  const mtnProfile = sampleRouteProfile(mtnPlan, den, dem, { maxGrid: maxDem });
  assert.equal(mtnProfile.hasTerrainWarning, true, "expected terrain warning over Front Range at 9,500 ft");
  assert.equal(mtnProfile.notObstacleCheck, true);
  assert.ok(mtnProfile.terrainWarnings.length >= 1);
  assert.equal(mtnProfile.terrainWarnings[0].notObstacleCheck, true);
  assert.ok(/not an obstacle check/i.test(mtnProfile.terrainWarnings[0].note));
  assert.ok(mtnProfile.maxGroundFt > 10000, `expected > 10,000 ft terrain, got ${mtnProfile.maxGroundFt}`);
  assert.ok(mtnProfile.minClearanceFt < 1000);

  // Real SUA crossing in Denver: across R-2601A (SFC-12,499) and AIRBURST Y MOA (AGL-17,999) at 10,500 ft
  const suaPlan: RoutePlan = {
    points: [
      { name: "SW", lat: 38.35, lon: -105.1, kind: "custom" },
      { name: "NE", lat: 38.7, lon: -104.7, kind: "custom" },
    ],
    rules: "vfr",
    cruiseFt: 10500,
    tasKt: 120,
    windDirDeg: 0,
    windKt: 0,
    gph: 9.0,
  };
  const suaResult = sampleRouteCrossings(suaPlan, den, dem, { maxGrid: maxDem });
  const restricted = suaResult.crossings.find((c) => c.kind === "R" && /R-2601A/i.test(c.name));
  const moa = suaResult.crossings.find((c) => c.kind === "MOA" && /AIRBURST/i.test(c.name));
  assert.ok(restricted, `expected R-2601A crossing, got ${JSON.stringify(suaResult.crossings)}`);
  assert.equal(restricted.isSpecialUse, true);
  assert.ok(restricted.exitNm > restricted.entryNm);
  assert.ok(moa, `expected AIRBURST MOA crossing, got ${JSON.stringify(suaResult.crossings)}`);
  assert.equal(moa.isSpecialUse, true);
});

test("planRoute handles antimeridian Alaska legs and invalid wind legs cleanly", () => {
  // Shemya (-185.886) to Adak (-176.646) across -180 deg
  const alaskaPlan: RoutePlan = {
    points: [
      { id: "PASY", name: "SHEMYA", lat: 52.71222, lon: -185.88639, kind: "airport", elevFt: 98 },
      { id: "PADK", name: "ADAK", lat: 51.87796, lon: -176.64603, kind: "airport", elevFt: 18 },
    ],
    rules: "ifr",
    cruiseFt: 9000,
    tasKt: 140,
    windDirDeg: 270,
    windKt: 20,
    gph: 11,
  };
  const akPlanned = planRoute(alaskaPlan);
  assert.equal(akPlanned.valid, true);
  // Real WGS84 distance PASY -> PADK is ~343 NM (never ~10,000 NM wrap bug)
  assert.ok(akPlanned.totalNm > 335 && akPlanned.totalNm < 350, `unexpected distance ${akPlanned.totalNm}`);
  assert.ok(akPlanned.legs[0].trueCourseDeg > 90 && akPlanned.legs[0].trueCourseDeg < 110);

  // Impossible wind marks plan invalid with null totals
  const badWind = planRoute({ ...alaskaPlan, windDirDeg: 100, windKt: 160 });
  assert.equal(badWind.valid, false);
  assert.equal(badWind.totalHours, null);
  assert.equal(badWind.totalFuelGal, null);
  assert.equal(badWind.legs[0].headingDeg, null);
  assert.equal(badWind.legs[0].gsKt, null);
});

test("M3: long 32-point cross-country/global route caps total samples and completes quickly", () => {
  const phx = loadArea("phoenix");
  // Alternating global points spanning > 200,000 NM across 31 legs
  const points: RoutePoint[] = Array.from({ length: MAX_ROUTE_POINTS }, (_, i) => ({
    name: `P${i}`,
    lat: i % 2 === 0 ? 48.0 : -45.0,
    lon: i % 2 === 0 ? -122.0 : 140.0,
    kind: "custom",
  }));
  const longPlan: RoutePlan = {
    points,
    rules: "ifr",
    cruiseFt: 11000,
    tasKt: 150,
    windDirDeg: 0,
    windKt: 0,
    gph: 10,
  };

  const t0 = performance.now();
  const res = sampleRouteCrossings(longPlan, phx, null);
  const { crossings, profile } = res;
  const elapsedMs = performance.now() - t0;

  assert.equal(MAX_ROUTE_SAMPLES, 4000);
  assert.ok(Array.isArray(crossings));
  assert.ok(
    profile.samples.length <= MAX_ROUTE_SAMPLES + MAX_ROUTE_POINTS,
    `expected bounded samples <= ${MAX_ROUTE_SAMPLES + MAX_ROUTE_POINTS}, got ${profile.samples.length}`,
  );
  assert.equal(profile.stepWidened, true);
  assert.equal(res.stepWidened, true);
  assert.equal(res.sampleStepNm, profile.sampleStepNm);
  assert.ok(profile.sampleStepNm > DEFAULT_SAMPLE_STEP_NM);
  assert.ok(
    elapsedMs < 200,
    `expected long 32-point route sampling in < 200 ms, took ${elapsedMs.toFixed(1)} ms`,
  );

  // Route up to 2,000 NM stays at exact 0.5 NM step (stepWidened === false) and completes in < 60 ms
  const transconPlan: RoutePlan = {
    points: [
      { id: "KLAX", name: "LOS ANGELES", lat: 33.9425, lon: -118.4081, kind: "airport" },
      { id: "KORD", name: "CHICAGO OHARE", lat: 41.9786, lon: -87.9048, kind: "airport" },
    ],
    rules: "ifr",
    cruiseFt: 11000,
    tasKt: 150,
    windDirDeg: 270,
    windKt: 20,
    gph: 10,
  };
  const t1 = performance.now();
  const transcon = sampleRouteCrossings(transconPlan, phx, null);
  const transconMs = performance.now() - t1;
  assert.equal(transcon.stepWidened, false, "1,515 NM route must not widen 0.5 NM step");
  assert.equal(transcon.sampleStepNm, 0.5);
  assert.equal(transcon.profile.stepWidened, false);
  assert.equal(transcon.profile.sampleStepNm, 0.5);
  assert.ok(transconMs < 60, `expected <= 2,000 NM route at 0.5 NM step in < 60 ms, took ${transconMs.toFixed(1)} ms`);
});

test("L5: exiting and re-entering an airspace emits two separate crossings instead of merging across the gap", () => {
  const boxArea: AirspaceFile = {
    edition: "test",
    bounds: { s: 32, n: 35, w: -113, e: -110 },
    ground: 1000,
    charts: { sectional: "sectional.webp" },
    dem: { url: "dem.bin", nx: 2, ny: 2 },
    airports: [],
    airways: [],
    waypoints: [],
    areas: [
      {
        id: "test-class-d",
        kind: "D",
        name: "TEST D",
        floor: 1000,
        ceiling: 4000,
        floorRef: "SFC",
        rings: [
          [
            [33.0, -112.0],
            [33.0, -111.8],
            [33.2, -111.8],
            [33.2, -112.0],
          ],
        ],
      },
      {
        id: "test-moa",
        kind: "MOA",
        name: "TEST MOA",
        floor: 2000,
        ceiling: 8000,
        rings: [
          [
            [33.0, -112.0],
            [33.0, -111.8],
            [33.2, -111.8],
            [33.2, -112.0],
          ],
        ],
      },
    ],
  };

  // Start outside west -> cross through the airspace -> exit well east -> loop back across the airspace again
  const plan: RoutePlan = {
    points: [
      { name: "W1", lat: 33.1, lon: -112.15, kind: "custom" },
      { name: "E1", lat: 33.1, lon: -111.65, kind: "custom" },
      { name: "E2", lat: 33.15, lon: -111.65, kind: "custom" },
      { name: "W2", lat: 33.15, lon: -112.15, kind: "custom" },
    ],
    rules: "vfr",
    cruiseFt: 3000,
    tasKt: 110,
    windDirDeg: 0,
    windKt: 0,
    gph: 8,
  };

  const { crossings } = sampleRouteCrossings(plan, boxArea, () => 1000, { stepNm: 0.5 });
  const dVisits = crossings.filter((c) => c.id === "test-class-d");
  const moaVisits = crossings.filter((c) => c.id === "test-moa");

  assert.equal(dVisits.length, 2, `expected 2 separate Class D crossings, got ${JSON.stringify(dVisits)}`);
  assert.ok(dVisits[0].exitNm < dVisits[1].entryNm - 1, "first exit must precede second entry with a gap");
  assert.equal(moaVisits.length, 2, `expected 2 separate MOA crossings, got ${JSON.stringify(moaVisits)}`);
  assert.ok(moaVisits[0].exitNm < moaVisits[1].entryNm - 1, "first MOA exit must precede second entry with a gap");
});

test("L6: encodeRouteParam truncates multi-byte UTF-8 names to stay within MAX_ENCODED_LEN and round-trip cleanly", () => {
  const multiByteName = "\u3042".repeat(64); // 64 three-byte UTF-8 characters (192 UTF-8 bytes raw)
  const plan: RoutePlan = {
    points: Array.from({ length: MAX_ROUTE_POINTS }, (_, i) => ({
      id: `\u6771${i}`,
      name: multiByteName,
      lat: 33 + i * 0.05,
      lon: -112 + i * 0.05,
      kind: "custom",
      elevFt: 1200 + i,
      variationDeg: 10.5,
    })),
    rules: "ifr",
    cruiseFt: 7000,
    tasKt: 120,
    windDirDeg: 270,
    windKt: 15,
    gph: 9,
  };

  const encoded = encodeRouteParam(plan);
  assert.ok(encoded.length <= 8192, `encoded length ${encoded.length} must be <= 8192`);
  const decoded = decodeRouteParam(encoded);
  assert.ok(decoded, "32-point multi-byte UTF-8 route link must decode cleanly");
  assert.equal(decoded.points.length, MAX_ROUTE_POINTS);
  assert.ok(decoded.points.every((p) => p.name.length > 0 && p.name.length <= 64));
  // Deterministic round-trip of the decoded plan
  assert.deepEqual(decodeRouteParam(encodeRouteParam(decoded)), decoded);
});

test("encodeRouteParam sanitizes blank, whitespace-only, and control-character-only point names and IDs cleanly", () => {
  const plan: RoutePlan = {
    points: [
      { id: "KCHD", name: "", lat: 33.2691, lon: -111.81112, kind: "airport" },
      { id: "   \u0007\n\t  ", name: "   \u0000\u001f\u007f  ", lat: 33.43302, lon: -111.9702, kind: "custom" },
      { name: "  \tTRIM ME\u0008  ", lat: 32.11608, lon: -110.94103, kind: "custom" },
    ],
    rules: "vfr",
    cruiseFt: 5500,
    tasKt: 110,
    windDirDeg: 270,
    windKt: 10,
    gph: 8.5,
  };

  const encoded = encodeRouteParam(plan);
  const decoded = decodeRouteParam(encoded);
  assert.ok(decoded, "blank/whitespace/control-only names must encode to a decodable link");
  assert.equal(decoded.points.length, 3);
  assert.equal(decoded.points[0].name, "KCHD", "blank name falls back to clean ID when available");
  assert.equal(decoded.points[0].id, "KCHD");
  assert.equal(decoded.points[1].name, "33.433,-111.970", "blank name & id fall back to rounded coordinates");
  assert.equal(decoded.points[1].id, undefined, "control-only/whitespace id is omitted cleanly");
  assert.equal(decoded.points[2].name, "TRIM ME");
  assert.equal(encodeRouteParam(decoded), encoded, "re-encoding decoded plan is deterministic");

  // Untrusted raw payloads containing blank/control-only names directly are still rejected by decodeRouteParam
  assert.equal(
    decodeRouteParam(toBase64Url({ v: 1, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, -111, "   \u0007  "]] })),
    null,
  );
});

test("buildRouteWalkthroughSteps produces per-leg descriptors, fly.ts-compatible flightLine, and antimeridian bounds", async () => {
  const phx = loadArea("phoenix");
  const dem = await loadDem("phoenix", "dem.bin");
  const maxDem = await loadDem("phoenix", "max.bin");

  const parsed = parseTypedRoute("KCHD KCGZ KTUS", phx);
  const plan: RoutePlan = {
    points: parsed.points,
    rules: "vfr",
    cruiseFt: 5500,
    tasKt: 110,
    windDirDeg: 270,
    windKt: 10,
    gph: 8.5,
  };

  const steps = buildRouteWalkthroughSteps(plan, phx, dem, maxDem);
  assert.equal(steps.length, 2);

  assert.equal(steps[0].index, 0);
  assert.equal(steps[0].fromName, parsed.points[0].name);
  assert.equal(steps[0].toName, parsed.points[1].name);
  assert.equal(steps[0].headingRef, "magnetic");
  assert.ok(steps[0].headingDeg !== null && steps[0].headingDeg > 150 && steps[0].headingDeg < 190);
  assert.ok(steps[0].distNm > 15 && steps[0].distNm < 25, `KCHD->KCGZ distNm=${steps[0].distNm}`);
  assert.ok(Math.abs(steps[0].distNm + steps[1].distNm - 84.3) <= 0.2);
  assert.ok(steps[0].timeMin !== null && steps[0].timeMin > 8);
  assert.ok(steps[0].fuelGal !== null && steps[0].fuelGal > 1);
  assert.equal(steps[0].plannedFt, 5500);
  assert.equal(steps[0].terrainWarning, false);
  assert.equal(steps[0].notObstacleCheck, true);
  assert.ok(steps[0].airspaceEntered.some((c) => c.kind === "D" && /chandler/i.test(c.name)));
  assert.ok(steps[1].airspaceEntered.some((c) => c.kind === "C" && /tucson/i.test(c.name)));

  // flightLine is directly consumable by fly.ts along() and spans start -> end with valid framing bounds
  for (const st of steps) {
    assert.ok(st.flightLine.length >= 2);
    const startPt = along(st.flightLine, 0);
    const midPt = along(st.flightLine, 0.5);
    const endPt = along(st.flightLine, 1);
    assert.ok(Math.abs(startPt[0] - st.from.lat) < 0.01);
    assert.ok(Math.abs(endPt[0] - st.to.lat) < 0.01);
    assert.ok(Number.isFinite(midPt[0]) && Number.isFinite(midPt[1]) && Number.isFinite(midPt[2]));
    const [s, w, n, e] = st.bounds;
    assert.ok(s < n && w < e, `valid bounds [s,w,n,e]: ${JSON.stringify(st.bounds)}`);
    assert.ok(s <= st.from.lat && n >= st.from.lat);
    assert.ok(w <= st.from.lon && e >= st.from.lon);
  }

  // Mountainous Denver route flags terrainWarning on the walkthrough step
  const den = loadArea("denver");
  const denDem = await loadDem("denver", "dem.bin");
  const denMax = await loadDem("denver", "max.bin");
  const denSteps = buildRouteWalkthroughSteps(
    {
      points: [resolvePoint("KBJC", den)!, { name: "PEAK", lat: 39.9, lon: -105.75, kind: "custom" }],
      rules: "vfr",
      cruiseFt: 9500,
      tasKt: 115,
      windDirDeg: 270,
      windKt: 15,
      gph: 9,
    },
    den,
    denDem,
    denMax,
  );
  assert.equal(denSteps.length, 1);
  assert.equal(denSteps[0].terrainWarning, true);

  // Alaska antimeridian leg keeps unwrapped continuous longitudes and tight bounds
  const akSteps = buildRouteWalkthroughSteps(
    {
      points: [
        { id: "PASY", name: "SHEMYA", lat: 52.71222, lon: -185.88639, kind: "airport", elevFt: 98 },
        { id: "PADK", name: "ADAK", lat: 51.87796, lon: -176.64603, kind: "airport", elevFt: 18 },
      ],
      rules: "ifr",
      cruiseFt: 9000,
      tasKt: 140,
      windDirDeg: 270,
      windKt: 20,
      gph: 11,
    },
    phx,
    null,
  );
  assert.equal(akSteps.length, 1);
  const [, akW, , akE] = akSteps[0].bounds;
  assert.ok(akE - akW < 20, `antimeridian framing bounds must stay tight (< 20 deg), got ${akE - akW}`);

  // Single-point plan returns []
  assert.deepEqual(buildRouteWalkthroughSteps({ ...plan, points: [parsed.points[0]] }, phx, dem), []);
});

test("buildRouteProfileGeometry projects deterministic SVG polylines, MEAs, low-clearance bands, and airspace slabs", async () => {
  const phx = loadArea("phoenix");
  const dem = await loadDem("phoenix", "dem.bin");
  const maxDem = await loadDem("phoenix", "max.bin");

  const parsed = parseTypedRoute("TUS V105 PXR", phx);
  const plan: RoutePlan = {
    points: parsed.points,
    rules: "ifr",
    cruiseFt: 9000,
    tasKt: 120,
    windDirDeg: 270,
    windKt: 15,
    gph: 9,
  };
  const { crossings, profile } = sampleRouteCrossings(plan, phx, dem, {
    maxGrid: maxDem,
    airwayMeaByLeg: parsed.airwayMeaByLeg,
  });

  const viewport = { width: 800, height: 240, padLeft: 56, padRight: 20, padTop: 16, padBottom: 28 };
  const geom = buildRouteProfileGeometry(profile, crossings, viewport);
  const geomRepeat = buildRouteProfileGeometry(profile, crossings, viewport);
  assert.deepEqual(geom, geomRepeat, "SVG profile projection must be 100% deterministic");

  assert.equal(geom.notObstacleCheck, true);
  assert.ok(/not an obstacle check/i.test(geom.disclaimer));
  assert.equal(geom.terrainPoints.length, profile.samples.length);
  assert.equal(geom.maxTerrainPoints.length, profile.samples.length);
  assert.equal(geom.plannedPoints.length, profile.samples.length);
  assert.ok(geom.terrainPolyline.length > 0 && geom.plannedPolyline.length > 0);

  // All projected coordinates stay within plot rectangle
  const plotRight = viewport.width - viewport.padRight;
  const plotBottom = viewport.height - viewport.padBottom;
  for (const [x, y] of [...geom.terrainPoints, ...geom.maxTerrainPoints, ...geom.plannedPoints]) {
    assert.ok(x >= viewport.padLeft && x <= plotRight, `x=${x} within [${viewport.padLeft}, ${plotRight}]`);
    assert.ok(y >= viewport.padTop && y <= plotBottom, `y=${y} within [${viewport.padTop}, ${plotBottom}]`);
  }

  // V105 TUS -> PXR has two distinct MEA bands: 8,000 ft then 5,000 ft
  assert.equal(geom.meaSegments.length, 2);
  assert.equal(geom.meaSegments[0].meaFt, 8000);
  assert.equal(geom.meaSegments[1].meaFt, 5000);
  assert.ok(geom.meaSegments[0].y < geom.meaSegments[1].y, "higher MEA 8000 must sit above 5000 in SVG Y");

  // Airspace slabs and axis ticks
  assert.equal(geom.airspaceSlabs.length, crossings.length);
  for (const slab of geom.airspaceSlabs) {
    assert.ok(slab.width > 0 && slab.height > 0);
    assert.ok(slab.x >= viewport.padLeft && slab.x <= plotRight);
    assert.ok(slab.y >= viewport.padTop && slab.y <= plotBottom);
  }
  assert.ok(geom.xTicksNm.length >= 2 && geom.xTicksNm[0].value === 0);
  assert.ok(geom.yTicksFt.length >= 3 && geom.yTicksFt[0].value === 0);

  // Mountainous Denver route emits lowClearanceBands
  const den = loadArea("denver");
  const denDem = await loadDem("denver", "dem.bin");
  const denMax = await loadDem("denver", "max.bin");
  const denProfile = sampleRouteProfile(
    {
      points: [resolvePoint("KBJC", den)!, { name: "PEAK", lat: 39.9, lon: -105.75, kind: "custom" }],
      rules: "vfr",
      cruiseFt: 9500,
      tasKt: 115,
      windDirDeg: 270,
      windKt: 15,
      gph: 9,
    },
    den,
    denDem,
    { maxGrid: denMax },
  );
  const denGeom = buildRouteProfileGeometry(denProfile, [], viewport);
  assert.ok(denGeom.lowClearanceBands.length >= 1);
  assert.equal(denGeom.notObstacleCheck, true);
  assert.ok(denGeom.lowClearanceBands[0].width > 0 && denGeom.lowClearanceBands[0].height === plotBottom - viewport.padTop);

  // Manual crossing without numeric floorFt/ceilingFt falls back cleanly to floorText/ceilingText parsing
  const textOnlyCrossing: AirspaceCrossing = {
    id: "manual-c",
    kind: "C",
    name: "MANUAL C",
    isSpecialUse: false,
    floorText: "SFC",
    ceilingText: "4,000",
    entryNm: 5,
    exitNm: 15,
    legs: [0],
    requirements: { clearance: false, radio: true, transponder: true },
  };
  const fallbackGeom = buildRouteProfileGeometry(profile, [textOnlyCrossing], viewport);
  assert.equal(fallbackGeom.airspaceSlabs.length, 1);
  assert.equal(fallbackGeom.airspaceSlabs[0].ceilingFt, 4000);
  assert.ok(fallbackGeom.airspaceSlabs[0].height > 0);
});

test("joinRouteProcedures attaches SID/STAR/IAP preserving published altitudes, speeds, and conditionalLegs without fabricating altitudes", () => {
  const phx = loadArea("phoenix");
  const kphxProcs = JSON.parse(fs.readFileSync("data/phoenix/procedures/KPHX.json", "utf8")) as Procedure[];
  const sid = kphxProcs.find((p) => p.type === "SID" && p.fixes.length >= 2)!;
  const star = kphxProcs.find((p) => p.type === "STAR" && p.name === "EAGUL6")!;
  const iap = kphxProcs.find((p) => p.type === "IAP" && p.name === "ILS RWY 25L")!;
  assert.ok(sid && star && iap, "expected real KPHX SID, EAGUL6 STAR, and ILS RWY 25L IAP");

  const kphx = resolvePoint("KPHX", phx)!;
  const ktus = resolvePoint("KTUS", phx)!;
  const basePlan: RoutePlan = {
    points: [kphx, ktus],
    rules: "ifr",
    cruiseFt: 9000,
    tasKt: 130,
    windDirDeg: 270,
    windKt: 15,
    gph: 10,
  };
  const snapshotBefore = JSON.stringify(basePlan);

  // Join SID onto departure end
  const withSid = joinRouteProcedures(basePlan, { sid });
  assert.equal(JSON.stringify(basePlan), snapshotBefore, "must not mutate input plan");
  assert.ok(withSid.procedures.sid);
  assert.equal(withSid.procedures.sid.name, sid.name);
  assert.equal(withSid.points[0].id, "KPHX");
  assert.equal(withSid.points[withSid.points.length - 1].id, "KTUS");
  assert.ok(withSid.points.some((p) => p.source === "sid"));

  // Every SID fix with alt === null MUST keep publishedAlt === null and publishedAltFt === null (never fabricate!)
  for (const pt of withSid.points.filter((p) => p.source === "sid")) {
    const rawFix = sid.fixes.find((f) => f.name === pt.name);
    assert.ok(rawFix);
    assert.equal(pt.publishedAlt, rawFix.alt);
    assert.equal(pt.publishedAltFt, rawFix.alt !== null ? rawFix.ft : null);
    assert.equal(pt.publishedSpeed, rawFix.speed ?? null);
  }

  // Join EAGUL6 STAR and ILS RWY 25L IAP onto destination KPHX
  const inboundPlan: RoutePlan = {
    points: [ktus, kphx],
    rules: "ifr",
    cruiseFt: 9000,
    tasKt: 130,
    windDirDeg: 270,
    windKt: 15,
    gph: 10,
  };
  const withArrival = joinRouteProcedures(inboundPlan, { star, iap });
  assert.ok(withArrival.procedures.star && withArrival.procedures.iap);
  assert.equal(withArrival.points[0].id, "KTUS");
  assert.equal(withArrival.points[withArrival.points.length - 1].id, "KPHX");
  assert.ok(withArrival.points.some((p) => p.source === "star" && p.publishedAlt !== null));
  assert.ok(withArrival.points.some((p) => p.source === "iap" && p.role === "FAF"));
  // Missed-approach fixes stay in attached procedure metadata, not enroute destination waypoints
  assert.ok(withArrival.points.every((p) => p.seg !== "missed"));
  // Conditional legs from ILS RWY 25L missed approach are strictly preserved
  assert.ok(withArrival.conditionalLegs.length >= (iap.conditionalLegs?.length ?? 0));
  assert.ok(withArrival.procedures.iap.paths.some((p) => p.seg === "missed"));

  // Unconstrained SID never fabricates altitudes and records an advisory note
  const unconstrainedSid: Procedure = {
    airport: "KSEA",
    type: "SID",
    name: "SUMMA2",
    paths: [{ seg: "common", pts: [[47.45, -122.31, 429], [46.6, -121.4, 429]], status: "resolved" }],
    fixes: [
      { name: "SUMMA", lat: 46.6, lon: -121.4, ft: 429, alt: null, role: null, seg: "common", speed: null },
    ],
    course: null,
    glidepath: null,
    fafToMap: null,
    conditionalLegs: [{ seg: "transition", pathTerm: "VA", courseDeg: 164, alt: "900+", altFt: 900, reason: "VA climb" }],
  };
  const unconRes = joinRouteProcedures(
    {
      points: [{ id: "KSEA", name: "SEATTLE", lat: 47.45, lon: -122.31, kind: "airport", elevFt: 429 }],
      rules: "ifr",
      cruiseFt: 11000,
      tasKt: 130,
      windDirDeg: 0,
      windKt: 0,
      gph: 10,
    },
    { sid: unconstrainedSid },
  );
  const summa = unconRes.points.find((p) => p.name === "SUMMA")!;
  assert.equal(summa.publishedAlt, null);
  assert.equal(summa.publishedAltFt, null, "must NEVER fabricate published altitude from interpolated fix.ft");
  assert.equal(unconRes.conditionalLegs.length, 1);
  assert.equal(unconRes.conditionalLegs[0].pathTerm, "VA");
  assert.ok(unconRes.notes.some((n) => /no fix altitude constraints/i.test(n)));

  // Mismatched procedure type is ignored with a note
  const mismatch = joinRouteProcedures(basePlan, { sid: iap });
  assert.equal(mismatch.procedures.sid, null);
  assert.ok(mismatch.notes.some((n) => /expected type SID, got IAP/i.test(n)));
});

test("parsePreferredRoutes filters high-altitude jet routes, resolves radial/distance tokens via geodesicDirect, and reports coverage", () => {
  const phx = loadArea("phoenix");
  const lookupData = {
    airports: [
      ...phx.airports,
      { id: "KBWI", name: "BALTIMORE", lat: 39.1754, lon: -76.6684, elev: 146, variation: -11 },
      { id: "KDCA", name: "REAGAN NATIONAL", lat: 38.8514, lon: -77.0377, elev: 15, variation: -11 },
    ],
    waypoints: [
      ...phx.waypoints,
      { name: "EMI", lat: 39.4950, lon: -76.9786, ft: 0 },
      { name: "HAR", lat: 40.3022, lon: -77.0696, ft: 0 },
    ],
    airways: phx.airways,
  };

  const csv = [
    "Orig,Route String,Dest,Hours1,Hours2,Hours3,Type,Area,Altitude,Aircraft,Direction,Seq,DCNTR,ACNTR",
    'KTUS,"TUS V105 PXR",KPHX,0000-2359,,,L,,AT OR BELOW 10000,NON-JET,,1,ZAB,ZAB',
    'BWI,"EMI321 EMI321015 EMI321/20",DCA,1100-0300,,,TEC,PCT,"6,000-10,000",TURBOPROP,SW,1,ZDC,ZDC',
    'BWI,"EMI321 HAR190",DCA,,,,L,,,,SW,2,ZDC,ZDC',
    'KPHX,"PXR J80 ABQ",KDEN,,,,H,,FL240-FL410,JET,,1,ZAB,ZDV',
    'KPHX,"PXR Q100 LAS",KLAS,,,,SH,,FL280,JET,,2,ZAB,ZLA',
    'KPHX,"PXR UNKNOWNFIX EMI450 ZZZ321",KTUS,,,,L,,,ALL,,3,ZAB,ZAB',
  ].join("\r\n");

  const parsed = parsePreferredRoutes(csv, lookupData);
  assert.equal(parsed.totalRows, 6);
  assert.equal(parsed.skippedHigh, 2, "must filter out H and SH / J80 / Q100 high-altitude routes");
  assert.equal(parsed.loadedWhole, 3);
  assert.equal(parsed.partial, 1);
  assert.equal(parsed.routes.length, parsed.loadedWhole + parsed.partial);
  assert.equal(parsed.totalRows, parsed.skippedHigh + parsed.loadedWhole + parsed.partial);

  // Row 1: real Phoenix airway expansion (KTUS -> TUS V105 PXR -> KPHX)
  const phxRoute = parsed.routes[0];
  assert.equal(phxRoute.complete, true);
  assert.equal(phxRoute.type, "L");
  assert.ok(phxRoute.points.some((p) => p.name === "TFD"));
  assert.ok(phxRoute.airwayNameByLeg.includes("V105"));

  // Row 2: TEC route with quoted comma altitude and EMI radial/distance tokens
  const tecRoute = parsed.routes[1];
  assert.equal(tecRoute.complete, true);
  assert.equal(tecRoute.type, "TEC");
  assert.equal(tecRoute.altitude, "6,000-10,000");
  assert.equal(tecRoute.hours[0], "1100-0300");

  const emi = { lat: 39.4950, lon: -76.9786 };
  const p321 = tecRoute.points.find((p) => p.name === "EMI321")!;
  const p321015 = tecRoute.points.find((p) => p.name === "EMI321015")!;
  const p321slash20 = tecRoute.points.find((p) => p.name === "EMI321/20")!;
  assert.ok(p321 && p321015 && p321slash20);

  // Check WGS84 geodesic bearings (321M + (-11W var) = 310T) and distances (10 NM default, 15 NM, 20 NM)
  const inv10 = geodesicInverse(emi.lat, emi.lon, p321.lat, p321.lon);
  const inv15 = geodesicInverse(emi.lat, emi.lon, p321015.lat, p321015.lon);
  const inv20 = geodesicInverse(emi.lat, emi.lon, p321slash20.lat, p321slash20.lon);
  assert.ok(Math.abs(inv10.nm - 10) < 0.05 && Math.abs(inv10.azimuth - 310) < 0.5, `EMI321: ${JSON.stringify(inv10)}`);
  assert.ok(Math.abs(inv15.nm - 15) < 0.05 && Math.abs(inv15.azimuth - 310) < 0.5, `EMI321015: ${JSON.stringify(inv15)}`);
  assert.ok(Math.abs(inv20.nm - 20) < 0.05 && Math.abs(inv20.azimuth - 310) < 0.5, `EMI321/20: ${JSON.stringify(inv20)}`);

  // Row 3: paired radial intersection (EMI321 HAR190)
  const intRoute = parsed.routes[2];
  assert.equal(intRoute.complete, true);
  assert.ok(intRoute.points.some((p) => p.name === "EMI321/HAR190"));

  // Row 6: partial route preserves valid fixes and reports unknown fix, invalid radial (>360), and missing navaid
  const partialRoute = parsed.routes[3];
  assert.equal(partialRoute.complete, false);
  assert.deepEqual(partialRoute.unresolved, ["UNKNOWNFIX", "EMI450", "ZZZ321"]);

  // Malformed CSV with an unclosed trailing quote drops the unterminated record cleanly instead of swallowing it.
  const truncatedCsv = [
    "Orig,Route String,Dest,Type",
    'KTUS,"TUS V105 PXR",KPHX,L',
    'KPHX,"PXR V105 TUS,KTUS,L',
  ].join("\r\n");
  const truncatedParsed = parsePreferredRoutes(truncatedCsv, lookupData);
  assert.equal(truncatedParsed.totalRows, 1);
  assert.equal(truncatedParsed.routes.length, 1);
  assert.equal(truncatedParsed.routes[0].origin, "KTUS");

  const onlyUnterminatedCsv = [
    "Orig,Route String,Dest,Type",
    'KTUS,"TUS V105 PXR,KPHX,L',
  ].join("\r\n");
  const emptyParsed = parsePreferredRoutes(onlyUnterminatedCsv, lookupData);
  assert.equal(emptyParsed.totalRows, 0);
  assert.deepEqual(emptyParsed.routes, []);
});


// --- Route Planner 1.5.0 Tests: D-3, D-4, D-6, v2 URL params, and P2 Regressions ---

test("D-3: resolvePoint, searchRoutePoints, and parseTypedRoute enforce public-use default, support 3-4 char FAA LIDs, and attach access warnings", () => {
  const mixedData: RouteLookupData = {
    airports: [
      { id: "KPHX", faaId: "PHX", name: "PHOENIX SKY HARBOR INTL", lat: 33.43428, lon: -112.01158, elev: 1135, variation: 11 },
      { id: "2W6", name: "ST MARYS COUNTY", lat: 38.3154, lon: -76.5501, elev: 142, variation: -11 },
      { id: "E25", name: "WICKENBURG MUNI", lat: 33.9689, lon: -112.7986, elev: 2377, ppr: true },
      { id: "0AZ0", name: "DESERT RANCH", lat: 33.61, lon: -112.22, elev: 1320, use: "private", ppr: true },
      { id: "AZ41", name: "BANNER HELIPORT", lat: 33.47, lon: -112.07, elev: 1150, facility: "heliport", use: "private", ppr: true },
      { id: "PHX1", name: "DOWNTOWN HELIPORT", lat: 33.45, lon: -112.06, elev: 1120, facility: "heliport" },
      { id: "KLUF", faaId: "LUF", name: "LUKE AFB", lat: 33.535, lon: -112.383, elev: 1085, use: "military" },
      { id: "62AZ", name: "ESTRELLA SAILPORT", lat: 33.08, lon: -112.16, elev: 1275, facility: "gliderport" },
    ],
    waypoints: [
      { name: "PXR", lat: 33.43302, lon: -111.9702, ft: 5000 },
    ],
  };

  // Default filter: public-use airports only (supports both 4-char ICAO and 3-char FAA LIDs)
  const phxByLid = resolvePoint("PHX", mixedData);
  assert.ok(phxByLid);
  assert.equal(phxByLid.id, "KPHX");
  assert.equal(phxByLid.accessWarning, undefined, "unrestricted public airport carries no warning");

  const stMarys = resolvePoint("2W6", mixedData);
  assert.ok(stMarys);
  assert.equal(stMarys.id, "2W6");
  assert.equal(stMarys.accessWarning, undefined);

  const wickenburg = resolvePoint("E25", mixedData);
  assert.ok(wickenburg);
  assert.equal(wickenburg.ppr, true);
  assert.match(wickenburg.accessWarning ?? "", /Public \(PPR\)/i);

  // Private, heliport, military, and gliderport are excluded by default
  assert.equal(resolvePoint("0AZ0", mixedData), null);
  assert.equal(resolvePoint("AZ41", mixedData), null);
  assert.equal(resolvePoint("PHX1", mixedData), null);
  assert.equal(resolvePoint("KLUF", mixedData), null);
  assert.equal(resolvePoint("LUF", mixedData), null);
  assert.equal(resolvePoint("62AZ", mixedData), null);

  // Enabling explicit filters unlocks matching facilities with clear metadata & accessWarning
  const ranch = resolvePoint("0AZ0", mixedData, null, { includePrivate: true });
  assert.ok(ranch);
  assert.equal(ranch.use, "private");
  assert.equal(ranch.ppr, true);
  assert.match(ranch.accessWarning ?? "", /Private \(PPR\)/i);

  // Private heliport requires BOTH includePrivate and includeHeliports
  assert.equal(resolvePoint("AZ41", mixedData, null, { includeHeliports: true }), null);
  assert.equal(resolvePoint("AZ41", mixedData, null, { includePrivate: true }), null);
  const privHeli = resolvePoint("AZ41", mixedData, null, { includePrivate: true, includeHeliports: true });
  assert.ok(privHeli);
  assert.equal(privHeli.facility, "heliport");
  assert.equal(privHeli.use, "private");
  assert.match(privHeli.accessWarning ?? "", /Private \(PPR\) heliport/i);

  const luke = resolvePoint("LUF", mixedData, null, { includeMilitary: true });
  assert.ok(luke);
  assert.equal(luke.id, "KLUF");
  assert.equal(luke.use, "military");
  assert.match(luke.accessWarning ?? "", /Military/i);

  // parseTypedRoute honors FacilityFilter
  const defaultParsed = parseTypedRoute("KPHX 0AZ0 62AZ", mixedData);
  assert.deepEqual(defaultParsed.points.map((p) => p.id), ["KPHX"]);
  assert.deepEqual(defaultParsed.unresolved, ["0AZ0", "62AZ"]);

  const filteredParsed = parseTypedRoute("KPHX 0AZ0 62AZ", mixedData, {
    includePrivate: true,
    includeOther: true,
  });
  assert.deepEqual(filteredParsed.points.map((p) => p.id), ["KPHX", "0AZ0", "62AZ"]);
  assert.deepEqual(filteredParsed.unresolved, []);
  assert.ok(filteredParsed.points[1].accessWarning);
  assert.ok(filteredParsed.points[2].accessWarning);

  // searchRoutePoints defaults to public airports + waypoints, and respects filters
  const defaultSearch = searchRoutePoints("HELIPORT", mixedData);
  assert.equal(defaultSearch.length, 0);
  const heliSearch = searchRoutePoints("HELIPORT", mixedData, { filter: { includeHeliports: true } });
  assert.deepEqual(heliSearch.map((p) => p.id), ["PHX1"]);
  const allHeliSearch = searchRoutePoints("HELIPORT", mixedData, {
    filter: { includeHeliports: true, includePrivate: true },
  });
  assert.deepEqual(allHeliSearch.map((p) => p.id).sort(), ["AZ41", "PHX1"]);
});

test("D-4: performance presets, groundspeed gradient conversion, multi-leg TOC/TOD, short-hop intersection, and impossible wind", () => {
  // Educational presets carry explicit educationalOnly: true metadata
  for (const preset of Object.values(PERFORMANCE_PRESETS)) {
    assert.equal(preset.educationalOnly, true);
    assert.match(preset.disclaimer, /POH\/AFM/i);
  }

  // Exact analytical check on single leg with headwind
  const perf: RoutePerformance = {
    climbRateFpm: 700,
    climbTasKt: 80,
    climbGph: 10.5,
    cruiseTasKt: 115,
    cruiseGph: 8.5,
    descentRateFpm: 500,
    descentTasKt: 120,
    descentGph: 6.5,
    reserveMin: 45,
  };
  // Due north leg (~120 NM): direct 20 KT headwind (wind from 360)
  const legPlan: RoutePlan = {
    points: [
      { id: "DEP", name: "DEP", lat: 33.0, lon: -112.0, kind: "airport", elevFt: 1000 },
      { id: "ARR", name: "ARR", lat: 35.0, lon: -112.0, kind: "airport", elevFt: 2000 },
    ],
    rules: "vfr",
    cruiseFt: 9500,
    tasKt: 115,
    windDirDeg: 360,
    windKt: 20,
    gph: 8.5,
    performance: perf,
  };

  const nav = computeRouteNavlog(legPlan);
  assert.equal(nav.noSolution, false);
  assert.equal(nav.cruiseReached, true);
  assert.equal(nav.peakAltFt, 9500);
  assert.ok(nav.toc && nav.tod);

  // Climb GS = 80 - 20 = 60 KT -> climbGradient = (700 * 60) / 60 = 700 ft/NM
  // Climb alt = 8500 ft -> climbNm = 8500 / 700 = 12.142857 NM, climbMin = 8500 / 700 = 12.142857 min
  assert.ok(Math.abs(nav.toc.gsKt - 60) < 1e-6);
  assert.ok(Math.abs(nav.toc.gradientFtPerNm - 700) < 1e-6);
  assert.ok(Math.abs(nav.toc.nm - 8500 / 700) < 1e-6);

  // Descent GS = 120 - 20 = 100 KT -> descentGradient = (500 * 60) / 100 = 300 ft/NM
  // Descent alt = 7500 ft -> descentNm = 7500 / 300 = 25.0 NM
  assert.ok(Math.abs(nav.tod.gsKt - 100) < 1e-6);
  assert.ok(Math.abs(nav.tod.gradientFtPerNm - 300) < 1e-6);
  assert.ok(Math.abs((nav.totalDistNm - nav.tod.nm) - 25.0) < 1e-6);

  // Exact fuel reconciliation: tripFuel = climb + cruise + descent, total = trip + reserve
  const expectedClimbGal = (8500 / 700 / 60) * 10.5;
  const expectedDescGal = (7500 / 500 / 60) * 6.5;
  const cruiseNm = nav.totalDistNm - 8500 / 700 - 25.0;
  const expectedCruiseGal = (cruiseNm / 95) * 8.5;
  const expectedReserveGal = (45 / 60) * 8.5;
  assert.ok(Math.abs(nav.climbFuelGal! - expectedClimbGal) < 1e-6);
  assert.ok(Math.abs(nav.cruiseFuelGal! - expectedCruiseGal) < 1e-6);
  assert.ok(Math.abs(nav.descentFuelGal! - expectedDescGal) < 1e-6);
  assert.ok(Math.abs(nav.tripFuelGal! - (expectedClimbGal + expectedCruiseGal + expectedDescGal)) < 1e-6);
  assert.ok(Math.abs(nav.reserveFuelGal! - expectedReserveGal) < 1e-6);
  assert.ok(Math.abs(nav.totalFuelGal! - (nav.tripFuelGal! + expectedReserveGal)) < 1e-6);

  // planRoute integrates navlog and phase totals when performance is provided
  const planned = planRoute(legPlan);
  assert.equal(planned.valid, true);
  assert.equal(planned.noSolution, false);
  assert.ok(Math.abs(planned.totalFuelGal! - nav.tripFuelGal!) < 1e-6);
  assert.ok(Math.abs(planned.totalFuelWithReserveGal! - nav.totalFuelGal!) < 1e-6);

  // Short-hop overlap: 15 NM leg with climbNm + descentNm > 15 NM -> exact intersection, cruiseReached: false
  const shortHop: RoutePlan = {
    points: [
      { id: "A", name: "A", lat: 33.0, lon: -112.0, kind: "airport", elevFt: 1000 },
      { id: "B", name: "B", lat: 33.2504, lon: -112.0, kind: "airport", elevFt: 1000 },
    ],
    rules: "vfr",
    cruiseFt: 9500,
    tasKt: 115,
    windDirDeg: 0,
    windKt: 0,
    gph: 8.5,
    performance: perf,
  };
  const shNav = computeRouteNavlog(shortHop);
  assert.equal(shNav.noSolution, false);
  assert.equal(shNav.cruiseReached, false);
  assert.ok(shNav.toc && shNav.tod);
  assert.ok(Math.abs(shNav.toc.nm - shNav.tod.nm) < 1e-9, "short-hop TOC and TOD meet at exact intersection");
  assert.equal(shNav.legs[0].phaseBreakdown.cruise.nm, 0, "no negative cruise distance");
  // Exact closed-form peak altitude check: g_c = 525, g_d = 250
  const gc = (700 * 60) / 80;
  const gd = (500 * 60) / 120;
  const expectedS = (gd * shNav.totalDistNm) / (gc + gd);
  const expectedPeak = 1000 + gc * expectedS;
  assert.ok(Math.abs(shNav.toc.nm - expectedS) < 1e-6);
  assert.ok(Math.abs(shNav.peakAltFt! - expectedPeak) < 1e-6);
  assert.ok(shNav.peakAltFt! < 9500);

  // Impossible headwind during climb (85 KT headwind > 80 KT climbTasKt, even though < 115 KT cruiseTasKt)
  const impossibleClimb = planRoute({ ...legPlan, windDirDeg: 360, windKt: 85 });
  assert.equal(impossibleClimb.valid, false);
  assert.equal(impossibleClimb.noSolution, true);
  assert.equal(impossibleClimb.toc, null);
  assert.equal(impossibleClimb.tod, null);
  assert.equal(impossibleClimb.totalMinutes, null);
  assert.equal(impossibleClimb.totalFuelGal, null);
  assert.equal(impossibleClimb.navlog.noSolution, true);
  assert.equal(impossibleClimb.navlog.tripFuelGal, null);

  // Zero-length leg does not produce NaN or Infinity
  const zeroLeg = computeRouteNavlog({
    ...legPlan,
    points: [legPlan.points[0], { ...legPlan.points[0] }],
  });
  assert.equal(zeroLeg.noSolution, false);
  assert.equal(zeroLeg.totalDistNm, 0);
  assert.equal(zeroLeg.totalEteMin, 0);
  assert.equal(zeroLeg.tripFuelGal, 0);
  assert.ok(Number.isFinite(zeroLeg.totalFuelGal!));

  // profileRoute alias & TOC/TOD projection into buildRouteProfileGeometry
  const phx = loadArea("phoenix");
  const prof = profileRoute(legPlan, phx, () => 1000);
  assert.ok(prof.toc && prof.tod);
  const geom = buildRouteProfileGeometry(prof, [], {
    width: 800,
    height: 240,
    padLeft: 56,
    padRight: 20,
    padTop: 16,
    padBottom: 28,
  });
  assert.ok(geom.tocMarker && geom.todMarker);
  assert.equal(geom.tocMarker.label, "TOC");
  assert.equal(geom.todMarker.label, "TOD");
  assert.ok(geom.tocMarker.x < geom.todMarker.x);
});

test("D-6: unconstrained SID emits separate illustrativeClimb with honest terrain conflicts without fabricating fix altitudes", () => {
  const phx = loadArea("phoenix");
  const mountainSid: Procedure = {
    airport: "KMTN",
    type: "SID",
    name: "PEAK1",
    paths: [
      {
        seg: "common",
        pts: [
          [39.0, -106.0, 5000],
          [39.1, -106.0, 5000],
          [39.25, -106.0, 5000],
        ],
        status: "resolved",
      },
    ],
    fixes: [
      { name: "RIDGE", lat: 39.1, lon: -106.0, ft: 5000, alt: null, role: null, seg: "common", speed: null },
      { name: "PEAKS", lat: 39.25, lon: -106.0, ft: 5000, alt: null, role: null, seg: "common", speed: null },
    ],
    course: null,
    glidepath: null,
    fafToMap: null,
  };

  const basePlan: RoutePlan = {
    points: [
      { id: "KMTN", name: "MOUNTAIN", lat: 39.0, lon: -106.0, kind: "airport", elevFt: 5000 },
      { id: "KDST", name: "DEST", lat: 39.5, lon: -106.0, kind: "airport", elevFt: 5200 },
    ],
    rules: "ifr",
    cruiseFt: 14000,
    tasKt: 115,
    windDirDeg: 0,
    windKt: 0,
    gph: 8.5,
    performance: { ...DEFAULT_ROUTE_PERFORMANCE, climbRateFpm: 500, climbTasKt: 100 }, // 300 ft/NM
  };

  // Rising terrain wall: 5,000 ft at airport, spiking to 9,500 ft at 39.10 (~6 NM out, where climb is only 6,800 ft!)
  const risingTerrain = (lat: number) => (lat >= 39.05 ? 9500 : 5000);

  const joined = joinRouteProcedures(basePlan, { sid: mountainSid }, {
    data: phx,
    grid: risingTerrain,
    maxGrid: risingTerrain,
  });

  // Never mutate or fabricate published altitudes on SID fixes
  assert.equal(mountainSid.fixes[0].alt, null);
  assert.equal(mountainSid.fixes[0].ft, 5000);
  const ridgePt = joined.points.find((p) => p.name === "RIDGE")!;
  assert.equal(ridgePt.publishedAlt, null);
  assert.equal(ridgePt.publishedAltFt, null);

  // Separate illustrativeClimb object surfaces terrain conflicts honestly
  assert.ok(joined.illustrativeClimb);
  assert.equal(joined.illustrativeClimb.label, ILLUSTRATIVE_CLIMB_LABEL);
  assert.equal(joined.illustrativeClimb.illustrative, true);
  assert.equal(joined.illustrativeClimb.noSolution, false);
  assert.deepEqual(joined.illustrativeClimb.unknownConstraintFixes, ["RIDGE", "PEAKS"]);
  assert.equal(joined.illustrativeClimb.hasTerrainConflict, true);
  assert.ok(
    joined.illustrativeClimb.points.some((p) => p.conflict && p.clearanceFt !== null && p.clearanceFt < 0),
    "must honestly expose negative terrain clearance without pushing climb above terrain",
  );

  // Projected separately in buildRouteProfileGeometry (never merged into plannedPoints)
  const prof = sampleRouteProfile(joined.plan, phx, risingTerrain, {
    maxGrid: risingTerrain,
    illustrativeClimb: joined.illustrativeClimb,
  });
  const geom = buildRouteProfileGeometry(prof, [], {
    width: 800,
    height: 240,
    padLeft: 56,
    padRight: 20,
    padTop: 16,
    padBottom: 28,
  });
  assert.ok(geom.illustrativeClimb);
  assert.equal(geom.illustrativeClimb.illustrative, true);
  assert.equal(geom.illustrativeClimb.hasTerrainConflict, true);
  assert.ok(geom.illustrativeClimb.conflictPoints.length > 0);
  assert.deepEqual(geom.illustrativeClimb.unknownConstraintFixes, ["RIDGE", "PEAKS"]);

  // Impossible headwind in buildIllustrativeSidClimb yields honest noSolution: true
  const noSol = buildIllustrativeSidClimb(
    mountainSid,
    [basePlan.points[0], { name: "RIDGE", lat: 39.1, lon: -106.0 }],
    { ...basePlan, windDirDeg: 360, windKt: 120 },
  );
  assert.ok(noSol);
  assert.equal(noSol.noSolution, true);
  assert.equal(noSol.climbGsKt, null);
  assert.deepEqual(noSol.points, []);
});

test("v2 ?route= link encoding round-trips D-4 performance, D-3 facilityFilter, and non-default facility metadata while rejecting malformed v2 payloads", () => {
  const v2Plan: RoutePlan = {
    points: [
      { id: "KPHX", name: "PHOENIX SKY HARBOR", lat: 33.43428, lon: -112.01158, kind: "airport", elevFt: 1135, variationDeg: 11 },
      {
        id: "AZ41",
        name: "BANNER HELIPORT",
        lat: 33.47,
        lon: -112.07,
        kind: "airport",
        elevFt: 1150,
        facility: "heliport",
        use: "private",
        ppr: true,
        accessWarning: "Private (PPR) heliport: private-use facility; prior owner permission required.",
      },
    ],
    rules: "vfr",
    cruiseFt: 5500,
    tasKt: 115,
    windDirDeg: 270,
    windKt: 10,
    gph: 8.5,
    performance: {
      climbRateFpm: 700,
      climbTasKt: 80,
      climbGph: 10.5,
      cruiseTasKt: 115,
      cruiseGph: 8.5,
      descentRateFpm: 500,
      descentTasKt: 120,
      descentGph: 6.5,
      reserveMin: 30,
    },
    facilityFilter: {
      includePrivate: true,
      includeHeliports: true,
      includeOther: false,
      includeMilitary: false,
    },
  };

  const encoded = encodeRouteParam(v2Plan);
  assert.ok(encoded.length <= 8192);
  const decoded = decodeRouteParam(encoded);
  assert.deepEqual(decoded, v2Plan);

  // Malformed v2 payloads rejected cleanly
  const badV2: unknown[] = [
    toBase64Url({ v: 2, r: "v", a: 5500, t: 115, wd: 0, ws: 0, g: 8.5, p: [["a", 33, -112, "A"]], pf: [10, 80, 10, 115, 8.5, 500, 120, 6.5, 45] }), // climbRate < 100
    toBase64Url({ v: 2, r: "v", a: 5500, t: 115, wd: 0, ws: 0, g: 8.5, p: [["a", 33, -112, "A"]], pf: [700, 80] }), // short pf tuple
    toBase64Url({ v: 2, r: "v", a: 5500, t: 115, wd: 0, ws: 0, g: 8.5, p: [["a", 33, -112, "A"]], ff: 99 }), // invalid bitmask
    toBase64Url({ v: 2, r: "v", a: 5500, t: 115, wd: 0, ws: 0, g: 8.5, p: [["a", 33, -112, "A", "A", 1000, 0, "constructor:pu:0"]] }), // proto key
    toBase64Url({ v: 2, r: "v", a: 5500, t: 115, wd: 0, ws: 0, g: 8.5, p: [["a", 33, -112, "A", "A", 1000, 0, "a:__proto__:0"]] }), // proto key
  ];
  for (const bad of badV2) {
    assert.equal(decodeRouteParam(bad), null);
  }
});

test("P2 regression: sampleRouteCrossings passes terrain sampler callback to classAt for AGL ceilings over elevated terrain", () => {
  // Scalar data.ground = 1000 ft, but callback terrain is 5000 ft MSL.
  // Class D ceiling is 2500 AGL: against scalar 1000 -> 3500 MSL (misses 6500 MSL cruise);
  // against callback 5000 -> 7500 MSL (correctly captures 6500 MSL cruise!).
  const aglAirspace: AirspaceFile = {
    edition: "test",
    bounds: { s: 38, n: 41, w: -106, e: -104 },
    ground: 1000,
    charts: { sectional: "sectional.webp" },
    dem: { url: "dem.bin", nx: 2, ny: 2 },
    airports: [],
    airways: [],
    waypoints: [],
    areas: [
      {
        id: "elevated-d",
        kind: "D",
        name: "ELEVATED CLASS D",
        floor: 1000,
        ceiling: 3500,
        floorRef: "SFC",
        ceilRef: "AGL",
        ceilAgl: 2500,
        rings: [
          [
            [39.0, -105.2],
            [39.0, -104.8],
            [39.4, -104.8],
            [39.4, -105.2],
          ],
        ],
      },
    ],
  };

  const plan: RoutePlan = {
    points: [
      { name: "W", lat: 39.2, lon: -105.3, kind: "custom" },
      { name: "E", lat: 39.2, lon: -104.7, kind: "custom" },
    ],
    rules: "vfr",
    cruiseFt: 6500,
    tasKt: 115,
    windDirDeg: 0,
    windKt: 0,
    gph: 8.5,
  };

  const withCallback = sampleRouteCrossings(plan, aglAirspace, () => 5000, { stepNm: 1 });
  const hit = withCallback.crossings.find((c) => c.id === "elevated-d");
  assert.ok(hit, "classAt must use terrain callback (5000 + 2500 = 7500 MSL > 6500 MSL)");
  assert.equal(hit.floorFt, 5000);
  assert.equal(hit.ceilingFt, 7500);
});

test("P2 & OFN NG regression: joinRouteProcedures selects a single connected transition branch on EAGUL6/FORPE1 and prefers IAP IAF -> MAP without missed approach", () => {
  const phx = loadArea("phoenix");
  const kphxProcs = JSON.parse(fs.readFileSync("data/phoenix/procedures/KPHX.json", "utf8")) as Procedure[];
  const eagul6 = kphxProcs.find((p) => p.type === "STAR" && p.name === "EAGUL6")!;
  const forpe1 = kphxProcs.find((p) => p.type === "SID" && p.name === "FORPE1")!;
  const ils25L = kphxProcs.find((p) => p.type === "IAP" && p.name === "ILS RWY 25L")!;
  const ils26 = kphxProcs.find((p) => p.type === "IAP" && p.name === "ILS RWY 26")!;
  const rnav25L = kphxProcs.find((p) => p.type === "IAP" && p.name === "RNAV (GPS) Y RWY 25L")!;
  assert.ok(eagul6 && forpe1 && ils25L && ils26 && rnav25L);

  const kphx = resolvePoint("KPHX", phx)!;
  const ktus = resolvePoint("KTUS", phx)!;
  const baseInbound: RoutePlan = {
    points: [ktus, kphx],
    rules: "ifr",
    cruiseFt: 11000,
    tasKt: 130,
    windDirDeg: 0,
    windKt: 0,
    gph: 10,
  };

  // EAGUL6 alone must pick ONE connected exit branch (never concatenating GIPSE, ZAMEX, JAGAL, BOHTX)
  const starOnly = joinRouteProcedures(baseInbound, { star: eagul6 });
  const starNames = starOnly.points.filter((p) => p.source === "star").map((p) => p.name);
  const exclusiveExitsPresent = ["OBASE", "GIPSE", "ZAMEX", "JAGAL"].filter((n) => starNames.includes(n));
  assert.equal(
    exclusiveExitsPresent.length,
    1,
    `EAGUL6 must select exactly ONE exit branch, got ${JSON.stringify(starNames)}`,
  );

  // Explicit transition option selects JAGAL branch cleanly
  const starJagal = joinRouteProcedures(baseInbound, { star: eagul6 }, { transition: "JAGAL" });
  const jagalNames = starJagal.points.filter((p) => p.source === "star").map((p) => p.name);
  assert.deepEqual(jagalNames, ["EAGUL", "HOMRR", "VNNOM", "ESDEE", "BASSL", "DERVL", "JAGAL"]);

  // EAGUL6 + ILS RWY 25L selects the GIPSE branch and stops at MAP RW25L (excluding POPKE missed approach)
  const arr25L = joinRouteProcedures(baseInbound, { star: eagul6, iap: ils25L });
  const arr25LNames = arr25L.points.map((p) => p.name);
  assert.ok(arr25LNames.includes("GIPSE") && arr25LNames.includes("RW25L"));
  assert.equal(arr25LNames.includes("ZAMEX"), false);
  assert.equal(arr25LNames.includes("JAGAL"), false);
  assert.equal(arr25LNames.includes("POPKE"), false, "missed approach fix must not enter active route");

  // EAGUL6 + ILS RWY 26 selects the JAGAL branch and stops at MAP RW26 (excluding AVENT missed approach)
  const arr26 = joinRouteProcedures(baseInbound, { star: eagul6, iap: ils26 });
  const arr26Names = arr26.points.map((p) => p.name);
  assert.ok(arr26Names.includes("JAGAL") && arr26Names.includes("RW26"));
  assert.equal(arr26Names.includes("GIPSE"), false);
  assert.equal(arr26Names.includes("AVENT"), false);

  // Multi-IAF IAP (RNAV Y RWY 25L: IAFs IWA to south, FIXAR to northeast) joins nearest IAF (IWA from KTUS)
  const iapFromSouth = joinRouteProcedures(baseInbound, { iap: rnav25L });
  const iapSouthNames = iapFromSouth.points.filter((p) => p.source === "iap").map((p) => p.name);
  assert.equal(iapSouthNames[0], "IWA", "from south (KTUS), nearest IAF must be IWA");
  assert.equal(iapSouthNames.includes("FIXAR"), false, "must not concatenate unrelated FIXAR IAF branch");
  assert.equal(iapSouthNames[iapSouthNames.length - 1], "RW25L", "must stop at MAP RW25L");
  assert.equal(iapSouthNames.includes("CHOCK"), false, "must exclude missed approach fixes");

  // Multi-runway SID FORPE1 selects ONE runway branch (never concatenating SPRKY + ZOLUP + JINOL + WIVLA)
  const sidOnly = joinRouteProcedures({ ...baseInbound, points: [kphx, ktus] }, { sid: forpe1 });
  const sidNames = sidOnly.points.filter((p) => p.source === "sid").map((p) => p.name);
  const exclusiveRunways = ["SPRKY", "ZOLUP", "JINOL", "WIVLA"].filter((n) => sidNames.includes(n));
  assert.equal(
    exclusiveRunways.length,
    1,
    `FORPE1 must select exactly ONE runway branch, got ${JSON.stringify(sidNames)}`,
  );

  // Fallback to IF when an IAP has no IAF
  const ifOnlyIap: Procedure = {
    airport: "KPHX",
    type: "IAP",
    name: "TEST IF ONLY",
    paths: [{ seg: "final", pts: [[33.43, -111.74, 4000], [33.43, -111.88, 3000], [33.43, -112.0, 1175]], status: "resolved" }],
    fixes: [
      { name: "IF01", lat: 33.43, lon: -111.74, ft: 4000, alt: "4000", role: "IF", seg: "final", speed: null },
      { name: "FAF01", lat: 33.43, lon: -111.88, ft: 3000, alt: "3000", role: "FAF", seg: "final", speed: null },
      { name: "MAP01", lat: 33.43, lon: -112.0, ft: 1175, alt: "1175", role: "MAP", seg: "final", speed: null },
      { name: "MIS01", lat: 33.3, lon: -112.1, ft: 5000, alt: "5000+", role: null, seg: "missed", speed: null },
    ],
    course: 258,
    glidepath: 3,
    fafToMap: 5.5,
  };
  const ifJoin = joinRouteProcedures(baseInbound, { iap: ifOnlyIap });
  assert.deepEqual(
    ifJoin.points.filter((p) => p.source === "iap").map((p) => p.name),
    ["IF01", "FAF01", "MAP01"],
  );
});

test("L-1: buildRouteWalkthroughSteps forwards options.performance to planRoute()", () => {
  const phx = loadArea("phoenix");
  const kphx = phx.airports.find((a) => a.id === "KPHX")!;
  const ktus = phx.airports.find((a) => a.id === "KTUS")!;
  const plan: RoutePlan = {
    points: [
      { id: kphx.id, name: kphx.name, lat: kphx.lat, lon: kphx.lon, kind: "airport", elevFt: kphx.elev, variationDeg: kphx.variation },
      { id: ktus.id, name: ktus.name, lat: ktus.lat, lon: ktus.lon, kind: "airport", elevFt: ktus.elev, variationDeg: ktus.variation },
    ],
    rules: "vfr",
    cruiseFt: 7500,
    tasKt: 115,
    windDirDeg: 0,
    windKt: 0,
    gph: 8.5,
  };

  const fastPerf = {
    climbRateFpm: 1200,
    climbTasKt: 120,
    climbGph: 26,
    cruiseTasKt: 185,
    cruiseGph: 22,
    descentRateFpm: 800,
    descentTasKt: 190,
    descentGph: 14,
    reserveMin: 45,
  };

  const slowSteps = buildRouteWalkthroughSteps(plan, phx, null);
  const fastSteps = buildRouteWalkthroughSteps(plan, phx, null, null, { performance: fastPerf });
  const plannedFast = planRoute(plan, { data: phx, performance: fastPerf });

  assert.equal(slowSteps.length, 1);
  assert.equal(fastSteps.length, 1);
  assert.ok(fastSteps[0].timeMin! < slowSteps[0].timeMin! - 10, "forwarded higher TAS must reduce walkthrough timeMin");
  assert.ok(fastSteps[0].fuelGal! > slowSteps[0].fuelGal! + 3, "forwarded higher GPH must increase walkthrough fuelGal");
  assert.ok(Math.abs(fastSteps[0].timeMin! - plannedFast.legs[0].minutes!) < 1e-6);
  assert.ok(Math.abs(fastSteps[0].fuelGal! - plannedFast.legs[0].fuelGal!) < 1e-6);
});

test("RP3a-01: buildRouteProfileGeometry suppresses colliding penultimate X ticks for 79.1 NM, 168.9 NM, and 15 NM routes", () => {
  const makeProfile = (totalNm: number) => ({
    samples: [
      { distNm: 0, legIndex: 0, lat: 33.4, lon: -112.0, groundFt: 1100, maxGroundFt: 1200, plannedFt: 1100, cruiseFt: 7500, phase: "climb" as const, meaFt: null, clearanceFt: 0, terrainWarning: false },
      { distNm: totalNm / 2, legIndex: 0, lat: 34.0, lon: -112.0, groundFt: 2500, maxGroundFt: 2600, plannedFt: 7500, cruiseFt: 7500, phase: "cruise" as const, meaFt: null, clearanceFt: 4900, terrainWarning: false },
      { distNm: totalNm, legIndex: 0, lat: 34.6, lon: -112.0, groundFt: 3000, maxGroundFt: 3100, plannedFt: 3000, cruiseFt: 7500, phase: "descent" as const, meaFt: null, clearanceFt: 0, terrainWarning: false },
    ],
    tuples: [] as [number, number, number, number, number | null][],
    maxGroundFt: 3100,
    maxGroundByLeg: [3100],
    minClearanceFt: 4900,
    terrainWarnings: [],
    hasTerrainWarning: false,
    notObstacleCheck: true as const,
    disclaimer: "Not an obstacle check.",
    climbFtPerNm: 400,
    descentFtPerNm: 300,
    toc: null,
    tod: null,
    cruiseReached: true,
    peakAltFt: 7500,
    noSolution: false,
    sampleStepNm: 0.5,
    stepWidened: false,
  });

  const vp = { width: 380, height: 196, padLeft: 52, padRight: 20, padTop: 14, padBottom: 24 };
  for (const totalNm of [79.1, 168.9, 15]) {
    const geom = buildRouteProfileGeometry(makeProfile(totalNm), [], vp);
    const ticks = geom.xTicksNm;
    assert.ok(ticks.length >= 2, `${totalNm} NM must emit at least 2 X ticks`);
    assert.equal(ticks[0].label, "0 NM");
    assert.equal(ticks[ticks.length - 1].label, `${totalNm} NM`);
    assert.ok(ticks[ticks.length - 1].pos <= vp.width - vp.padRight + 0.1);
    for (let i = 1; i < ticks.length; i++) {
      const gapPx = ticks[i].pos - ticks[i - 1].pos;
      assert.ok(
        gapPx >= 55,
        `${totalNm} NM tick "${ticks[i - 1].label}" (${ticks[i - 1].pos}) and "${ticks[i].label}" (${ticks[i].pos}) too close: ${gapPx}px`,
      );
    }
    if (totalNm === 168.9) {
      assert.equal(
        ticks.some((t) => t.label === "150 NM"),
        false,
        "168.9 NM must omit colliding 150 NM tick",
      );
    }
  }
});

test("sampleRouteProfile includes shared leg junction terrain peak in both legs while deduplicating plotted samples", () => {
  const phx = loadArea("phoenix");
  const p0 = { name: "START", lat: 33.5, lon: -112.0, kind: "waypoint" as const };
  const [midLat, midLon] = geodesicDirect(p0.lat, p0.lon, 0, 0.6);
  const p1 = { name: "PEAK", lat: midLat, lon: midLon, kind: "waypoint" as const };
  const [endLat, endLon] = geodesicDirect(p1.lat, p1.lon, 0, 0.6);
  const p2 = { name: "END", lat: endLat, lon: endLon, kind: "waypoint" as const };

  const terrain = (lat: number, lon: number): number =>
    geodesicNm(lat, lon, p1.lat, p1.lon) < 0.05 ? 6000 : 0;

  const plan: RoutePlan = {
    points: [p0, p1, p2],
    rules: "vfr",
    cruiseFt: 6500,
    tasKt: 110,
    windDirDeg: 0,
    windKt: 0,
    gph: 8,
  };

  const profile = sampleRouteProfile(plan, phx, terrain, {
    stepNm: 1,
    includeClimbDescent: false,
  });
  assert.equal(profile.samples.length, 3, "shared interior leg junction must remain deduplicated in plotted samples");
  assert.equal(profile.tuples.length, 3);
  assert.deepEqual(profile.maxGroundByLeg, [6000, 6000]);
  assert.equal(profile.hasTerrainWarning, true);
  assert.deepEqual(
    profile.terrainWarnings.map((w) => w.legIndex),
    [0, 1],
    "both legs sharing the high terrain junction must record a terrain warning segment",
  );

  const steps = buildRouteWalkthroughSteps(plan, phx, terrain, undefined, {
    stepNm: 1,
    includeClimbDescent: false,
  });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].terrainWarning, true, "leg 0 ending at terrain peak must report terrainWarning");
  assert.equal(steps[1].terrainWarning, true, "leg 1 starting at terrain peak must report terrainWarning");
});

test("joinRouteProcedures preserves connected procedure legs beyond 12 individual per-leg paths (F0 -> F13)", () => {
  const fixCount = 14;
  const fixes = Array.from({ length: fixCount }, (_, i) => ({
    name: `F${i}`,
    lat: 33.4 + i * 0.05,
    lon: -112.0,
    ft: 2000 + i * 500,
    alt: `${2000 + i * 500}+`,
    role: null,
    seg: (i < 10 ? "common" : "transition") as "common" | "transition",
    speed: null,
  }));
  const paths = Array.from({ length: fixCount - 1 }, (_, i) => ({
    seg: (i < 9 ? "common" : "transition") as "common" | "transition",
    pts: [
      [fixes[i].lat, fixes[i].lon, fixes[i].ft] as [number, number, number],
      [fixes[i + 1].lat, fixes[i + 1].lon, fixes[i + 1].ft] as [number, number, number],
    ],
    status: "resolved" as const,
  }));
  const longSid: Procedure = {
    airport: "KPHX",
    type: "SID",
    name: "LONG13",
    paths,
    fixes,
    course: null,
    glidepath: null,
    fafToMap: null,
  };
  const basePlan: RoutePlan = {
    points: [
      { id: "KPHX", name: "KPHX", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
      { id: "KFLG", name: "KFLG", lat: 35.14, lon: -111.67, kind: "airport", elevFt: 7014 },
    ],
    rules: "ifr",
    cruiseFt: 11000,
    tasKt: 130,
    windDirDeg: 0,
    windKt: 0,
    gph: 10,
  };

  const expectedNames = fixes.map((f) => f.name);
  const joinedDefault = joinRouteProcedures(basePlan, { sid: longSid });
  assert.deepEqual(
    joinedDefault.points.filter((p) => p.source === "sid").map((p) => p.name),
    expectedNames,
    "all 14 fixes across 13 connected leg paths must be preserved without truncating at depth 12",
  );

  const joinedExplicitOpt = joinRouteProcedures(basePlan, { sid: longSid }, { sidTransition: "F13" });
  assert.deepEqual(
    joinedExplicitOpt.points.filter((p) => p.source === "sid").map((p) => p.name),
    expectedNames,
    "explicit options.sidTransition F13 must match the complete 14-fix connected branch",
  );
  assert.equal(
    joinedExplicitOpt.notes.some((n) => /no connected branch containing transition/i.test(n)),
    false,
    "selecting F13 via options must succeed without missing-transition warning",
  );

  const joinedExplicitInput = joinRouteProcedures(basePlan, { sid: longSid, sidTransition: "F13" });
  assert.deepEqual(
    joinedExplicitInput.points.filter((p) => p.source === "sid").map((p) => p.name),
    expectedNames,
    "explicit procs.sidTransition F13 must match the complete 14-fix connected branch",
  );
  assert.equal(
    joinedExplicitInput.notes.some((n) => /no connected branch containing transition/i.test(n)),
    false,
    "selecting F13 via procs must succeed without missing-transition warning",
  );
});
