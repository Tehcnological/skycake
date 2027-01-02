import type { Airway, Waypoint } from "./airway.js";
import type { Airport } from "./procedure.js";
/** One toggle each. Order is the legend order. */
export declare const KINDS: readonly ["B", "C", "D", "E", "E700", "EFLOOR", "MODEC", "TRSA", "SFRA", "SATR", "R", "P", "W", "MOA", "A", "TFR", "NSA", "DC60"];
export type Kind = (typeof KINDS)[number];
/** Not drawn: the chart under it shows where Class E starts at 700 ft (E700) or any other floor (EFLOOR). Kept for the
 * class of a place (airclass.ts). */
export declare const drawn: (k: Kind) => k is "R" | "B" | "P" | "D" | "W" | "E" | "A" | "C" | "MODEC" | "TRSA" | "SFRA" | "SATR" | "MOA" | "TFR" | "NSA" | "DC60";
/** Drawn as a line (Mode C veils,
 * the 60 NM ring around the DCA VOR/DME), not a volume: nothing to tap. */
export declare const tappable: (k: Kind) => boolean;
export type Ring = [lat: number, lon: number][];
/** Vertical datum reference for an airspace floor or ceiling. */
export type AltRef = "SFC" | "AGL" | "MSL" | "UNLTD";
/**
 * id: stable across data rebuilds while the FAA record stays the same (areaIds), so content can name one area.
 * rings: exterior polygon outlines only. holes: optional parallel array where holes[i] holds interior cutout rings for rings[i].
 * floorRef / ceilRef: explicit vertical references so SFC, AGL, MSL and UNLTD are never conflated with a regional scalar ground.
 */
export type Area = {
    id: string;
    kind: Kind;
    name: string;
    floor: number;
    ceiling: number;
    rings: Ring[];
    holes?: Ring[][];
    floorRef?: AltRef;
    ceilRef?: AltRef;
    floorAgl?: number;
    ceilAgl?: number;
    groundRange?: [low: number, high: number];
    /** The surface under it, on a map too wide for one height; left out, the file's. */
    ground?: number;
};
export type Bounds = {
    s: number;
    w: number;
    n: number;
    e: number;
};
/** Terrain: rows north to south, 16-bit little-endian feet MSL (raw Int16Array or lossless SCD1 compressed). */
export type Dem = {
    url: string;
    nx: number;
    ny: number;
};
/** The charts under the airspace: over the whole area the sectional and the IFR low; over its own map the TAC and the IFR area chart. */
export type Charts = {
    sectional: string;
    tac?: {
        url: string;
        bounds: Bounds;
    };
    low?: string;
    area?: {
        url: string;
        bounds: Bounds;
    };
};
export type ChartName = "tac" | "sectional" | "area" | "low";
/** An area's charts in the chart button's order. The area chart only covers its own map, so it needs the low around it. */
export declare const chartsOf: (c: Charts) => ChartName[];
/** The chart asked for if the area has it, else its first. */
export declare const pickChart: (c: Charts, wanted?: ChartName) => ChartName;
/** VFR: the visual charts and all the airspace. IFR: the enroute charts, special use airspace, SFRAs, airways and their fixes. */
export type Mode = "vfr" | "ifr";
export declare const modeOf: (c: ChartName) => Mode;
export declare const chartsIn: (c: Charts, m: Mode) => ChartName[];
export declare const shownIn: (m: Mode, k: Kind) => boolean;
/** Optional FAA Digital Obstacle File (DOF) binary layer metadata (visualization only; not for obstacle clearance). */
export type Obstacles = {
    url: string;
    count: number;
    minAgl: number;
    date: string;
};
/**
 * edition: the charts' 56-day edition. cycle: the 28-day procedure cycle (CIFP, d-TPP) the area was built from.
 * dem: representative terrain surface (NAVD88 feet). maxDem: optional separate conservative cell-maximum elevation
 * surface (never substituted for representative terrain; not for operational obstacle clearance).
 */
export type AirspaceFile = {
    edition: string;
    cycle?: string;
    bounds: Bounds;
    /** The map it is drawn on; left out, a flat grid over the bounds. */
    projection?: "usa" | "alaska";
    ground: number;
    charts: Charts;
    dem: Dem;
    maxDem?: Dem;
    areas: Area[];
    airports: Airport[];
    airways: Airway[];
    waypoints: Waypoint[];
    obstacles?: Obstacles;
    plates?: true;
};
/** Class E reaches 17,999 MSL; the view stops walls here so the chart stays readable. */
export declare const TOP = 18000;
/** NASR class airspace record to a kind. Class E shows from 700 and 14,500 ft only. 1,200 is nearly everywhere, and the
 * other floors (9,500 MSL in the mountains) lie inside it and say nothing. */
export declare function classKind(cls: string | null, localType: string | null, lowerVal: number, lowerCode: string | null): Kind | null;
/** Special use airspace type code to a kind. */
export declare function suaKind(typeCode: string | null): Kind | null;
/** Boundary airspace record (TYPE_CODE, LOCAL_TYPE) to a kind: TRSAs, SFRAs, special air traffic rule areas, offshore
 * Class E, permanent national defense TFRs and national security areas. The ADIZ is left out. */
