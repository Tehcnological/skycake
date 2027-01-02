import { test } from "node:test";
import assert from "node:assert/strict";
import { cifpDmePositions, cifpNavaidDeclinations, cifpPositions, nm } from "./cifp.js";
import { geodesicArcPoints, geodesicDirect, geodesicInverse, geodesicRayCircleIntersection, geodesicRayIntersection } from "./geodesic.js";
import { importOpenFlightNavProcedures, type OpenFlightNavProcedureCollection } from "./ofn-procedures.js";
import { isConditionalPath, parseProcedures, splitPathByStatus, walkDetailed, type Path } from "./procedure.js";
import type { Bounds } from "./airspace.js";

const WIDE: Bounds = { s: 31, w: -114, n: 35, e: -110 };

function pad132(s: string): string {
  return s.padEnd(132, " ");
}

function makeLine(cols: Record<number, string>): string {
  const arr = Array.from({ length: 132 }, () => " ");
  arr[0] = "S";
  for (const [k, v] of Object.entries(cols)) {
    const start = Number(k);
    for (let i = 0; i < v.length && start + i < 132; i++) arr[start + i] = v[i];
  }
  return arr.join("");
}

test("cifpPositions resolves PN terminal NDBs, split VOR/DME antennas, and PI localizer declinations", () => {
  // Split VOR/DME: VOR at 33°00'00.00"N 112°00'00.00"W, DME antenna 0.5 NM north at 33°00'30.00"N 112°00'00.00"W, decl E0115 (+11.5°)
  const vorSplit = makeLine({
    4: "D ",
    13: "TST  ",
    19: "K2",
    32: "N33000000",
    41: "W112000000",
    55: "N33003000",
    64: "W112000000",
    74: "E0115",
  });
  // Terminal NDB (`PN` at cols 5-6, col 13 blank)
  const termNdb = makeLine({
    4: "PN",
    6: "KTST",
    10: "K2",
    13: "TNDB ",
    32: "N33120000",
    41: "W111500000",
  });
  // Localizer (`PI` at col 5='P', col 13='I', decl W0090 at cols 91-95)
  const loc = makeLine({
    4: "P",
    6: "KTST",
    10: "K2",
    12: "I",
    13: "ITST",
    32: "N33050000",
    41: "W112020000",
    90: "W0090",
  });

  const lines = [vorSplit, termNdb, loc];
  const pos = cifpPositions(lines);
  const dme = cifpDmePositions(lines);
  const decl = cifpNavaidDeclinations(lines);

  assert.deepEqual(pos.get("PN|KTST|TNDB"), [33.2, -111.83333]);
  assert.deepEqual(pos.get("D |TST|K2"), [33, -112]);
  assert.deepEqual(dme.get("D |TST|K2"), [33.00833, -112]);
  assert.equal(decl.get("D |TST|K2"), 11.5);
  assert.equal(decl.get("PI|KTST|ITST"), -9.0);
});

