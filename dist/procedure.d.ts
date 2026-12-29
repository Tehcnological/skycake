import type { Bounds } from "./airspace.js";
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
export type Fix = {
    name: string;
    lat: number;
    lon: number;
    ft: number;
    alt: string | null;
    role: "IAF" | "IF" | "FAF" | "MAP" | null;
    seg: Segment;
    kind?: FixKind | null;
    speed?: string | null;
};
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
export type Airport = {
    id: string;
    name: string;
    lat: number;
    lon: number;
    elev: number;
    procedures: {
        type: ProcType;
        name: string;
    }[];
    diagram?: {
        url: string;
        bounds: Bounds;
    }; /** The FAA's own PDF of it, where there is no picture to lay on the ground. */
    diagramPdf?: string;
};
export type StyledPathPiece = {
    seg: Segment;
    pts: Point[];
    status: PathStatus;
    approx: boolean;
    pathTerm?: string;
};
/** True when a Path (or any span within it) represents a conditional/aircraft-dependent display approximation. */
export declare function isConditionalPath(p: Path): boolean;
/**
 * Splits a Path into uniformly styled pieces by epistemic status (`resolved`, `nominal`, `conditional`).
 * Legacy pre-v2 Paths without `status` or `spans` stay single pieces (`vectors` -> `conditional`, others -> `resolved`).
 */
export declare function splitPathByStatus(p: Path): StyledPathPiece[];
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
/** A leg's altitude constraint as the chart gives it, and the height the path is drawn at. */
export declare function constraint(l: string): {
    alt: string | null;
    ft: number | null;
};
/** A leg's speed limit as "210K", with + (at or above) or - (at or below); null without one. */
export declare function legSpeed(l: string): string | null;
/** The chart symbol for a leg's fix, from its section, its waypoint description code and its waypoint record's type. */
export declare function legKind(l: string, types: Map<string, string>, airport: string): FixKind | null;
export type WalkResult = {
    pts: Point[];
    spans: PathSpan[];
    conditionalLegs: Omit<ConditionalLeg, "seg">[];
};
/**
 * Walks legs into a WGS84 ellipsoidal 3D path with per-leg epistemic status spans.
 * Heights come from constraints; between them altitude interpolates linearly by WGS84 ground distance.
 */
export declare function walkDetailed(rows: Row[], airportVar: number, start?: Point, seed?: number): WalkResult;
/** Compatibility wrapper returning only points. */
export declare function walk(rows: Row[], airportVar: number, start?: Point, seed?: number): Point[];
/** Liang-Barsky, piece by piece: the parts of a path inside the bounds, cut exactly at the edge. */
export declare function clipPath(pts: Point[], b: Bounds): Point[][];
/** Every airport inside the bounds with its approaches, departures and arrivals, each cut to the bounds. */
export declare function parseProcedures(text: string, b: Bounds): {
    airports: Airport[];
    procedures: Procedure[];
};
/**
 * Airports inside the bounds with an approach that leaves them. An area leaves these out rather than show an approach
 * cut, and rather than grow to fit it: in Florida each long approach reaches another airport, up to Gainesville.
 */
export declare function airportsOffMap(text: string, b: Bounds): Set<string>;
export {};
