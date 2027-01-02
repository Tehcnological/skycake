// Route planner core: geodesic legs, wind triangle, 14 CFR 91.159/91.179 cruising altitude checks,
// airspace and SUA crossing detection, terrain clearance profiling, typed airway expansion, and
// untrusted URL parameter serialization. Pure TypeScript with zero DOM dependencies.
// Not for navigation.
import { classAt, groundFt, needs, type Class } from "./airclass.js";
import {
  areaCeilingText,
  areaFloorText,
  areasAt,
  ceilingFtAt,
  floorFtAt,
  groundOf,
  type AirspaceFile,
  type Area,
  type Bounds,
  type Kind,
} from "./airspace.js";
import type { Airway, Waypoint } from "./airway.js";
import {
  geodesicDirect,
  geodesicInverse,
  geodesicNm,
  geodesicRayIntersection,
  unwrapLonNear,
} from "./geodesic.js";
import type {
  Airport,
  ConditionalLeg,
  Fix,
  FixKind,
  Path,
  Point,
  ProcType,
  Procedure,
  Segment,
} from "./procedure.js";

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** Maximum waypoints accepted in a route link or plan to bound untrusted input. */
export const MAX_ROUTE_POINTS = 32;
/** Default terrain clearance advisory threshold in feet AGL (not an obstacle check). */
export const TERRAIN_CLEARANCE_FT = 1000;
/** Default climb gradient (ft per NM) when climbFpm is not supplied. */
export const DEFAULT_CLIMB_FT_PER_NM = 400;
/** Default descent gradient (ft per NM) when descentFpm is not supplied. */
export const DEFAULT_DESCENT_FT_PER_NM = 300;
/** Default horizontal sampling interval along geodesic legs in NM. */
export const DEFAULT_SAMPLE_STEP_NM = 0.5;
/** Maximum total interpolated samples across a route to bound CPU work on long multi-point routes. */
export const MAX_ROUTE_SAMPLES = 4000;

export const TERRAIN_DISCLAIMER =
  "Terrain clearance check uses elevation grid only; it is not an obstacle check.";

/** Special use and special-rule airspace kinds checked directly alongside classAt(). */
export const SPECIAL_CROSSING_KINDS: readonly Kind[] = [
  "R",
  "P",
  "W",
  "MOA",
  "A",
  "TFR",
  "SFRA",
  "NSA",
  "TRSA",
  "SATR",
];
const SPECIAL_KIND_SET = new Set<Kind>(SPECIAL_CROSSING_KINDS);

export type RoutePointKind = "airport" | "waypoint" | "custom";

export type RoutePoint = {
  id?: string;
  name: string;
  lat: number;
  lon: number;
  kind: RoutePointKind;
  elevFt?: number;
  /** Magnetic variation in degrees, east positive (+E / -W), matching ARINC 424 / cifp.ts. */
  variationDeg?: number;
};

export type RouteRules = "vfr" | "ifr";

export type RoutePlan = {
  points: RoutePoint[];
  rules: RouteRules;
  cruiseFt: number;
  /** Optional per-leg cruise altitude override (length = points.length - 1; null uses cruiseFt). */
  legAlts?: (number | null)[];
  tasKt: number;
  /** Meteorological wind direction (degrees true the wind is blowing FROM). */
  windDirDeg: number;
  windKt: number;
  gph: number;
  climbFpm?: number;
  descentFpm?: number;
};

export type RouteLookupData = {
  airports: (Pick<Airport, "id" | "name" | "lat" | "lon" | "elev"> & { variation?: number })[];
  waypoints: Pick<Waypoint, "name" | "lat" | "lon" | "ft">[];
  airways?: Airway[];
};

export type TerrainSampler = Int16Array | null | ((lat: number, lon: number) => number);

export type ParsedRoute = {
  points: RoutePoint[];
  /** Published airway MEA (ft MSL) for each leg i -> i+1 from expanded airways, else null. */
  airwayMeaByLeg: (number | null)[];
  /** Airway identifier for each leg i -> i+1 when expanded from an airway, else null. */
  airwayNameByLeg: (string | null)[];
  /** Tokens that could not be resolved or expanded (never guessed). */
  unresolved: string[];
};

export type WindTriangleResult = {
  courseDeg: number;
  /** Wind correction angle in degrees (+ right, - left). */
  wcaDeg: number;
  trueHeadingDeg: number;
  /** Magnetic heading when variationDeg was provided, else null. */
  magneticHeadingDeg: number | null;
  /** Heading to display: magnetic when available, else true (until Step 5). */
  headingDeg: number;
  headingRef: "magnetic" | "true";
  gsKt: number;
  /** Positive for headwind, negative for tailwind. */
  headwindKt: number;
  /** Positive for crosswind from the right, negative from the left. */
  crosswindKt: number;
};

export type CruisingAltitudeCheck = {
  ok: boolean;
  rule: "91.159" | "91.179";
  exempt: boolean;
  hemisphere: "east" | "west";
  courseRef: "magnetic" | "true";
  belowMea: boolean;
  meaFt: number | null;
  suggestedFt: number | null;
  notes: string[];
  note: string | null;
};

export type RouteLeg = {
  index: number;
  from: RoutePoint;
  to: RoutePoint;
  distanceNm: number;
  trueCourseDeg: number;
  magneticCourseDeg: number | null;
  courseRef: "magnetic" | "true";
  variationDeg: number | null;
  altitudeFt: number;
  airwayName: string | null;
  airwayMeaFt: number | null;
  wind: WindTriangleResult | null;
  /** True heading (or magnetic when variation is known); null when wind has no solution. */
  headingDeg: number | null;
  headingRef: "magnetic" | "true";
  gsKt: number | null;
  /** Leg duration in hours (cruise figures), or null when wind has no solution. */
  hours: number | null;
  /** Leg duration in minutes (cruise figures), or null when wind has no solution. */
  minutes: number | null;
  /** Leg fuel burn in gallons (cruise figures), or null when wind has no solution. */
  fuelGal: number | null;
  altitudeCheck: CruisingAltitudeCheck;
};

export type PlannedRoute = {
  legs: RouteLeg[];
  totalNm: number;
  totalHours: number | null;
  totalMinutes: number | null;
  totalFuelGal: number | null;
  /** True when all legs have valid wind-triangle solutions (and at least one leg exists). */
  valid: boolean;
  headingRef: "magnetic" | "true";
};

export type PlanRouteOptions = {
  /** Optional MEA (ft MSL) per leg (e.g. from parseTypedRoute). */
  airwayMeaByLeg?: (number | null)[];
  /** Optional airway name per leg (e.g. from parseTypedRoute). */
  airwayNameByLeg?: (string | null)[];
  /** Optional lookup data to match consecutive airway fixes and nearest airport variation. */
  data?: RouteLookupData;
  /** Optional per-leg max ground elevation (ft MSL) for 14 CFR 91.159 3,000 ft AGL check. */
  maxGroundByLeg?: number[];
};

export type CrossingKind = Kind | "CLASS_A";

export type AirspaceRequirements = {
  clearance: boolean;
  radio: boolean;
  transponder: boolean;
};

export type AirspaceCrossing = {
  id: string;
  kind: CrossingKind;
  name: string;
  isSpecialUse: boolean;
  floorText: string;
  ceilingText: string;
  /** Numeric airspace floor (ft MSL at sampled crossing), when available. */
  floorFt?: number;
  /** Numeric airspace ceiling (ft MSL at sampled crossing), when available. */
  ceilingFt?: number;
  entryNm: number;
  exitNm: number;
  legs: number[];
  requirements: AirspaceRequirements;
};

export type RouteProfileSample = {
  distNm: number;
  legIndex: number;
  lat: number;
  lon: number;
  groundFt: number;
  maxGroundFt: number;
  /** Planned vertical path altitude (ft MSL), including estimated climb/descent ramps. */
  plannedFt: number;
  /** Target leg cruise altitude (ft MSL). */
  cruiseFt: number;
  phase: "climb" | "cruise" | "descent";
  meaFt: number | null;
  clearanceFt: number;
  terrainWarning: boolean;
};

export type TerrainWarningSegment = {
  legIndex: number;
  startNm: number;
  endNm: number;
  minClearanceFt: number;
  maxTerrainFt: number;
  plannedFt: number;
  /** Always true: elevation-grid terrain clearance is not an obstacle check. */
  notObstacleCheck: true;
  note: string;
};

export type RouteProfileResult = {
  samples: RouteProfileSample[];
  /** Compact tuple array [distNm, groundFt, maxGroundFt, plannedFt, meaFt] for SVG profile rendering. */
  tuples: [distNm: number, groundFt: number, maxGroundFt: number, plannedFt: number, meaFt: number | null][];
  maxGroundFt: number;
  maxGroundByLeg: number[];
  minClearanceFt: number;
  terrainWarnings: TerrainWarningSegment[];
  hasTerrainWarning: boolean;
  /** Always true per spec: elevation-grid clearance is never an obstacle check. */
  notObstacleCheck: true;
  disclaimer: string;
  climbFtPerNm: number;
  descentFtPerNm: number;
  /** Effective horizontal sampling interval actually used (NM). */
  sampleStepNm: number;
  /** True when MAX_ROUTE_SAMPLES widened the sampling step beyond the requested stepNm. */
  stepWidened: boolean;
};

export type RouteCrossingsResult = {
  crossings: AirspaceCrossing[];
  profile: RouteProfileResult;
  /** Effective horizontal sampling interval actually used (NM). */
  sampleStepNm: number;
  /** True when MAX_ROUTE_SAMPLES widened the sampling step beyond the requested stepNm. */
  stepWidened: boolean;
};

export type SampleRouteOptions = {
  /** Sampling spacing along geodesic legs in NM (default 0.5 NM). */
  stepNm?: number;
  /** Optional conservative cell-maximum terrain grid or sampler for terrain clearance. */
  maxGrid?: TerrainSampler;
  /** Optional per-leg airway MEA (ft MSL) to embed into profile samples. */
  airwayMeaByLeg?: (number | null)[];
  /** Include estimated climb/descent ramps at airport endpoints (default true). */
  includeClimbDescent?: boolean;
};

/** Normalize an angle in degrees to [0, 360). */
export function norm360(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r === 0 ? 0 : r;
}

/** Normalize longitude into an area's extended-western branch (e.g. Alaska bounds.w < -180). */
function lonInBounds(lon: number, bounds?: Bounds): number {
  if (bounds && bounds.w < -180 && lon > bounds.e) return lon - 360;
  return lon;
}

function sampleElevation(data: AirspaceFile, sampler: TerrainSampler, lat: number, lon: number): number {
  if (typeof sampler === "function") return sampler(lat, lon);
  return groundFt(data, sampler, lat, lonInBounds(lon, data.bounds));
}

/**
 * Resolve a single route token against airports and waypoints.
 * Lookup order:
 * 1. Exact airport ID (e.g. KCHD, F70, KVNY).
 * 2. Exact waypoint name (e.g. PDZ, VNY, DARTS), preferring nearest to `prev` when repeated.
 * 3. US 3-letter airport shorthand ("K" + 3 letters, e.g. CHD -> KCHD).
 */
export function resolvePoint(
  token: string,
  data: RouteLookupData,
  prev?: Pick<RoutePoint, "lat" | "lon"> | null,
): RoutePoint | null {
  const raw = token.trim().toUpperCase();
  if (!raw) return null;

  const exactAirport = data.airports.find((a) => a.id.toUpperCase() === raw);
  if (exactAirport) {
    return {
      id: exactAirport.id,
      name: exactAirport.name || exactAirport.id,
      lat: exactAirport.lat,
      lon: exactAirport.lon,
      kind: "airport",
      elevFt: exactAirport.elev,
      ...(exactAirport.variation !== undefined ? { variationDeg: exactAirport.variation } : {}),
    };
  }

  const wpMatches = data.waypoints.filter((w) => w.name.toUpperCase() === raw);
  if (wpMatches.length > 0) {
    let best = wpMatches[0];
    if (wpMatches.length > 1 && prev) {
      let bestDist = geodesicNm(prev.lat, prev.lon, best.lat, best.lon);
      for (let i = 1; i < wpMatches.length; i++) {
        const d = geodesicNm(prev.lat, prev.lon, wpMatches[i].lat, wpMatches[i].lon);
        if (d < bestDist) {
          bestDist = d;
          best = wpMatches[i];
        }
      }
    }
    return {
      id: best.name,
      name: best.name,
      lat: best.lat,
      lon: best.lon,
      kind: "waypoint",
    };
  }

  if (/^[A-Z0-9]{3}$/.test(raw)) {
    const kId = `K${raw}`;
    const kAirport = data.airports.find((a) => a.id.toUpperCase() === kId);
    if (kAirport) {
      return {
        id: kAirport.id,
        name: kAirport.name || kAirport.id,
        lat: kAirport.lat,
        lon: kAirport.lon,
        kind: "airport",
        elevFt: kAirport.elev,
        ...(kAirport.variation !== undefined ? { variationDeg: kAirport.variation } : {}),
      };
    }
  }

  return null;
}

type AirwayNode = {
  key: string;
  lat: number;
  lon: number;
  point: RoutePoint;
};

type AirwayEdge = {
  to: string;
  distNm: number;
  meaFt: number | null;
};

const WAYPOINT_SNAP_NM = 0.08;

function nodeKey(lat: number, lon: number): string {
  return `${Math.round(lat * 1e4)},${Math.round(lon * 1e4)}`;
}