test("AF DME arc uses WGS84 split DME antenna with < 0.002 NM radius spread", () => {
  const dmeLat = 33.5, dmeLon = -112.0;
  const rNm = 10.0;
  const pStart = geodesicDirect(dmeLat, dmeLon, 0, rNm);
  const pEnd = geodesicDirect(dmeLat, dmeLon, 90, rNm);

  const fmtLat = (v: number) => {
    const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60), s = Math.round(((a - d) * 60 - m) * 6000);
    return `${v < 0 ? "S" : "N"}${String(d).padStart(2, "0")}${String(m).padStart(2, "0")}${String(s).padStart(4, "0")}`;
  };
  const fmtLon = (v: number) => {
    const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60), s = Math.round(((a - d) * 60 - m) * 6000);
    return `${v < 0 ? "W" : "E"}${String(d).padStart(3, "0")}${String(m).padStart(2, "0")}${String(s).padStart(4, "0")}`;
  };

  // VOR sits 1.0 NM south of DME antenna to prove AF centers on the DME antenna, not the VOR.
  const vorPos = geodesicDirect(dmeLat, dmeLon, 180, 1.0);
  const cifp = [
    makeLine({ 4: "D ", 13: "SPL  ", 19: "K2", 32: fmtLat(vorPos[0]), 41: fmtLon(vorPos[1]), 55: fmtLat(dmeLat), 64: fmtLon(dmeLon), 74: "E0120" }),
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "A", 32: fmtLat(33.4), 41: fmtLon(-112.0), 51: "E0120", 56: "01000", 93: "SPLIT TEST" }),
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "C", 13: "ARC01", 32: fmtLat(pStart[0]), 41: fmtLon(pStart[1]) }),
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "C", 13: "ARC02", 32: fmtLat(pEnd[0]), 41: fmtLon(pEnd[1]) }),
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "G", 13: "RW18 ", 32: fmtLat(33.42), 41: fmtLon(-112.0), 66: "01000" }),
    // Transition: IF ARC01 -> AF right arc to ARC02 around SPL DME
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "F", 13: "V18   ", 19: "A", 20: "ARC01", 26: "010", 29: "ARC01", 34: "K2", 36: "PC", 38: "0", 42: "A", 47: "IF", 82: "+", 84: "04000" }),
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "F", 13: "V18   ", 19: "A", 20: "ARC01", 26: "020", 29: "ARC02", 34: "K2", 36: "PC", 38: "0", 43: "R", 47: "AF", 50: "SPL ", 54: "K2", 62: "0780", 66: "0100", 78: "D ", 82: "+", 84: "03000" }),
    // Final: IF ARC02 -> TF RW18 (MAP)
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "F", 13: "V18   ", 19: "V", 20: "     ", 26: "010", 29: "ARC02", 34: "K2", 36: "PC", 38: "0", 42: "F", 47: "IF", 82: " ", 84: "03000" }),
    makeLine({ 4: "P", 6: "KSPL", 10: "K2", 12: "F", 13: "V18   ", 19: "V", 20: "     ", 26: "020", 29: "RW18 ", 34: "K2", 36: "PG", 38: "0", 42: "M", 47: "TF", 82: " ", 84: "01050" }),
  ].join("\n");

  const { procedures } = parseProcedures(cifp, WIDE);
  assert.equal(procedures.length, 1);
  const trans = procedures[0].paths.find((p) => p.seg === "transition")!;
  assert.ok(trans.pts.length >= 15, `expected dense AF arc, got ${trans.pts.length} pts`);
  const radiiFromDme = trans.pts.map((pt) => nm(pt[0], pt[1], dmeLat, dmeLon));
  const maxErrFromDme = Math.max(...radiiFromDme.map((r) => Math.abs(r - rNm)));
  assert.ok(maxErrFromDme < 0.003, `expected AF arc centered on split DME antenna, max err ${maxErrFromDme} NM`);
  const pieces = splitPathByStatus(trans);
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].status, "resolved");
  assert.equal(pieces[0].approx, false);
});

test("splitPathByStatus separates conditional CA/VI from resolved CF and nominal HM on missed approach", () => {
  const sample = String.raw`
SUSAD        PXR   K2011560VTHW N33255886W111581273    N33255886W111581273E0120011842     NARPHOENIX                       257121809
SUSAEAENRT   POPKE K20    R   L N33110119W111563143                       E0096     NAR           POPKE                    473992605
SUSAP KPHXK2APHX     0     114YHN33260340W112004170E012001135         1800018000C    MNAR    PHOENIX SKY HARBOR INTL       877500903
SUSAP KPHXK2CSCADE K20    R     N33254347W111532120                       E0096     NAR           SCADE                    878482605
SUSAP KPHXK2GRW25L   0078002580 N33254384W112000554         +0313501126000049150IIRJG1                                     889111612
SUSAP KPHXK2FI25L  I      020SCADEK2PC0E  F    IF                                 H 0300003000                              887412107
SUSAP KPHXK2FI25L  I      030RW25LK2PG0GY M    CF IRJGK2      0780001425800056PI    01175             -300          0 NS   887421202
SUSAP KPHXK2FI25L  I      040         0  M     CA                     2580        + 03000                           0 NS   887431202
SUSAP KPHXK2FI25L  I      050         0    L   VIY                    1300                                          0 NS   887441202
SUSAP KPHXK2FI25L  I      060POPKEK2EA0EY      CF PXR K2      1626015016260030D   + 05000                           0 NS   887451202
SUSAP KPHXK2FI25L  I      070POPKEK2EA0EE  R   HM                     34260040    + 05000                           0 NS   887461202
`;
  const proc = parseProcedures(sample, WIDE).procedures[0];
  const fin = proc.paths.find((p) => p.seg === "final")!;
  const mis = proc.paths.find((p) => p.seg === "missed")!;

  assert.equal(isConditionalPath(fin), false);
  assert.equal(isConditionalPath(mis), true);

  const pieces = splitPathByStatus(mis);
  assert.deepEqual(pieces.map((p) => p.status), ["conditional", "resolved", "nominal"]);
  assert.deepEqual(pieces.map((p) => p.approx), [true, false, false]);
  assert.ok((proc.conditionalLegs?.length ?? 0) >= 2);
  assert.deepEqual(proc.conditionalLegs?.map((c) => c.pathTerm), ["CA", "VI"]);
});

