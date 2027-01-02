// Independent Route Planner 1.5.0 mathematical, geospatial, and adversarial verification runner.
// Imports compiled dist/index.js directly and emits deterministic JSON for MATLAB / GDAL / ArcPy cross-checks.
// Zero em dashes. Run: node verification/verify_route_math.mjs [--out <jsonPath>]
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ROUTE_PERFORMANCE,
  ILLUSTRATIVE_CLIMB_LABEL,
  buildRouteProfileGeometry,
  computeRouteNavlog,
  decodeRouteParam,
  encodeRouteParam,
  joinRouteProcedures,
  listSavedRoutes,
  loadDraftRoute,
  parseNasrAptBaseCsv,
  parsePreferredRoutes,
  parseTypedRoute,
  planRoute,
  profileRoute,
  resolvePoint,
  sampleRouteCrossings,
  saveRoute,
} from "../dist/index.js";
import { decodeDem } from "../dist/dem.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outArgIdx = process.argv.indexOf("--out");
const outPath = outArgIdx >= 0 ? process.argv[outArgIdx + 1] : null;

const usa = JSON.parse(fs.readFileSync(path.join(ROOT, "maps/usa/area.json"), "utf8"));
const alaska = JSON.parse(fs.readFileSync(path.join(ROOT, "maps/alaska/area.json"), "utf8"));
const phx = JSON.parse(fs.readFileSync(path.join(ROOT, "data/phoenix/area.json"), "utf8"));
const den = JSON.parse(fs.readFileSync(path.join(ROOT, "data/denver/area.json"), "utf8"));

const usaFarDem = await decodeDem(fs.readFileSync(path.join(ROOT, "maps/usa/far.bin")));
const usaFarMax = await decodeDem(fs.readFileSync(path.join(ROOT, "maps/usa/max-far.bin")));
const phxDem = await decodeDem(fs.readFileSync(path.join(ROOT, "data/phoenix/dem.bin")));
const phxMax = await decodeDem(fs.readFileSync(path.join(ROOT, "data/phoenix/max.bin")));

function findAirport(dataset, id) {
  const a = dataset.airports.find((x) => x.id === id);
  assert.ok(a, `Missing airport ${id}`);
  return {
    id: a.id,
    name: a.name,
    lat: a.lat,
    lon: a.lon,
    kind: "airport",
    elevFt: a.elev,
  };
}

// --- 1. Real Route Cases across SkyCake data ---
const realRoutes = [
  {
    name: "KPHX_KPRC_KFLG",
    description: "Arizona mountain climb: Phoenix -> Prescott -> Flagstaff (9,500 ft VFR, wind 270/15)",
    dataset: "usa",
    plan: {
      points: [findAirport(usa, "KPHX"), findAirport(usa, "KPRC"), findAirport(usa, "KFLG")],
      rules: "vfr",
      cruiseFt: 9500,
      tasKt: 115,
      windDirDeg: 270,
      windKt: 15,
      gph: 8.5,
      performance: { ...DEFAULT_ROUTE_PERFORMANCE, reserveMin: 45 },
    },
  },
  {
    name: "KDEN_KASE",
    description: "Colorado Rockies terrain conflict: Denver -> Aspen (11,500 ft VFR into 13,000+ ft terrain, wind 280/20)",
    dataset: "usa",
    plan: {
      points: [findAirport(usa, "KDEN"), findAirport(usa, "KASE")],
      rules: "vfr",
      cruiseFt: 11500,
      tasKt: 125,
      windDirDeg: 280,
      windKt: 20,
      gph: 9.5,
      performance: {
        climbRateFpm: 650,
        climbTasKt: 85,
        climbGph: 11.5,
        cruiseTasKt: 125,
        cruiseGph: 9.5,
        descentRateFpm: 500,
        descentTasKt: 130,
        descentGph: 7.0,
        reserveMin: 45,
      },
    },
  },
  {
    name: "KJFK_KBOS",
    description: "Northeast corridor: New York JFK -> Boston Logan (7,000 ft IFR, wind 240/25)",
    dataset: "usa",
    plan: {
      points: [findAirport(usa, "KJFK"), findAirport(usa, "KBOS")],
      rules: "ifr",
      cruiseFt: 7000,
      tasKt: 155,
      windDirDeg: 240,
      windKt: 25,
      gph: 13.5,
      performance: {
        climbRateFpm: 1000,
        climbTasKt: 105,
        climbGph: 18.0,
        cruiseTasKt: 155,
        cruiseGph: 13.5,
        descentRateFpm: 700,
        descentTasKt: 160,
        descentGph: 9.5,
        reserveMin: 45,
      },
    },
  },
  {
    name: "PASY_PADK_PMDY",
    description: "Alaska antimeridian and Pacific route: Shemya -> Adak -> Midway (11,000 ft IFR, wind 290/30)",
    dataset: "alaska",
    plan: {
      points: [
        { id: "PASY", name: "EARECKSON AS (SHEMYA)", lat: 52.71222, lon: -185.88639, kind: "airport", elevFt: 98 },
        findAirport(alaska, "PADK"),
        { id: "PMDY", name: "HENDERSON FLD (MIDWAY)", lat: 28.20172, lon: -177.38058, kind: "airport", elevFt: 13 },
      ],
      rules: "ifr",
      cruiseFt: 11000,
      tasKt: 180,
      windDirDeg: 290,
      windKt: 30,
      gph: 22.0,
      performance: {
        climbRateFpm: 1200,
        climbTasKt: 115,
        climbGph: 28.0,
        cruiseTasKt: 180,
        cruiseGph: 22.0,
        descentRateFpm: 800,
        descentTasKt: 185,
        descentGph: 14.0,
        reserveMin: 45,
      },
    },
  },
];