function pointForCoord(lat: number, lon: number, waypoints: Pick<Waypoint, "name" | "lat" | "lon" | "ft">[]): RoutePoint {
  let best: Pick<Waypoint, "name" | "lat" | "lon" | "ft"> | null = null;
  let bestDist = WAYPOINT_SNAP_NM;
  for (const w of waypoints) {
    if (Math.abs(w.lat - lat) > 0.02) continue;
    const d = geodesicNm(lat, lon, w.lat, w.lon);
    if (d < bestDist) {
      bestDist = d;
      best = w;
    }
  }
  if (best) {
    return { id: best.name, name: best.name, lat: best.lat, lon: best.lon, kind: "waypoint" };
  }
  return {
    name: `${lat.toFixed(3)},${lon.toFixed(3)}`,
    lat,
    lon,
    kind: "custom",
  };
}

/**
 * Expand an airway between `entry` and `exit` fixes using shortest path on the airway's leg graph
 * (supports both forward and reverse directions). Returns null if either fix is not on the airway
 * or no connected chain joins them on that airway.
 */
function expandAirwaySegment(
  airway: Airway,
  entry: RoutePoint,
  exit: RoutePoint,
  waypoints: Pick<Waypoint, "name" | "lat" | "lon" | "ft">[],
): { points: RoutePoint[]; meas: (number | null)[] } | null {
  const nodes = new Map<string, AirwayNode>();
  const adj = new Map<string, AirwayEdge[]>();

  const ensureNode = (lat: number, lon: number): string => {
    const k = nodeKey(lat, lon);
    if (!nodes.has(k)) {
      nodes.set(k, { key: k, lat, lon, point: pointForCoord(lat, lon, waypoints) });
      adj.set(k, []);
    }
    return k;
  };

  for (const leg of airway.legs) {
    if (leg.pts.length < 2) continue;
    const a = leg.pts[0];
    const b = leg.pts[leg.pts.length - 1];
    const ka = ensureNode(a[0], a[1]);
    const kb = ensureNode(b[0], b[1]);
    if (ka === kb) continue;
    const distNm = geodesicNm(a[0], a[1], b[0], b[1]);
    adj.get(ka)!.push({ to: kb, distNm, meaFt: leg.ft });
    adj.get(kb)!.push({ to: ka, distNm, meaFt: leg.ft });
  }

  const findNearestNode = (pt: RoutePoint): string | null => {
    let bestKey: string | null = null;
    let bestDist = WAYPOINT_SNAP_NM;
    for (const n of nodes.values()) {
      const d = geodesicNm(pt.lat, pt.lon, n.lat, n.lon);
      if (d < bestDist) {
        bestDist = d;
        bestKey = n.key;
      }
    }
    return bestKey;
  };

  const startKey = findNearestNode(entry);
  const endKey = findNearestNode(exit);
  if (!startKey || !endKey || startKey === endKey) return null;

  // Dijkstra shortest path over airway legs (typically < 100 nodes per airway).
  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, { from: string; meaFt: number | null }>();
  const visited = new Set<string>();

  while (visited.size < nodes.size) {
    let cur: string | null = null;
    let curDist = Infinity;
    for (const [k, d] of dist) {
      if (!visited.has(k) && d < curDist) {
        cur = k;
        curDist = d;
      }
    }
    if (cur === null || cur === endKey) break;
    visited.add(cur);
    for (const edge of adj.get(cur) ?? []) {
      if (visited.has(edge.to)) continue;
      const nd = curDist + edge.distNm;
      if (nd < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nd);
        prev.set(edge.to, { from: cur, meaFt: edge.meaFt });
      }
    }
  }

  if (!prev.has(endKey)) return null;

  const keys: string[] = [];
  const meas: (number | null)[] = [];
  let cursor = endKey;
  while (cursor !== startKey) {
    keys.push(cursor);
    const step = prev.get(cursor)!;
    meas.push(step.meaFt);
    cursor = step.from;
  }
  keys.reverse();
  meas.reverse();

  const expandedPoints = keys.map((k, idx) =>
    idx === keys.length - 1 ? exit : nodes.get(k)!.point,
  );
  return { points: expandedPoints, meas };
}

/**
 * Find whether two consecutive route points form a direct published leg on any airway in `airways`.
 */
export function findAirwayLegMea(
  from: Pick<RoutePoint, "lat" | "lon">,
  to: Pick<RoutePoint, "lat" | "lon">,
  airways?: Airway[],
): { airway: string; meaFt: number | null } | null {
  if (!airways?.length) return null;
  for (const aw of airways) {
    for (const leg of aw.legs) {
      if (leg.pts.length < 2) continue;
      const a = leg.pts[0];
      const b = leg.pts[leg.pts.length - 1];
      const forward =
        geodesicNm(from.lat, from.lon, a[0], a[1]) < WAYPOINT_SNAP_NM &&
        geodesicNm(to.lat, to.lon, b[0], b[1]) < WAYPOINT_SNAP_NM;
      const reverse =
        geodesicNm(from.lat, from.lon, b[0], b[1]) < WAYPOINT_SNAP_NM &&
        geodesicNm(to.lat, to.lon, a[0], a[1]) < WAYPOINT_SNAP_NM;
      if (forward || reverse) return { airway: aw.name, meaFt: leg.ft };
    }
  }
  return null;
}

/**
 * Parse a whitespace-separated typed route string (e.g. "PDZ V186 VNY" or "KCHD KCGZ KTUS").
 * Expands airways from `data.airways` into their published fixes when entry and exit fixes lie
 * connected on that airway (forward or reverse). Any token that cannot be placed is returned in
 * `unresolved` and left out, never guessed.
 */
export function parseTypedRoute(text: string, data: RouteLookupData): ParsedRoute {
  const tokens = text
    .trim()
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const airwayByName = new Map<string, Airway>();
  for (const aw of data.airways ?? []) {
    airwayByName.set(aw.name.toUpperCase(), aw);
  }

  const points: RoutePoint[] = [];
  const airwayMeaByLeg: (number | null)[] = [];
  const airwayNameByLeg: (string | null)[] = [];
  const unresolved: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const raw = tokens[i];
    const upper = raw.toUpperCase();
    if (upper === "DCT") continue;

    const airway = airwayByName.get(upper);
    if (airway) {
      const entry = points.length > 0 ? points[points.length - 1] : null;
      const nextRaw = i + 1 < tokens.length ? tokens[i + 1] : null;
      const exit = nextRaw ? resolvePoint(nextRaw, data, entry) : null;
      if (entry && exit) {
        const expanded = expandAirwaySegment(airway, entry, exit, data.waypoints);
        if (expanded) {
          for (let k = 0; k < expanded.points.length; k++) {
            points.push(expanded.points[k]);
            airwayMeaByLeg.push(expanded.meas[k]);
            airwayNameByLeg.push(airway.name);
          }
          i++; // Consumed exit token.
          continue;
        }
      }
      // Could not expand airway without guessing: mark airway unresolved (next token still processed normally).
      unresolved.push(raw);
      continue;
    }

    const prev = points.length > 0 ? points[points.length - 1] : null;
    const pt = resolvePoint(raw, data, prev);
    if (!pt) {
      unresolved.push(raw);
      continue;
    }
    if (points.length > 0) {
      const match = findAirwayLegMea(points[points.length - 1], pt, data.airways);
      airwayMeaByLeg.push(match ? match.meaFt : null);
      airwayNameByLeg.push(match ? match.airway : null);
    }
    points.push(pt);
  }

  return { points, airwayMeaByLeg, airwayNameByLeg, unresolved };
}

/**
 * Exact aviation wind triangle solver.
 * - `courseDeg`: desired true course (degrees clockwise from north)
 * - `tasKt`: true airspeed in knots (must be > 0)
 * - `windDirDeg`: direction wind is blowing FROM (degrees true)
 * - `windKt`: wind speed in knots (>= 0)
 * - `variationDeg`: optional magnetic variation (+E / -W); when omitted, headingRef is "true"
 * Returns null whenever no valid heading/groundspeed solution exists (crosswind >= TAS or GS <= 0).
 */
export function windTriangle(
  courseDeg: number,
  tasKt: number,
  windDirDeg: number,
  windKt: number,
  variationDeg?: number,
): WindTriangleResult | null {
  if (
    !Number.isFinite(courseDeg) ||
    !Number.isFinite(tasKt) ||
    !Number.isFinite(windDirDeg) ||
    !Number.isFinite(windKt) ||
    tasKt <= 0 ||
    windKt < 0
  ) {
    return null;
  }

  const course = norm360(courseDeg);
  const rel = (norm360(windDirDeg) - course) * RAD;
  const crosswindKt = windKt * Math.sin(rel);
  const headwindKt = windKt * Math.cos(rel);

  const sinWca = crosswindKt / tasKt;
  if (Math.abs(sinWca) > 1) return null;

  const wcaRad = Math.asin(sinWca);
  const gsKt = tasKt * Math.cos(wcaRad) - headwindKt;
  if (!(gsKt > 1e-9)) return null;

  const wcaDeg = wcaRad * DEG || 0;
  const trueHeadingDeg = norm360(course + wcaDeg);
  const hasVar = variationDeg !== undefined && Number.isFinite(variationDeg);
  const magneticHeadingDeg = hasVar ? norm360(trueHeadingDeg - variationDeg) : null;

  return {
    courseDeg: course,
    wcaDeg,
    trueHeadingDeg,
    magneticHeadingDeg,
    headingDeg: magneticHeadingDeg ?? trueHeadingDeg,
    headingRef: hasVar ? "magnetic" : "true",
    gsKt,
    headwindKt: headwindKt || 0,
    crosswindKt: crosswindKt || 0,
  };
}

/**
 * Evaluate cruising altitude compliance under 14 CFR 91.159 (VFR) or 14 CFR 91.179 (IFR).
 * - VFR 91.159: applies above 3,000 ft AGL (`altitudeFt > maxGroundFt + 3000`) and below 18,000 ft MSL.
 *   0 to 179.9 deg -> odd thousands + 500 (3500, 5500, ..., 17500).
 *   180 to 359.9 deg -> even thousands + 500 (4500, 6500, ..., 16500).
 *   18,000 ft MSL and above is Class A (IFR only).
 * - IFR 91.179: below 18,000 ft MSL (and FL180-FL410):
 *   0 to 179.9 deg -> odd thousands (3000, 5000, ..., 17000; FL190+).
 *   180 to 359.9 deg -> even thousands (2000, 4000, ..., 16000; FL180+).
 *   Also flags planned altitude below a published airway MEA.
 */
export function cruisingAltitudeNote(params: {
  rules: RouteRules;
  altitudeFt: number;
  courseDeg: number;
  courseRef?: "magnetic" | "true";
  maxGroundFt?: number;
  airwayMeaFt?: number | null;
}): CruisingAltitudeCheck {
  const {
    rules,
    altitudeFt,
    courseDeg,
    courseRef = "true",
    maxGroundFt = 0,
    airwayMeaFt = null,
  } = params;

  const c = norm360(courseDeg);
  const hemisphere: "east" | "west" = c < 180 ? "east" : "west";
  const courseLabel = courseRef === "magnetic" ? "magnetic course" : "true course";
  const notes: string[] = [];

  if (rules === "vfr") {
    if (altitudeFt >= 18000) {
      const msg = "18,000 ft MSL and above is Class A airspace (IFR only; 14 CFR 91.135/91.159).";
      notes.push(msg);
      return {
        ok: false,
        rule: "91.159",
        exempt: false,
        hemisphere,
        courseRef,
        belowMea: false,
        meaFt: airwayMeaFt,
        suggestedFt: hemisphere === "east" ? 17500 : 16500,
        notes,
        note: msg,
      };
    }

    if (altitudeFt <= maxGroundFt + 3000) {
      return {
        ok: true,
        rule: "91.159",
        exempt: true,
        hemisphere,
        courseRef,
        belowMea: false,
        meaFt: airwayMeaFt,
        suggestedFt: null,
        notes,
        note: null,
      };
    }

    const isHalfThousand = Math.abs((altitudeFt % 1000) - 500) < 1e-6;
    const thousandDigit = Math.floor(altitudeFt / 1000);
    const matchesHemisphere =
      isHalfThousand &&
      (hemisphere === "east" ? thousandDigit % 2 === 1 : thousandDigit % 2 === 0);

    if (matchesHemisphere) {
      return {
        ok: true,
        rule: "91.159",
        exempt: false,
        hemisphere,
        courseRef,
        belowMea: false,
        meaFt: airwayMeaFt,
        suggestedFt: null,
        notes,
        note: null,
      };
    }

    const suggestedFt = nearestValidVfrAltitude(altitudeFt, hemisphere, maxGroundFt);
    const parityText = hemisphere === "east" ? "odd thousands + 500 (e.g. 3,500, 5,500)" : "even thousands + 500 (e.g. 4,500, 6,500)";
    const rangeText = hemisphere === "east" ? "000-179 deg" : "180-359 deg";
    const msg = `14 CFR 91.159 VFR cruising altitude for ${rangeText} (${courseLabel}) above 3,000 ft AGL requires ${parityText}.`;
    notes.push(msg);
    return {
      ok: false,
      rule: "91.159",
      exempt: false,
      hemisphere,
      courseRef,
      belowMea: false,
      meaFt: airwayMeaFt,
      suggestedFt,
      notes,
      note: msg,
    };
  }

  // IFR: 14 CFR 91.179
  const belowMea = airwayMeaFt !== null && altitudeFt < airwayMeaFt;
  if (belowMea) {
    notes.push(`Planned altitude (${Math.round(altitudeFt).toLocaleString("en-US")} ft) is below airway MEA (${Math.round(airwayMeaFt!).toLocaleString("en-US")} ft MSL).`);
  }

  let matchesIfr = false;
  if (altitudeFt > 0 && altitudeFt <= 41000) {
    const isWholeThousand = Math.abs(altitudeFt % 1000) < 1e-6;
    const thousandDigit = Math.round(altitudeFt / 1000);
    matchesIfr =
      isWholeThousand &&
      (hemisphere === "east" ? thousandDigit % 2 === 1 : thousandDigit % 2 === 0);
  } else if (altitudeFt > 41000) {
    // Above FL410: 4,000 ft intervals (FL450 east, FL430 west).
    const isWholeThousand = Math.abs(altitudeFt % 1000) < 1e-6;
    const thousandDigit = Math.round(altitudeFt / 1000);
    matchesIfr =
      isWholeThousand &&
      (hemisphere === "east" ? (thousandDigit - 45) % 4 === 0 : (thousandDigit - 43) % 4 === 0);
  }

  const minFloor = airwayMeaFt ?? 0;
  let suggestedFt: number | null = null;
  if (!matchesIfr) {
    const parityText = hemisphere === "east" ? "odd thousands (e.g. 3,000, 5,000)" : "even thousands (e.g. 4,000, 6,000)";
    const rangeText = hemisphere === "east" ? "000-179 deg" : "180-359 deg";
    notes.push(`14 CFR 91.179 IFR cruising altitude for ${rangeText} (${courseLabel}) requires ${parityText}.`);
    suggestedFt = nearestValidIfrAltitude(Math.max(altitudeFt, minFloor), hemisphere, airwayMeaFt);
  } else if (belowMea) {
    suggestedFt = nearestValidIfrAltitude(minFloor, hemisphere, airwayMeaFt);
  }

  return {
    ok: matchesIfr && !belowMea,
    rule: "91.179",
    exempt: false,
    hemisphere,
    courseRef,
    belowMea,
    meaFt: airwayMeaFt,
    suggestedFt,
    notes,
    note: notes.length ? notes.join(" ") : null,
  };
}