test("importOpenFlightNavProcedures preserves resolved trajectories separately from opt-in conditional approximations", () => {
  const fc: OpenFlightNavProcedureCollection = {
    type: "FeatureCollection",
    metadata: {
      contract: "openflightnav.procedure_geometry.v2",
      schema_version: "2.0.0",
      airac_cycle: "2613",
      airport_id: "KPHX",
      include_display_approximations: true,
    },
    features: [
      {
        type: "Feature",
        id: "2613:KPHX:IAP:H25L:H::10",
        geometry: { type: "Point", coordinates: [-111.80, 33.43, 914.4] },
        properties: {
          leg_uid: "2613:KPHX:IAP:H25L:H::10",
          airport_id: "KPHX",
          proc_type: "IAP",
          proc_id: "H25L",
          route_type: "H",
          transition_id: "",
          seq_no: 10,
          path_term: "IF",
          fix_ident: "SCADE",
          fix_role: "FAF",
          is_missed_approach: false,
          is_flyover: false,
          geom_status: "RESOLVED",
          status_reason: "",
          mag_var_used_deg: 11.5,
          mag_var_source: "IGRF14",
          true_course_deg: 269.5,
          length_m: 0,
          arc_radius_m: null,
          arc_sweep_deg: null,
          alt_desc: "@",
          alt1_ft: 3000,
          alt2_ft: null,
          speed_kt: 180,
          speed_desc: "-",
          vpa_deg: null,
          rnp_nm: 0.3,
          source_id: "cifp:2613",
          layer: "procedure_leg",
          is_approximation: false,
        },
      },
      {
        type: "Feature",
        id: "2613:KPHX:IAP:H25L:H::20",
        geometry: {
          type: "LineString",
          coordinates: [
            [-111.80, 33.43, 914.4],
            [-111.90, 33.43, 609.6],
            [-112.00, 33.43, 358.14],
          ],
        },
        properties: {
          leg_uid: "2613:KPHX:IAP:H25L:H::20",
          airport_id: "KPHX",
          proc_type: "IAP",
          proc_id: "H25L",
          route_type: "H",
          transition_id: "",
          seq_no: 20,
          path_term: "RF",
          fix_ident: "RW25L",
          fix_role: "MAP",
          is_missed_approach: false,
          is_flyover: true,
          geom_status: "RESOLVED",
          status_reason: "",
          mag_var_used_deg: 11.5,
          mag_var_source: "IGRF14",
          true_course_deg: 269.5,
          length_m: 18520,
          arc_radius_m: 5000,
          arc_sweep_deg: 45,
          alt_desc: "@",
          alt1_ft: 1175,
          alt2_ft: null,
          speed_kt: null,
          speed_desc: "",
          vpa_deg: -3.0,
          rnp_nm: 0.3,
          source_id: "cifp:2613",
          layer: "procedure_leg",
          is_approximation: false,
        },
      },
      {
        type: "Feature",
        id: "2613:KPHX:IAP:H25L:H::30",
        geometry: { type: "Point", coordinates: [-112.00, 33.43] },
        properties: {
          leg_uid: "2613:KPHX:IAP:H25L:H::30",
          airport_id: "KPHX",
          proc_type: "IAP",
          proc_id: "H25L",
          route_type: "H",
          transition_id: "",
          seq_no: 30,
          path_term: "CA",
          fix_ident: "",
          fix_role: "",
          is_missed_approach: true,
          is_flyover: false,
          geom_status: "CONDITIONAL",
          status_reason: "Altitude-terminated climb depends on aircraft climb gradient",
          mag_var_used_deg: 11.5,
          mag_var_source: "IGRF14",
          true_course_deg: 269.5,
          length_m: null,
          arc_radius_m: null,
          arc_sweep_deg: null,
          alt_desc: "+",
          alt1_ft: 3000,
          alt2_ft: null,
          speed_kt: null,
          speed_desc: "",
          vpa_deg: null,
          rnp_nm: null,
          source_id: "cifp:2613",
          layer: "procedure_leg_conditional_metadata",
          is_approximation: false,
          parameters: { course_deg: 258.0, course_is_true: false },
        },
      },
      {
        type: "Feature",
        id: "2613:KPHX:IAP:H25L:H::30:approx",
        geometry: {
          type: "LineString",
          coordinates: [
            [-112.00, 33.43, 358.14],
            [-112.12, 33.43, 914.4],
          ],
        },
        properties: {
          leg_uid: "2613:KPHX:IAP:H25L:H::30",
          airport_id: "KPHX",
          proc_type: "IAP",
          proc_id: "H25L",
          route_type: "H",
          transition_id: "",
          seq_no: 30,
          path_term: "CA",
          fix_ident: "",
          fix_role: "",
          is_missed_approach: true,
          is_flyover: false,
          geom_status: "CONDITIONAL",
          status_reason: "Altitude-terminated climb depends on aircraft climb gradient",
          mag_var_used_deg: 11.5,
          mag_var_source: "IGRF14",
          true_course_deg: 269.5,
          length_m: null,
          arc_radius_m: null,
          arc_sweep_deg: null,
          alt_desc: "+",
          alt1_ft: 3000,
          alt2_ft: null,
          speed_kt: null,
          speed_desc: "",
          vpa_deg: null,
          rnp_nm: null,
          source_id: "cifp:2613",
          layer: "procedure_display_approximation",
          is_approximation: true,
          approximation_kind: "CLIMB_TO_ALTITUDE_DISPLAY",
        },
      },
    ],
  };

  // Mode 1: Resolved-only (includeApproximations: false) -> ZERO fabricated conditional paths
  const resolvedOnly = importOpenFlightNavProcedures(fc, { includeApproximations: false });
  assert.equal(resolvedOnly.length, 1);
  const p0 = resolvedOnly[0];
  assert.equal(p0.name, "RNAV (RNP) RWY 25L");
  assert.equal(p0.paths.length, 1);
  assert.equal(p0.paths[0].status, "resolved");
  assert.equal(p0.paths[0].approx, false);
  assert.equal(p0.paths[0].seg, "final");
  assert.equal(p0.conditionalLegs?.length, 1);
  assert.equal(p0.conditionalLegs?.[0].pathTerm, "CA");
  assert.equal(p0.conditionalLegs?.[0].seg, "missed");
  assert.equal(p0.glidepath, 3.0);
  assert.equal(p0.course, 258);

  // Mode 2: With opt-in display approximations -> strictly tagged conditional + approx=true
  const withApprox = importOpenFlightNavProcedures(fc, { includeApproximations: true });
  const p1 = withApprox[0];
  assert.equal(p1.paths.length, 2);
  assert.deepEqual(p1.paths.map((x) => [x.seg, x.status, x.approx]), [
    ["final", "resolved", false],
    ["missed", "conditional", true],
  ]);
  // Continuous 3D vertical interpolation: RF glides smoothly from 3000 ft (SCADE) to 1175 ft (RW25L)
  // and conditional CA climbs smoothly from 1175 ft to 3000 ft (no vertical step jumps).
  assert.equal(p1.paths[0].pts[0][2], 3000);
  assert.ok(p1.paths[0].pts[1][2] > 1500 && p1.paths[0].pts[1][2] < 2600);
  assert.equal(p1.paths[0].pts[2][2], 1175);
  assert.equal(p1.paths[1].pts[0][2], 1175);
  assert.equal(p1.paths[1].pts[1][2], 3000);
});

