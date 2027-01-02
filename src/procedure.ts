// Instrument procedures for the 3D view: approaches, departures (SIDs) and arrivals (STARs) for
// every airport on the chart, built from the CIFP's real legs on the WGS84 ellipsoid. Built by
// scripts/build-area.ts; the browser only reads the result (or imports OpenFlightNav Schema v2 GeoJSON).
import type { Bounds } from "./airspace.js";
import {
  approachName,
  cifpDmePositions,
  cifpFixKey,
  cifpNavaidDeclinations,
  cifpPositions,
  cifpRole,
  cifpWaypointTypes,
  nm,
} from "./cifp.js";
import {
  FT_PER_NM,
  geodesicArcPoints,
  geodesicDirect,
  geodesicInverse,
  geodesicRayCircleIntersection,
  geodesicRayIntersection,
} from "./geodesic.js";

export type Point = [lat: number, lon: number, ft: number];
export type ProcType = "IAP" | "SID" | "STAR";
/** Approaches: transition, final, missed. Departures and arrivals: transition, the common route, and vectors to or from the field. */
/** Vectors: radar vectors joining the field to a departure that starts away from it, or an arrival that ends away from it. */
export type Segment = "transition" | "final" | "missed" | "common" | "vectors";
/**
 * Epistemic geometry classification aligned with OpenFlightNav Schema v2:
 * - "resolved": geodetically defined published trajectory (TF, CF, RF, AF, FC, FD, CD, CI, CR, anchored DF).
 * - "nominal": published leg distance with nominal turn radius (distance-coded HM/HF holds).
 * - "conditional": aircraft-dependent or ATC-vectored display approximation (CA, VA, FA, FM, VM, VI, VD, VR, HA, time-coded HM/HF, PI, synthetic vectors).
 */
export type PathStatus = "resolved" | "nominal" | "conditional";
/** Vertex-index range [from, to] (inclusive) within a contiguous Path carrying one epistemic status. */
export type PathSpan = {
  from: number;
  to: number;
  status: PathStatus;
  /** True ONLY for display approximations of conditional/aircraft-dependent legs. */
  approx?: boolean;
  /** ARINC 424-18 path terminator (e.g. "TF", "RF", "AF", "CA", "VI", "HM"). */
  pathTerm: string;
};
/** Structured metadata for conditional/aircraft-dependent legs (never conflated with resolved trajectories). */
export type ConditionalLeg = {
  seg: Segment;
  pathTerm: string;
  fix?: string | null;
  courseDeg?: number | null;
  courseIsTrue?: boolean;
  alt?: string | null;
  altFt?: number | null;
  turn?: "L" | "R" | null;
  reason: string;
};
export type Path = {
  seg: Segment;
  pts: Point[];
  /** Whole-path epistemic status (omitted on legacy pre-v2 JSON files). */
  status?: PathStatus;
  /** True ONLY when this Path is a display approximation of a conditional/aircraft-dependent leg. */
  approx?: boolean;
  /** ARINC 424-18 path terminator when this Path represents a single leg. */
  pathTerm?: string;
  /** Per-leg epistemic status spans within a multi-leg contiguous Path. */
  spans?: PathSpan[];
};
/** A fix's chart symbol: fly-by or fly-over RNAV waypoint, VOR, NDB, or ground-based intersection. */
export type FixKind = "flyby" | "flyover" | "vor" | "ndb" | "int";
/** kind and speed: missing from procedure data built before they were added. */
export type Fix = { name: string; lat: number; lon: number; ft: number; alt: string | null; role: "IAF" | "IF" | "FAF" | "MAP" | null; seg: Segment; kind?: FixKind | null; speed?: string | null };
export type Procedure = {
  airport: string;
  type: ProcType;
  name: string;
  paths: Path[];
  fixes: Fix[];
  /** Degrees magnetic, FAF to MAP. Approaches only. */
  course: number | null;
  /** Degrees; null with no published vertical angle. */
  glidepath: number | null;
  /** Nautical miles. */
  fafToMap: number | null;
  /** Structured metadata for conditional/aircraft-dependent legs in this procedure (additive Schema v2). */
  conditionalLegs?: ConditionalLeg[];
};
export type Airport = { id: string; name: string; lat: number; lon: number; elev: number; procedures: { type: ProcType; name: string }[]; diagram?: { url: string; bounds: Bounds }; /** The FAA's own PDF of it, where there is no picture to lay on the ground. */ diagramPdf?: string };

export type StyledPathPiece = {
  seg: Segment;
  pts: Point[];
  status: PathStatus;
  approx: boolean;
  pathTerm?: string;
};

/** True when a Path (or any span within it) represents a conditional/aircraft-dependent display approximation. */
export function isConditionalPath(p: Path): boolean {
  if (p.approx === true || p.status === "conditional" || p.seg === "vectors") return true;
  return p.spans?.some((s) => s.status === "conditional" || s.approx === true) ?? false;
}

/**
 * Splits a Path into uniformly styled pieces by epistemic status (`resolved`, `nominal`, `conditional`).
 * Legacy pre-v2 Paths without `status` or `spans` stay single pieces (`vectors` -> `conditional`, others -> `resolved`).
 */