// --- 2. Synthetic Mathematical Verification Cases ---
const syntheticMathRoutes = [
  {
    name: "SHORT_HOP_OVERLAP",
    description: "15 NM short hop where climbNm + descentNm > totalNm (exact TOC/TOD intersection)",
    plan: {
      points: [
        { id: "S1", name: "START", lat: 33.0, lon: -112.0, kind: "airport", elevFt: 1000 },
        { id: "S2", name: "END", lat: 33.25, lon: -112.0, kind: "airport", elevFt: 1500 },
      ],
      rules: "vfr",
      cruiseFt: 9500,
      tasKt: 115,
      windDirDeg: 360,
      windKt: 15,
      gph: 8.5,
      performance: { ...DEFAULT_ROUTE_PERFORMANCE, reserveMin: 30 },
    },
  },
  {
    name: "STEEP_CLIMB_DESCENT",
    description: "High-rate climb (2400 fpm) and steep descent (1800 fpm) with crosswind",
    plan: {
      points: [
        { id: "ST1", name: "VALLEY", lat: 39.0, lon: -105.0, kind: "airport", elevFt: 5000 },
        { id: "ST2", name: "HIGH", lat: 39.0, lon: -103.5, kind: "airport", elevFt: 4200 },
      ],
      rules: "ifr",
      cruiseFt: 15000,
      tasKt: 180,
      windDirDeg: 180,
      windKt: 35,
      gph: 22.0,
      performance: {
        climbRateFpm: 2400,
        climbTasKt: 120,
        climbGph: 32.0,
        cruiseTasKt: 180,
        cruiseGph: 22.0,
        descentRateFpm: 1800,
        descentTasKt: 170,
        descentGph: 12.0,
        reserveMin: 45,
      },
    },
  },
];

const routeResults = [];