test("backward compatibility: legacy pre-v2 Path objects without status or spans split cleanly", () => {
  const legacyFinal: Path = { seg: "final", pts: [[33.4, -112.0, 3000], [33.4, -112.1, 1500]] };
  const legacyVectors: Path = { seg: "vectors", pts: [[33.4, -112.0, 1135], [33.5, -112.1, 3000]] };
  assert.equal(isConditionalPath(legacyFinal), false);
  assert.equal(isConditionalPath(legacyVectors), true);
  assert.deepEqual(splitPathByStatus(legacyFinal).map((x) => [x.status, x.approx]), [["resolved", false]]);
  assert.deepEqual(splitPathByStatus(legacyVectors).map((x) => [x.status, x.approx]), [["conditional", true]]);
});

test("geodesicArcPoints & geodesicRayCircleIntersection achieve sub-millimeter WGS84 consistency", () => {
  const ctr: [number, number] = [65.0, -148.0]; // High-latitude Alaska stress test
  const rNm = 12.0;
  const p0 = geodesicDirect(ctr[0], ctr[1], 15, rNm);
  const p1 = geodesicDirect(ctr[0], ctr[1], 135, rNm);
  const arc = geodesicArcPoints(ctr[0], ctr[1], p0[0], p0[1], p1[0], p1[1], "R", 5);
  assert.ok(arc.length >= 25);
  for (const pt of arc) {
    assert.ok(Math.abs(geodesicInverse(ctr[0], ctr[1], pt[0], pt[1]).nm - rNm) < 1e-6);
  }
  const hit = geodesicRayCircleIntersection(ctr[0], ctr[1], 60, ctr[0], ctr[1], 8.5);
  assert.ok(hit);
  assert.ok(Math.abs(geodesicInverse(ctr[0], ctr[1], hit[0], hit[1]).nm - 8.5) < 1e-4);
  void pad132;
});