export function splitPathByStatus(p: Path): StyledPathPiece[] {
  if (p.pts.length < 2) return [];
  if (!p.spans?.length) {
    const cond = p.approx === true || p.status === "conditional" || p.seg === "vectors";
    const status: PathStatus = p.status ?? (cond ? "conditional" : "resolved");
    return [{ seg: p.seg, pts: p.pts, status, approx: cond, pathTerm: p.pathTerm }];
  }
  const out: StyledPathPiece[] = [];
  for (const s of p.spans) {
    const lo = Math.max(0, Math.min(p.pts.length - 1, s.from));
    const hi = Math.max(lo, Math.min(p.pts.length - 1, s.to));
    if (hi <= lo) continue;
    const cond = s.approx === true || s.status === "conditional" || p.seg === "vectors";
    const status: PathStatus = cond ? "conditional" : s.status;
    const pts = p.pts.slice(lo, hi + 1);
    const prev = out[out.length - 1];
    // Merge adjacent spans that share the same epistemic status & share the connecting vertex.
    if (
      prev &&
      prev.status === status &&
      prev.approx === cond &&
      prev.pts[prev.pts.length - 1][0] === pts[0][0] &&
      prev.pts[prev.pts.length - 1][1] === pts[0][1]
    ) {
      prev.pts = [...prev.pts, ...pts.slice(1)];
    } else {
      out.push({ seg: p.seg, pts, status, approx: cond, pathTerm: s.pathTerm });
    }
  }
  return out.length ? out : [{ seg: p.seg, pts: p.pts, status: p.seg === "vectors" ? "conditional" : "resolved", approx: p.seg === "vectors" }];
}

// Display-approximation assumptions for conditional legs (explicitly tagged status="conditional", approx=true).
const CLIMB_FT_PER_NM = 300;
const HOLD_NM_PER_MIN = 2.5;
const HOLD_RADIUS_NM = 1;
/** Legs that end in radar vectors (VM, FM) are drawn this far as conditional approximations. */
const VECTORS_NM = 2.5;

type Row = {
  fix: string;
  pos?: [number, number];
  pt: string;
  turn: string;
  course: number | null;
  courseIsTrue: boolean;
  dist: string;
  theta: number | null;
  rho: number | null;
  alt: string | null;
  ft: number | null;
  role: Fix["role"];
  kind: FixKind | null;
  speed: string | null;
  angle: number | null;
  /** Recommended navaid position (VOR/NDB/LOC). */
  nav?: [number, number];
  /** DME antenna position (honoring split VOR/DME antennas). */
  dme?: [number, number];
  /** Station declination of recommended navaid or localizer (deg, east positive). */
  navDecl: number | null;
  /** Arc center, for RF legs. */
  center?: [number, number];
};

const tenths = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) / 10 : null);
const level = (s: string) => (/^FL\d{3}$/.test(s) ? Number(s.slice(2)) * 100 : /^\d{5}$/.test(s) ? Number(s) : null);
const shown = (s: string) => (s.startsWith("FL") ? s : String(Number(s)));
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** Parse ARINC 424-18 4-char magnetic/true course field (`2580` -> 258.0 mag, `258T` -> 258.0 true). */
function parseCourse(s: string): { deg: number | null; isTrue: boolean } {
  const t = s.trim();
  if (/^\d{3}T$/.test(t)) return { deg: Number(t.slice(0, 3)), isTrue: true };
  if (/^\d+$/.test(t)) return { deg: Number(t) / 10, isTrue: false };
  return { deg: null, isTrue: false };
}

/** A leg's altitude constraint as the chart gives it, and the height the path is drawn at. */
export function constraint(l: string): { alt: string | null; ft: number | null } {
  const [desc, a1, a2] = [l[82], l.slice(84, 89).trim(), l.slice(89, 94).trim()];
  const [f1, f2] = [level(a1), level(a2)];
  if (f1 === null) return { alt: null, ft: null };
  // A window: at or above the second, at or below the first.
  if (desc === "B" && f2 !== null) return { alt: `${shown(a2)} to ${shown(a1)}`, ft: f2 };
  return { alt: `${shown(a1)}${desc === "+" || desc === "-" ? desc : ""}`, ft: f1 };
}

function coord(s: string): number {
  const n = s.length - 6;
  const v = Number(s.slice(1, n)) + Number(s.slice(n, n + 2)) / 60 + Number(s.slice(n + 2)) / 360000;
  return s[0] === "S" || s[0] === "W" ? -v : s[0] === "E" ? v - 360 : v; // past the date line, west of Alaska
}

/** A leg's speed limit as "210K", with + (at or above) or - (at or below); null without one. */
export function legSpeed(l: string): string | null {
  const s = l.slice(99, 102).trim();
  return /^\d+$/.test(s) ? `${Number(s)}K${l[117] === "+" || l[117] === "-" ? l[117] : ""}` : null;
}

/** The chart symbol for a leg's fix, from its section, its waypoint description code and its waypoint record's type. */
export function legKind(l: string, types: Map<string, string>, airport: string): FixKind | null {
  const fix = l.slice(29, 34).trim(), sec = l.slice(36, 38);
  if (!fix) return null;
  if (sec === "D " || l[39] === "V") return "vor";
  if (sec === "DB" || sec === "PN" || l[39] === "N") return "ndb";
  if (l[39] === "G" || l[39] === "A") return null;
  if (l[40] === "Y" || l[40] === "B") return "flyover";
  const type = types.get(cifpFixKey(l, airport, fix));
  return type === "R" || type === "C" ? "int" : "flyby";
}