function nearestValidVfrAltitude(altFt: number, hemisphere: "east" | "west", maxGroundFt: number): number {
  const candidates: number[] = [];
  const start = hemisphere === "east" ? 3500 : 4500;
  for (let a = start; a < 18000; a += 2000) {
    if (a > maxGroundFt + 3000) candidates.push(a);
  }
  if (!candidates.length) return hemisphere === "east" ? 17500 : 16500;
  return candidates.reduce((best, cur) => (Math.abs(cur - altFt) < Math.abs(best - altFt) ? cur : best));
}

function nearestValidIfrAltitude(altFt: number, hemisphere: "east" | "west", minFloorFt: number | null = null): number {
  const start = hemisphere === "east" ? 1000 : 2000;
  const candidates: number[] = [];
  for (let a = start; a <= 41000; a += 2000) {
    if (minFloorFt === null || a >= minFloorFt) candidates.push(a);
  }
  for (let a = hemisphere === "east" ? 45000 : 43000; a <= 60000; a += 4000) {
    if (minFloorFt === null || a >= minFloorFt) candidates.push(a);
  }
  if (!candidates.length) return hemisphere === "east" ? 17000 : 16000;
  return candidates.reduce((best, cur) => (Math.abs(cur - altFt) < Math.abs(best - altFt) ? cur : best));
}

function legVariation(from: RoutePoint, to: RoutePoint, data?: RouteLookupData): number | undefined {
  if (from.variationDeg !== undefined && to.variationDeg !== undefined) {
    return (from.variationDeg + to.variationDeg) / 2;
  }
  if (from.variationDeg !== undefined) return from.variationDeg;
  if (to.variationDeg !== undefined) return to.variationDeg;
  if (!data?.airports?.length) return undefined;

  // Step 5 readiness: if airports carry variation, pick the airport nearest the leg midpoint.
  const inv = geodesicInverse(from.lat, from.lon, to.lat, to.lon);
  const [midLat, midLon] = geodesicDirect(from.lat, from.lon, inv.azimuth, inv.nm * 0.5);
  let bestVar: number | undefined;
  let bestDist = Infinity;
  for (const a of data.airports) {
    if (a.variation === undefined || !Number.isFinite(a.variation)) continue;
    const d = geodesicNm(midLat, midLon, a.lat, a.lon);
    if (d < bestDist) {
      bestDist = d;
      bestVar = a.variation;
    }
  }
  return bestVar;
}

/**
 * Compute geodesic leg distances, true/magnetic courses, wind triangles, leg times, fuel burn,
 * cruising altitude advisories, and route totals. Uses cruise figures for time and fuel.
 */
export function planRoute(plan: RoutePlan, options: PlanRouteOptions = {}): PlannedRoute {
  const legs: RouteLeg[] = [];
  let totalNm = 0;
  let totalHours = 0;
  let totalFuelGal = 0;
  let allValid = plan.points.length >= 2;
  let anyMagnetic = false;
  let allMagnetic = plan.points.length >= 2;

  for (let i = 0; i + 1 < plan.points.length; i++) {
    const from = plan.points[i];
    const to = plan.points[i + 1];
    const { nm, azimuth } = geodesicInverse(from.lat, from.lon, to.lat, to.lon);
    const altitudeFt = plan.legAlts?.[i] ?? plan.cruiseFt;
    const variationDeg = legVariation(from, to, options.data);
    const hasVar = variationDeg !== undefined && Number.isFinite(variationDeg);
    if (hasVar) anyMagnetic = true;
    else allMagnetic = false;

    const courseRef: "magnetic" | "true" = hasVar ? "magnetic" : "true";
    const magneticCourseDeg = hasVar ? norm360(azimuth - variationDeg) : null;

    let airwayMeaFt = options.airwayMeaByLeg?.[i] ?? null;
    let airwayName = options.airwayNameByLeg?.[i] ?? null;
    if (airwayMeaFt === null && airwayName === null && options.data?.airways) {
      const match = findAirwayLegMea(from, to, options.data.airways);
      if (match) {
        airwayMeaFt = match.meaFt;
        airwayName = match.airway;
      }
    }

    const wind = windTriangle(azimuth, plan.tasKt, plan.windDirDeg, plan.windKt, variationDeg);
    const hours = wind ? nm / wind.gsKt : null;
    const minutes = hours !== null ? hours * 60 : null;
    const fuelGal = hours !== null && Number.isFinite(plan.gph) && plan.gph >= 0 ? hours * plan.gph : null;

    if (!wind || hours === null || fuelGal === null) {
      allValid = false;
    } else {
      totalHours += hours;
      totalFuelGal += fuelGal;
    }
    totalNm += nm;

    const maxGroundFt =
      options.maxGroundByLeg?.[i] ??
      Math.max(from.elevFt ?? 0, to.elevFt ?? 0);

    const altitudeCheck = cruisingAltitudeNote({
      rules: plan.rules,
      altitudeFt,
      courseDeg: magneticCourseDeg ?? azimuth,
      courseRef,
      maxGroundFt,
      airwayMeaFt,
    });

    legs.push({
      index: i,
      from,
      to,
      distanceNm: nm,
      trueCourseDeg: azimuth,
      magneticCourseDeg,
      courseRef,
      variationDeg: hasVar ? variationDeg : null,
      altitudeFt,
      airwayName,
      airwayMeaFt,
      wind,
      headingDeg: wind ? wind.headingDeg : null,
      headingRef: courseRef,
      gsKt: wind ? wind.gsKt : null,
      hours,
      minutes,
      fuelGal,
      altitudeCheck,
    });
  }

  return {
    legs,
    totalNm,
    totalHours: allValid ? totalHours : null,
    totalMinutes: allValid ? totalHours * 60 : null,
    totalFuelGal: allValid ? totalFuelGal : null,
    valid: allValid,
    headingRef: anyMagnetic && allMagnetic ? "magnetic" : "true",
  };
}

function resolveClimbDescentGradients(plan: RoutePlan): { climbFtPerNm: number; descentFtPerNm: number } {
  const tas = plan.tasKt > 0 && Number.isFinite(plan.tasKt) ? plan.tasKt : 100;
  const climbFtPerNm =
    plan.climbFpm !== undefined && plan.climbFpm > 0 && Number.isFinite(plan.climbFpm)
      ? (plan.climbFpm * 60) / tas
      : DEFAULT_CLIMB_FT_PER_NM;
  const descentFtPerNm =
    plan.descentFpm !== undefined && plan.descentFpm > 0 && Number.isFinite(plan.descentFpm)
      ? (plan.descentFpm * 60) / tas
      : DEFAULT_DESCENT_FT_PER_NM;
  return { climbFtPerNm, descentFtPerNm };
}

/**
 * Sample vertical elevation profile and terrain clearance along WGS84 geodesic legs.
 * Flags segments where the planned profile is below 1,000 ft above terrain (excluding normal
 * terminal takeoff/landing climb/descent within the airport 1,000 ft AGL envelope unless terrain
 * rises above the flight path). Always sets `notObstacleCheck: true`.
 */
export function sampleRouteProfile(
  plan: RoutePlan,
  data: AirspaceFile,
  grid: TerrainSampler,
  options: SampleRouteOptions = {},
): RouteProfileResult {
  const requestedStepNm = options.stepNm && options.stepNm > 0 ? options.stepNm : DEFAULT_SAMPLE_STEP_NM;
  const includeClimbDescent = options.includeClimbDescent ?? true;
  const { climbFtPerNm, descentFtPerNm } = resolveClimbDescentGradients(plan);
  const maxSampler = options.maxGrid ?? grid;

  const legMeta: {
    distNm: number;
    azimuth: number;
    startDistNm: number;
    cruiseFt: number;
    meaFt: number | null;
  }[] = [];

  let totalNm = 0;
  for (let i = 0; i + 1 < plan.points.length; i++) {
    const a = plan.points[i];
    const b = plan.points[i + 1];
    const { nm, azimuth } = geodesicInverse(a.lat, a.lon, b.lat, b.lon);
    legMeta.push({
      distNm: nm,
      azimuth,
      startDistNm: totalNm,
      cruiseFt: plan.legAlts?.[i] ?? plan.cruiseFt,
      meaFt: options.airwayMeaByLeg?.[i] ?? null,
    });
    totalNm += nm;
  }
  const widenedStepNm = totalNm > 0 ? totalNm / MAX_ROUTE_SAMPLES : requestedStepNm;
  const stepWidened = widenedStepNm > requestedStepNm + 1e-12;
  const stepNm = stepWidened ? widenedStepNm : requestedStepNm;

  const startPt = plan.points[0];
  const endPt = plan.points[plan.points.length - 1];
  const startIsAirport = includeClimbDescent && startPt?.kind === "airport";
  const endIsAirport = includeClimbDescent && endPt?.kind === "airport";
  const depElevFt = startPt ? (startPt.elevFt ?? sampleElevation(data, grid, startPt.lat, startPt.lon)) : data.ground;
  const arrElevFt = endPt ? (endPt.elevFt ?? sampleElevation(data, grid, endPt.lat, endPt.lon)) : data.ground;

  // Terminal climb/descent exemption distance (only while climbing out of / descending into an airport).
  const depTerminalNm = startIsAirport ? TERRAIN_CLEARANCE_FT / climbFtPerNm : 0;
  const arrTerminalNm = endIsAirport ? TERRAIN_CLEARANCE_FT / descentFtPerNm : 0;

  const samples: RouteProfileSample[] = [];
  const tuples: RouteProfileResult["tuples"] = [];
  const maxGroundByLeg: number[] = legMeta.map(() => -Infinity);
  const terrainWarnings: TerrainWarningSegment[] = [];
  let activeWarning: TerrainWarningSegment | null = null;
  let overallMaxGround = -Infinity;
  let minClearanceFt = Infinity;

  for (let i = 0; i < legMeta.length; i++) {
    const meta = legMeta[i];
    const from = plan.points[i];
    const to = plan.points[i + 1];
    const steps = Math.max(1, Math.ceil(meta.distNm / stepNm));

    for (let s = 0; s <= steps; s++) {
      const isSharedJunction = i > 0 && s === 0;
      const frac = s / steps;
      const alongLegNm = meta.distNm * frac;
      const distNm = meta.startDistNm + alongLegNm;
      const distToEndNm = Math.max(0, totalNm - distNm);

      let lat: number;
      let lon: number;
      if (s === 0) {
        lat = from.lat;
        lon = from.lon;
      } else if (s === steps) {
        lat = to.lat;
        lon = to.lon;
      } else {
        const [dLat, dLon] = geodesicDirect(from.lat, from.lon, meta.azimuth, alongLegNm);
        lat = dLat;
        lon = unwrapLonNear(dLon, from.lon);
      }

      const prevSample = isSharedJunction && samples.length > 0 ? samples[samples.length - 1] : null;
      const gFt = prevSample ? prevSample.groundFt : sampleElevation(data, grid, lat, lon);
      const mgFt = prevSample
        ? prevSample.maxGroundFt
        : Math.max(gFt, sampleElevation(data, maxSampler, lat, lon));
      if (mgFt > maxGroundByLeg[i]) maxGroundByLeg[i] = mgFt;
      if (mgFt > overallMaxGround) overallMaxGround = mgFt;

      // Planned altitude with optional departure climb & arrival descent ramps.
      let plannedFt = meta.cruiseFt;
      let phase: "climb" | "cruise" | "descent" = "cruise";
      if (startIsAirport && depElevFt < meta.cruiseFt) {
        const climbCap = depElevFt + distNm * climbFtPerNm;
        if (climbCap < plannedFt) {
          plannedFt = climbCap;
          phase = "climb";
        }
      }
      if (endIsAirport && arrElevFt < meta.cruiseFt) {
        const descCap = arrElevFt + distToEndNm * descentFtPerNm;
        if (descCap < plannedFt) {
          plannedFt = descCap;
          phase = "descent";
        }
      }

      const clearanceFt = plannedFt - mgFt;
      if (clearanceFt < minClearanceFt) minClearanceFt = clearanceFt;

      const inDepRamp = startIsAirport && phase === "climb" && distNm <= depTerminalNm && plannedFt >= gFt;
      const inArrRamp = endIsAirport && phase === "descent" && distToEndNm <= arrTerminalNm && plannedFt >= gFt;
      const terrainWarning =
        plannedFt < mgFt || (!inDepRamp && !inArrRamp && plannedFt < mgFt + TERRAIN_CLEARANCE_FT);

      // Update per-leg contiguous terrain-warning segments (including shared leg junction vertices).
      if (terrainWarning) {
        if (!activeWarning || activeWarning.legIndex !== i) {
          if (activeWarning) terrainWarnings.push(activeWarning);
          activeWarning = {
            legIndex: i,
            startNm: distNm,
            endNm: distNm,
            minClearanceFt: clearanceFt,
            maxTerrainFt: mgFt,
            plannedFt,
            notObstacleCheck: true,
            note: "",
          };
        } else {
          activeWarning.endNm = distNm;
          if (clearanceFt < activeWarning.minClearanceFt) {
            activeWarning.minClearanceFt = clearanceFt;
            activeWarning.plannedFt = plannedFt;
          }
          if (mgFt > activeWarning.maxTerrainFt) activeWarning.maxTerrainFt = mgFt;
        }
      } else if (activeWarning) {
        terrainWarnings.push(activeWarning);
        activeWarning = null;
      }

      // Avoid duplicating interior leg junction points at identical distance in plotted series.
      if (isSharedJunction) continue;

      samples.push({
        distNm,
        legIndex: i,
        lat,
        lon,
        groundFt: gFt,
        maxGroundFt: mgFt,
        plannedFt,
        cruiseFt: meta.cruiseFt,
        phase,
        meaFt: meta.meaFt,
        clearanceFt,
        terrainWarning,
      });
      tuples.push([distNm, gFt, mgFt, plannedFt, meta.meaFt]);
    }
  }
  if (activeWarning) terrainWarnings.push(activeWarning);

  for (const w of terrainWarnings) {
    const clr = Math.round(w.minClearanceFt);
    const terr = Math.round(w.maxTerrainFt).toLocaleString("en-US");
    w.note =
      clr <= 0
        ? `Planned altitude intersects terrain (up to ${terr} ft MSL). ${TERRAIN_DISCLAIMER}`
        : `Less than ${TERRAIN_CLEARANCE_FT.toLocaleString("en-US")} ft above terrain (min ${clr.toLocaleString("en-US")} ft AGL over ${terr} ft MSL). ${TERRAIN_DISCLAIMER}`;
  }

  return {
    samples,
    tuples,
    maxGroundFt: Number.isFinite(overallMaxGround) ? overallMaxGround : data.ground,
    maxGroundByLeg: maxGroundByLeg.map((v) => (Number.isFinite(v) ? v : data.ground)),
    minClearanceFt: Number.isFinite(minClearanceFt) ? minClearanceFt : 0,
    terrainWarnings,
    hasTerrainWarning: terrainWarnings.length > 0,
    notObstacleCheck: true,
    disclaimer: TERRAIN_DISCLAIMER,
    climbFtPerNm,
    descentFtPerNm,
    sampleStepNm: stepNm,
    stepWidened,
  };
}