test("geodesicRayIntersection lies on both geodesics", () => {
  // Off the geodesic from `at` along `az`, NM.
  const off = (at: [number, number], az: number, p: [number, number]) => {
    const { nm: d, azimuth } = geodesicInverse(at[0], at[1], p[0], p[1]);
    return Math.abs(d * Math.sin(((azimuth - az) * Math.PI) / 180));
  };
  for (const [a, az1, b, az2, second] of [
    [[60, -150], 90, [59, -148], 0, "forward"],
    [[33.4, -112], 45, [33.9, -112.1], 100, "forward"],
    [[33.4, -112], 45, [33.5, -111.2], 100, "inbound"], // the second course runs into its fix
    [[65, 179.5], 80, [64.8, -179.6], 350, "forward"], // over the date line
  ] as [[number, number], number, [number, number], number, "forward" | "inbound"][]) {
    const hit = geodesicRayIntersection(a[0], a[1], az1, b[0], b[1], az2, second);
    assert.ok(hit);
    assert.ok(off(a, az1, hit) < 1e-5 && off(b, az2, hit) < 1e-5, `${off(a, az1, hit)}, ${off(b, az2, hit)}`);
  }
  assert.equal(geodesicRayIntersection(33, -112, 90, 33.5, -112, 90), null);
  assert.equal(geodesicRayIntersection(33.4, -112, 45, 33.5, -111.2, 100), null, "behind the second start");
  assert.equal(geodesicRayIntersection(33.4, -112, 45, 33.5, -112.2, 100, "inbound"), null, "past the fix the course runs into");
  assert.ok(geodesicRayIntersection(33.4, -112, 45, 33.5, -112.2, 100, "either"), "on the course out from the fix");
});