function row(
  l: string,
  airport: string,
  at: Map<string, [number, number]>,
  dmeAt: Map<string, [number, number]>,
  decls: Map<string, number>,
  types: Map<string, string>,
): Row {
  const fix = l.slice(29, 34).trim();
  const angle = Number(l.slice(102, 106));
  const navId = l.slice(50, 54).trim(), navSec = l.slice(78, 80), navReg = l.slice(54, 56);
  const ctrId = l.slice(106, 111).trim(), ctrSec = l.slice(114, 116);
  const key = (sec: string, id: string, region: string) => (sec[0] === "P" ? `${sec}|${airport}|${id}` : `${sec}|${id}|${region}`);
  const navKey = navId ? key(navSec, navId, navReg) : null;
  const navPos = navKey ? at.get(navKey) : undefined;
  const dmePos = navKey ? (dmeAt.get(navKey) ?? navPos) : undefined;
  const navDecl = navKey ? (decls.get(navKey) ?? null) : null;
  const crs = parseCourse(l.slice(70, 74));
  return {
    fix,
    pos: fix ? at.get(cifpFixKey(l, airport, fix)) : undefined,
    pt: l.slice(47, 49),
    turn: l[43],
    course: crs.deg,
    courseIsTrue: crs.isTrue,
    dist: l.slice(74, 78).trim(),
    theta: tenths(l.slice(62, 66)),
    rho: tenths(l.slice(66, 70)),
    ...constraint(l),
    role: cifpRole(l) as Fix["role"],
    kind: legKind(l, types, airport),
    speed: legSpeed(l),
    angle: angle ? Math.abs(angle) / 100 : null,
    nav: navPos,
    dme: dmePos,
    navDecl,
    center: ctrId ? at.get(key(ctrSec, ctrId, l.slice(112, 114))) : undefined,
  };
}

/** True azimuth (deg clockwise from north) for a leg using true indicator, station declination, or airport variation. */
function trueAzimuth(courseDeg: number, courseIsTrue: boolean, navDecl: number | null, airportVar: number): number {
  const mv = courseIsTrue ? 0 : (navDecl ?? airportVar);
  return ((courseDeg + mv) % 360 + 360) % 360;
}

function legEpistemic(r: Row, started: boolean): { status: PathStatus; approx: boolean; reason: string } {
  switch (r.pt) {
    case "CA":
    case "VA":
    case "FA":
      return { status: "conditional", approx: true, reason: `${r.pt}: altitude-terminated climb depends on aircraft climb gradient and wind` };
    case "FM":
    case "VM":
      return { status: "conditional", approx: true, reason: `${r.pt}: manual/ATC radar vectors termination` };
    case "VI":
    case "VD":
    case "VR":
      return { status: "conditional", approx: true, reason: `${r.pt}: heading-to-intercept/DME/radial ground track depends on wind` };
    case "HA":
      return { status: "conditional", approx: true, reason: "HA: altitude-terminated hold depends on climb performance and wind" };
    case "HM":
    case "HF":
      if (r.dist.startsWith("T") || !r.dist) {
        return { status: "conditional", approx: true, reason: `${r.pt}: time-coded holding pattern size depends on TAS and wind` };
      }
      return { status: "nominal", approx: false, reason: `${r.pt}: published hold leg length with nominal 1.0 NM turn radius` };
    case "PI":
      return { status: "conditional", approx: true, reason: "PI: procedure turn maneuver depends on airspeed, bank angle, and wind" };
    case "DF":
      return started
        ? { status: "resolved", approx: false, reason: "" }
        : { status: "conditional", approx: true, reason: "DF: unanchored direct-to-fix leg" };
    default:
      return { status: "resolved", approx: false, reason: "" };
  }
}

export type WalkResult = {
  pts: Point[];
  spans: PathSpan[];
  conditionalLegs: Omit<ConditionalLeg, "seg">[];
};

/**
 * Walks legs into a WGS84 ellipsoidal 3D path with per-leg epistemic status spans.
 * Heights come from constraints; between them altitude interpolates linearly by WGS84 ground distance.
 */
