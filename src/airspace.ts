// Airspace for the 3D view: FAA records mapped to chart types, altitudes in feet MSL with explicit
// vertical references (SFC, AGL, MSL, UNLTD), and hole-preserving outlines clipped to the chart area.
// Built by scripts/build-area.ts; the browser only reads the result.
import type { Airway, Waypoint } from "./airway.js";
import { geodesicDirect } from "./geodesic.js";
import type { Airport } from "./procedure.js";

/** One toggle each. Order is the legend order. */
export const KINDS = ["B", "C", "D", "E", "E700", "EFLOOR", "MODEC", "TRSA", "SFRA", "SATR", "R", "P", "W", "MOA", "A", "TFR", "NSA", "DC60"] as const;
export type Kind = (typeof KINDS)[number];
/** Not drawn: the chart under it shows where Class E starts at 700 ft (E700) or any other floor (EFLOOR). Kept for the
 * class of a place (airclass.ts). */
export const drawn = (k: Kind) => k !== "E700" && k !== "EFLOOR";
/** Drawn as a line (Mode C veils,
 * the 60 NM ring around the DCA VOR/DME), not a volume: nothing to tap. */
export const tappable = (k: Kind) => !["E700", "EFLOOR", "MODEC", "DC60"].includes(k);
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
export type Bounds = { s: number; w: number; n: number; e: number };
/** Terrain: rows north to south, 16-bit little-endian feet MSL (raw Int16Array or lossless SCD1 compressed). */
export type Dem = { url: string; nx: number; ny: number };
/** The charts under the airspace: over the whole area the sectional and the IFR low; over its own map the TAC and the IFR area chart. */
export type Charts = { sectional: string; tac?: { url: string; bounds: Bounds }; low?: string; area?: { url: string; bounds: Bounds } };
export type ChartName = "tac" | "sectional" | "area" | "low";
/** An area's charts in the chart button's order. The area chart only covers its own map, so it needs the low around it. */
export const chartsOf = (c: Charts): ChartName[] => [...(c.tac ? ["tac" as const] : []), "sectional", ...(c.low && c.area ? ["area" as const] : []), ...(c.low ? ["low" as const] : [])];
/** The chart asked for if the area has it, else its first. */
export const pickChart = (c: Charts, wanted?: ChartName): ChartName => (wanted && chartsOf(c).includes(wanted) ? wanted : chartsOf(c)[0]);
/** VFR: the visual charts and all the airspace. IFR: the enroute charts, special use airspace, SFRAs, airways and their fixes. */
export type Mode = "vfr" | "ifr";
export const modeOf = (c: ChartName): Mode => (c === "area" || c === "low" ? "ifr" : "vfr");
export const chartsIn = (c: Charts, m: Mode): ChartName[] => chartsOf(c).filter((x) => modeOf(x) === m);
const IFR_TOO: readonly Kind[] = ["SFRA", "R", "P", "W", "MOA", "A", "TFR"];
export const shownIn = (m: Mode, k: Kind) => m === "vfr" || IFR_TOO.includes(k);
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
export const TOP = 18000;

/** NASR class airspace record to a kind. Class E shows from 700 and 14,500 ft only. 1,200 is nearly everywhere, and the
 * other floors (9,500 MSL in the mountains) lie inside it and say nothing. */
export function classKind(cls: string | null, localType: string | null, lowerVal: number, lowerCode: string | null): Kind | null {
  if (cls === "B" || cls === "C" || cls === "D") return cls;
  if (localType === "MODE C") return "MODEC";
  if (localType === "CLASS_E2" || localType === "CLASS_E3" || localType === "CLASS_E4") {
    if (lowerCode === "SFC" && lowerVal === 700) return "E700";
    if (lowerVal > 0 && lowerVal < 14500) return "EFLOOR";
    return "E";
  }
  if (localType === "CLASS_E5" && lowerCode === "SFC" && lowerVal === 700) return "E700";
  // Any other floor (9,500 MSL in the mountains) is charted; 1,200 AGL is the default and 14,500 MSL everywhere.
  if (["CLASS_E5", "CLASS_E6", "CLASS_E"].includes(localType ?? "") && !(lowerCode === "SFC" && lowerVal === 1200) && lowerVal > 0 && lowerVal < 14500) return "EFLOOR";
  return null;
}