for (const rc of realRoutes) {
  const planned = planRoute(rc.plan);
  assert.equal(planned.valid, true, `${rc.name}: expected valid planned route`);
  assert.equal(planned.noSolution, false, `${rc.name}: expected noSolution=false`);

  let profileSummary = null;
  let crossingCount = 0;
  if (rc.dataset === "usa") {
    const res = sampleRouteCrossings(rc.plan, usa, usaFarDem, { maxGrid: usaFarMax, stepNm: 1.0 });
    crossingCount = res.crossings.length;
    profileSummary = {
      hasTerrainWarning: res.profile.hasTerrainWarning,
      maxGroundFt: res.profile.maxGroundFt,
      minClearanceFt: res.profile.minClearanceFt,
      warningCount: res.profile.terrainWarnings.length,
    };
    if (rc.name === "KDEN_KASE") {
      assert.equal(
        res.profile.hasTerrainWarning,
        true,
        "KDEN -> KASE at 11,500 ft must trigger mountain terrain conflict warning",
      );
      assert.ok(res.profile.maxGroundFt > 11500, `Expected high Rockies terrain > 11,500 ft, got ${res.profile.maxGroundFt}`);
    }
  }

  routeResults.push({
    name: rc.name,
    description: rc.description,
    kind: "real",
    plan: rc.plan,
    navlog: planned.navlog,
    profileSummary,
    crossingCount,
  });
}

for (const sc of syntheticMathRoutes) {
  const nav = computeRouteNavlog(sc.plan);
  assert.equal(nav.noSolution, false, `${sc.name}: expected valid navlog`);
  if (sc.name === "SHORT_HOP_OVERLAP") {
    assert.equal(nav.cruiseReached, false);
    assert.ok(nav.toc && nav.tod && Math.abs(nav.toc.nm - nav.tod.nm) < 1e-9);
    assert.ok(nav.peakAltFt < sc.plan.cruiseFt);
    assert.equal(nav.legs[0].phaseBreakdown.cruise.nm, 0);
  }
  routeResults.push({
    name: sc.name,
    description: sc.description,
    kind: "synthetic",
    plan: sc.plan,
    navlog: nav,
    profileSummary: null,
    crossingCount: 0,
  });
}

// --- 3. Airspace polygon containment cross-check points (for ArcPy & GDAL) ---
const phxClassB = phx.areas.find((a) => a.kind === "B" && a.floorRef === "SFC");
assert.ok(phxClassB, "Expected Phoenix surface Class B area");
const containmentChecks = [
  {
    label: "KPHX_inside_ClassB_SFC",
    areaId: phxClassB.id,
    areaName: phxClassB.name,
    ring: phxClassB.rings[0],
    holes: phxClassB.holes?.[0] ?? [],
    lat: 33.43428,
    lon: -112.01158,
    expectedInside: true,
  },
  {
    label: "KFLG_outside_PHX_ClassB",
    areaId: phxClassB.id,
    areaName: phxClassB.name,
    ring: phxClassB.rings[0],
    holes: phxClassB.holes?.[0] ?? [],
    lat: 35.14032,
    lon: -111.66924,
    expectedInside: false,
  },
];

// Verify Phoenix KCHD -> KCGZ -> KTUS crossings for ArcPy cross-check
const phxRoute = parseTypedRoute("KCHD KCGZ KTUS", phx);
const phxCross = sampleRouteCrossings(
  {
    points: phxRoute.points,
    rules: "vfr",
    cruiseFt: 5500,
    tasKt: 115,
    windDirDeg: 270,
    windKt: 10,
    gph: 8.5,
    performance: DEFAULT_ROUTE_PERFORMANCE,
  },
  phx,
  phxDem,
  { maxGrid: phxMax },
);

// --- 4. Adversarial Verification Suite ---
const adversarial = {};

// 4a. Headwind >= TAS (both cruise and climb-only failure)
{
  const base = realRoutes[0].plan;
  const hwCruise = planRoute({ ...base, windDirDeg: 340, windKt: 140 });
  const hwClimb = planRoute({ ...base, windDirDeg: 340, windKt: 90 });
  assert.equal(hwCruise.valid, false);
  assert.equal(hwCruise.noSolution, true);
  assert.equal(hwCruise.toc, null);
  assert.equal(hwCruise.totalFuelGal, null);
  assert.equal(hwClimb.valid, false);
  assert.equal(hwClimb.noSolution, true);
  assert.equal(hwClimb.toc, null);
  adversarial.headwindExceedsTas = { pass: true, cruiseNoSol: hwCruise.noSolution, climbNoSol: hwClimb.noSolution };
}