export function walkDetailed(rows: Row[], airportVar: number, start?: Point, seed?: number): WalkResult {
  const ll: [number, number][] = [];
  const fts: (number | null)[] = [];
  const spans: PathSpan[] = [];
  const conditionalLegs: Omit<ConditionalLeg, "seg">[] = [];

  let curLat = start ? start[0] : 0;
  let curLon = start ? start[1] : 0;
  let known: number | null = start ? start[2] : null;

  const go = (nLat: number, nLon: number, ft: number | null) => {
    if (ll.length && nm(curLat, curLon, nLat, nLon) < 0.01) {
      if (ft !== null) fts[fts.length - 1] = ft;
    } else {
      ll.push([nLat, nLon]);
      fts.push(ft);
    }
    curLat = nLat;
    curLon = nLon;
    if (ft !== null) known = ft;
  };

  if (start) go(start[0], start[1], start[2]);

  const toFix = (r: Row, ft = r.ft) => {
    go(r.pos![0], r.pos![1], ft);
  };
  const azOf = (r: Row, crs = r.course!) => trueAzimuth(crs, r.courseIsTrue, r.navDecl, airportVar);

  const climb = (az: number, target: number) => {
    const distNm = Math.max((target - (known ?? target)) / CLIMB_FT_PER_NM, 0.5);
    const [la, lo] = geodesicDirect(curLat, curLon, az, distNm, true);
    go(la, lo, target);
  };

  const run = (az: number, distNm: number) => {
    const [la, lo] = geodesicDirect(curLat, curLon, az, distNm, true);
    go(la, lo, null);
  };

  // WGS84 ellipsoidal racetrack hold from current fix (curLat, curLon)
  const hold = (r: Row) => {
    const fixLat = curLat, fixLon = curLon;
    const ft = r.ft ?? known;
    const inAz = azOf(r);
    const outAz = (inAz + 180) % 360;
    const side = r.turn === "L" ? -90 : 90;
    const perpAz = (inAz + side + 360) % 360;
    const legNm = r.dist[0] === "T" ? (Number(r.dist.slice(1)) / 10) * HOLD_NM_PER_MIN : Number(r.dist) / 10 || HOLD_NM_PER_MIN;
    const R = HOLD_RADIUS_NM;

    // Outbound semicircle centered at 1 R perpendicular to inbound course from fix
    const [c1Lat, c1Lon] = geodesicDirect(fixLat, fixLon, perpAz, R, true);
    const startBearing1 = (perpAz + 180) % 360;
    const dirSign = r.turn === "L" ? -1 : 1;
    for (let i = 1; i <= 8; i++) {
      const b = (startBearing1 + dirSign * (i / 8) * 180 + 360) % 360;
      const [la, lo] = geodesicDirect(c1Lat, c1Lon, b, R, true);
      go(la, lo, ft);
    }
    // Straight outbound leg
    const [abeamLat, abeamLon] = geodesicDirect(curLat, curLon, outAz, legNm, true);
    go(abeamLat, abeamLon, ft);
    // Inbound semicircle back to inbound course
    const [c2Lat, c2Lon] = geodesicDirect(abeamLat, abeamLon, (perpAz + 180) % 360, R, true);
    for (let i = 1; i <= 8; i++) {
      const b = (perpAz + dirSign * (i / 8) * 180 + 360) % 360;
      const [la, lo] = geodesicDirect(c2Lat, c2Lon, b, R, true);
      go(la, lo, ft);
    }
    go(fixLat, fixLon, ft);
  };

  // WGS84 ellipsoidal constant-radius arc (RF around r.center, or AF around r.dme/r.nav)
  const arcAround = (center: [number, number], end: [number, number], turn: string, ft: number | null) => {
    const dir: "L" | "R" = turn === "L" ? "L" : "R";
    const arcPts = geodesicArcPoints(center[0], center[1], curLat, curLon, end[0], end[1], dir, 5, true);
    for (let i = 1; i < arcPts.length - 1; i++) go(arcPts[i][0], arcPts[i][1], null);
    go(end[0], end[1], ft);
  };

  // WGS84 procedure turn from fix: outbound 2 NM, 45° leg 2 NM on published course, turn back, intercept inbound
  const procedureTurn = (r: Row) => {
    if (r.course === null) return;
    const fixLat = curLat, fixLon = curLon;
    const ft = r.ft ?? known;
    const crsAz = azOf(r);
    const inAz = ((r.turn === "L" ? crsAz - 45 : crsAz + 45) + 180 + 360) % 360;
    const outAz = (inAz + 180) % 360;
    const [aLat, aLon] = geodesicDirect(fixLat, fixLon, outAz, 2, true);
    go(aLat, aLon, ft);
    const [bLat, bLon] = geodesicDirect(aLat, aLon, crsAz, 2, true);
    go(bLat, bLon, ft);
    const sideAz = (crsAz + (r.turn === "R" ? 90 : -90) + 360) % 360;
    const [oLat, oLon] = geodesicDirect(bLat, bLon, sideAz, 1, true);
    go(oLat, oLon, ft);
    const recipAz = (crsAz + 180) % 360;
    const hit = geodesicRayIntersection(oLat, oLon, recipAz, fixLat, fixLon, outAz, "forward", 200, true);
    if (hit) go(hit[0], hit[1], ft);
  };

  // A heading leg whose intercept isn't drawn: the line to the next fix stands in for it, as conditional as it was.
  let missed: ReturnType<typeof legEpistemic> | null = null;
  rows.forEach((r, i) => {
    const started = ll.length > 0;
    const ep = legEpistemic(r, started), drawnAs = missed ?? ep;
    missed = null;
    if (ep.status === "conditional") {
      conditionalLegs.push({
        pathTerm: r.pt,
        fix: r.fix || null,
        courseDeg: r.course,
        courseIsTrue: r.courseIsTrue,
        alt: r.alt,
        altFt: r.ft,
        turn: r.turn === "L" || r.turn === "R" ? r.turn : null,
        reason: ep.reason,
      });
    }

    // A path that starts with a leg anchored at a fix starts there.
    if (!started && r.pos && r.pt !== "VI" && r.pt !== "VA" && r.pt !== "CA" && r.pt !== "VM" && r.pt !== "VD" && r.pt !== "VR") {
      toFix(r);
    }
    const spanFrom = Math.max(0, ll.length - 1);

    switch (r.pt) {
      case "CA":
      case "VA":
      case "FA":
        if (r.course !== null && r.ft !== null) climb(azOf(r), r.ft);
        break;
      case "FC": {
        const d = tenths(r.dist);
        if (started && r.pos) toFix(r, null);
        if (r.course !== null && d) run(azOf(r), d);
        if (r.ft !== null && fts.length) fts[fts.length - 1] = r.ft;
        break;
      }
      case "VD":
      case "CD":
      case "FD": {
        const d = tenths(r.dist);
        if (r.pt === "FD" && started && r.pos) toFix(r, null);
        if (r.course === null || !d) break;
        const az = azOf(r);
        const dmeCenter = r.dme ?? r.nav;
        const hit = dmeCenter ? geodesicRayCircleIntersection(curLat, curLon, az, dmeCenter[0], dmeCenter[1], d, 150, true) : null;
        if (hit) {
          go(hit[0], hit[1], r.ft);
        } else {
          const [la, lo] = geodesicDirect(curLat, curLon, az, dmeCenter ? 1 : d, true);
          go(la, lo, r.ft);
        }
        break;
      }
      case "CR":
      case "VR": {
        if (r.course === null || r.theta === null || !r.nav) break;
        const az = azOf(r);
        const radAz = trueAzimuth(r.theta, false, r.navDecl, airportVar);
        const hit = geodesicRayIntersection(curLat, curLon, az, r.nav[0], r.nav[1], radAz, "forward", 200, true);
        if (hit) go(hit[0], hit[1], r.ft);
        break;
      }
      case "VI":
      case "CI": {
        const next = rows[i + 1];
        if (r.course === null || !next?.pos || next.course === null) break;
        const az1 = azOf(r);
        const az2 = azOf(next);
        // A course to the next fix is met before it, or the line would overshoot and double back; one from it (FA, FM), either side.
        const hit = geodesicRayIntersection(curLat, curLon, az1, next.pos[0], next.pos[1], az2, next.pt.startsWith("F") ? "either" : "inbound", 200, true);
        if (hit) go(hit[0], hit[1], null);
        else if (started && ep.status === "conditional") missed = ep;
        break;
      }
      case "VM":
      case "FM":
        if (r.pt === "FM" && started && r.pos) toFix(r);
        if (r.course !== null) run(azOf(r), VECTORS_NM);
        break;
      case "RF":
        if (r.pos && r.center && ll.length) arcAround(r.center, r.pos, r.turn, r.ft);
        else if (r.pos) toFix(r);
        break;
      case "AF":
        if (r.pos && (r.dme ?? r.nav) && ll.length) arcAround((r.dme ?? r.nav)!, r.pos, r.turn, r.ft);
        else if (r.pos) toFix(r);
        break;
      case "PI":
        if (r.pos) {
          if (started) {
            const preSpanFrom = Math.max(0, ll.length - 1);
            toFix(r);
            if (ll.length - 1 > preSpanFrom) {
              spans.push({ from: preSpanFrom, to: ll.length - 1, status: "resolved", pathTerm: "TF" });
            }
          }
          const piFrom = Math.max(0, ll.length - 1);
          procedureTurn(r);
          if (ll.length - 1 > piFrom) {
            spans.push({ from: piFrom, to: ll.length - 1, status: "conditional", approx: true, pathTerm: "PI" });
          }
        }
        return;
      case "HM":
      case "HF":
      case "HA":
        if (r.pos) {
          if (started) {
            const preSpanFrom = Math.max(0, ll.length - 1);
            toFix(r);
            if (ll.length - 1 > preSpanFrom) {
              spans.push({ from: preSpanFrom, to: ll.length - 1, status: "resolved", pathTerm: "TF" });
            }
          }
          const hFrom = Math.max(0, ll.length - 1);
          if (r.course !== null) hold(r);
          if (ll.length - 1 > hFrom) {
            spans.push({ from: hFrom, to: ll.length - 1, status: ep.status, ...(ep.approx ? { approx: true } : {}), pathTerm: r.pt });
          }
        }
        return;
      default:
        if (r.pos && started) toFix(r);
    }

    const spanTo = ll.length - 1;
    if (spanTo > spanFrom) {
      spans.push({
        from: spanFrom,
        to: spanTo,
        status: drawnAs.status,
        ...(drawnAs.approx ? { approx: true } : {}),
        pathTerm: r.pt,
      });
    }
  });

  // Heights between constraints, by exact WGS84 ground distance flown.
  const along = [0];
  for (let i = 1; i < ll.length; i++) along.push(along[i - 1] + nm(ll[i - 1][0], ll[i - 1][1], ll[i][0], ll[i][1]));
  const set = fts.map((f, i) => (f === null ? -1 : i)).filter((i) => i >= 0);
  const first = set.length ? fts[set[0]]! : (seed ?? 0);
  const pts: Point[] = ll.map(([la, lo], i) => {
    let ft = fts[i];
    if (ft === null) {
      const before = set.filter((j) => j < i).pop(), after = set.find((j) => j > i);
      if (before === undefined) ft = seed ?? first;
      else if (after === undefined) ft = fts[before]!;
      else ft = fts[before]! + ((fts[after]! - fts[before]!) * (along[i] - along[before])) / (along[after] - along[before] || 1);
    }
    return [round5(la), round5(lo), Math.round(ft)];
  });

  return { pts, spans, conditionalLegs };
}

