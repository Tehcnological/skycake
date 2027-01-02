import { type AirspaceFile, type Kind } from "./airspace.js";
import type { Airway, Waypoint } from "./airway.js";
import type { Airport, ConditionalLeg, Fix, FixKind, Path, Point, ProcType, Procedure, Segment } from "./procedure.js";
/** Maximum waypoints accepted in a route link or plan to bound untrusted input. */
export declare const MAX_ROUTE_POINTS = 32;
/** Default terrain clearance advisory threshold in feet AGL (not an obstacle check). */
export declare const TERRAIN_CLEARANCE_FT = 1000;
/** Default climb gradient (ft per NM) when climbFpm is not supplied. */
export declare const DEFAULT_CLIMB_FT_PER_NM = 400;
/** Default descent gradient (ft per NM) when descentFpm is not supplied. */
export declare const DEFAULT_DESCENT_FT_PER_NM = 300;
/** Default horizontal sampling interval along geodesic legs in NM. */
export declare const DEFAULT_SAMPLE_STEP_NM = 0.5;
/** Maximum total interpolated samples across a route to bound CPU work on long multi-point routes. */
export declare const MAX_ROUTE_SAMPLES = 4000;
export declare const TERRAIN_DISCLAIMER = "Terrain clearance check uses elevation grid only; it is not an obstacle check.";
/** Special use and special-rule airspace kinds checked directly alongside classAt(). */
export declare const SPECIAL_CROSSING_KINDS: readonly Kind[];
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
    airports: (Pick<Airport, "id" | "name" | "lat" | "lon" | "elev"> & {
        variation?: number;
    })[];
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
export declare function norm360(deg: number): number;
/**
 * Resolve a single route token against airports and waypoints.
 * Lookup order:
 * 1. Exact airport ID (e.g. KCHD, F70, KVNY).
 * 2. Exact waypoint name (e.g. PDZ, VNY, DARTS), preferring nearest to `prev` when repeated.
 * 3. US 3-letter airport shorthand ("K" + 3 letters, e.g. CHD -> KCHD).
 */
export declare function resolvePoint(token: string, data: RouteLookupData, prev?: Pick<RoutePoint, "lat" | "lon"> | null): RoutePoint | null;
/**
 * Find whether two consecutive route points form a direct published leg on any airway in `airways`.
 */
export declare function findAirwayLegMea(from: Pick<RoutePoint, "lat" | "lon">, to: Pick<RoutePoint, "lat" | "lon">, airways?: Airway[]): {
    airway: string;
    meaFt: number | null;
} | null;
/**
 * Parse a whitespace-separated typed route string (e.g. "PDZ V186 VNY" or "KCHD KCGZ KTUS").
 * Expands airways from `data.airways` into their published fixes when entry and exit fixes lie
 * connected on that airway (forward or reverse). Any token that cannot be placed is returned in
 * `unresolved` and left out, never guessed.
 */
export declare function parseTypedRoute(text: string, data: RouteLookupData): ParsedRoute;
/**
 * Exact aviation wind triangle solver.
 * - `courseDeg`: desired true course (degrees clockwise from north)
 * - `tasKt`: true airspeed in knots (must be > 0)
 * - `windDirDeg`: direction wind is blowing FROM (degrees true)
 * - `windKt`: wind speed in knots (>= 0)
 * - `variationDeg`: optional magnetic variation (+E / -W); when omitted, headingRef is "true"
 * Returns null whenever no valid heading/groundspeed solution exists (crosswind >= TAS or GS <= 0).
 */
export declare function windTriangle(courseDeg: number, tasKt: number, windDirDeg: number, windKt: number, variationDeg?: number): WindTriangleResult | null;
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
export declare function cruisingAltitudeNote(params: {
    rules: RouteRules;
    altitudeFt: number;
    courseDeg: number;
    courseRef?: "magnetic" | "true";
    maxGroundFt?: number;
    airwayMeaFt?: number | null;
}): CruisingAltitudeCheck;
/**
 * Compute geodesic leg distances, true/magnetic courses, wind triangles, leg times, fuel burn,
 * cruising altitude advisories, and route totals. Uses cruise figures for time and fuel.
 */