function mergeRequirements(a: AirspaceRequirements, b: AirspaceRequirements): AirspaceRequirements {
  return {
    clearance: a.clearance || b.clearance,
    radio: a.radio || b.radio,
    transponder: a.transponder || b.transponder,
  };
}

/**
 * Sample airspace and Special Use Airspace crossings along the planned 3D route profile.
 * Samples both `classAt()` / `needs()` (for Class A, B, C, D, surface E) AND direct polygon/altitude
 * tests against all SUA and special areas (R, P, W, MOA, A, TFR, SFRA, NSA, TRSA, SATR).
 * Returns deduplicated crossings in route order alongside the full terrain/elevation profile.
 */
export function sampleRouteCrossings(
  plan: RoutePlan,
  data: AirspaceFile,
  grid: TerrainSampler,
  options: SampleRouteOptions = {},
): RouteCrossingsResult {
  const profile = sampleRouteProfile(plan, data, grid, options);
  const areaById = new Map<string, Area>();
  for (const a of data.areas) areaById.set(a.id, a);

  const crossings: AirspaceCrossing[] = [];
  const activeById = new Map<string, { entry: AirspaceCrossing; lastIdx: number }>();

  const record = (
    id: string,
    kind: CrossingKind,
    name: string,
    isSpecialUse: boolean,
    floorText: string,
    ceilingText: string,
    distNm: number,
    legIndex: number,
    sampleIdx: number,
    req: AirspaceRequirements,
    floorFt?: number,
    ceilingFt?: number,
  ) => {
    const existing = activeById.get(id);
    if (existing && sampleIdx - existing.lastIdx <= 1) {
      existing.entry.exitNm = Math.max(existing.entry.exitNm, distNm);
      if (!existing.entry.legs.includes(legIndex)) existing.entry.legs.push(legIndex);
      existing.entry.requirements = mergeRequirements(existing.entry.requirements, req);
      if (floorFt !== undefined) {
        existing.entry.floorFt =
          existing.entry.floorFt !== undefined ? Math.min(existing.entry.floorFt, floorFt) : floorFt;
      }
      if (ceilingFt !== undefined) {
        existing.entry.ceilingFt =
          existing.entry.ceilingFt !== undefined ? Math.max(existing.entry.ceilingFt, ceilingFt) : ceilingFt;
      }
      existing.lastIdx = sampleIdx;
    } else {
      const entry: AirspaceCrossing = {
        id,
        kind,
        name,
        isSpecialUse,
        floorText,
        ceilingText,
        ...(floorFt !== undefined ? { floorFt } : {}),
        ...(ceilingFt !== undefined ? { ceilingFt } : {}),
        entryNm: distNm,
        exitNm: distNm,
        legs: [legIndex],
        requirements: { ...req },
      };
      activeById.set(id, { entry, lastIdx: sampleIdx });
      crossings.push(entry);
    }
  };

  for (let sampleIdx = 0; sampleIdx < profile.samples.length; sampleIdx++) {
    const smp = profile.samples[sampleIdx];
    const qLon = lonInBounds(smp.lon, data.bounds);
    const cls: Class = classAt(data, grid, smp.lat, qLon, smp.plannedFt);
    const req = needs(cls, smp.plannedFt);

    if (cls.kind === "A") {
      record(
        "class-a",
        "CLASS_A",
        "Class A",
        false,
        "18,000",
        "FL600",
        smp.distNm,
        smp.legIndex,
        sampleIdx,
        req,
        18000,
        60000,
      );
    } else if (cls.area) {
      const area = areaById.get(cls.area);
      if (area) {
        const gRef = groundOf(area, data);
        const lo = floorFtAt(area, smp.groundFt, gRef);
        const hi = ceilingFtAt(area, smp.groundFt);
        record(
          area.id,
          area.kind,
          area.name,
          false,
          areaFloorText(area, gRef),
          areaCeilingText(area, gRef),
          smp.distNm,
          smp.legIndex,
          sampleIdx,
          req,
          lo,
          hi,
        );
      }
    }

    for (const area of areasAt(data, smp.lat, qLon)) {
      if (!SPECIAL_KIND_SET.has(area.kind)) continue;
      const gRef = groundOf(area, data);
      const lo = floorFtAt(area, smp.groundFt, gRef);
      const hi = ceilingFtAt(area, smp.groundFt);
      if (lo <= smp.plannedFt && smp.plannedFt < hi) {
        record(
          area.id,
          area.kind,
          area.name,
          true,
          areaFloorText(area, gRef),
          areaCeilingText(area, gRef),
          smp.distNm,
          smp.legIndex,
          sampleIdx,
          req,
          lo,
          hi,
        );
      }
    }
  }

  return {
    crossings,
    profile,
    sampleStepNm: profile.sampleStepNm,
    stepWidened: profile.stepWidened,
  };
}

// --- Untrusted URL parameter serialization (`?route=...`) ---

const MAX_ENCODED_LEN = 8192;
const KIND_TO_CODE: Record<RoutePointKind, "a" | "w" | "c"> = {
  airport: "a",
  waypoint: "w",
  custom: "c",
};
const CODE_TO_KIND: Record<string, RoutePointKind> = {
  a: "airport",
  w: "waypoint",
  c: "custom",
};

const utf8Encoder = new TextEncoder();

/** Truncate text at whole Unicode code points so both UTF-16 length and JSON-escaped UTF-8 bytes stay within budget. */
function truncateUtf8Json(text: string, maxChars: number, maxJsonUtf8Bytes: number): string {
  const stripped = text.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  let out = "";
  let bytes = 0;
  for (const ch of stripped) {
    if (out.length + ch.length > maxChars) break;
    const chBytes = utf8Encoder.encode(JSON.stringify(ch)).length - 2;
    if (bytes + chBytes > maxJsonUtf8Bytes) break;
    out += ch;
    bytes += chBytes;
  }
  return out.trim();
}