// 4b. Zero-length leg
{
  const p = realRoutes[0].plan.points[0];
  const zero = computeRouteNavlog({
    ...realRoutes[0].plan,
    points: [p, { ...p }],
  });
  assert.equal(zero.noSolution, false);
  assert.equal(zero.totalDistNm, 0);
  assert.equal(zero.totalEteMin, 0);
  assert.equal(zero.tripFuelGal, 0);
  assert.ok(Number.isFinite(zero.totalFuelGal));
  adversarial.zeroLengthLeg = { pass: true, totalDistNm: zero.totalDistNm, totalFuelGal: zero.totalFuelGal };
}

// 4c. Unconstrained SID into rising terrain
{
  const sid = {
    airport: "KDEN",
    type: "SID",
    name: "UNCON1",
    paths: [{ seg: "common", pts: [[39.86, -104.67, 5434], [39.9, -105.75, 5434]], status: "resolved" }],
    fixes: [{ name: "PEAKX", lat: 39.9, lon: -105.75, ft: 5434, alt: null, role: null, seg: "common", speed: null }],
    course: null,
    glidepath: null,
    fafToMap: null,
  };
  const denDem = await decodeDem(fs.readFileSync(path.join(ROOT, "data/denver/dem.bin")));
  const denMax = await decodeDem(fs.readFileSync(path.join(ROOT, "data/denver/max.bin")));
  const basePlan = {
    points: [
      { id: "KDEN", name: "DENVER", lat: 39.86, lon: -104.67, kind: "airport", elevFt: 5434 },
      { id: "KASE", name: "ASPEN", lat: 39.22, lon: -106.87, kind: "airport", elevFt: 7838 },
    ],
    rules: "ifr",
    cruiseFt: 12000,
    tasKt: 115,
    windDirDeg: 270,
    windKt: 25,
    gph: 8.5,
    performance: { ...DEFAULT_ROUTE_PERFORMANCE, climbRateFpm: 300, climbTasKt: 90 },
  };
  const joined = joinRouteProcedures(basePlan, { sid }, { data: den, grid: denDem, maxGrid: denMax });
  assert.equal(sid.fixes[0].alt, null, "must not fabricate alt on SID fix");
  assert.equal(sid.fixes[0].ft, 5434, "must not fabricate ft on SID fix");
  assert.ok(joined.illustrativeClimb);
  assert.equal(joined.illustrativeClimb.label, ILLUSTRATIVE_CLIMB_LABEL);
  assert.equal(joined.illustrativeClimb.hasTerrainConflict, true);
  assert.deepEqual(joined.illustrativeClimb.unknownConstraintFixes, ["PEAKX"]);
  const prof = profileRoute(joined.plan, den, denDem, { maxGrid: denMax, illustrativeClimb: joined.illustrativeClimb });
  const geom = buildRouteProfileGeometry(prof, [], { width: 800, height: 240, padLeft: 56, padRight: 20, padTop: 16, padBottom: 28 });
  assert.ok(geom.illustrativeClimb && geom.illustrativeClimb.hasTerrainConflict);
  adversarial.unconstrainedSidTerrainConflict = {
    pass: true,
    conflictPoints: geom.illustrativeClimb.conflictPoints.length,
    unknownConstraintFixes: joined.illustrativeClimb.unknownConstraintFixes,
  };
}

// 4d. Private/heliport/military filter isolation
{
  const data = {
    airports: [
      { id: "2W6", name: "PUBLIC 3CHAR", lat: 38.31, lon: -76.55, elev: 142 },
      { id: "0AZ0", name: "PRIV STRIP", lat: 33.6, lon: -112.2, elev: 1300, use: "private", ppr: true },
      { id: "AZ41", name: "PRIV HELI", lat: 33.5, lon: -112.1, elev: 1150, facility: "heliport", use: "private" },
      { id: "KLUF", faaId: "LUF", name: "LUKE AFB", lat: 33.53, lon: -112.38, elev: 1085, use: "military" },
    ],
    waypoints: [],
  };
  assert.ok(resolvePoint("2W6", data));
  assert.equal(resolvePoint("0AZ0", data), null);
  assert.equal(resolvePoint("AZ41", data, null, { includeHeliports: true }), null);
  assert.ok(resolvePoint("AZ41", data, null, { includeHeliports: true, includePrivate: true })?.accessWarning);
  assert.equal(resolvePoint("LUF", data), null);
  assert.ok(resolvePoint("LUF", data, null, { includeMilitary: true })?.accessWarning);
  adversarial.facilityFilterIsolation = { pass: true };
}