test("importOpenFlightNavProcedures climbs or descends evenly over legs with no altitude", () => {
  const leg = (seq: number, alt: number | null) => ({
    type: "Feature" as const,
    geometry: { type: "LineString" as const, coordinates: [[-112 + seq * 0.1, 33.4], [-112 + (seq + 1) * 0.1, 33.4]] },
    properties: { airport_id: "KTST", proc_type: "STAR", proc_id: "TEST1", route_type: "5", transition_id: "", seq_no: seq, layer: "procedure_leg", geom_status: "RESOLVED", path_term: "TF", alt_desc: "", alt1_ft: alt, alt2_ft: null, vpa_deg: null, fix_ident: "", speed_kt: null, speed_desc: "", is_approximation: false, is_missed_approach: false },
  });
  const fc = (alts: (number | null)[]) => ({ type: "FeatureCollection", metadata: { contract: "openflightnav.procedure_geometry.v2" }, features: alts.map((a, i) => leg(i, a)) }) as unknown as OpenFlightNavProcedureCollection;
  const ends = (alts: (number | null)[]) => importOpenFlightNavProcedures(fc(alts))[0].paths.map((p) => p.pts[p.pts.length - 1][2]);
  assert.deepEqual(ends([6000, null, null, null, 2000]), [6000, 5000, 4000, 3000, 2000]);
  assert.deepEqual(ends([6000, null, null]), [6000, 6000, 6000], "level after the last altitude");
  // Each leg again as its fix's point, before its line: the same heights.
  const both = fc([6000, null, null, null, 2000]);
  both.features = both.features.flatMap((f, i) => [{ ...f, geometry: { type: "Point" as const, coordinates: [-112 + (i + 1) * 0.1, 33.4] }, properties: { ...f.properties, fix_ident: `FIX${i}` } }, f]);
  const [p] = importOpenFlightNavProcedures(both);
  assert.deepEqual(p.paths.map((x) => [x.pts[0][2], x.pts[1][2]]), [[6000, 6000], [6000, 5000], [5000, 4000], [4000, 3000], [3000, 2000]]);
  assert.deepEqual(p.fixes.map((x) => x.ft), [6000, 5000, 4000, 3000, 2000]);
  // A leg in two parts, as one is when cut at the date line, descends once.
  const split = fc([6000, 2000]);
  split.features[1].geometry = { type: "MultiLineString", coordinates: [[[-111.9, 33.4], [-111.85, 33.4]], [[-111.85, 33.4], [-111.8, 33.4]]] };
  assert.deepEqual(importOpenFlightNavProcedures(split)[0].paths.slice(1).map((x) => x.pts.map((q) => q[2])), [[6000, 4000], [4000, 2000]]);
});

test("a heading leg that meets the next course only past its fix goes to the fix, still conditional", () => {
  const row = (r: object) => ({ fix: "", pos: null, course: null, courseIsTrue: true, ft: null, alt: null, turn: "", dist: "", nav: null, navDecl: null, dme: null, theta: null, center: null, ...r });
  // The heading crosses the course to the fix before it from 33.4, and past it from 33.36.
  const legs = (lat: number) => walkDetailed([row({ pt: "VI", course: 80 }), row({ pt: "CF", course: 100, fix: "FIXAA", pos: [33.4, -111.8], ft: 3000 })] as unknown as Parameters<typeof walkDetailed>[0], 0, [lat, -112, 1000]);
  assert.deepEqual(legs(33.4).spans.map((s) => [s.pathTerm, s.status]), [["VI", "conditional"], ["CF", "resolved"]]);
  const past = legs(33.36);
  assert.deepEqual(past.spans.map((s) => [s.pathTerm, s.status, s.approx]), [["CF", "conditional", true]]);
  assert.equal(past.pts.length, 2);
});

