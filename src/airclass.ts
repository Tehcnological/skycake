// Class of airspace at a point, and what that class requires of an ordinary airplane (14 CFR 91.129, 91.130, 91.131, 91.215). Pure: no DOM.
import { ceilingFtAt, floorFtAt, groundOf, inArea, isSurface, type AirspaceFile, type Area, type Ring } from "./airspace.js";
import { geodesicNm } from "./geodesic.js";

export type Class = { kind: "A" | "B" | "C" | "D" | "E" | "G"; area: string | null; veil: boolean; overBC: boolean; agl: number };
export type GroundSource = Int16Array | ((lat: number, lon: number) => number) | null;

const normLon = (data: Pick<AirspaceFile, "bounds">, lon: number) =>
  data.bounds.w < -180 && lon > data.bounds.e ? lon - 360 : lon;

/** Ground height in feet: bilinear over the representative DEM (row 0 north, column 0 west, over the bounds), a terrain
 * sampler callback, or the field elevation without a grid. */
export function groundFt(data: AirspaceFile, grid: GroundSource, lat: number, lon: number): number {
  const nLon = normLon(data, lon);
  if (!grid) return data.ground;
  if (typeof grid === "function") return grid(lat, nLon);
  const { nx, ny } = data.dem, { s, w, n, e } = data.bounds;
  const fi = Math.max(0, Math.min(nx - 1, ((nLon - w) / (e - w)) * (nx - 1)));
  const fj = Math.max(0, Math.min(ny - 1, ((n - lat) / (n - s)) * (ny - 1)));
  const i = Math.min(Math.floor(fi), nx - 2), j = Math.min(Math.floor(fj), ny - 2);
  const [a, c] = [fi - i, fj - j];
  const h = (di: number, dj: number) => grid[(j + dj) * nx + i + di];
  return (h(0, 0) * (1 - a) + h(1, 0) * a) * (1 - c) + (h(0, 1) * (1 - a) + h(1, 1) * a) * c;
}

const within = (a: Area, lat: number, lon: number) => inArea(a, lat, lon);

/** Class E floor in feet MSL at a point (14 CFR 71.71): surface inside surface Class E, else lowest of E700 (700 AGL,
 * or published MSL when floorRef === "MSL") and any published EFLOOR floor when present, else default 1,200 AGL; capped at 14,500 MSL. */
function classEFloorMsl(ins: Area[], localGround: number, data: AirspaceFile): number {
  if (ins.some((a) => a.kind === "E" && isSurface(a, groundOf(a, data)))) return localGround;
  const floors: number[] = [];
  for (const a of ins) {
    if (a.kind === "E700") {
      floors.push(a.floorRef === "MSL" ? floorFtAt(a, localGround, groundOf(a, data)) : localGround + (a.floorAgl ?? 700));
    } else if (a.kind === "EFLOOR" || a.kind === "E") {
      // An "E" left here is a surface area's extension from a set height (Honolulu's, from 1,800 MSL).
      floors.push(floorFtAt(a, localGround, groundOf(a, data)));
    }
  }
  if (floors.length) return Math.min(14500, ...floors);
  return Math.min(localGround + 1200, 14500);
}

export function classAt(data: AirspaceFile, grid: GroundSource, lat: number, lon: number, ft: number): Class {
  const nLon = normLon(data, lon);
  const g = groundFt(data, grid, lat, nLon);
  const agl = ft - g;
  const ins = data.areas.filter((a) => within(a, lat, nLon));
  const slab = (a: Area) => floorFtAt(a, g, groundOf(a, data)) <= ft && ft < ceilingFtAt(a, g);
  // 91.215(b)(4): above the ceiling and within the lateral boundaries of a B or C area, outer shelves included.
  const overBC = ins.some((a) => (a.kind === "B" || a.kind === "C") && ft >= ceilingFtAt(a, g));
  const veil = ins.some((a) => a.kind === "MODEC" && slab(a));
  const hit = (k: Area["kind"]) => ins.find((a) => a.kind === k && slab(a) && (k !== "E" || isSurface(a, groundOf(a, data))));
  if (ft >= 18000) return { kind: "A", area: null, veil, overBC, agl }; // 71.33: Class A from 18,000 MSL
  for (const k of ["B", "C", "D", "E"] as const) {
    const a = hit(k);
    if (a) return { kind: k, area: a.id, veil, overBC, agl };
  }
  const eFloor = classEFloorMsl(ins, g, data);
  return { kind: ft >= eFloor ? "E" : "G", area: null, veil, overBC, agl };
}

export function needs(c: Class, ft: number): { clearance: boolean; radio: boolean; transponder: boolean } {
  const transponder =
    c.kind === "A" || c.kind === "B" || c.kind === "C" || // 91.135(c); (b)(1)
    (ft < 10000 && (c.veil || c.overBC)) || // (b)(2), (b)(4)
    (ft >= 10000 && c.agl > 2500); // (b)(5)(i)
  // Clearance: 91.131(a), and 91.135(a) in A (IFR). Radio: 91.135(b) in A, 91.131(c)(1) in B, 91.130(c) in C, 91.129(c) in D.
  return { clearance: c.kind === "A" || c.kind === "B", radio: c.kind !== "E" && c.kind !== "G", transponder };
}

/** Distance in NM from a point to the nearest edge of a ring, using WGS84 geodesic distance to the projected segment point. */
function edgeNm(lat: number, lon: number, r: Ring): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ay, ax, by, bx] = [(r[j][0] - lat) * 60, (r[j][1] - lon) * 60 * k, (r[i][0] - lat) * 60, (r[i][1] - lon) * 60 * k];
    const [dy, dx] = [by - ay, bx - ax];
    const t = Math.max(0, Math.min(1, -(ay * dy + ax * dx) / (dy * dy + dx * dx || 1)));
    const approx = Math.hypot(ay + t * dy, ax + t * dx);
    if (approx < best + 0.1) {
      const pLat = r[j][0] + t * (r[i][0] - r[j][0]);
      const pLon = r[j][1] + t * (r[i][1] - r[j][1]);
      best = Math.min(best, geodesicNm(lat, lon, pLat, pLon));
    }
  }
  return best;
}

/** Within 0.5 NM of an outline edge (outer or hole), or 300 ft of a floor, ceiling, or level where the class changes. */
export function nearBoundary(data: AirspaceFile, grid: GroundSource, lat: number, lon: number, ft: number): boolean {
  const nLon = normLon(data, lon);
  const KINDS = ["B", "C", "D", "E", "E700", "EFLOOR", "MODEC"];
  const outlines = data.areas.filter((a) => KINDS.includes(a.kind));
  if (outlines.some((a) => a.rings.some((r) => edgeNm(lat, nLon, r) <= 0.5) || a.holes?.some((hs) => hs.some((h) => edgeNm(lat, nLon, h) <= 0.5)))) return true;
  const g = groundFt(data, grid, lat, nLon);
  const ins = data.areas.filter((a) => within(a, lat, nLon));
  const levels = [14500, 10000];
  for (const a of ins) {
    if (["B", "C", "D", "E"].includes(a.kind)) levels.push(floorFtAt(a, g, groundOf(a, data)), ceilingFtAt(a, g));
  }
  levels.push(classEFloorMsl(ins, g, data));
  if (ft >= 10000) levels.push(g + 2500);
  return levels.some((l) => Math.abs(ft - l) <= 300);
}