function toBase64Url(text: string): string {
  const bytes = utf8Encoder.encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): string | null {
  if (!encoded || encoded.length > MAX_ENCODED_LEN || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((encoded.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
const round1 = (n: number) => Math.round(n * 10) / 10;

function finiteInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

function cleanText(v: unknown, maxLen: number): string | null {
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Deterministically encode a RoutePlan into a compact URL-safe `?route=...` parameter string.
 * Caps encoded points at `MAX_ROUTE_POINTS` (32).
 */
export function encodeRouteParam(plan: RoutePlan): string {
  const pts = plan.points.slice(0, MAX_ROUTE_POINTS).map((p) => {
    const cleanId = typeof p.id === "string" ? truncateUtf8Json(p.id, 16, 16) : "";
    const fallbackName =
      cleanId ||
      (Number.isFinite(p.lat) && Number.isFinite(p.lon)
        ? `${round5(p.lat).toFixed(3)},${round5(p.lon).toFixed(3)}`
        : "WPT");
    const cleanName =
      (typeof p.name === "string" ? truncateUtf8Json(p.name, 64, 64) : "") || fallbackName;
    const tuple: (string | number | null)[] = [
      KIND_TO_CODE[p.kind],
      round5(p.lat),
      round5(p.lon),
      cleanName,
    ];
    const hasVar = p.variationDeg !== undefined && Number.isFinite(p.variationDeg);
    const hasElev = p.elevFt !== undefined && Number.isFinite(p.elevFt);
    const hasId = cleanId.length > 0;
    if (hasId || hasElev || hasVar) tuple.push(hasId ? cleanId : null);
    if (hasElev || hasVar) tuple.push(hasElev ? Math.round(p.elevFt!) : null);
    if (hasVar) tuple.push(round1(p.variationDeg!));
    return tuple;
  });

  const payload: Record<string, unknown> = {
    v: 1,
    r: plan.rules === "ifr" ? "i" : "v",
    a: Math.round(plan.cruiseFt),
    t: round1(plan.tasKt),
    wd: Math.round(norm360(plan.windDirDeg)),
    ws: round1(plan.windKt),
    g: round1(plan.gph),
    p: pts,
  };

  if (plan.legAlts && plan.legAlts.length === Math.max(0, pts.length - 1) && plan.legAlts.some((x) => x !== null)) {
    payload.la = plan.legAlts.map((x) => (x === null ? null : Math.round(x)));
  }
  if (plan.climbFpm !== undefined && Number.isFinite(plan.climbFpm)) payload.c = Math.round(plan.climbFpm);
  if (plan.descentFpm !== undefined && Number.isFinite(plan.descentFpm)) payload.d = Math.round(plan.descentFpm);

  return toBase64Url(JSON.stringify(payload));
}

/**
 * Decode an untrusted `?route=...` parameter string back into a validated RoutePlan.
 * Rejects oversized point counts (> 32), non-finite numbers, out-of-range coordinates or flight
 * parameters, invalid types, and malformed/truncated encodings cleanly with `null` (never throws).
 */
export function decodeRouteParam(param: unknown): RoutePlan | null {
  if (typeof param !== "string") return null;
  try {
    const jsonText = fromBase64Url(param.trim());
    if (!jsonText) return null;
    const raw: unknown = JSON.parse(jsonText);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;

    if (obj.v !== 1) return null;
    if (obj.r !== "v" && obj.r !== "i") return null;
    const rules: RouteRules = obj.r === "i" ? "ifr" : "vfr";

    if (!finiteInRange(obj.a, -1000, 60000)) return null;
    if (!finiteInRange(obj.t, 10, 1000)) return null;
    if (!finiteInRange(obj.wd, 0, 360)) return null;
    if (!finiteInRange(obj.ws, 0, 300)) return null;
    if (!finiteInRange(obj.g, 0, 500)) return null;

    if (!Array.isArray(obj.p) || obj.p.length < 1 || obj.p.length > MAX_ROUTE_POINTS) return null;

    const points: RoutePoint[] = [];
    for (const item of obj.p) {
      if (!Array.isArray(item) || item.length < 4 || item.length > 7) return null;
      const [code, lat, lon, rawName, rawId, rawElev, rawVar] = item;
      if (typeof code !== "string" || !Object.hasOwn(CODE_TO_KIND, code)) return null;
      if (!finiteInRange(lat, -90, 90)) return null;
      // Allow Alaska western-extended longitudes down to -195 while rejecting arbitrary out-of-range numbers.
      if (!finiteInRange(lon, -195, 180)) return null;
      const name = cleanText(rawName, 64);
      if (!name) return null;

      const pt: RoutePoint = {
        name,
        lat,
        lon,
        kind: CODE_TO_KIND[code],
      };

      if (rawId !== undefined && rawId !== null) {
        const id = cleanText(rawId, 16);
        if (!id) return null;
        pt.id = id;
      }
      if (rawElev !== undefined && rawElev !== null) {
        if (!finiteInRange(rawElev, -1500, 30000)) return null;
        pt.elevFt = rawElev;
      }
      if (rawVar !== undefined && rawVar !== null) {
        if (!finiteInRange(rawVar, -45, 45)) return null;
        pt.variationDeg = rawVar;
      }
      points.push(pt);
    }

    const out: RoutePlan = {
      points,
      rules,
      cruiseFt: obj.a,
      tasKt: obj.t,
      windDirDeg: norm360(obj.wd),
      windKt: obj.ws,
      gph: obj.g,
    };

    if (obj.la !== undefined) {
      if (!Array.isArray(obj.la) || obj.la.length !== Math.max(0, points.length - 1)) return null;
      const legAlts: (number | null)[] = [];
      for (const alt of obj.la) {
        if (alt === null) {
          legAlts.push(null);
        } else if (finiteInRange(alt, -1000, 60000)) {
          legAlts.push(alt);
        } else {
          return null;
        }
      }
      out.legAlts = legAlts;
    }

    if (obj.c !== undefined) {
      if (!finiteInRange(obj.c, 50, 10000)) return null;
      out.climbFpm = obj.c;
    }
    if (obj.d !== undefined) {
      if (!finiteInRange(obj.d, 50, 10000)) return null;
      out.descentFpm = obj.d;
    }

    return out;
  } catch {
    return null;
  }
}

// --- UI-neutral computational extensions (walkthrough steps, SVG profile projection, procedure joins, PFR parser) ---

export type RouteWalkthroughStep = {
  index: number;
  from: RoutePoint;
  to: RoutePoint;
  fromName: string;
  toName: string;
  headingDeg: number | null;
  headingRef: "true" | "magnetic";
  distNm: number;
  timeMin: number | null;
  fuelGal: number | null;
  plannedFt: number;
  airspaceEntered: AirspaceCrossing[];
  terrainWarning: boolean;
  /** WGS84 geodesic 3D polyline [lat, lon, ft] ready for fly.ts along(). */
  flightLine: Point[];
  /** Geographic framing bounds [s, w, n, e] with margin around the leg. */
  bounds: [s: number, w: number, n: number, e: number];
  /** Always true: elevation-grid terrain clearance is not an obstacle check. */
  notObstacleCheck: true;
};

/**
 * Build one pure walkthrough step descriptor per leg with WGS84 geodesic 3D flightLine (ready for fly.ts),
 * leg heading/distance/time/fuel, entered airspace list, terrain warning flag, and framing bounds.
 */
export function buildRouteWalkthroughSteps(
  plan: RoutePlan,
  data: AirspaceFile,
  grid: TerrainSampler,
  maxGrid?: TerrainSampler,
  options: Omit<SampleRouteOptions, "maxGrid"> & Pick<PlanRouteOptions, "airwayMeaByLeg" | "airwayNameByLeg"> = {},
): RouteWalkthroughStep[] {
  if (plan.points.length < 2) return [];

  const { crossings, profile } = sampleRouteCrossings(plan, data, grid, {
    ...options,
    ...(maxGrid !== undefined ? { maxGrid } : {}),
  });
  const planned = planRoute(plan, {
    data,
    maxGroundByLeg: profile.maxGroundByLeg,
    airwayMeaByLeg: options.airwayMeaByLeg,
    airwayNameByLeg: options.airwayNameByLeg,
  });

  const samplesByLeg: RouteProfileSample[][] = planned.legs.map(() => []);
  for (const smp of profile.samples) {
    if (smp.legIndex >= 0 && smp.legIndex < samplesByLeg.length) {
      samplesByLeg[smp.legIndex].push(smp);
    }
  }

  const warningLegs = new Set<number>();
  for (const w of profile.terrainWarnings) warningLegs.add(w.legIndex);

  const steps: RouteWalkthroughStep[] = [];
  for (const leg of planned.legs) {
    const legSamples = samplesByLeg[leg.index];
    const prevLegSamples = leg.index > 0 ? samplesByLeg[leg.index - 1] : null;
    const rawPts: Point[] = [];

    if (leg.index > 0 && prevLegSamples && prevLegSamples.length > 0) {
      const junction = prevLegSamples[prevLegSamples.length - 1];
      rawPts.push([round5(junction.lat), round5(junction.lon), Math.round(junction.plannedFt)]);
    }

    for (const smp of legSamples) {
      const prevLon = rawPts.length > 0 ? rawPts[rawPts.length - 1][1] : leg.from.lon;
      const uLon = unwrapLonNear(smp.lon, prevLon);
      rawPts.push([round5(smp.lat), round5(uLon), Math.round(smp.plannedFt)]);
    }

    if (rawPts.length === 0) {
      const endLon = unwrapLonNear(leg.to.lon, leg.from.lon);
      rawPts.push([round5(leg.from.lat), round5(leg.from.lon), Math.round(leg.altitudeFt)]);
      rawPts.push([round5(leg.to.lat), round5(endLon), Math.round(leg.altitudeFt)]);
    } else if (rawPts.length === 1) {
      const endLon = unwrapLonNear(leg.to.lon, rawPts[0][1]);
      rawPts.push([round5(leg.to.lat), round5(endLon), Math.round(leg.altitudeFt)]);
    }

    // Remove consecutive duplicate vertices while preserving at least start and end.
    const flightLine: Point[] = [rawPts[0]];
    for (let k = 1; k < rawPts.length; k++) {
      const prev = flightLine[flightLine.length - 1];
      const cur = rawPts[k];
      if (
        k === rawPts.length - 1 ||
        Math.abs(cur[0] - prev[0]) > 1e-6 ||
        Math.abs(cur[1] - prev[1]) > 1e-6 ||
        cur[2] !== prev[2]
      ) {
        flightLine.push(cur);
      }
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const [la, lo] of flightLine) {
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
    const padLat = Math.max(0.05, (maxLat - minLat) * 0.15);
    const padLon = Math.max(0.05, (maxLon - minLon) * 0.15);
    const bounds: [number, number, number, number] = [
      round5(Math.max(-90, minLat - padLat)),
      round5(minLon - padLon),
      round5(Math.min(90, maxLat + padLat)),
      round5(maxLon + padLon),
    ];

    const airspaceEntered = crossings.filter((c) => c.legs.includes(leg.index));

    steps.push({
      index: leg.index,
      from: leg.from,
      to: leg.to,
      fromName: leg.from.name,
      toName: leg.to.name,
      headingDeg: leg.headingDeg,
      headingRef: leg.headingRef,
      distNm: leg.distanceNm,
      timeMin: leg.minutes,
      fuelGal: leg.fuelGal,
      plannedFt: leg.altitudeFt,
      airspaceEntered,
      terrainWarning: warningLegs.has(leg.index),
      flightLine,
      bounds,
      notObstacleCheck: true,
    });
  }

  return steps;
}

export type ProfileViewport = {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
};

export type SvgPoint = [x: number, y: number];

export type ProfileMeaSegment = {
  x1: number;
  x2: number;
  y: number;
  meaFt: number;
  startNm: number;
  endNm: number;
};

export type ProfileWarningBand = {
  x: number;
  y: number;
  width: number;
  height: number;
  legIndex: number;
  startNm: number;
  endNm: number;
  minClearanceFt: number;
  maxTerrainFt: number;
  note: string;
};

export type ProfileAirspaceSlab = {
  id: string;
  kind: CrossingKind;
  name: string;
  isSpecialUse: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  entryNm: number;
  exitNm: number;
  floorFt: number;
  ceilingFt: number;
  floorText: string;
  ceilingText: string;
};

export type ProfileTick = {
  value: number;
  pos: number;
  label: string;
};

export type RouteProfileGeometry = {
  viewport: ProfileViewport;
  plot: { x: number; y: number; width: number; height: number };
  totalNm: number;
  minAltFt: number;
  maxAltFt: number;
  terrainPoints: SvgPoint[];
  maxTerrainPoints: SvgPoint[];
  plannedPoints: SvgPoint[];
  terrainPolyline: string;
  maxTerrainPolyline: string;
  plannedPolyline: string;
  meaSegments: ProfileMeaSegment[];
  lowClearanceBands: ProfileWarningBand[];
  airspaceSlabs: ProfileAirspaceSlab[];
  xTicksNm: ProfileTick[];
  yTicksFt: ProfileTick[];
  /** Always true: elevation-grid terrain clearance is never an obstacle check. */
  notObstacleCheck: true;
  disclaimer: string;
};

function niceStep(span: number, targetTicks: number, steps: readonly number[]): number {
  if (!(span > 0)) return steps[0];
  const raw = span / Math.max(1, targetTicks);
  for (const s of steps) {
    if (s >= raw) return s;
  }
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const mult of [1, 2, 5, 10]) {
    if (mult * mag >= raw) return mult * mag;
  }
  return Math.ceil(raw);
}

function parseAltText(text: string, refGroundFt: number, fallbackFt: number): number {
  const t = text.trim().toUpperCase();
  if (!t) return fallbackFt;
  if (t === "SFC" || t === "GND") return refGroundFt;
  if (t === "UNL") return fallbackFt;
  const fl = t.match(/^FL\s*(\d+)$/);
  if (fl) return Number(fl[1]) * 100;
  const agl = t.match(/^([\d,]+)\s*AGL$/);
  if (agl) return refGroundFt + Number(agl[1].replace(/,/g, ""));
  const num = t.match(/^(-?[\d,]+)(?:\s*(?:FT|MSL))?$/);
  if (num) return Number(num[1].replace(/,/g, ""));
  return fallbackFt;
}

function polylineString(pts: readonly SvgPoint[]): string {
  return pts.map(([x, y]) => `${x},${y}`).join(" ");
}

/**
 * Pure SVG-coordinate projector for the vertical route profile tab.
 * Converts terrain/planned samples, MEAs, low-clearance warnings, and airspace crossings into
 * deterministic pixel coordinates and tick marks within the given viewport.
 */
export function buildRouteProfileGeometry(
  profile: RouteProfileResult,
  crossings: readonly AirspaceCrossing[],
  viewport: ProfileViewport,
): RouteProfileGeometry {
  const width = Math.max(1, Number.isFinite(viewport.width) ? viewport.width : 1);
  const height = Math.max(1, Number.isFinite(viewport.height) ? viewport.height : 1);
  const padLeft = Math.max(0, Number.isFinite(viewport.padLeft) ? viewport.padLeft : 0);
  const padRight = Math.max(0, Number.isFinite(viewport.padRight) ? viewport.padRight : 0);
  const padTop = Math.max(0, Number.isFinite(viewport.padTop) ? viewport.padTop : 0);
  const padBottom = Math.max(0, Number.isFinite(viewport.padBottom) ? viewport.padBottom : 0);

  const plotX = padLeft;
  const plotY = padTop;
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);
  const plotRight = plotX + plotW;
  const plotBottom = plotY + plotH;

  const samples = profile.samples;
  const totalNm = samples.length > 0 ? samples[samples.length - 1].distNm : 0;

  let rawMinAlt = 0;
  let rawMaxAlt = 2000;
  for (const s of samples) {
    if (s.groundFt < rawMinAlt) rawMinAlt = s.groundFt;
    if (s.plannedFt < rawMinAlt) rawMinAlt = s.plannedFt;
    if (s.groundFt > rawMaxAlt) rawMaxAlt = s.groundFt;
    if (s.maxGroundFt > rawMaxAlt) rawMaxAlt = s.maxGroundFt;
    if (s.plannedFt > rawMaxAlt) rawMaxAlt = s.plannedFt;
    if (s.meaFt !== null && s.meaFt > rawMaxAlt) rawMaxAlt = s.meaFt;
  }

  const minAltFt = rawMinAlt < 0 ? Math.floor(rawMinAlt / 1000) * 1000 : 0;
  const paddedMax = rawMaxAlt + Math.max(1000, (rawMaxAlt - minAltFt) * 0.1);
  const yStep = niceStep(paddedMax - minAltFt, 5, [500, 1000, 2000, 2500, 5000, 10000]);
  const maxAltFt = Math.max(minAltFt + yStep * 2, Math.ceil(paddedMax / yStep) * yStep);

  const xOf = (nmVal: number): number => {
    if (!(totalNm > 0)) return round1(plotX);
    const clamped = Math.max(0, Math.min(totalNm, nmVal));
    return round1(plotX + (clamped / totalNm) * plotW);
  };

  const yOf = (altFt: number): number => {
    const clamped = Math.max(minAltFt, Math.min(maxAltFt, altFt));
    const frac = (clamped - minAltFt) / (maxAltFt - minAltFt || 1);
    return round1(plotBottom - frac * plotH);
  };

  const terrainPoints: SvgPoint[] = [];
  const maxTerrainPoints: SvgPoint[] = [];
  const plannedPoints: SvgPoint[] = [];
  for (const s of samples) {
    const x = xOf(s.distNm);
    terrainPoints.push([x, yOf(s.groundFt)]);
    maxTerrainPoints.push([x, yOf(s.maxGroundFt)]);
    plannedPoints.push([x, yOf(s.plannedFt)]);
  }

  // Merge contiguous samples sharing identical non-null MEA into horizontal segments.
  const meaSegments: ProfileMeaSegment[] = [];
  let activeMea: { meaFt: number; startNm: number; endNm: number } | null = null;
  for (const s of samples) {
    if (s.meaFt !== null && Number.isFinite(s.meaFt)) {
      if (activeMea && activeMea.meaFt === s.meaFt) {
        activeMea.endNm = s.distNm;
      } else {
        if (activeMea) {
          meaSegments.push({
            x1: xOf(activeMea.startNm),
            x2: xOf(activeMea.endNm),
            y: yOf(activeMea.meaFt),
            meaFt: activeMea.meaFt,
            startNm: activeMea.startNm,
            endNm: activeMea.endNm,
          });
        }
        activeMea = { meaFt: s.meaFt, startNm: s.distNm, endNm: s.distNm };
      }
    } else if (activeMea) {
      meaSegments.push({
        x1: xOf(activeMea.startNm),
        x2: xOf(activeMea.endNm),
        y: yOf(activeMea.meaFt),
        meaFt: activeMea.meaFt,
        startNm: activeMea.startNm,
        endNm: activeMea.endNm,
      });
      activeMea = null;
    }
  }
  if (activeMea) {
    meaSegments.push({
      x1: xOf(activeMea.startNm),
      x2: xOf(activeMea.endNm),
      y: yOf(activeMea.meaFt),
      meaFt: activeMea.meaFt,
      startNm: activeMea.startNm,
      endNm: activeMea.endNm,
    });
  }

  // Project low terrain clearance warning bands.
  const lowClearanceBands: ProfileWarningBand[] = profile.terrainWarnings.map((w) => {
    const x1 = xOf(w.startNm);
    const x2 = xOf(w.endNm);
    const bandW = round1(Math.min(plotRight - x1, Math.max(2, x2 - x1)));
    return {
      x: x1,
      y: round1(plotY),
      width: Math.max(0, bandW),
      height: round1(plotH),
      legIndex: w.legIndex,
      startNm: w.startNm,
      endNm: w.endNm,
      minClearanceFt: w.minClearanceFt,
      maxTerrainFt: w.maxTerrainFt,
      note: w.note,
    };
  });

  // Helper to estimate local ground at crossing midpoint when floorFt/ceilingFt were omitted.
  const groundNearNm = (distNm: number): number => {
    if (!samples.length) return 0;
    let best = samples[0];
    let bestDiff = Math.abs(best.distNm - distNm);
    for (let i = 1; i < samples.length; i++) {
      const d = Math.abs(samples[i].distNm - distNm);
      if (d < bestDiff) {
        best = samples[i];
        bestDiff = d;
      }
    }
    return best.groundFt;
  };

  // Project airspace crossing slabs into plot coordinates.
  const airspaceSlabs: ProfileAirspaceSlab[] = crossings.map((c) => {
    const x1 = xOf(c.entryNm);
    const x2 = xOf(c.exitNm);
    const slabW = round1(Math.min(plotRight - x1, Math.max(2, x2 - x1)));
    const midGround = groundNearNm((c.entryNm + c.exitNm) * 0.5);
    const floorFt =
      c.floorFt !== undefined && Number.isFinite(c.floorFt)
        ? c.floorFt
        : parseAltText(c.floorText, midGround, minAltFt);
    const ceilingFt =
      c.ceilingFt !== undefined && Number.isFinite(c.ceilingFt)
        ? c.ceilingFt
        : parseAltText(c.ceilingText, midGround, maxAltFt);
    const yTop = yOf(Math.min(maxAltFt, Math.max(floorFt, ceilingFt)));
    const yBot = yOf(Math.max(minAltFt, Math.min(floorFt, ceilingFt)));
    const y = Math.min(yTop, yBot);
    const slabH = round1(Math.max(1, Math.abs(yBot - yTop)));
    return {
      id: c.id,
      kind: c.kind,
      name: c.name,
      isSpecialUse: c.isSpecialUse,
      x: x1,
      y,
      width: Math.max(0, slabW),
      height: slabH,
      entryNm: c.entryNm,
      exitNm: c.exitNm,
      floorFt,
      ceilingFt,
      floorText: c.floorText,
      ceilingText: c.ceilingText,
    };
  });

  // Deterministic X (distance NM) ticks.
  const xTicksNm: ProfileTick[] = [];
  if (totalNm > 0) {
    const xStep = niceStep(totalNm, 6, [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000]);
    for (let v = 0; v <= totalNm + 1e-6; v += xStep) {
      const val = Math.round(v * 10) / 10;
      xTicksNm.push({ value: val, pos: xOf(val), label: `${val} NM` });
    }
    const lastTick = xTicksNm[xTicksNm.length - 1];
    if (!lastTick || totalNm - lastTick.value > xStep * 0.25) {
      const endVal = Math.round(totalNm * 10) / 10;
      xTicksNm.push({ value: endVal, pos: xOf(totalNm), label: `${endVal} NM` });
    }
  } else {
    xTicksNm.push({ value: 0, pos: round1(plotX), label: "0 NM" });
  }

  // Deterministic Y (altitude ft MSL) ticks.
  const yTicksFt: ProfileTick[] = [];
  for (let alt = minAltFt; alt <= maxAltFt + 1e-6; alt += yStep) {
    const label = alt >= 18000 ? `FL${Math.round(alt / 100)}` : `${Math.round(alt).toLocaleString("en-US")} ft`;
    yTicksFt.push({ value: alt, pos: yOf(alt), label });
  }

  return {
    viewport: { width, height, padLeft, padRight, padTop, padBottom },
    plot: { x: round1(plotX), y: round1(plotY), width: round1(plotW), height: round1(plotH) },
    totalNm,
    minAltFt,
    maxAltFt,
    terrainPoints,
    maxTerrainPoints,
    plannedPoints,
    terrainPolyline: polylineString(terrainPoints),
    maxTerrainPolyline: polylineString(maxTerrainPoints),
    plannedPolyline: polylineString(plannedPoints),
    meaSegments,
    lowClearanceBands,
    airspaceSlabs,
    xTicksNm,
    yTicksFt,
    notObstacleCheck: true,
    disclaimer: profile.disclaimer || TERRAIN_DISCLAIMER,
  };
}

export type JoinedRoutePoint = RoutePoint & {
  source: "route" | "sid" | "star" | "iap";
  procedureName?: string;
  procedureType?: ProcType;
  /** Published altitude constraint verbatim from CIFP/OFN, or null when unpublished (never fabricated). */
  publishedAlt: string | null;
  /** Numeric published altitude (ft MSL) ONLY when publishedAlt is non-null; null otherwise. */
  publishedAltFt: number | null;
  /** Published speed constraint verbatim (e.g. "210K-"), or null when unpublished. */
  publishedSpeed: string | null;
  role?: Fix["role"];
  fixKind?: FixKind | null;
  seg?: Segment;
};

export type AttachedProcedure = {
  role: "sid" | "star" | "iap";
  airport: string;
  type: ProcType;
  name: string;
  joinFix: string | null;
  paths: Path[];
  fixes: Fix[];
  conditionalLegs: ConditionalLeg[];
  hasUnconstrainedFixes: boolean;
  course: number | null;
  glidepath: number | null;
  fafToMap: number | null;
};

export type JoinRouteProceduresInput = {
  sid?: Procedure | null;
  star?: Procedure | null;
  iap?: Procedure | null;
  /** Optional explicit transition fix name to prefer when selecting among multiple SID branches. */
  sidTransition?: string | null;
  /** Optional explicit transition fix name to prefer when selecting among multiple STAR branches. */
  starTransition?: string | null;
  /** Optional explicit transition fix name to prefer when selecting among multiple IAP branches. */
  iapTransition?: string | null;
};

export type JoinedRoutePlan = {
  /** Pure RoutePlan with joined procedure waypoints, ready for planRoute / sampleRouteProfile / sampleRouteCrossings. */
  plan: RoutePlan;
  /** Rich joined points preserving published altitudes, speeds, roles, and procedure provenance. */
  points: JoinedRoutePoint[];
  /** Attached procedures with preserved published paths and conditionalLegs metadata. */
  procedures: {
    sid: AttachedProcedure | null;
    star: AttachedProcedure | null;
    iap: AttachedProcedure | null;
  };
  /** Flattened conditional leg metadata across all attached procedures (never conflated with resolved paths). */
  conditionalLegs: (ConditionalLeg & { procedure: string; procedureType: ProcType; airport: string })[];
  /** Advisory notes (e.g. ignored mismatched procedure types or unconstrained procedure fixes). */
  notes: string[];
};

const SAME_FIX_NM = 0.25;

function matchesPoint(a: Pick<RoutePoint, "id" | "name" | "lat" | "lon">, b: Pick<RoutePoint, "id" | "name" | "lat" | "lon">): boolean {
  const aKey = (a.id ?? a.name).trim().toUpperCase();
  const bKey = (b.id ?? b.name).trim().toUpperCase();
  if (aKey && bKey && aKey === bKey && geodesicNm(a.lat, a.lon, b.lat, b.lon) < 2) return true;
  return geodesicNm(a.lat, a.lon, b.lat, b.lon) < SAME_FIX_NM;
}

function fixToJoinedPoint(fix: Fix, proc: Procedure, source: "sid" | "star" | "iap"): JoinedRoutePoint {
  return {
    id: fix.name,
    name: fix.name,
    lat: fix.lat,
    lon: fix.lon,
    kind: "waypoint",
    source,
    procedureName: proc.name,
    procedureType: proc.type,
    publishedAlt: fix.alt,
    publishedAltFt: fix.alt !== null ? fix.ft : null,
    publishedSpeed: fix.speed ?? null,
    role: fix.role,
    fixKind: fix.kind ?? null,
    seg: fix.seg,
  };
}

function clonePath(p: Path): Path {
  return {
    ...p,
    pts: p.pts.map((pt): Point => [pt[0], pt[1], pt[2]]),
    ...(p.spans ? { spans: p.spans.map((s) => ({ ...s })) } : {}),
  };
}

type ProcedureBranch = {
  fixes: Fix[];
  hasCommon: boolean;
  hasFinal: boolean;
  order: number;
};

type PathNode = {
  seg: Segment;
  start: Point;
  end: Point;
  fixes: Fix[];
  endsAtMap: boolean;
  order: number;
};

const MAX_BRANCH_CANDIDATES = 64;

function fixIdentityKey(f: Pick<Fix, "name" | "lat" | "lon">): string {
  return `${f.name.trim().toUpperCase()}|${round5(f.lat)}|${round5(f.lon)}`;
}

function matchFixAtPoint(pt: Point, seg: Segment, fixes: readonly Fix[]): Fix | null {
  let best: Fix | null = null;
  let bestDist = SAME_FIX_NM;
  for (const f of fixes) {
    const d = geodesicNm(pt[0], pt[1], f.lat, f.lon);
    if (d >= SAME_FIX_NM) continue;
    if (
      !best ||
      d < bestDist - 1e-4 ||
      (Math.abs(d - bestDist) <= 1e-4 && f.seg === seg && best.seg !== seg)
    ) {
      best = f;
      bestDist = d;
    }
  }
  return best;
}

function extractFixesAlongPath(path: Path, fixes: readonly Fix[], stopAtMap: boolean): { fixes: Fix[]; endsAtMap: boolean } {
  const out: Fix[] = [];
  const seen = new Set<string>();
  let endsAtMap = false;
  for (const pt of path.pts) {
    const matched = matchFixAtPoint(pt, path.seg, fixes);
    if (!matched) continue;
    const key = fixIdentityKey(matched);
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ ...matched });
    }
    if (stopAtMap && matched.role === "MAP") {
      endsAtMap = true;
      break;
    }
  }
  return { fixes: out, endsAtMap };
}

function buildProcedureBranches(proc: Procedure, source: "sid" | "star" | "iap"): ProcedureBranch[] {
  const validFixes = proc.fixes.filter((f) => !(source === "iap" && f.seg === "missed"));
  const stopAtMap = source === "iap";

  // Build deduplicated walkable path nodes (excluding missed-approach and synthetic vectors paths).
  const nodes: PathNode[] = [];
  const nodeKeys = new Set<string>();
  for (let i = 0; i < proc.paths.length; i++) {
    const p = proc.paths[i];
    if (p.seg === "missed" || p.seg === "vectors" || p.pts.length < 2) continue;
    const { fixes, endsAtMap } = extractFixesAlongPath(p, validFixes, stopAtMap);
    const start = p.pts[0];
    const end = p.pts[p.pts.length - 1];
    const key = [
      p.seg,
      round5(start[0]),
      round5(start[1]),
      round5(end[0]),
      round5(end[1]),
      fixes.map(fixIdentityKey).join(","),
    ].join("|");
    if (nodeKeys.has(key)) continue;
    nodeKeys.add(key);
    nodes.push({ seg: p.seg, start, end, fixes, endsAtMap, order: i });
  }

  const branchMap = new Map<string, ProcedureBranch>();
  if (nodes.length > 0) {
    const nextNodes: number[][] = nodes.map(() => []);
    const hasIncoming: boolean[] = nodes.map(() => false);
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (stopAtMap && a.endsAtMap) continue;
      for (let j = 0; j < nodes.length; j++) {
        if (i === j) continue;
        const b = nodes[j];
        if (source === "iap" && a.seg === "final" && b.seg === "transition") continue;
        if (geodesicNm(a.end[0], a.end[1], b.start[0], b.start[1]) < SAME_FIX_NM) {
          nextNodes[i].push(j);
          hasIncoming[j] = true;
        }
      }
    }

    const startIndices = nodes.map((_, i) => i).filter((i) => !hasIncoming[i]);
    const roots = startIndices.length > 0 ? startIndices : nodes.map((_, i) => i);

    const recordBranch = (fixes: Fix[], hasCommon: boolean, hasFinal: boolean, order: number) => {
      if (fixes.length === 0) return;
      const key = fixes.map(fixIdentityKey).join(">");
      const existing = branchMap.get(key);
      if (existing) {
        existing.hasCommon = existing.hasCommon || hasCommon;
        existing.hasFinal = existing.hasFinal || hasFinal;
        existing.order = Math.min(existing.order, order);
      } else if (branchMap.size < MAX_BRANCH_CANDIDATES) {
        branchMap.set(key, { fixes, hasCommon, hasFinal, order });
      }
    };

    const maxDfsSteps = Math.max(2048, nodes.length * MAX_BRANCH_CANDIDATES);
    let dfsSteps = 0;

    const dfs = (
      idx: number,
      visited: Set<number>,
      accFixes: Fix[],
      accKeys: Set<string>,
      hasCommon: boolean,
      hasFinal: boolean,
      minOrder: number,
    ) => {
      if (branchMap.size >= MAX_BRANCH_CANDIDATES || dfsSteps >= maxDfsSteps) return;
      dfsSteps++;
      const node = nodes[idx];
      const nextFixes = [...accFixes];
      const nextKeys = new Set(accKeys);
      let hitMap = false;
      for (const f of node.fixes) {
        const k = fixIdentityKey(f);
        if (!nextKeys.has(k)) {
          nextKeys.add(k);
          nextFixes.push({ ...f });
        }
        if (stopAtMap && f.role === "MAP") {
          hitMap = true;
          break;
        }
      }
      const nextCommon = hasCommon || node.seg === "common";
      const nextFinal = hasFinal || node.seg === "final";
      const nextOrder = Math.min(minOrder, node.order);

      visited.add(idx);
      const neighbors = hitMap ? [] : nextNodes[idx].filter((n) => !visited.has(n));
      if (neighbors.length === 0) {
        recordBranch(nextFixes, nextCommon, nextFinal, nextOrder);
      } else {
        for (const n of neighbors) {
          dfs(n, visited, nextFixes, nextKeys, nextCommon, nextFinal, nextOrder);
        }
      }
      visited.delete(idx);
    };

    for (const root of roots) {
      dfs(root, new Set<number>(), [], new Set<string>(), false, false, nodes[root].order);
    }
  }

  if (branchMap.size > 0) {
    return [...branchMap.values()].sort((a, b) => a.order - b.order);
  }

  // Fallback for synthetic procedures with no matching path geometry: deduplicated non-missed fixes (stopping at MAP for IAP).
  const fallback: Fix[] = [];
  const seen = new Set<string>();
  for (const f of validFixes) {
    const key = fixIdentityKey(f);
    if (seen.has(key)) continue;
    seen.add(key);
    fallback.push({ ...f });
    if (stopAtMap && f.role === "MAP") break;
  }
  return fallback.length > 0
    ? [{ fixes: fallback, hasCommon: fallback.some((f) => f.seg === "common"), hasFinal: fallback.some((f) => f.seg === "final"), order: 0 }]
    : [];
}

