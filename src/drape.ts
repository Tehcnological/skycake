// Fast, hole-aware terrain-draping triangulation for AGL sheets (E700 and mountainous AGL SUAs).
// Pure math: no DOM or Three.js scene dependencies, so it can be unit-tested and benchmarked directly.
import { clipRing, inRing } from "./airspace.js";

export type DrapeGrid = {
  width: number;
  depth: number;
  cx: number;
  cz: number;
  cw: number;
  cd: number;
  lift: (x: number, z: number) => number;
};

export type DrapeStats = {
  verts: number[];
  cellsTested: number;
  cellsInteriorDirect: number;
  cellsClipped: number;
};

type Seg = { x0: number; z0: number; x1: number; z1: number; minX: number; maxX: number; minZ: number; maxZ: number };

function segsOf(ring: number[][]): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    out.push({
      x0, z0, x1, z1,
      minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
      minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1),
    });
  }
  return out;
}

/** True when a segment's bounding box overlaps [x0, x1] x [z0, z1] and the segment actually enters the box. */
function segHitsCell(s: Seg, x0: number, x1: number, z0: number, z1: number): boolean {
  if (s.maxX < x0 || s.minX > x1 || s.maxZ < z0 || s.minZ > z1) return false;
  // Liang-Barsky exact segment-box intersection.
  let t0 = 0, t1 = 1;
  const dx = s.x1 - s.x0, dz = s.z1 - s.z0;
  const edges: [number, number][] = [[-dx, s.x0 - x0], [dx, x1 - s.x0], [-dz, s.z0 - z0], [dz, z1 - s.z0]];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/**
 * Triangulate a terrain-following polygon (outer ring + optional holes) over a regular grid without clipping
 * strictly interior or strictly exterior cells. Interior cells emit two direct triangles; only cells crossed by
 * a boundary edge invoke clipping + triangulation (`triangulate` callback, e.g. THREE.ShapeUtils.triangulateShape).
 */
export function drapeRing(
  outer: number[][],
  holes: number[][][],
  grid: DrapeGrid,
  triangulate: (contour: [number, number][], holeContours: [number, number][][]) => number[][],
): DrapeStats {
  const { width, depth, cx, cz, cw, cd, lift } = grid;
  const xs = outer.map((p) => p[0]), zs = outer.map((p) => p[1]);
  const jStart = Math.max(0, Math.floor((Math.min(...zs) + depth / 2) / cd));
  const jEnd = Math.min(cz, Math.ceil((Math.max(...zs) + depth / 2) / cd));
  const iStart = Math.max(0, Math.floor((Math.min(...xs) + width / 2) / cw));
  const iEnd = Math.min(cx, Math.ceil((Math.max(...xs) + width / 2) / cw));

  const outerSegs = segsOf(outer);
  const holeSegs = holes.map(segsOf);
  const allSegs = [...outerSegs, ...holeSegs.flat()];
  // Bucket segments by grid row j so each cell only checks segments overlapping its row.
  const rowSegs: Seg[][] = Array.from({ length: Math.max(0, jEnd - jStart) }, () => []);
  for (const s of allSegs) {
    const r0 = Math.max(jStart, Math.floor((s.minZ + depth / 2) / cd));
    const r1 = Math.min(jEnd - 1, Math.floor((s.maxZ + depth / 2) / cd));
    for (let j = r0; j <= r1; j++) rowSegs[j - jStart].push(s);
  }

  const verts: number[] = [];
  let cellsTested = 0, cellsInteriorDirect = 0, cellsClipped = 0;

  const pushTri = (ax: number, az: number, bx: number, bz: number, cxp: number, czp: number) => {
    verts.push(ax, lift(ax, az), az, bx, lift(bx, bz), bz, cxp, lift(cxp, czp), czp);
  };

  for (let j = jStart; j < jEnd; j++) {
    const z0 = -depth / 2 + j * cd, z1 = z0 + cd, zc = z0 + cd * 0.5;
    const segs = rowSegs[j - jStart];
    for (let i = iStart; i < iEnd; i++) {
      cellsTested++;
      const x0 = -width / 2 + i * cw, x1 = x0 + cw, xc = x0 + cw * 0.5;
      let crosses = false;
      for (let k = 0; k < segs.length; k++) {
        if (segHitsCell(segs[k], x0, x1, z0, z1)) {
          crosses = true;
          break;
        }
      }
      if (!crosses) {
        // Strictly inside or strictly outside: a single center point-in-polygon check suffices.
        if (inRing([xc, zc], outer) && !holes.some((h) => inRing([xc, zc], h))) {
          cellsInteriorDirect++;
          pushTri(x0, z0, x1, z0, x1, z1);
          pushTri(x0, z0, x1, z1, x0, z1);
        }
        continue;
      }

      // Boundary cell: clip outer ring and any overlapping hole rings to the cell box.
      cellsClipped++;
      const box = { s: x0, n: x1, w: z0, e: z1 };
      const cutOuter = clipRing(outer as [number, number][], box);
      if (cutOuter.length < 3) continue;
      const cutHoles: [number, number][][] = [];
      for (const h of holes) {
        const ch = clipRing(h as [number, number][], box);
        if (ch.length >= 3) cutHoles.push(ch);
      }
      // Earcut / ShapeUtils.triangulateShape expects flat vertex index order: outer followed by holes.
      const flatPts: [number, number][] = [...cutOuter, ...cutHoles.flat()];
      for (const tri of triangulate(cutOuter, cutHoles)) {
        const [a, b, c] = [flatPts[tri[0]], flatPts[tri[1]], flatPts[tri[2]]];
        if (a && b && c) pushTri(a[0], a[1], b[0], b[1], c[0], c[1]);
      }
    }
  }

  return { verts, cellsTested, cellsInteriorDirect, cellsClipped };
}