export declare function planRoute(plan: RoutePlan, options?: PlanRouteOptions): PlannedRoute;
/**
 * Sample vertical elevation profile and terrain clearance along WGS84 geodesic legs.
 * Flags segments where the planned profile is below 1,000 ft above terrain (excluding normal
 * terminal takeoff/landing climb/descent within the airport 1,000 ft AGL envelope unless terrain
 * rises above the flight path). Always sets `notObstacleCheck: true`.
 */
export declare function sampleRouteProfile(plan: RoutePlan, data: AirspaceFile, grid: TerrainSampler, options?: SampleRouteOptions): RouteProfileResult;
/**
 * Sample airspace and Special Use Airspace crossings along the planned 3D route profile.
 * Samples both `classAt()` / `needs()` (for Class A, B, C, D, surface E) AND direct polygon/altitude
 * tests against all SUA and special areas (R, P, W, MOA, A, TFR, SFRA, NSA, TRSA, SATR).
 * Returns deduplicated crossings in route order alongside the full terrain/elevation profile.
 */
export declare function sampleRouteCrossings(plan: RoutePlan, data: AirspaceFile, grid: TerrainSampler, options?: SampleRouteOptions): RouteCrossingsResult;
/**
 * Deterministically encode a RoutePlan into a compact URL-safe `?route=...` parameter string.
 * Caps encoded points at `MAX_ROUTE_POINTS` (32).
 */
export declare function encodeRouteParam(plan: RoutePlan): string;
/**
 * Decode an untrusted `?route=...` parameter string back into a validated RoutePlan.
 * Rejects oversized point counts (> 32), non-finite numbers, out-of-range coordinates or flight
 * parameters, invalid types, and malformed/truncated encodings cleanly with `null` (never throws).
 */
export declare function decodeRouteParam(param: unknown): RoutePlan | null;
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
export declare function buildRouteWalkthroughSteps(plan: RoutePlan, data: AirspaceFile, grid: TerrainSampler, maxGrid?: TerrainSampler, options?: Omit<SampleRouteOptions, "maxGrid"> & Pick<PlanRouteOptions, "airwayMeaByLeg" | "airwayNameByLeg">): RouteWalkthroughStep[];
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
    plot: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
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
/**
 * Pure SVG-coordinate projector for the vertical route profile tab.
 * Converts terrain/planned samples, MEAs, low-clearance warnings, and airspace crossings into
 * deterministic pixel coordinates and tick marks within the given viewport.
 */
export declare function buildRouteProfileGeometry(profile: RouteProfileResult, crossings: readonly AirspaceCrossing[], viewport: ProfileViewport): RouteProfileGeometry;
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
    conditionalLegs: (ConditionalLeg & {
        procedure: string;
        procedureType: ProcType;
        airport: string;
    })[];
    /** Advisory notes (e.g. ignored mismatched procedure types or unconstrained procedure fixes). */
    notes: string[];
};
/**
 * Pure procedure-join helper attaching published SID, STAR, and/or IAP waypoints and paths onto the
 * departure and destination ends of a RoutePlan. Strictly preserves published altitudes (`publishedAlt`),
 * speeds (`publishedSpeed`), path epistemic metadata, and `conditionalLegs` without fabricating altitudes
 * for unconstrained fixes.
 */
export declare function joinRouteProcedures(plan: RoutePlan, procs: JoinRouteProceduresInput): JoinedRoutePlan;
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
/**
 * Pure FAA 28-day Preferred Route (PFR) low-altitude and TEC CSV parser.
 * Filters out high-altitude jet routes per spec, expands published airways, resolves radial/distance
 * tokens (e.g. `EMI321`, `EMI321015`, `EMI321/15`) via WGS84 `geodesicDirect` (or radial intersection
 * when two radials are paired) when the base navaid/waypoint exists in `data`, and reports whole-route
 * load coverage (`{ routes, totalRows, skippedHigh, loadedWhole, partial }`).
 */
export declare function parsePreferredRoutes(csvText: string, data: RouteLookupData): PreferredRoutesResult;
