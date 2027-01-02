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
import { geodesicDirect, geodesicInverse, geodesicNm, unwrapLonNear } from "./geodesic.js";
import type { Airport } from "./procedure.js";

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
export const MAX_ROUTE_SAMPLES = 2000;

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
};

export type RouteCrossingsResult = {
  crossings: AirspaceCrossing[];
  profile: RouteProfileResult;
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
  const stepNm = Math.max(requestedStepNm, totalNm / MAX_ROUTE_SAMPLES);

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
  let overallMaxGround = -Infinity;
  let minClearanceFt = Infinity;

  for (let i = 0; i < legMeta.length; i++) {
    const meta = legMeta[i];
    const from = plan.points[i];
    const to = plan.points[i + 1];
    const steps = Math.max(1, Math.ceil(meta.distNm / stepNm));

    for (let s = 0; s <= steps; s++) {
      // Avoid duplicating interior leg junction points at identical distance.
      if (i > 0 && s === 0) continue;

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

      const gFt = sampleElevation(data, grid, lat, lon);
      const mgFt = Math.max(gFt, sampleElevation(data, maxSampler, lat, lon));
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

  // Group contiguous terrain-warning samples into segments.
  const terrainWarnings: TerrainWarningSegment[] = [];
  let active: TerrainWarningSegment | null = null;
  for (const smp of samples) {
    if (smp.terrainWarning) {
      if (!active || active.legIndex !== smp.legIndex) {
        if (active) terrainWarnings.push(active);
        active = {
          legIndex: smp.legIndex,
          startNm: smp.distNm,
          endNm: smp.distNm,
          minClearanceFt: smp.clearanceFt,
          maxTerrainFt: smp.maxGroundFt,
          plannedFt: smp.plannedFt,
          notObstacleCheck: true,
          note: "",
        };
      } else {
        active.endNm = smp.distNm;
        if (smp.clearanceFt < active.minClearanceFt) {
          active.minClearanceFt = smp.clearanceFt;
          active.plannedFt = smp.plannedFt;
        }
        if (smp.maxGroundFt > active.maxTerrainFt) active.maxTerrainFt = smp.maxGroundFt;
      }
    } else if (active) {
      terrainWarnings.push(active);
      active = null;
    }
  }
  if (active) terrainWarnings.push(active);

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

  const intGrid = grid instanceof Int16Array ? grid : null;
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
  ) => {
    const existing = activeById.get(id);
    if (existing && sampleIdx - existing.lastIdx <= 1) {
      existing.entry.exitNm = Math.max(existing.entry.exitNm, distNm);
      if (!existing.entry.legs.includes(legIndex)) existing.entry.legs.push(legIndex);
      existing.entry.requirements = mergeRequirements(existing.entry.requirements, req);
      existing.lastIdx = sampleIdx;
    } else {
      const entry: AirspaceCrossing = {
        id,
        kind,
        name,
        isSpecialUse,
        floorText,
        ceilingText,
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
    const cls: Class = classAt(data, intGrid, smp.lat, qLon, smp.plannedFt);
    const req = needs(cls, smp.plannedFt);

    if (cls.kind === "A") {
      record("class-a", "CLASS_A", "Class A", false, "18,000", "FL600", smp.distNm, smp.legIndex, sampleIdx, req);
    } else if (cls.area) {
      const area = areaById.get(cls.area);
      if (area) {
        const gRef = groundOf(area, data);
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
        );
      }
    }
  }

  return { crossings, profile };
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
  const stripped = text.replace(/[\u0000-\u001f\u007f]/g, "");
  let out = "";
  let bytes = 0;
  for (const ch of stripped) {
    if (out.length + ch.length > maxChars) break;
    const chBytes = utf8Encoder.encode(JSON.stringify(ch)).length - 2;
    if (bytes + chBytes > maxJsonUtf8Bytes) break;
    out += ch;
    bytes += chBytes;
  }
  return out;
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
    const cleanName = truncateUtf8Json(p.name, 64, 64);
    const cleanId = typeof p.id === "string" ? truncateUtf8Json(p.id, 16, 16) : "";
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
