import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { AirspaceFile } from "./airspace.js";
import { decodeDem } from "./dem.js";
import {
  MAX_ROUTE_POINTS,
  cruisingAltitudeNote,
  decodeRouteParam,
  encodeRouteParam,
  parseTypedRoute,
  planRoute,
  resolvePoint,
  sampleRouteCrossings,
  sampleRouteProfile,
  windTriangle,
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
  assert.equal(planned.headingRef, "true");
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
    toBase64Url({ v: 2, r: "v", a: 5500, t: 110, wd: 0, ws: 0, g: 8, p: [["c", 33, -111, "A"]] }),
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
  const { crossings, profile } = sampleRouteCrossings(longPlan, phx, null);
  const elapsedMs = performance.now() - t0;

  assert.ok(Array.isArray(crossings));
  assert.ok(
    profile.samples.length <= 2100,
    `expected bounded samples <= 2100, got ${profile.samples.length}`,
  );
  assert.ok(
    elapsedMs < 200,
    `expected long 32-point route sampling in < 200 ms, took ${elapsedMs.toFixed(1)} ms`,
  );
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