export declare function boundaryKind(typeCode: string | null, localType: string | null, lowerVal?: number, lowerCode?: string | null): Kind | null;
/** An altitude in feet MSL. SFC values are heights above the ground; FL values are hundreds of feet; unlimited is Infinity. */
export declare function feet(val: number, uom: string | null, code: string | null, ground: number): number;
/** The surface under an area: its own on a whole-country map, else the file's one height. */
export declare const groundOf: (a: Pick<Area, "ground">, f: Pick<AirspaceFile, "ground">) => number;
/** Whether an area starts at the surface (uses explicit floorRef when present, falling back to legacy floor <= ground). */
export declare const isSurface: (a: Pick<Area, "floor" | "floorRef">, ground: number) => boolean;
/** Point-local floor altitude in feet MSL for an area, honoring SFC, AGL, and MSL semantics. */
export declare function floorFtAt(a: Pick<Area, "floor" | "floorRef" | "floorAgl">, localGround: number, dataGround: number): number;
/** Point-local ceiling altitude in feet MSL for an area, honoring UNLTD, SFC, AGL, and MSL semantics. */
export declare function ceilingFtAt(a: Pick<Area, "ceiling" | "ceilRef" | "ceilAgl">, localGround: number): number;
/** An altitude as the answer card says it: SFC at the surface, AGL when given, else feet with a thousands comma (5,000). */
export declare function feetText(ft: number, ground: number, ref?: AltRef, agl?: number): string;
/** Hundreds of feet, as the chart writes them; the ground floor reads SFC, unlimited UNL, a height above the ground keeps
 * its feet (700 AGL), and a ceiling up to but not including an altitude (2,999) reads with a minus (-30). */
export declare function hundreds(ft: number, ground: number, ref?: AltRef, agl?: number): string;
export declare const areaFloorText: (a: Pick<Area, "floor" | "floorRef" | "floorAgl">, ground: number) => string;
export declare const areaCeilingText: (a: Pick<Area, "ceiling" | "ceilRef" | "ceilAgl">, ground: number) => string;
export declare const areaFloorHundreds: (a: Pick<Area, "floor" | "floorRef" | "floorAgl">, ground: number) => string;
export declare const areaCeilingHundreds: (a: Pick<Area, "ceiling" | "ceilRef" | "ceilAgl">, ground: number) => string;
/**
 * Backward-compatible alias map for the 15 Alaska offshore airspace IDs renamed between 1.3.0 (db287e8a)
 * and 1.4.0 (1b176089) after the offshore CLASS_E7 vertical-datum and E700 ceiling fixes.
 */
export declare const LEGACY_AREA_IDS: Readonly<Record<string, string>>;
/**
 * Resolves an area ID against a dataset's known IDs. Returns `id` unchanged when already present,
 * or maps a known legacy ID to its canonical replacement when the legacy ID is absent and the
 * canonical ID exists in `knownIds`.
 */
export declare function resolveAreaId(id: string, knownIds: ReadonlySet<string>): string;
/**
 * One readable id per area, in the same order: kind and name ("d-chandler-municipal-airport-class-d"); where that
 * repeats, the floor and ceiling as the chart writes them ("b-phoenix-class-b-50-90"); where that still repeats, a
 * number by position, west to east, then north to south. Input order never changes an id.
 */
export declare function areaIds(areas: Omit<Area, "id">[], ground: number): string[];
/** A WGS84 ellipsoidal geodesic circle of radius nm around a point, one corner every 3 degrees. */
export declare function circle(lat: number, lon: number, nm: number): Ring;
/** Ray casting: is the point inside the ring? */
export declare function inRing(p: number[], ring: number[][]): boolean;
/** Point-in-polygon respecting interior holes. */
export declare function inPoly(p: number[], outer: number[][], holes?: number[][][]): boolean;
/** Point-in-area across all outer rings, excluding any interior cutout holes. */
export declare function inArea(a: Pick<Area, "rings" | "holes">, lat: number, lon: number): boolean;
/** Lazy 1-degree uniform grid + per-area AABB spatial index for fast airspace containment and proximity queries. */
export type SpatialIndex = {
    /** All areas containing (lat, lon), respecting holes and antimeridian bounds, in original data.areas order. */
    areasAt(lat: number, lon: number): Area[];
    /** Candidate areas whose AABB lies within padNm of (lat, lon), in original data.areas order. */
    areasNear(lat: number, lon: number, padNm: number): Area[];
};
/** Lazily builds and caches the 1-degree spatial grid + AABB index for an AirspaceFile. */
export declare function spatialIndex(data: AirspaceFile): SpatialIndex;
/** Indexed lookup of all areas containing (lat, lon), respecting holes and antimeridian bounds. */
export declare function areasAt(data: AirspaceFile, lat: number, lon: number): Area[];
/** Indexed lookup of candidate areas whose AABB lies within padNm of (lat, lon). */
export declare function areasNear(data: AirspaceFile, lat: number, lon: number, padNm: number): Area[];
/**
 * Where a ring's tag goes: well inside it, clear of its edges and holes, and of those spots the one nearest its middle.
 * avoid: smaller areas lying over it, whose ground is theirs to tag; ignored where they leave it none of its own.
 */
export declare function deepest(ring: number[][], holes?: number[][][], avoid?: number[][][]): number[];
/** Sutherland-Hodgman: the part of a convex/simple ring inside the bounds. Fewer than 3 points means it lies outside. */
export declare function clipRing(ring: Ring, b: Bounds): Ring;
