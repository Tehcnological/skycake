// Airspace seen from far off on the USA and Alaska maps: every raised area of a type in one simplified mesh, so thousands
// draw at once. The nearest areas stand in full instead (src/viewer.ts), and each area is in one or the other.
import * as THREE from "three";
import { isSurface, type Area } from "./airspace.js";

/** Points closer than this to the last one kept are left out, NM. */
const DETAIL = 1.2;

/** A ring without the points too close to matter from far off; never fewer than its three widest apart. */
export function thin(ring: number[][], least = DETAIL): number[][] {
  const out: number[][] = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= least) out.push(p);
  }
  if (out.length > 3 && Math.hypot(out[out.length - 1][0] - out[0][0], out[out.length - 1][1] - out[0][1]) < 1e-9) out.pop();
  if (out.length >= 3) return out;
  const n = ring.length;
  return n <= 3 ? ring : [ring[0], ring[Math.floor(n / 3)], ring[Math.floor((2 * n) / 3)]];
}

/** Far-layer floor altitude in feet MSL: SFC drops to -1,000 ft (sea-level Z-fight guard), AGL follows local ground + floorAgl. */
export function farFloorFt(
  a: Pick<Area, "floor" | "floorRef" | "floorAgl">,
  surface: number,
  groundFtAt: (x: number, z: number) => number,
  x: number,
  z: number,
): number {
  if (isSurface(a, surface)) return -1000;
  if (a.floorRef === "AGL" && a.floorAgl !== undefined) return groundFtAt(x, z) + a.floorAgl;
  return a.floor;
}

/** over: seen through, so it lies over the other airspace instead of taking its pixels. */
export type FarStyle = { color: number; roof: number; wall: number; walls: boolean; over: boolean; /** Added to its place in the drawing order, under 0.5. */ turn: number };
export type FarLayer = { group: THREE.Group; /** Draws the areas for which on is true. */ show(on: (a: Area) => boolean): void; /** Draws one area, or stops. */ one(a: Area, on: boolean): void; /** Its outlines. */ rims: THREE.LineSegments };

/**
 * One type's areas. rings: on the map, NM; optional parallel holes array per ring.
 * floor and ceiling: heights of an area at a point, NM; walls only where the type has them.
 */
export function farLayer(
  areas: { area: Area; rings: number[][][]; holes?: number[][][][] }[],
  s: FarStyle,
  floor: (a: Area, x: number, z: number) => number,
  ceiling: (a: Area, x: number, z: number) => number,
): FarLayer {
  const at: number[] = [], roofs: number[] = [], sides: number[] = [], lines: number[] = [];
  /** Where each area's corners lie in the three indexes, and whether it is drawn. */
  const parts: { area: Area; at: [from: number, to: number][]; on: boolean }[] = [];
  for (const { area, rings, holes } of areas) {
    const from = [roofs.length, sides.length, lines.length];
    for (let ringIdx = 0; ringIdx < rings.length; ringIdx++) {
      const r = thin(rings[ringIdx]);
      const hRings = (holes?.[ringIdx] ?? []).map((h) => thin(h)).filter((h) => h.length >= 3);
      const contours = [r, ...hRings];
      const first = at.length / 3;
      const topCount = contours.reduce((sum, c) => sum + c.length, 0);
      // The top contours (outer then holes), then the bottom ones in the same order.
      for (const c of contours) for (const [x, z] of c) at.push(x, ceiling(area, x, z), z);
      if (s.walls) for (const c of contours) for (const [x, z] of c) at.push(x, floor(area, x, z), z);
      // A type that is only a line has no fill at all: an unseen one would still take its pixels from others (one layer).
      if (s.roof) {
        const tris = THREE.ShapeUtils.triangulateShape(
          r.map(([x, z]) => new THREE.Vector2(x, z)),
          hRings.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z))),
        );
        for (const tri of tris) roofs.push(first + tri[0], first + tri[1], first + tri[2]);
      }
      let offset = 0;
      for (const c of contours) {
        const n = c.length;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const aTop = first + offset + i;
          const bTop = first + offset + j;
          lines.push(aTop, bTop);
          if (s.walls) {
            const aBot = first + topCount + offset + i;
            const bBot = first + topCount + offset + j;
            sides.push(aTop, aBot, bTop, bTop, aBot, bBot);
          }
        }
        offset += n;
      }
    }
    parts.push({ area, at: [roofs, sides, lines].map((l, i) => [from[i], l.length]), on: false });
  }
  const position = new THREE.Float32BufferAttribute(at, 3), group = new THREE.Group();
  // An area not drawn has its corners all at the first point, which draws nothing. Only what changed is written.
  const indexed = (all: number[]) => ({ all: Uint32Array.from(all), index: new THREE.BufferAttribute(new Uint32Array(all.length), 1).setUsage(THREE.DynamicDrawUsage) });
  const indexes = [roofs, sides, lines].map(indexed);
  const mesh = (index: THREE.BufferAttribute, material: THREE.Material, order: number) => {
    const m = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", position).setIndex(index), material);
    m.renderOrder = order;
    return m;
  };
  // A sheet near the ground (E 700 ft) is only right at its corners from here, so hills would cut into it, and differently with
  // each chart tile that arrives: it draws over the ground, wherever nothing higher has.
  // As areas standing in full (src/viewer.ts): the nearest surface is found first, then it alone draws, one layer a pixel.
  const layer = s.over ? {} : { stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp };
  const near = (index: THREE.BufferAttribute) => mesh(index, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), 1);
  const fill = (index: THREE.BufferAttribute, opacity: number) => mesh(index, new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity, depthWrite: false, depthTest: s.walls, side: THREE.DoubleSide, ...layer }), (s.over ? 3 : s.walls ? 2 : 2.5) + s.turn);
  const rims = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", position).setIndex(indexes[2].index), new THREE.LineBasicMaterial({ color: s.color, transparent: true, opacity: 0.8, depthTest: s.walls, depthWrite: false }));
  // Types that share an edge would take turns showing if their outlines hid each other: the last drawn shows.
  rims.renderOrder = s.turn;
  const fills = [...(roofs.length ? [fill(indexes[0].index, s.roof)] : []), ...(sides.length ? [fill(indexes[1].index, s.wall)] : [])];
  for (const o of [...(s.walls && !s.over ? [near(indexes[0].index), near(indexes[1].index)] : []), ...fills, rims]) {
    o.frustumCulled = false;
    group.add(o);
  }
  let drawn = 0;
  group.visible = false;
  const byArea = new Map(parts.map((p) => [p.area, p]));
  const set = (p: (typeof parts)[number], want: boolean) => {
    if (want === p.on) return;
    p.on = want;
    drawn += want ? 1 : -1;
    for (const [i, { all, index }] of indexes.entries()) {
      const [from, to] = p.at[i];
      if (from === to) continue;
      if (want) index.array.set(all.subarray(from, to), from);
      else index.array.fill(0, from, to);
      index.addUpdateRange(from, to - from);
      index.needsUpdate = true;
    }
    group.visible = drawn > 0;
  };
  return {
    group,
    rims,
    show(on) {
      for (const p of parts) set(p, on(p.area));
    },
    one(a, on) {
      const p = byArea.get(a);
      if (p) set(p, on);
    },
  };
}