/** Special use airspace type code to a kind. */
export function suaKind(typeCode: string | null): Kind | null {
  return ({ R: "R", P: "P", W: "W", MOA: "MOA", A: "A" } as Record<string, Kind>)[typeCode ?? ""] ?? null;
}

/** Boundary airspace record (TYPE_CODE, LOCAL_TYPE) to a kind: TRSAs, SFRAs, special air traffic rule areas, offshore
 * Class E, permanent national defense TFRs and national security areas. The ADIZ is left out. */
export function boundaryKind(typeCode: string | null, localType: string | null, lowerVal = NaN, lowerCode: string | null = null): Kind | null {
  if (typeCode === "TRSA") return "TRSA";
  if (localType === "CLASS_E7") {
    if (lowerCode === "SFC" && lowerVal === 0) return "E";
    if (lowerVal === 700 && (lowerCode === null || lowerCode === "SFC")) return "E700";
    return "EFLOOR";
  }
  if (localType === "NDA_TFR") return "TFR";
  if (typeCode === "NSA") return "NSA";
  if (typeCode !== "SATA") return null;
  return localType === "SFRA" ? "SFRA" : localType === "SPEC_AT_RULES" ? "SATR" : null;
}

/** An altitude in feet MSL. SFC values are heights above the ground; FL values are hundreds of feet; unlimited is Infinity. */
export function feet(val: number, uom: string | null, code: string | null, ground: number): number {
  if (code === "UNLTD") return Infinity;
  if (code === "SFC") return ground + val;
  return uom === "FL" ? val * 100 : val;
}

/** The surface under an area: its own on a whole-country map, else the file's one height. */
export const groundOf = (a: Pick<Area, "ground">, f: Pick<AirspaceFile, "ground">) => a.ground ?? f.ground;
/** Whether an area starts at the surface (uses explicit floorRef when present, falling back to legacy floor <= ground). */
export const isSurface = (a: Pick<Area, "floor" | "floorRef">, ground: number): boolean =>
  a.floorRef !== undefined ? a.floorRef === "SFC" : a.floor <= ground;

/** Point-local floor altitude in feet MSL for an area, honoring SFC, AGL, and MSL semantics. */
export function floorFtAt(a: Pick<Area, "floor" | "floorRef" | "floorAgl">, localGround: number, dataGround: number): number {
  if (a.floorRef === "SFC") return localGround;
  if (a.floorRef === "AGL") return localGround + (a.floorAgl ?? 0);
  if (a.floorRef === "MSL") return a.floor;
  return a.floor <= dataGround ? localGround : a.floor;
}

/** Point-local ceiling altitude in feet MSL for an area, honoring UNLTD, SFC, AGL, and MSL semantics. */
export function ceilingFtAt(a: Pick<Area, "ceiling" | "ceilRef" | "ceilAgl">, localGround: number): number {
  if (a.ceilRef === "UNLTD") return Infinity;
  if (a.ceilRef === "SFC") return localGround;
  if (a.ceilRef === "AGL") return localGround + (a.ceilAgl ?? 0);
  return a.ceiling;
}

/** An altitude as the answer card says it: SFC at the surface, AGL when given, else feet with a thousands comma (5,000). */
export function feetText(ft: number, ground: number, ref?: AltRef, agl?: number): string {
  if (ref === "SFC") return "SFC";
  if (ref === "UNLTD") return "UNLTD";
  if (ref === "AGL" && agl !== undefined) return `${agl.toLocaleString("en-US")} AGL`;
  if (ref === "MSL" || ref === "AGL") return ft.toLocaleString("en-US");
  return ft <= ground ? "SFC" : ft.toLocaleString("en-US");
}

