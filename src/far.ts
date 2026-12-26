// Airspace seen from far off on the USA and Alaska maps: every raised area of a type in one simplified mesh, so thousands
// draw at once. The nearest areas stand in full instead (src/viewer.ts), and each area is in one or the other.
import * as THREE from "three";
import type { Area } from "./airspace.js";

/** Points closer than this to the last one kept are left out, NM. */
const DETAIL = 1.2;

/** A ring without the points too close to matter from far off; never fewer than its three widest apart. */
export function thin(ring: number[][], least = DETAIL): number[][] {
  const out: number[][] = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= least) out.push(p);
  }
  if (out.length >= 3) return out;
  const n = ring.length;
  return n <= 3 ? ring : [ring[0], ring[Math.floor(n / 3)], ring[Math.floor((2 * n) / 3)]];
}

/** over: seen through, so it lies over the other airspace instead of taking its pixels. */
export type FarStyle = { color: number; roof: number; wall: number; walls: boolean; over: boolean; /** Added to its place in the drawing order, under 0.5. */ turn: number };
export type FarLayer = { group: THREE.Group; /** Draws the areas for which on is true. */ show(on: (a: Area) => boolean): void; /** Draws one area, or stops. */ one(a: Area, on: boolean): void; /** Its outlines. */ rims: THREE.LineSegments };

/**
 * One type's areas. rings: on the map, NM. floor and ceiling: heights of an area at a point, NM; walls only where the type has
 * them. dress: finishes each material (the map's edge fade).
 */
export function farLayer(areas: { area: Area; rings: number[][][] }[], s: FarStyle, floor: (a: Area, x: number, z: number) => number, ceiling: (a: Area, x: number, z: number) => number, dress: (m: THREE.Material) => void): FarLayer {
  const at: number[] = [], roofs: number[] = [], sides: number[] = [], lines: number[] = [];
  /** Where each area's corners lie in the three indexes, and whether it is drawn. */
  const parts: { area: Area; at: [from: number, to: number][]; on: boolean }[] = [];
  for (const { area, rings } of areas) {
    const from = [roofs.length, sides.length, lines.length];
    for (const full of rings) {
      const r = thin(full), first = at.length / 3, n = r.length;
      // The top ring, then the bottom one.
      for (const [x, z] of r) at.push(x, ceiling(area, x, z), z);
      if (s.walls) for (const [x, z] of r) at.push(x, floor(area, x, z), z);
      // A type that is only a line has no fill at all: an unseen one would still take its pixels from others (one layer).
      if (s.roof) for (const tri of THREE.ShapeUtils.triangulateShape(r.map(([x, z]) => new THREE.Vector2(x, z)), [])) roofs.push(...tri.map((i) => first + i));
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        lines.push(first + i, first + j);
        if (s.walls) sides.push(first + i, first + n + i, first + j, first + j, first + n + i, first + n + j);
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
    dress(o.material as THREE.Material);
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

/**
 * Makes materials fade out with the map at its coasts and borders. strength: how much of the map shows at a spot, 0 to 1.
 * Works on three's basic materials and its wide lines.
 */
export function edgeFade(middle: [x: number, z: number], size: [w: number, d: number], strength: (x: number, z: number) => number): (m: THREE.Material) => void {
  const w = 240, h = Math.round((w * size[1]) / size[0]), px = new Uint8Array(w * h);
  const [x0, z0] = [middle[0] - size[0] / 2, middle[1] - size[1] / 2];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px[j * w + i] = Math.round(255 * strength(x0 + ((i + 0.5) / w) * size[0], z0 + ((j + 0.5) / h) * size[1]));
  const map = new THREE.DataTexture(px, w, h, THREE.RedFormat);
  map.unpackAlignment = 1;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const at = new THREE.Vector4(x0, z0, size[0], size[1]);
  return (m) => {
    const before = m.onBeforeCompile;
    m.onBeforeCompile = (s, r) => {
      before.call(m, s, r);
      Object.assign(s.uniforms, { uEdge: { value: map }, uEdgeAt: { value: at } });
      const wide = s.vertexShader.includes("instanceStart"), spot = wide ? "( position.y < 0.5 ) ? instanceStart : instanceEnd" : "position";
      s.vertexShader = s.vertexShader.replace("void main() {", `uniform vec4 uEdgeAt;\nvarying vec2 vEdge;\nvoid main() {\nvEdge = ( ( modelMatrix * vec4( ${spot}, 1.0 ) ).xz - uEdgeAt.xy ) / uEdgeAt.zw;`);
      s.fragmentShader = s.fragmentShader.replace("void main() {", "uniform sampler2D uEdge;\nvarying vec2 vEdge;\nvoid main() {").replace(/}\s*$/, "gl_FragColor.a *= texture2D( uEdge, vEdge ).r;\n}");
    };
    m.customProgramCacheKey = () => "edge";
  };
}