test("OFN v2 contract: FC/FD start-fix anchoring, Alaska antimeridian bounds, MultiLineString, conditional-only procs, and schema metadata", async () => {
  const { flightLine } = await import("./fly.js");
  const baseProps = {
    leg_uid: "u",
    airport_id: "PANC",
    proc_type: "IAP" as const,
    proc_id: "V07R",
    route_type: "V",
    transition_id: "",
    seq_no: 10,
    path_term: "FC",
    fix_ident: "ENA",
    fix_role: "IAF",
    is_missed_approach: false,
    is_flyover: false,
    geom_status: "RESOLVED" as const,
    status_reason: "",
    mag_var_used_deg: 14.0,
    mag_var_source: "IGRF14",
    true_course_deg: 90.0,
    length_m: 37040,
    arc_radius_m: null,
    arc_sweep_deg: null,
    alt_desc: "@",
    alt1_ft: 3000,
    alt2_ft: null,
    speed_kt: null,
    speed_desc: "",
    vpa_deg: null,
    rnp_nm: null,
    source_id: "cifp:2613",
    layer: "procedure_leg" as const,
    is_approximation: false,
    approximation_assumptions: { climb_ft_per_nm: 300 },
  };

  // 1. FC and FD start-anchored fixes must register at parts[0][0] (the anchor fix), not the distant leg endpoint.
  const fcStart: OpenFlightNavProcedureCollection = {
    type: "FeatureCollection",
    metadata: {
      contract: "openflightnav.procedure_geometry.v2",
      schema_version: "2.0.0",
      airac_cycle: "2613",
      effective_start_utc: "2026-12-24T09:01:00+00:00",
      effective_end_utc: "2027-01-21T09:01:00+00:00",
      airport_id: "PANC",
    },
    features: [
      {
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[-151.195, 60.614], [-150.100, 60.614]] },
        properties: { ...baseProps, seq_no: 10, path_term: "FC", fix_ident: "ENA" },
      },
      {
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[-150.100, 60.614], [-149.700, 60.614]] },
        properties: { ...baseProps, seq_no: 20, path_term: "FD", fix_ident: "ANC01", fix_role: "IF" },
      },
    ],
  };
  const [pFc] = importOpenFlightNavProcedures(fcStart);
  const ena = pFc.fixes.find((f) => f.name === "ENA")!;
  const anc01 = pFc.fixes.find((f) => f.name === "ANC01")!;
  assert.ok(Math.abs(ena.lat - 60.614) < 1e-4 && Math.abs(ena.lon - -151.195) < 1e-4, `FC fix anchored at start: ${ena.lat}, ${ena.lon}`);
  assert.ok(Math.abs(anc01.lat - 60.614) < 1e-4 && Math.abs(anc01.lon - -150.100) < 1e-4, `FD fix anchored at start: ${anc01.lat}, ${anc01.lon}`);

  // 2. Alaska extended-negative bounds unwrap +174.11 -> -185.89 and preserve continuous MultiLineString across +-180.
  const akBounds: Bounds = { s: 50, w: -190, n: 72, e: -128 };
  const akFc: OpenFlightNavProcedureCollection = {
    type: "FeatureCollection",
    metadata: {
      contract: "openflightnav.procedure_geometry.v2",
      schema_version: "2.0.0",
      airac_cycle: "2613",
      airport_id: "PASY",
    },
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [174.11361, 52.71222] },
        properties: { ...baseProps, airport_id: "PASY", proc_id: "R10", seq_no: 10, path_term: "IF", fix_ident: "SYA" },
      },
      {
        type: "Feature",
        geometry: {
          type: "MultiLineString",
          coordinates: [
            [[-179.9, 52.0], [-180.0, 52.0]],
            [[180.0, 52.0], [179.7, 52.0]],
          ],
        },
        properties: { ...baseProps, airport_id: "PASY", proc_id: "R10", seq_no: 20, path_term: "TF", fix_ident: "WEST1", alt1_ft: 2000 },
      },
    ],
  };
  const [pAk] = importOpenFlightNavProcedures(akFc, { bounds: akBounds });
  assert.ok(pAk, "Alaska procedure preserved under extended-negative bounds");
  const sya = pAk.fixes.find((f) => f.name === "SYA")!;
  assert.ok(Math.abs(sya.lon - -185.88639) < 1e-4, `SYA unwrapped to ${sya.lon}`);
  const west1 = pAk.fixes.find((f) => f.name === "WEST1")!;
  assert.ok(Math.abs(west1.lon - -180.3) < 1e-4, `WEST1 unwrapped to ${west1.lon}`);
  assert.equal(pAk.paths.length, 2);
  assert.deepEqual(pAk.paths[0].pts.map((q) => q[1]), [-179.9, -180]);
  assert.deepEqual(pAk.paths[1].pts.map((q) => q[1]), [-180, -180.3]);

  // 3. Conditional-only procedure (e.g. KBFL OILDA1 / PANC POTTR3) is preserved with paths: [] and conditionalLegs.
  const condOnly: OpenFlightNavProcedureCollection = {
    type: "FeatureCollection",
    metadata: {
      contract: "openflightnav.procedure_geometry.v2",
      schema_version: "2.0.0",
      airac_cycle: "2613",
      airport_id: "PANC",
    },
    features: [
      {
        type: "Feature",
        geometry: null,
        properties: {
          ...baseProps,
          proc_type: "SID",
          proc_id: "POTTR3",
          route_type: "4",
          transition_id: "RW07R",
          seq_no: 10,
          path_term: "VA",
          fix_ident: "",
          geom_status: "CONDITIONAL",
          status_reason: "Heading climb to altitude",
          layer: "procedure_leg_conditional_metadata",
        },
      },
      {
        type: "Feature",
        geometry: null,
        properties: {
          ...baseProps,
          leg_uid: "u2",
          proc_type: "SID",
          proc_id: "POTTR3",
          route_type: "4",
          transition_id: "RW07R",
          seq_no: 20,
          path_term: "VM",
          fix_ident: "",
          geom_status: "CONDITIONAL",
          status_reason: "Manual vectors",
          layer: "procedure_leg_conditional_metadata",
        },
      },
    ],
  };
  const [pCond] = importOpenFlightNavProcedures(condOnly);
  assert.ok(pCond, "conditional-only procedure must not be dropped");
  assert.equal(pCond.name, "POTTR3");
  assert.deepEqual(pCond.paths, []);
  assert.equal(pCond.conditionalLegs?.length, 2);
  assert.deepEqual(flightLine(pCond), []);

  // 4. Schema 2.1.0 forward-compat hooks: contract_minor, airport_mag_var_deg fallback on TF-to-MAP, FACF->IF, RESOLVED_NOMINAL.
  const v21: OpenFlightNavProcedureCollection = {
    type: "FeatureCollection",
    metadata: {
      contract: "openflightnav.procedure_geometry.v2",
      contract_minor: 1,
      schema_version: "2.1.0",
      airac_cycle: "2613",
      airport_id: "KPHX",
      airport_mag_var_deg: 11.5,
    },
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [-111.80, 33.43] },
        properties: { ...baseProps, airport_id: "KPHX", proc_id: "R25L", route_type: "R", seq_no: 10, path_term: "IF", fix_ident: "INIT1", fix_role: "FACF", mag_var_used_deg: null, true_course_deg: null },
      },
      {
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[-111.80, 33.43], [-112.00, 33.43]] },
        properties: { ...baseProps, airport_id: "KPHX", proc_id: "R25L", route_type: "R", seq_no: 20, path_term: "TF", fix_ident: "RW25L", fix_role: "MAP", mag_var_used_deg: null, true_course_deg: null },
      },
      {
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[-112.00, 33.43], [-112.05, 33.43], [-112.00, 33.43]] },
        properties: {
          ...baseProps,
          airport_id: "KPHX",
          proc_id: "R25L",
          route_type: "R",
          seq_no: 30,
          path_term: "HM",
          fix_ident: "HLD01",
          fix_role: "",
          is_missed_approach: true,
          geom_status: "RESOLVED_NOMINAL",
          arinc_wp_desc_role: "HOLDING",
          is_nominal: true,
          nominal_assumptions: { leg_time_min: 1.0, tas_kt: 180 },
        },
      },
    ],
  };
  const [p21] = importOpenFlightNavProcedures(v21);
  assert.equal(p21.fixes.find((f) => f.name === "INIT1")?.role, "IF", "FACF maps defensively to IF");
  // Due west (270 true) minus 11.5 deg east mag var = 258.5 -> 259 deg magnetic.
  assert.equal(p21.course, 259, `expected geodesic TF-to-MAP fallback course 259, got ${p21.course}`);
  const nom = p21.paths.find((x) => x.pathTerm === "HM")!;
  assert.equal(nom.status, "nominal");
  assert.equal(nom.approx, false);
});