/** Hundreds of feet, as the chart writes them; the ground floor reads SFC, unlimited UNL, a height above the ground keeps
 * its feet (700 AGL), and a ceiling up to but not including an altitude (2,999) reads with a minus (-30). */
export function hundreds(ft: number, ground: number, ref?: AltRef, agl?: number): string {
  if (ref === "SFC") return "SFC";
  if (ref === "UNLTD") return "UNL";
  if (ref === "AGL" && agl !== undefined) return `${agl.toLocaleString("en-US")} AGL`;
  if (ref === undefined && ft <= ground) return "SFC";
  return ft % 100 === 99 ? `-${(ft + 1) / 100}` : String(Math.round(ft / 100));
}

export const areaFloorText = (a: Pick<Area, "floor" | "floorRef" | "floorAgl">, ground: number): string =>
  feetText(a.floor, ground, a.floorRef, a.floorAgl);
export const areaCeilingText = (a: Pick<Area, "ceiling" | "ceilRef" | "ceilAgl">, ground: number): string =>
  feetText(a.ceiling, ground, a.ceilRef, a.ceilAgl);
export const areaFloorHundreds = (a: Pick<Area, "floor" | "floorRef" | "floorAgl">, ground: number): string =>
  hundreds(a.floor, ground, a.floorRef, a.floorAgl);
export const areaCeilingHundreds = (a: Pick<Area, "ceiling" | "ceilRef" | "ceilAgl">, ground: number): string =>
  hundreds(a.ceiling, ground, a.ceilRef, a.ceilAgl);

// Ids keep a TNI ceiling's whole hundreds (30, not -30), so they stayed the same when the data started recording it.
const idFeet = (ft: number, ground: number, ref?: AltRef) =>
  (ref !== undefined ? ref === "SFC" : ft <= ground) ? "SFC" : String(Math.round(ft / 100));

/**
 * Backward-compatible alias map for the 15 Alaska offshore airspace IDs renamed between 1.3.0 (db287e8a)
 * and 1.4.0 (1b176089) after the offshore CLASS_E7 vertical-datum and E700 ceiling fixes.
 */
export const LEGACY_AREA_IDS: Readonly<Record<string, string>> = {
  "e700-control-1487l": "efloor-control-1487l-7-180",
  "e700-gulf-of-alaska-low": "efloor-gulf-of-alaska-low",
  "e700-norton-sound-low-7-180-1": "efloor-norton-sound-low-7-180-1",
  "e700-norton-sound-low-7-180-2": "efloor-norton-sound-low-7-180-2",
  "efloor-control-1234l-sfc-180": "e-control-1234l",
  "e700-control-1234l-7-180-1": "e700-control-1234l-7-7-1",
  "e700-control-1234l-7-180-2": "e700-control-1234l-7-7-2",
  "e700-control-1234l-7-180-3": "e700-control-1234l-7-7-3",
  "e700-control-1234l-7-180-4": "e700-control-1234l-7-7-4",
  "e700-control-1234l-7-180-5": "e700-control-1234l-7-7-5",
  "e700-control-1234l-7-180-6": "e700-control-1234l-7-7-6",
  "e700-control-1234l-7-180-7": "e700-control-1234l-7-7-7",
  "e700-control-1234l-7-180-8": "e700-control-1234l-7-7-8",
  "e700-control-1234l-7-180-9": "e700-control-1234l-7-7-9",
  "e700-control-1234l-7-180-10": "e700-control-1234l-7-7-10",
};

/**
 * Resolves an area ID against a dataset's known IDs. Returns `id` unchanged when already present,
 * or maps a known legacy ID to its canonical replacement when the legacy ID is absent and the
 * canonical ID exists in `knownIds`.
 */