function selectProcedureFixes(
  proc: Procedure,
  source: "sid" | "star" | "iap",
  opts: {
    explicitTransition?: string | null;
    upstreamPoint?: RoutePoint | null;
    downstreamPoint?: RoutePoint | null;
    downstreamFixes?: readonly Fix[];
    notes: string[];
  },
): Fix[] {
  let candidates = buildProcedureBranches(proc, source);
  if (candidates.length === 0) return [];

  // For IAPs, prefer complete branches that reach the final segment.
  if (source === "iap") {
    const withFinal = candidates.filter((b) => b.hasFinal);
    if (withFinal.length > 0) candidates = withFinal;
  }

  // 1. Honor explicit transition fix/name when supplied.
  const txKey = opts.explicitTransition?.trim().toUpperCase() ?? "";
  if (txKey) {
    const txMatches = candidates.filter((b) => b.fixes.some((f) => f.name.trim().toUpperCase() === txKey));
    if (txMatches.length > 0) {
      candidates = txMatches;
    } else {
      opts.notes.push(
        `${proc.type} ${proc.name} has no connected branch containing transition "${txKey}"; using primary branch.`,
      );
    }
  }

  // 2. Match the route's join point directly against branch fixes.
  let matchedRouteJoin = false;
  const joinAnchor = source === "sid" ? opts.downstreamPoint : opts.upstreamPoint;
  if (joinAnchor && candidates.length > 1) {
    const exact = candidates.filter((b) => b.fixes.some((f) => matchesPoint(f, joinAnchor)));
    if (exact.length > 0) {
      candidates = exact;
      matchedRouteJoin = true;
    }
  }

  // 3. For STARs paired with an IAP, prefer a branch whose terminus (or fix) hands off directly into the IAP.
  if (source === "star" && opts.downstreamFixes && opts.downstreamFixes.length > 0 && candidates.length > 1) {
    const dsFixes = opts.downstreamFixes;
    const terminusMatch = candidates.filter((b) => {
      const last = b.fixes[b.fixes.length - 1];
      return dsFixes.some((f) => matchesPoint(last, f));
    });
    if (terminusMatch.length > 0) {
      candidates = terminusMatch;
    } else {
      const anyMatch = candidates.filter((b) => b.fixes.some((bf) => dsFixes.some((f) => matchesPoint(bf, f))));
      if (anyMatch.length > 0) candidates = anyMatch;
    }
  }

  // 4. For SIDs/STARs, prefer full connected branches that include the common trunk segment.
  if (source !== "iap" && candidates.length > 1) {
    const withCommon = candidates.filter((b) => b.hasCommon);
    if (withCommon.length > 0) candidates = withCommon;
  }

  // 5. Break remaining ties geometrically toward the route anchor when no exact fix matched.
  if (candidates.length > 1 && joinAnchor && !matchedRouteJoin) {
    const distOf = (b: ProcedureBranch) => {
      const edge = source === "sid" ? b.fixes[b.fixes.length - 1] : b.fixes[0];
      return geodesicNm(edge.lat, edge.lon, joinAnchor.lat, joinAnchor.lon);
    };
    let bestDist = Infinity;
    for (const b of candidates) {
      const d = distOf(b);
      if (d < bestDist) bestDist = d;
    }
    candidates = candidates.filter((b) => distOf(b) <= bestDist + 0.1);
  }

  return candidates[0].fixes.map((f) => ({ ...f }));
}