// 4e. Unclosed CSV in both NASR and PFR parsers
{
  const nasrBad = 'ARPT_ID,ARPT_NAME,SITE_TYPE_CODE,FACILITY_USE_CODE,LAT_DECIMAL,LONG_DECIMAL,ELEV\n2W6,"OK FIELD",A,PU,38.31,-76.55,142\nBAD1,"UNCLOSED,A,PU,33.5,-112.1,1000';
  const nasrOut = parseNasrAptBaseCsv(nasrBad);
  assert.equal(nasrOut.length, 1);
  const pfrBad = 'Orig,Route String,Dest,Type\nKCHD,"KCHD KCGZ",KCGZ,L\nKPHX,"UNCLOSED,KTUS,L';
  const pfrOut = parsePreferredRoutes(pfrBad, phx);
  assert.equal(pfrOut.totalRows, 1);
  adversarial.unclosedCsv = { pass: true, nasrKept: nasrOut.length, pfrKept: pfrOut.totalRows };
}

// 4f. Corrupted storage & QuotaExceededError & prototype pollution
{
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  mem.set("skycake.routes.v1", "{corrupt");
  mem.set("skycake.routeDraft.v1", "not-json");
  assert.deepEqual(listSavedRoutes(storage), []);
  assert.equal(loadDraftRoute(storage), null);

  const quotaStorage = {
    getItem: () => null,
    setItem: () => {
      const e = new Error("quota");
      e.name = "QuotaExceededError";
      throw e;
    },
    removeItem: () => {},
  };
  const qRes = saveRoute({ name: "Q", plan: realRoutes[0].plan }, quotaStorage);
  assert.equal(qRes.ok, false);
  assert.equal(qRes.error, "quota_exceeded");

  // Prototype pollution in v2 URL param
  const protoB64 = Buffer.from(
    JSON.stringify({
      v: 2,
      r: "v",
      a: 5500,
      t: 115,
      wd: 0,
      ws: 0,
      g: 8.5,
      p: [["a", 33, -112, "X", "X", 1000, 0, "__proto__:pu:0"]],
    }),
  ).toString("base64url");
  assert.equal(decodeRouteParam(protoB64), null);
  assert.equal(decodeRouteParam(encodeRouteParam(realRoutes[0].plan))?.points.length, 3);
  adversarial.corruptedStorageAndProtoPollution = { pass: true };
}

const report = {
  generatedAt: new Date().toISOString(),
  routes: routeResults,
  containmentChecks,
  phxCrossings: phxCross.crossings.map((c) => ({ id: c.id, kind: c.kind, name: c.name, entryNm: c.entryNm, exitNm: c.exitNm })),
  adversarial,
};

if (outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
}

console.log(
  JSON.stringify(
    {
      routesVerified: routeResults.length,
      routeSummaries: routeResults.map((r) => ({
        name: r.name,
        totalDistNm: Number(r.navlog.totalDistNm.toFixed(4)),
        totalEteMin: Number(r.navlog.totalEteMin.toFixed(3)),
        tripFuelGal: Number(r.navlog.tripFuelGal.toFixed(3)),
        reserveFuelGal: Number(r.navlog.reserveFuelGal.toFixed(3)),
        totalFuelGal: Number(r.navlog.totalFuelGal.toFixed(3)),
        cruiseReached: r.navlog.cruiseReached,
        peakAltFt: Number(r.navlog.peakAltFt.toFixed(2)),
        tocNm: r.navlog.toc ? Number(r.navlog.toc.nm.toFixed(4)) : null,
        todNm: r.navlog.tod ? Number(r.navlog.tod.nm.toFixed(4)) : null,
        terrainWarning: r.profileSummary?.hasTerrainWarning ?? null,
      })),
      adversarial,
    },
    null,
    2,
  ),
);