export function resolveAreaId(id: string, knownIds: ReadonlySet<string>): string {
  if (knownIds.has(id)) return id;
  const canonical = Object.hasOwn(LEGACY_AREA_IDS, id) ? LEGACY_AREA_IDS[id] : undefined;
  return canonical !== undefined && knownIds.has(canonical) ? canonical : id;
}
/**
 * One readable id per area, in the same order: kind and name ("d-chandler-municipal-airport-class-d"); where that
 * repeats, the floor and ceiling as the chart writes them ("b-phoenix-class-b-50-90"); where that still repeats, a
 * number by position, west to east, then north to south. Input order never changes an id.
 */
export function areaIds(areas: Omit<Area, "id">[], ground: number): string[] {
  const slug = (a: Omit<Area, "id">) => `${a.kind}-${a.name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const count = <T>(xs: T[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<T, number>());
  const base = areas.map(slug);
  const baseN = count(base);
  const mid = areas.map((a, i) =>
    baseN.get(base[i])! > 1 ? `${base[i]}-${idFeet(a.floor, a.ground ?? ground, a.floorRef)}-${idFeet(a.ceiling, a.ground ?? ground, a.ceilRef)}`.toLowerCase() : base[i],
  );
  const midN = count(mid);
  const centre = (a: Omit<Area, "id">) => {
    const r = a.rings[0];
    return [r.reduce((s, p) => s + p[1], 0) / r.length, r.reduce((s, p) => s + p[0], 0) / r.length];
  };
  const out = [...mid];
  for (const [id, n] of midN) {
    if (n < 2) continue;
    const idx = mid.map((m, i) => (m === id ? i : -1)).filter((i) => i >= 0);
    idx.sort((i, j) => {
      const [lonI, latI] = centre(areas[i]), [lonJ, latJ] = centre(areas[j]);
      return lonI - lonJ || latJ - latI;
    });
    idx.forEach((i, k) => (out[i] = `${id}-${k + 1}`));
  }
  return out;
}

/** A WGS84 ellipsoidal geodesic circle of radius nm around a point, one corner every 3 degrees. */
export function circle(lat: number, lon: number, nm: number): Ring {
  return Array.from({ length: 120 }, (_, i) => {
    const [la, lo] = geodesicDirect(lat, lon, i * 3, nm);
    return [Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5];
  });
}

/** Ray casting: is the point inside the ring? */
export function inRing(p: number[], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, c] = [ring[i], ring[j]];
    if (a[1] > p[1] !== c[1] > p[1] && p[0] < ((c[0] - a[0]) * (p[1] - a[1])) / (c[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Point-in-polygon respecting interior holes. */
export function inPoly(p: number[], outer: number[][], holes?: number[][][]): boolean {
  if (!inRing(p, outer)) return false;
  return !holes?.some((h) => inRing(p, h));
}

/** Point-in-area across all outer rings, excluding any interior cutout holes. */
export function inArea(a: Pick<Area, "rings" | "holes">, lat: number, lon: number): boolean {
  const p = [lat, lon];
  for (let i = 0; i < a.rings.length; i++) {
    if (inPoly(p, a.rings[i], a.holes?.[i])) return true;
  }
  return false;
}

/** Lazy 1-degree uniform grid + per-area AABB spatial index for fast airspace containment and proximity queries. */
export type SpatialIndex = {
  /** All areas containing (lat, lon), respecting holes and antimeridian bounds, in original data.areas order. */
  areasAt(lat: number, lon: number): Area[];
  /** Candidate areas whose AABB lies within padNm of (lat, lon), in original data.areas order. */
  areasNear(lat: number, lon: number, padNm: number): Area[];
};

const spatialCache = new WeakMap<AirspaceFile, { areas: Area[]; len: number; index: SpatialIndex }>();

const gridCellKey = (row: number, col: number) => (row + 180) * 1024 + (col + 512);
const normLonBounds = (bounds: Bounds, lon: number) => (bounds.w < -180 && lon > bounds.e ? lon - 360 : lon);

function buildSpatialIndex(data: AirspaceFile): SpatialIndex {
  const areas = data.areas;
  const bounds = data.bounds;
  const n = areas.length;
  const boxes = new Float64Array(n * 4);
  const grid = new Map<number, number[]>();

  for (let i = 0; i < n; i++) {
    const a = areas[i];
    let s = Infinity, north = -Infinity, w = Infinity, e = -Infinity;
    for (let ri = 0; ri < a.rings.length; ri++) {
      const r = a.rings[ri];
      for (let k = 0; k < r.length; k++) {
        const lat = r[k][0], lon = r[k][1];
        if (lat < s) s = lat;
        if (lat > north) north = lat;
        if (lon < w) w = lon;
        if (lon > e) e = lon;
      }
      const hs = a.holes?.[ri];
      if (hs) {
        for (let hi = 0; hi < hs.length; hi++) {
          const h = hs[hi];
          for (let k = 0; k < h.length; k++) {
            const lat = h[k][0], lon = h[k][1];
            if (lat < s) s = lat;
            if (lat > north) north = lat;
            if (lon < w) w = lon;
            if (lon > e) e = lon;
          }
        }
      }
    }
    const o = i * 4;
    boxes[o] = s;
    boxes[o + 1] = north;
    boxes[o + 2] = w;
    boxes[o + 3] = e;
    if (s > north || w > e) continue;
    const r0 = Math.floor(s), r1 = Math.floor(north);
    const c0 = Math.floor(w), c1 = Math.floor(e);
    for (let row = r0; row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        const k = gridCellKey(row, col);
        let bucket = grid.get(k);
        if (!bucket) grid.set(k, (bucket = []));
        bucket.push(i);
      }
    }
  }

  const seen = new Uint32Array(n);
  let stamp = 0;

  return {
    areasAt(lat, lon) {
      const nLon = normLonBounds(bounds, lon);
      const bucket = grid.get(gridCellKey(Math.floor(lat), Math.floor(nLon)));
      if (!bucket) return [];
      const out: Area[] = [];
      for (let bi = 0; bi < bucket.length; bi++) {
        const i = bucket[bi];
        const o = i * 4;
        if (lat < boxes[o] || lat > boxes[o + 1] || nLon < boxes[o + 2] || nLon > boxes[o + 3]) continue;
        const a = areas[i];
        if (inArea(a, lat, nLon)) out.push(a);
      }
      return out;
    },
    areasNear(lat, lon, padNm) {
      const nLon = normLonBounds(bounds, lon);
      // Conservative degree padding (WGS84 meridian arc is ~59.7-60.3 NM/deg).
      const padLat = padNm / 59 + 0.002;
      const cosLat = Math.max(0.05, Math.cos((Math.min(89, Math.abs(lat) + padLat) * Math.PI) / 180));
      const padLon = padLat / cosLat;
      const r0 = Math.floor(lat - padLat), r1 = Math.floor(lat + padLat);
      const c0 = Math.floor(nLon - padLon), c1 = Math.floor(nLon + padLon);
      const single = r0 === r1 && c0 === c1;

      if (single) {
        const bucket = grid.get(gridCellKey(r0, c0));
        if (!bucket) return [];
        const out: Area[] = [];
        for (let bi = 0; bi < bucket.length; bi++) {
          const i = bucket[bi];
          const o = i * 4;
          if (lat + padLat < boxes[o] || lat - padLat > boxes[o + 1] || nLon + padLon < boxes[o + 2] || nLon - padLon > boxes[o + 3]) continue;
          out.push(areas[i]);
        }
        return out;
      }

      stamp = (stamp + 1) >>> 0;
      if (stamp === 0) {
        seen.fill(0);
        stamp = 1;
      }
      const idxs: number[] = [];
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const bucket = grid.get(gridCellKey(row, col));
          if (!bucket) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            const i = bucket[bi];
            if (seen[i] === stamp) continue;
            seen[i] = stamp;
            const o = i * 4;
            if (lat + padLat < boxes[o] || lat - padLat > boxes[o + 1] || nLon + padLon < boxes[o + 2] || nLon - padLon > boxes[o + 3]) continue;
            idxs.push(i);
          }
        }
      }
      idxs.sort((a, b) => a - b);
      const out: Area[] = new Array(idxs.length);
      for (let k = 0; k < idxs.length; k++) out[k] = areas[idxs[k]];
      return out;
    },
  };
}

/** Lazily builds and caches the 1-degree spatial grid + AABB index for an AirspaceFile. */
export function spatialIndex(data: AirspaceFile): SpatialIndex {
  const cached = spatialCache.get(data);
  if (cached && cached.areas === data.areas && cached.len === data.areas.length) return cached.index;
  const index = buildSpatialIndex(data);
  spatialCache.set(data, { areas: data.areas, len: data.areas.length, index });
  return index;
}

/** Indexed lookup of all areas containing (lat, lon), respecting holes and antimeridian bounds. */
export function areasAt(data: AirspaceFile, lat: number, lon: number): Area[] {
  return spatialIndex(data).areasAt(lat, lon);
}

/** Indexed lookup of candidate areas whose AABB lies within padNm of (lat, lon). */
export function areasNear(data: AirspaceFile, lat: number, lon: number, padNm: number): Area[] {
  return spatialIndex(data).areasNear(lat, lon, padNm);
}

const toEdge2 = ([x, y]: number[], [ax, ay]: number[], [bx, by]: number[]) => {
  const [dx, dy] = [bx - ax, by - ay], t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return (ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2;
};
/**
 * Where a ring's tag goes: well inside it, clear of its edges and holes, and of those spots the one nearest its middle.
 * avoid: smaller areas lying over it, whose ground is theirs to tag; ignored where they leave it none of its own.
 */
export function deepest(ring: number[][], holes: number[][][] = [], avoid: number[][][] = []): number[] {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (const cuts of avoid.length ? [[...holes, ...avoid], holes] : [holes]) {
    // A coarse grid, or a finer one where a thin shape slips through it.
    for (const n of [24, 96]) {
      const spots: number[][] = [];
      for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) {
        const p = [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * j) / n];
        if (inPoly(p, ring, cuts)) spots.push(p);
      }
      if (spots.length < 8) continue;
      const edges = [ring, ...cuts].flatMap((r) => r.map((p, i) => [p, r[(i + 1) % r.length]]));
      const room = spots.map((p) => edges.reduce((d, [a, b]) => Math.min(d, toEdge2(p, a, b)), Infinity)), most = room.reduce((a, b) => Math.max(a, b));
      const mid = [0, 1].map((k) => spots.reduce((t, p) => t + p[k], 0) / spots.length), off = (p: number[]) => Math.hypot(p[0] - mid[0], p[1] - mid[1]);
      return spots.filter((_, i) => room[i] >= 0.64 * most).reduce((a, b) => (off(b) < off(a) ? b : a)); // 80% of the most room, squared
    }
  }
  return ring[0];
}

/** Sutherland-Hodgman: the part of a convex/simple ring inside the bounds. Fewer than 3 points means it lies outside. */
export function clipRing(ring: Ring, b: Bounds): Ring {
  const edges: [(p: [number, number]) => boolean, (a: [number, number], c: [number, number]) => [number, number]][] = [
    [(p) => p[0] >= b.s, (a, c) => at(a, c, 0, b.s)],
    [(p) => p[0] <= b.n, (a, c) => at(a, c, 0, b.n)],
    [(p) => p[1] >= b.w, (a, c) => at(a, c, 1, b.w)],
    [(p) => p[1] <= b.e, (a, c) => at(a, c, 1, b.e)],
  ];
  let out = ring;
  for (const [inside, cross] of edges) {
    const src = out;
    out = [];
    src.forEach((cur, i) => {
      const prev = src[(i + src.length - 1) % src.length];
      if (inside(cur)) {
        if (!inside(prev)) out.push(cross(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(cross(prev, cur));
    });
    if (out.length < 3) return [];
  }
  return out;
}

function at(a: [number, number], c: [number, number], axis: 0 | 1, v: number): [number, number] {
  const t = (v - a[axis]) / (c[axis] - a[axis]);
  return [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
}