function isAirportForProcedure(pt: RoutePoint | undefined, airportId: string): boolean {
  if (!pt || pt.kind !== "airport") return false;
  const target = airportId.trim().toUpperCase();
  const ptId = (pt.id ?? pt.name).trim().toUpperCase();
  return ptId === target || (target.length === 4 && target.startsWith("K") && ptId === target.slice(1));
}

/**
 * Pure procedure-join helper attaching published SID, STAR, and/or IAP waypoints and paths onto the
 * departure and destination ends of a RoutePlan. Strictly preserves published altitudes (`publishedAlt`),
 * speeds (`publishedSpeed`), path epistemic metadata, and `conditionalLegs` without fabricating altitudes
 * for unconstrained fixes.
 */
export function joinRouteProcedures(plan: RoutePlan, procs: JoinRouteProceduresInput): JoinedRoutePlan {
  const notes: string[] = [];
  const basePoints: JoinedRoutePoint[] = plan.points.map((p) => ({
    ...p,
    source: "route",
    publishedAlt: null,
    publishedAltFt: null,
    publishedSpeed: null,
  }));

  const attached: JoinedRoutePlan["procedures"] = { sid: null, star: null, iap: null };
  const conditionalLegs: JoinedRoutePlan["conditionalLegs"] = [];

  let sid = procs.sid ?? null;
  let star = procs.star ?? null;
  let iap = procs.iap ?? null;

  if (sid && sid.type !== "SID") {
    notes.push(`Ignored sid "${sid.name}": expected type SID, got ${sid.type}.`);
    sid = null;
  }
  if (star && star.type !== "STAR") {
    notes.push(`Ignored star "${star.name}": expected type STAR, got ${star.type}.`);
    star = null;
  }
  if (iap && iap.type !== "IAP") {
    notes.push(`Ignored iap "${iap.name}": expected type IAP, got ${iap.type}.`);
    iap = null;
  }

  const recordAttached = (role: "sid" | "star" | "iap", proc: Procedure, joinFix: string | null): AttachedProcedure => {
    const conds = (proc.conditionalLegs ?? []).map((c) => ({ ...c }));
    for (const c of conds) {
      conditionalLegs.push({ ...c, procedure: proc.name, procedureType: proc.type, airport: proc.airport });
    }
    const fixes = proc.fixes.map((f) => ({ ...f }));
    const hasUnconstrainedFixes = fixes.some((f) => f.alt === null);
    if (hasUnconstrainedFixes && fixes.every((f) => f.alt === null)) {
      notes.push(`${proc.type} ${proc.name} publishes no fix altitude constraints; altitudes left unset.`);
    }
    return {
      role,
      airport: proc.airport,
      type: proc.type,
      name: proc.name,
      joinFix,
      paths: proc.paths.map(clonePath),
      fixes,
      conditionalLegs: conds,
      hasUnconstrainedFixes,
      course: proc.course,
      glidepath: proc.glidepath,
      fafToMap: proc.fafToMap,
    };
  };

  // Separate optional departure airport (front) and destination airport (back) from interior enroute points.
  let depAirport: JoinedRoutePoint | null = null;
  let destAirport: JoinedRoutePoint | null = null;
  let enroute: JoinedRoutePoint[] = [...basePoints];

  if (sid && enroute.length > 0 && isAirportForProcedure(enroute[0], sid.airport)) {
    depAirport = enroute.shift()!;
  }
  const arrAirportId = iap?.airport ?? star?.airport ?? null;
  if (arrAirportId && enroute.length > 0 && isAirportForProcedure(enroute[enroute.length - 1], arrAirportId)) {
    destAirport = enroute.pop()!;
  }

  const joined: JoinedRoutePoint[] = [];
  if (depAirport) joined.push(depAirport);

  // Attach SID fixes onto departure end (single connected transition branch).
  if (sid) {
    let sidFixes = selectProcedureFixes(sid, "sid", {
      explicitTransition: procs.sidTransition,
      downstreamPoint: enroute[0] ?? destAirport,
      notes,
    }).map((f) => fixToJoinedPoint(f, sid!, "sid"));
    if (depAirport) {
      sidFixes = sidFixes.filter((f) => !matchesPoint(f, depAirport!));
    }
    let joinFix: string | null = null;
    if (enroute.length > 0 && sidFixes.length > 0) {
      // If the first enroute waypoint matches a SID fix, truncate SID there and replace the duplicate enroute point with the published SID fix.
      const matchIdx = sidFixes.findIndex((f) => matchesPoint(f, enroute[0]));
      if (matchIdx >= 0) {
        joinFix = sidFixes[matchIdx].name;
        sidFixes = sidFixes.slice(0, matchIdx + 1);
        enroute.shift();
      } else {
        joinFix = sidFixes[sidFixes.length - 1].name;
      }
    } else if (sidFixes.length > 0) {
      joinFix = sidFixes[sidFixes.length - 1].name;
    }
    joined.push(...sidFixes);
    attached.sid = recordAttached("sid", sid, joinFix);
  }

  // Append remaining enroute waypoints (deduplicating against the previous point).
  for (const pt of enroute) {
    if (joined.length === 0 || !matchesPoint(joined[joined.length - 1], pt)) {
      joined.push(pt);
    }
  }

  // Attach STAR fixes onto arrival end (single connected transition branch).
  if (star) {
    const iapCandidateFixes = iap ? iap.fixes.filter((f) => f.seg !== "missed") : undefined;
    let starFixes = selectProcedureFixes(star, "star", {
      explicitTransition: procs.starTransition,
      upstreamPoint: joined[joined.length - 1] ?? null,
      downstreamPoint: destAirport,
      downstreamFixes: iapCandidateFixes,
      notes,
    }).map((f) => fixToJoinedPoint(f, star!, "star"));
    if (destAirport) {
      starFixes = starFixes.filter((f) => !matchesPoint(f, destAirport!));
    }
    let joinFix: string | null = null;
    if (joined.length > 0 && starFixes.length > 0) {
      const last = joined[joined.length - 1];
      const matchIdx = starFixes.findIndex((f) => matchesPoint(f, last));
      if (matchIdx >= 0) {
        // Upgrade the shared join fix with published STAR altitude/speed metadata and continue from there.
        joinFix = starFixes[matchIdx].name;
        joined[joined.length - 1] = starFixes[matchIdx];
        starFixes = starFixes.slice(matchIdx + 1);
      } else {
        joinFix = starFixes[0].name;
      }
    } else if (starFixes.length > 0) {
      joinFix = starFixes[0].name;
    }
    joined.push(...starFixes);
    attached.star = recordAttached("star", star, joinFix);
  }

  // Attach IAP fixes onto destination end (single connected non-missed branch stopping at MAP).
  if (iap) {
    let iapFixes = selectProcedureFixes(iap, "iap", {
      explicitTransition: procs.iapTransition,
      upstreamPoint: joined[joined.length - 1] ?? null,
      downstreamPoint: destAirport,
      notes,
    }).map((f) => fixToJoinedPoint(f, iap!, "iap"));
    let joinFix: string | null = null;
    if (joined.length > 0 && iapFixes.length > 0) {
      const last = joined[joined.length - 1];
      const matchIdx = iapFixes.findIndex((f) => matchesPoint(f, last));
      if (matchIdx >= 0) {
        joinFix = iapFixes[matchIdx].name;
        joined[joined.length - 1] = iapFixes[matchIdx];
        iapFixes = iapFixes.slice(matchIdx + 1);
      } else {
        joinFix = iapFixes[0].name;
      }
    } else if (iapFixes.length > 0) {
      joinFix = iapFixes[0].name;
    }
    joined.push(...iapFixes);
    attached.iap = recordAttached("iap", iap, joinFix);
  }

  if (destAirport && (joined.length === 0 || !matchesPoint(joined[joined.length - 1], destAirport))) {
    joined.push(destAirport);
  }

  const plainPoints: RoutePoint[] = joined.map((p) => {
    const out: RoutePoint = { name: p.name, lat: p.lat, lon: p.lon, kind: p.kind };
    if (p.id !== undefined) out.id = p.id;
    if (p.elevFt !== undefined) out.elevFt = p.elevFt;
    if (p.variationDeg !== undefined) out.variationDeg = p.variationDeg;
    return out;
  });

  const nextPlan: RoutePlan = {
    points: plainPoints,
    rules: plan.rules,
    cruiseFt: plan.cruiseFt,
    tasKt: plan.tasKt,
    windDirDeg: plan.windDirDeg,
    windKt: plan.windKt,
    gph: plan.gph,
    ...(plan.climbFpm !== undefined ? { climbFpm: plan.climbFpm } : {}),
    ...(plan.descentFpm !== undefined ? { descentFpm: plan.descentFpm } : {}),
  };

  if (plan.legAlts && plainPoints.length >= 2) {
    // Preserve explicit leg overrides only on legs whose endpoints both come directly from original enroute legs.
    const nextLegAlts: (number | null)[] = new Array(plainPoints.length - 1).fill(null);
    for (let i = 0; i + 1 < plainPoints.length; i++) {
      for (let j = 0; j + 1 < plan.points.length; j++) {
        if (matchesPoint(plainPoints[i], plan.points[j]) && matchesPoint(plainPoints[i + 1], plan.points[j + 1])) {
          nextLegAlts[i] = plan.legAlts[j] ?? null;
          break;
        }
      }
    }
    if (nextLegAlts.some((v) => v !== null)) nextPlan.legAlts = nextLegAlts;
  }

  return {
    plan: nextPlan,
    points: joined,
    procedures: attached,
    conditionalLegs,
    notes,
  };
}