/** Compatibility wrapper returning only points. */
export function walk(rows: Row[], airportVar: number, start?: Point, seed?: number): Point[] {
  return walkDetailed(rows, airportVar, start, seed).pts;
}

/** Liang-Barsky, piece by piece: the parts of a path inside the bounds, cut exactly at the edge. */
export function clipPath(pts: Point[], b: Bounds): Point[][] {
  return clipPathWithSpans(pts, undefined, b).map((c) => c.pts);
}

/** Bounds clipping that preserves per-segment epistemic status spans across every clipped sub-path. */
function clipPathWithSpans(pts: Point[], spans: PathSpan[] | undefined, b: Bounds): { pts: Point[]; spans?: PathSpan[] }[] {
  // Build per-edge metadata from spans
  const edgeMeta: (PathSpan | undefined)[] = new Array(Math.max(0, pts.length - 1));
  if (spans?.length) {
    for (const s of spans) {
      for (let e = Math.max(0, s.from); e < Math.min(pts.length - 1, s.to); e++) edgeMeta[e] = s;
    }
  }

  const out: { pts: Point[]; spans?: PathSpan[] }[] = [];
  let curPts: Point[] = [];
  let curSpans: PathSpan[] = [];
  const lerp = (p: Point, q: Point, t: number): Point => [
    round5(p[0] + (q[0] - p[0]) * t),
    round5(p[1] + (q[1] - p[1]) * t),
    Math.round(p[2] + (q[2] - p[2]) * t),
  ];
  const recordEdge = (fromIdx: number, toIdx: number, meta: PathSpan | undefined) => {
    if (!meta || toIdx <= fromIdx) return;
    const prev = curSpans[curSpans.length - 1];
    if (prev && prev.to === fromIdx && prev.status === meta.status && prev.approx === meta.approx && prev.pathTerm === meta.pathTerm) {
      prev.to = toIdx;
    } else {
      curSpans.push({ from: fromIdx, to: toIdx, status: meta.status, ...(meta.approx ? { approx: true } : {}), pathTerm: meta.pathTerm });
    }
  };
  const flush = () => {
    if (curPts.length >= 2) out.push(curSpans.length ? { pts: curPts, spans: curSpans } : { pts: curPts });
    curPts = [];
    curSpans = [];
  };

  for (let i = 0; i < pts.length - 1; i++) {
    const [p, q] = [pts[i], pts[i + 1]];
    let t0 = 0, t1 = 1;
    const dLat = q[0] - p[0], dLon = q[1] - p[1];
    const edges: [number, number][] = [[-dLat, p[0] - b.s], [dLat, b.n - p[0]], [-dLon, p[1] - b.w], [dLon, b.e - p[1]]];
    let inside = true;
    for (const [pp, qq] of edges) {
      if (pp === 0) {
        if (qq < 0) inside = false;
      } else {
        const t = qq / pp;
        if (pp < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    if (!inside || t0 > t1) {
      flush();
      continue;
    }
    const a = t0 === 0 ? p : lerp(p, q, t0), c = t1 === 1 ? q : lerp(p, q, t1);
    if (!curPts.length) {
      curPts.push(a);
    } else if (t0 > 0) {
      flush();
      curPts.push(a);
    }
    const fromIdx = curPts.length - 1;
    curPts.push(c);
    recordEdge(fromIdx, curPts.length - 1, edgeMeta[i]);
    if (t1 < 1) flush();
  }
  flush();
  return out;
}

const SID_ROUTE = { runway: "14FT", common: "25M", enroute: "36SV" };
const STAR_ROUTE = { enroute: "147F", common: "258M", runway: "369S" };

/** Every airport inside the bounds with its approaches, departures and arrivals, each cut to the bounds. */
export function parseProcedures(text: string, b: Bounds): { airports: Airport[]; procedures: Procedure[] } {
  const lines = text.split(/\r?\n/).filter((l) => l[0] === "S");
  const at = cifpPositions(lines);
  const dmeAt = cifpDmePositions(lines);
  const decls = cifpNavaidDeclinations(lines);
  const types = cifpWaypointTypes(lines);
  const inside = (lat: number, lon: number) => lat >= b.s && lat <= b.n && lon >= b.w && lon <= b.e;
  const airports: Airport[] = [];
  const procedures: Procedure[] = [];
  const recs = new Map<string, { apt: string[]; rwy: string[]; procs: string[] }>();
  for (const l of lines) {
    if (l[4] !== "P" || l[5] === "N") continue;
    const id = l.slice(6, 10).trim();
    let r = recs.get(id);
    if (!r) recs.set(id, (r = { apt: [], rwy: [], procs: [] }));
    if (l[12] === "A") r.apt.push(l);
    else if (l[12] === "G") r.rwy.push(l);
    else if ("DEF".includes(l[12]) && "01".includes(l[38])) r.procs.push(l);
  }
  for (const [id, r] of recs) {
    const rec = r.apt[0];
    if (!rec || !r.procs.length) continue;
    const apt: [number, number] = [coord(rec.slice(32, 41)), coord(rec.slice(41, 51))];
    if (!inside(apt[0], apt[1])) continue;
    const elev = Number(rec.slice(56, 61)) || 0;
    // The airport itself, for the vectors legs that name it.
    at.set(`PA|${id}|${id}`, apt);
    const variation = (rec[51] === "W" ? -1 : 1) * (Number(rec.slice(52, 56)) / 10);
    const runways = new Map(r.rwy.map((l): [string, Runway] => [l.slice(13, 18).trim(), { at: [coord(l.slice(32, 41)), coord(l.slice(41, 51)), Number(l.slice(66, 71)) || elev], displaced: Number(l.slice(71, 75)) || 0 }]));
    const mine = parse(id, r.procs, apt, variation, elev, runways, (l) => row(l, id, at, dmeAt, decls, types), b, inside);
    if (!mine.length) continue;
    procedures.push(...mine);
    airports.push({ id, name: rec.slice(93, 123).trim(), lat: apt[0], lon: apt[1], elev, procedures: mine.map((p) => ({ type: p.type, name: p.name })) });
  }
  return { airports: airports.sort((a, c) => a.id.localeCompare(c.id)), procedures };
}

/**
 * Airports inside the bounds with an approach that leaves them. An area leaves these out rather than show an approach
 * cut, and rather than grow to fit it: in Florida each long approach reaches another airport, up to Gainesville.
 */
export function airportsOffMap(text: string, b: Bounds): Set<string> {
  const { airports, procedures } = parseProcedures(text, { s: -90, w: -360, n: 90, e: 180 });
  const inside = new Set(airports.filter((a) => a.lat >= b.s && a.lat <= b.n && a.lon >= b.w && a.lon <= b.e).map((a) => a.id));
  const off = ([la, lo]: Point) => la < b.s || la > b.n || lo < b.w || lo > b.e;
  return new Set(procedures.filter((p) => p.type === "IAP" && inside.has(p.airport) && p.paths.some((x) => x.pts.some(off))).map((p) => p.airport));
}

/** A runway's landing threshold, and how far in feet it is displaced from the pavement's end. */
interface Runway { at: Point; displaced: number }

/** The departure end of a runway: the pavement's end past the opposite threshold, at this one's elevation. */
function departureEnd(rw: string, runways: Map<string, Runway>): Point | null {
  const m = rw.match(/^RW(\d\d)([LRC]?)$/);
  const own = runways.get(rw);
  if (!m || !own) return null;
  const n = ((Number(m[1]) + 17) % 36) + 1;
  const other = runways.get(`RW${String(n).padStart(2, "0")}${({ L: "R", R: "L", C: "C" } as Record<string, string>)[m[2]] ?? ""}`);
  if (!other) return own.at;
  const [lat, lon] = other.displaced
    ? geodesicDirect(other.at[0], other.at[1], geodesicInverse(other.at[0], other.at[1], own.at[0], own.at[1]).azimuth + 180, other.displaced / FT_PER_NM, true)
    : other.at;
  return [lat, lon, own.at[2]];
}

function parse(
  airport: string,
  lines: string[],
  apt: [number, number],
  variation: number,
  elev: number,
  runways: Map<string, Runway>,
  toRow: (l: string) => Row,
  b: Bounds,
  inside: (lat: number, lon: number) => boolean,
): Procedure[] {
  const groups = new Map<string, string[]>();
  for (const l of lines) {
    const key = `${l[12]}|${l.slice(13, 19).trim()}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const out: Procedure[] = [];
  const aptPt: Point = [round5(apt[0]), round5(apt[1]), Math.round(elev)];

  for (const [key, recs] of groups) {
    const [sub, id] = key.split("|");
    // Pieces in record order: route type and transition name.
    const pieces = new Map<string, { type: string; trans: string; rows: Row[] }>();
    for (const l of recs) {
      const k = `${l[19]}|${l.slice(20, 25).trim()}`;
      if (!pieces.has(k)) pieces.set(k, { type: l[19], trans: l.slice(20, 25).trim(), rows: [] });
      pieces.get(k)!.rows.push(toRow(l));
    }
    const all = [...pieces.values()];
    const fallback = all.flatMap((p) => p.rows).find((r) => r.ft !== null)?.ft ?? elev + 3000;
    const walked: { seg: Segment; rows: Row[]; pts: Point[]; spans?: PathSpan[]; role: boolean; status?: PathStatus; approx?: boolean; conds: Omit<ConditionalLeg, "seg">[] }[] = [];
    let course: number | null = null, glidepath: number | null = null, fafToMap: number | null = null;
    const last = (p: Point[]) => p[p.length - 1];

    if (sub === "F") {
      const main = all.filter((p) => p.type !== "A").flatMap((p) => p.rows);
      const m = main.findIndex((r) => r.role === "MAP" && r.pos);
      if (m < 0) continue;
      const finalRows = main.slice(0, m + 1), missedRows = main.slice(m + 1);
      for (const p of all.filter((p) => p.type === "A")) {
        const w = walkDetailed(p.rows, variation, undefined, fallback);
        walked.push({ seg: "transition", rows: p.rows, pts: w.pts, spans: w.spans, role: true, conds: w.conditionalLegs });
      }
      const fin = walkDetailed(finalRows, variation, undefined, fallback);
      walked.push({ seg: "final", rows: finalRows, pts: fin.pts, spans: fin.spans, role: true, conds: fin.conditionalLegs });
      if (fin.pts.length) {
        const mis = walkDetailed(missedRows, variation, last(fin.pts));
        walked.push({ seg: "missed", rows: missedRows, pts: mis.pts, spans: mis.spans, role: false, conds: mis.conditionalLegs });
      }
      const faf = finalRows.find((r) => r.role === "FAF" && r.pos);
      const map = finalRows[m];
      if (faf?.pos && map.pos) {
        const inv = geodesicInverse(faf.pos[0], faf.pos[1], map.pos[0], map.pos[1]);
        course = map.course !== null ? Math.round(map.course) : Math.round(((inv.azimuth - variation) % 360 + 360) % 360);
        fafToMap = Math.round(inv.nm * 10) / 10;
      } else if (map.course !== null) course = Math.round(map.course);
      const angles = finalRows.map((r) => r.angle).filter((a): a is number => a !== null);
      glidepath = angles.length ? Math.max(...angles) : null;
    } else if (sub === "D") {
      // Departures: runway transitions from the departure end, then the common route, then the enroute transitions.
      const runwayPieces = all.filter((p) => SID_ROUTE.runway.includes(p.type));
      let end: number | undefined;
      for (const p of runwayPieces) {
        const m = p.trans.match(/^RW(\d\d)([LRCB]?)$/);
        const names = !m ? [] : m[2] === "B" ? ["L", "R", "C"].map((s) => `RW${m[1]}${s}`).filter((n) => runways.has(n)) : [p.trans];
        for (const n of names) {
          const start = departureEnd(n, runways);
          if (!start) continue;
          const w = walkDetailed(p.rows, variation, start);
          walked.push({ seg: "transition", rows: p.rows, pts: w.pts, spans: w.spans, role: false, conds: w.conditionalLegs });
          end ??= w.pts.length ? last(w.pts)[2] : undefined;
        }
      }
      for (const p of all.filter((p) => SID_ROUTE.common.includes(p.type))) {
        const start: Point | undefined = p.rows[0]?.pos ? undefined : aptPt;
        const w = walkDetailed(p.rows, variation, start, end ?? fallback);
        walked.push({ seg: "common", rows: p.rows, pts: w.pts, spans: w.spans, role: false, conds: w.conditionalLegs });
        if (w.pts.length) end = last(w.pts)[2];
      }
      for (const p of all.filter((p) => SID_ROUTE.enroute.includes(p.type))) {
        const w = walkDetailed(p.rows, variation, undefined, end ?? fallback);
        walked.push({ seg: "transition", rows: p.rows, pts: w.pts, spans: w.spans, role: false, conds: w.conditionalLegs });
      }
      // Join satellite departures that start with radar vectors to their first coded fix.
      const fromField = walked.some((w) => w.pts.length && nm(apt[0], apt[1], w.pts[0][0], w.pts[0][1]) < 1.5);
      const first = walked.find((w) => w.seg === "common" && w.pts.length) ?? walked.find((w) => w.pts.length);
      if (!fromField && first) {
        walked.unshift({
          seg: "vectors",
          rows: [],
          pts: [aptPt, first.pts[0]],
          role: false,
          status: "conditional",
          approx: true,
          conds: [{ pathTerm: "VM", reason: "Radar vectors from departure airport to initial coded fix" }],
        });
      }
    } else {
      // Arrivals: enroute transitions, the common route, then the runway transitions.
      let end: number | undefined;
      for (const p of all.filter((p) => STAR_ROUTE.enroute.includes(p.type))) {
        const w = walkDetailed(p.rows, variation, undefined, fallback);
        walked.push({ seg: "transition", rows: p.rows, pts: w.pts, spans: w.spans, role: false, conds: w.conditionalLegs });
      }
      const enrouteEnd = walked.map((w) => w.pts).filter((p) => p.length).map((p) => last(p)[2])[0];
      for (const p of all.filter((p) => STAR_ROUTE.common.includes(p.type))) {
        const w = walkDetailed(p.rows, variation, undefined, enrouteEnd ?? fallback);
        walked.push({ seg: "common", rows: p.rows, pts: w.pts, spans: w.spans, role: false, conds: w.conditionalLegs });
        if (w.pts.length) end = last(w.pts)[2];
      }
      const runwayWalked: Point[][] = [];
      for (const p of all.filter((p) => STAR_ROUTE.runway.includes(p.type))) {
        const w = walkDetailed(p.rows, variation, undefined, end ?? enrouteEnd ?? fallback);
        walked.push({ seg: "transition", rows: p.rows, pts: w.pts, spans: w.spans, role: false, conds: w.conditionalLegs });
        if (w.pts.length) runwayWalked.push(w.pts);
      }
      const common = walked.filter((w) => w.seg === "common" && w.pts.length).map((w) => w.pts);
      const ends = (runwayWalked.length ? runwayWalked : common.length ? common : walked.filter((w) => w.pts.length).map((w) => w.pts)).map(last);
      const joined: Point[] = [];
      for (const e of ends) {
        if (nm(apt[0], apt[1], e[0], e[1]) < 1.5 || joined.some((j) => nm(j[0], j[1], e[0], e[1]) < 0.1)) continue;
        joined.push(e);
        walked.push({
          seg: "vectors",
          rows: [],
          pts: [e, aptPt],
          role: false,
          status: "conditional",
          approx: true,
          conds: [{ pathTerm: "VM", reason: "Radar vectors from arrival terminus to airport" }],
        });
      }
    }

    // Cut to the chart; fixes on the chart take their height from the nearest point drawn.
    const paths: Path[] = [];
    const fixes = new Map<string, Fix>();
    const conditionalLegs: ConditionalLeg[] = [];
    const rank: Record<Segment, number> = { final: 0, common: 1, transition: 2, missed: 3, vectors: 4 };
    for (const w of walked) {
      for (const c of w.conds) conditionalLegs.push({ seg: w.seg, ...c });
      const cut = clipPathWithSpans(w.pts, w.spans, b);
      for (const piece of cut) {
        paths.push({
          seg: w.seg,
          pts: piece.pts,
          ...(w.status ? { status: w.status } : {}),
          ...(w.approx ? { approx: true } : {}),
          ...(piece.spans?.length ? { spans: piece.spans } : {}),
        });
      }
      const drawn = cut.flatMap((c) => c.pts);
      if (!drawn.length) continue;
      for (const r of w.rows) {
        if (!r.pos || r.pt === "VM" || !inside(r.pos[0], r.pos[1])) continue;
        const near = drawn.reduce((best, p) => (Math.hypot(p[0] - r.pos![0], p[1] - r.pos![1]) < Math.hypot(best[0] - r.pos![0], best[1] - r.pos![1]) ? p : best));
        const old = fixes.get(r.fix);
        if (old && rank[old.seg] <= rank[w.seg] && !(old.alt === null && r.alt)) continue;
        fixes.set(r.fix, { name: r.fix, lat: r.pos[0], lon: r.pos[1], ft: near[2], alt: r.alt, role: w.role ? r.role : null, seg: w.seg, kind: r.kind, speed: r.speed });
      }
    }
    if (!paths.length || (sub === "F" && !paths.some((p) => p.seg === "final"))) continue;
    out.push({
      airport,
      type: sub === "F" ? "IAP" : sub === "D" ? "SID" : "STAR",
      name: sub === "F" ? approachName(id) : id,
      paths,
      fixes: [...fixes.values()],
      course,
      glidepath,
      fafToMap,
      ...(conditionalLegs.length ? { conditionalLegs } : {}),
    });
  }
  return out.sort((a, c) => a.type.localeCompare(c.type) || a.name.localeCompare(c.name));
}