// --- FAA 28-day Preferred Route (PFR) low-altitude and TEC CSV parser ---

/** Default projection distance (NM) for radial-only PFR tokens (e.g. "EMI321") when not paired as an intersection. */
const DEFAULT_RADIAL_DISTANCE_NM = 10;

export type PreferredRoute = {
  origin: string;
  destination: string;
  routeString: string;
  type: string;
  altitude: string;
  aircraft: string;
  direction: string;
  area: string;
  hours: string[];
  points: RoutePoint[];
  airwayMeaByLeg: (number | null)[];
  airwayNameByLeg: (string | null)[];
  unresolved: string[];
  complete: boolean;
};

export type PreferredRoutesResult = {
  routes: PreferredRoute[];
  totalRows: number;
  skippedHigh: number;
  loadedWhole: number;
  partial: number;
};

/** RFC 4180 CSV parser handling quoted fields, embedded commas, escaped quotes, and CRLF/LF newlines. */
function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  // Guard against an unclosed trailing quote: drop the unterminated record instead of silently
  // swallowing malformed multi-line CSV input.
  if (inQuotes) return rows;
  row.push(field);
  if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
  return rows;
}

function nearestVariation(lat: number, lon: number, data: RouteLookupData): number {
  let bestVar = 0;
  let bestDist = Infinity;
  for (const a of data.airports) {
    if (a.variation === undefined || !Number.isFinite(a.variation)) continue;
    const d = geodesicNm(lat, lon, a.lat, a.lon);
    if (d < bestDist) {
      bestDist = d;
      bestVar = a.variation;
    }
  }
  return bestVar;
}

type ParsedRadialToken = {
  ident: string;
  radialDeg: number;
  distNm: number | null;
};

/**
 * Parse FAA radial/distance tokens:
 * - "EMI321015" (ident + 3-digit radial + 3-digit DME distance)
 * - "EMI321/15" or "EMI/321/15" (slash-delimited radial and distance)
 * - "EMI321" (ident + 3-digit radial, no explicit distance)
 */
function parseRadialToken(token: string): ParsedRadialToken | null {
  const upper = token.trim().toUpperCase();
  const frd = upper.match(/^([A-Z]{2,5})(\d{3})(\d{3})$/);
  if (frd) {
    const radialDeg = Number(frd[2]);
    const distNm = Number(frd[3]);
    if (radialDeg <= 360 && distNm > 0 && distNm <= 500) {
      return { ident: frd[1], radialDeg, distNm };
    }
    return null;
  }
  const slash = upper.match(/^([A-Z]{2,5})\/?(\d{3})\/(\d{1,3})$/);
  if (slash) {
    const radialDeg = Number(slash[2]);
    const distNm = Number(slash[3]);
    if (radialDeg <= 360 && distNm > 0 && distNm <= 500) {
      return { ident: slash[1], radialDeg, distNm };
    }
    return null;
  }
  const radOnly = upper.match(/^([A-Z]{2,3})(\d{3})$/);
  if (radOnly) {
    const radialDeg = Number(radOnly[2]);
    if (radialDeg <= 360) {
      return { ident: radOnly[1], radialDeg, distNm: null };
    }
  }
  return null;
}

function resolveRadialPoint(
  token: string,
  parsed: ParsedRadialToken,
  data: RouteLookupData,
  prev: Pick<RoutePoint, "lat" | "lon"> | null,
): RoutePoint | null {
  const base = resolvePoint(parsed.ident, data, prev);
  if (!base) return null;
  const variation = base.variationDeg ?? nearestVariation(base.lat, base.lon, data);
  const azimuth = norm360(parsed.radialDeg + variation);
  const distNm = parsed.distNm ?? DEFAULT_RADIAL_DISTANCE_NM;
  const [lat, lon] = geodesicDirect(base.lat, base.lon, azimuth, distNm);
  return {
    id: token.trim().toUpperCase(),
    name: token.trim().toUpperCase(),
    lat: round5(lat),
    lon: round5(lon),
    kind: "waypoint",
  };
}

function isHighAltitudePreferredRoute(typeRaw: string, routeString: string, altitudeRaw: string): boolean {
  const t = typeRaw.trim().toUpperCase();
  if (t === "H" || t === "SH" || t === "HIGH" || t === "NAR") return true;

  // High-altitude jet/Q routes (e.g. J80, Q100) are excluded per spec.
  const routeTokens = routeString.trim().toUpperCase().split(/[\s,]+/).filter(Boolean);
  if (routeTokens.some((tok) => /^[JQ]\d+$/.test(tok))) return true;

  // Explicit FL180+ only altitude floor when not labeled L/TEC.
  if (t !== "L" && t !== "SL" && t !== "LOW" && t !== "TEC") {
    const alt = altitudeRaw.trim().toUpperCase();
    const fl = alt.match(/\bFL\s*(\d{3})\b/);
    if (fl && Number(fl[1]) >= 180) return true;
  }

  return false;
}

function sameAirportCode(a: string, b: string): boolean {
  const ua = a.trim().toUpperCase();
  const ub = b.trim().toUpperCase();
  if (!ua || !ub) return false;
  if (ua === ub) return true;
  if (ua.length === 3 && ub === `K${ua}`) return true;
  if (ub.length === 3 && ua === `K${ub}`) return true;
  return false;
}

/**
 * Pure FAA 28-day Preferred Route (PFR) low-altitude and TEC CSV parser.
 * Filters out high-altitude jet routes per spec, expands published airways, resolves radial/distance
 * tokens (e.g. `EMI321`, `EMI321015`, `EMI321/15`) via WGS84 `geodesicDirect` (or radial intersection
 * when two radials are paired) when the base navaid/waypoint exists in `data`, and reports whole-route
 * load coverage (`{ routes, totalRows, skippedHigh, loadedWhole, partial }`).
 */
export function parsePreferredRoutes(csvText: string, data: RouteLookupData): PreferredRoutesResult {
  const rawRows = parseCsvRows(csvText);
  if (rawRows.length < 2) {
    return { routes: [], totalRows: 0, skippedHigh: 0, loadedWhole: 0, partial: 0 };
  }

  const header = rawRows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  const col = (...names: string[]): number => header.findIndex((h) => names.includes(h));

  const idxOrig = col("orig", "origin", "dep", "departure");
  const idxRoute = col("route string", "route", "route_string");
  const idxDest = col("dest", "destination", "arr", "arrival");
  const idxType = col("type", "route type");
  const idxAlt = col("altitude", "alt");
  const idxAcft = col("aircraft", "acft");
  const idxDir = col("direction", "dir");
  const idxArea = col("area");
  const idxH1 = col("hours1", "hours 1");
  const idxH2 = col("hours2", "hours 2");
  const idxH3 = col("hours3", "hours 3");

  if (idxOrig < 0 || idxRoute < 0 || idxDest < 0) {
    return { routes: [], totalRows: 0, skippedHigh: 0, loadedWhole: 0, partial: 0 };
  }

  const airwayByName = new Map<string, Airway>();
  for (const aw of data.airways ?? []) {
    airwayByName.set(aw.name.toUpperCase(), aw);
  }

  const routes: PreferredRoute[] = [];
  let totalRows = 0;
  let skippedHigh = 0;
  let loadedWhole = 0;
  let partial = 0;

  const cell = (r: string[], idx: number): string => (idx >= 0 && idx < r.length ? r[idx].trim() : "");

  for (let rIdx = 1; rIdx < rawRows.length; rIdx++) {
    const r = rawRows[rIdx];
    const origin = cell(r, idxOrig).toUpperCase();
    const routeString = cell(r, idxRoute);
    const destination = cell(r, idxDest).toUpperCase();
    if (!origin && !destination && !routeString) continue;

    totalRows++;
    const type = cell(r, idxType).toUpperCase();
    const altitude = cell(r, idxAlt);
    const aircraft = cell(r, idxAcft);
    const direction = cell(r, idxDir);
    const area = cell(r, idxArea);
    const hours = [cell(r, idxH1), cell(r, idxH2), cell(r, idxH3)].filter(Boolean);

    if (isHighAltitudePreferredRoute(type, routeString, altitude)) {
      skippedHigh++;
      continue;
    }

    const tokens = routeString
      .trim()
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (origin && (tokens.length === 0 || !sameAirportCode(tokens[0], origin))) {
      tokens.unshift(origin);
    }
    if (destination && (tokens.length === 0 || !sameAirportCode(tokens[tokens.length - 1], destination))) {
      tokens.push(destination);
    }

    const points: RoutePoint[] = [];
    const airwayMeaByLeg: (number | null)[] = [];
    const airwayNameByLeg: (string | null)[] = [];
    const unresolved: string[] = [];

    const resolveRouteToken = (raw: string, prev: Pick<RoutePoint, "lat" | "lon"> | null): RoutePoint | null => {
      const direct = resolvePoint(raw, data, prev);
      if (direct) return direct;
      const rad = parseRadialToken(raw);
      if (rad) return resolveRadialPoint(raw, rad, data, prev);
      return null;
    };

    const pushPoint = (pt: RoutePoint) => {
      if (points.length > 0) {
        const match = findAirwayLegMea(points[points.length - 1], pt, data.airways);
        airwayMeaByLeg.push(match ? match.meaFt : null);
        airwayNameByLeg.push(match ? match.airway : null);
      }
      points.push(pt);
    };

    for (let i = 0; i < tokens.length; i++) {
      const raw = tokens[i];
      const upper = raw.toUpperCase();
      if (upper === "DCT") continue;

      const airway = airwayByName.get(upper);
      if (airway) {
        const entry = points.length > 0 ? points[points.length - 1] : null;
        const nextRaw = i + 1 < tokens.length ? tokens[i + 1] : null;
        const exit = nextRaw ? resolveRouteToken(nextRaw, entry) : null;
        if (entry && exit) {
          const expanded = expandAirwaySegment(airway, entry, exit, data.waypoints);
          if (expanded) {
            for (let k = 0; k < expanded.points.length; k++) {
              points.push(expanded.points[k]);
              airwayMeaByLeg.push(expanded.meas[k]);
              airwayNameByLeg.push(airway.name);
            }
            i++;
            continue;
          }
        }
        unresolved.push(raw);
        continue;
      }

      const prev = points.length > 0 ? points[points.length - 1] : null;

      // Check paired radial intersection (e.g. "EMI321 HAR190") before falling back to single-radial geodesicDirect.
      const radA = parseRadialToken(raw);
      const nextRaw = i + 1 < tokens.length ? tokens[i + 1] : null;
      const radB = radA && radA.distNm === null && nextRaw && !airwayByName.has(nextRaw.toUpperCase())
        ? parseRadialToken(nextRaw)
        : null;
      if (radA && radB && radB.distNm === null && !resolvePoint(raw, data, prev) && !resolvePoint(nextRaw!, data, prev)) {
        const baseA = resolvePoint(radA.ident, data, prev);
        const baseB = resolvePoint(radB.ident, data, baseA ?? prev);
        if (baseA && baseB) {
          const azA = norm360(radA.radialDeg + (baseA.variationDeg ?? nearestVariation(baseA.lat, baseA.lon, data)));
          const azB = norm360(radB.radialDeg + (baseB.variationDeg ?? nearestVariation(baseB.lat, baseB.lon, data)));
          const hit = geodesicRayIntersection(baseA.lat, baseA.lon, azA, baseB.lat, baseB.lon, azB, "forward", 200);
          if (hit) {
            const label = `${upper}/${nextRaw!.toUpperCase()}`;
            pushPoint({
              id: label,
              name: label,
              lat: round5(hit[0]),
              lon: round5(hit[1]),
              kind: "waypoint",
            });
            i++;
            continue;
          }
        }
      }

      const pt = resolveRouteToken(raw, prev);
      if (!pt) {
        unresolved.push(raw);
        continue;
      }
      pushPoint(pt);
    }

    const complete = unresolved.length === 0 && points.length >= 2;
    if (complete) loadedWhole++;
    else partial++;

    routes.push({
      origin,
      destination,
      routeString,
      type,
      altitude,
      aircraft,
      direction,
      area,
      hours,
      points,
      airwayMeaByLeg,
      airwayNameByLeg,
      unresolved,
      complete,
    });
  }

  return { routes, totalRows, skippedHigh, loadedWhole, partial };
}
