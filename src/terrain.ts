// Ground heights for the USA and Alaska maps, from files built by scripts/build-terrain.ts: one coarse grid of the whole map,
// loaded first, and finer blocks two degrees square, loaded near the view.
// Supports lossless SCD1-compressed blocks as well as legacy uncompressed Int16Array .bin files.
// Representative elevation (`at`) and optional conservative cell-maximum elevation (`maxAt`) are strictly separated:
// maximum elevation is never silently returned as representative terrain, and coarse terrain is never for obstacle clearance.
import type { Bounds } from "./airspace.js";
import { decodeDem } from "./dem.js";
import type { Streamed } from "./fade.js";

/** The ground covered. Longitudes run past -180 in Alaska. */
export const FAR: Record<Streamed, Bounds> = { usa: { s: 22, w: -128, n: 52, e: -64 }, alaska: { s: 50, w: -190, n: 72, e: -128 } };
/** Points to a degree in the coarse grid. */
export const FAR_PER_DEGREE = 20;
/** A block's degrees a side. */
export const BLOCK = 2;
/** A block's points: every 30 seconds, every minute of longitude in Alaska, where they lie half as far apart. Sides are shared. */
export const blockShape = (map: Streamed) => ({ cols: map === "alaska" ? 121 : 241, rows: 241 });
export const blockName = (s: number, w: number) => `${s}_${w}`;
const HELD = 40;

export type Terrain = {
  /** Representative elevation in feet, bilinear between points of the finest grid held; 0 off the map. */
  at(lat: number, lon: number): number;
  /** Separate conservative cell-maximum elevation in feet when max grids are loaded, else null. Not for operational obstacle clearance. */
  maxAt?(lat: number, lon: number): number | null;
  /** Loads the blocks under a box. False when one didn't come: that ground keeps the coarse grid, and is asked for again next time. */
  near(b: Bounds): Promise<boolean>;
};

// Rows run from the north, columns from the west.
function sample(g: Int16Array, cols: number, rows: number, x: number, y: number): number {
  const i = Math.max(0, Math.min(Math.floor(x), cols - 2)), j = Math.max(0, Math.min(Math.floor(y), rows - 2));
  const a = x - i, b = y - j, k = j * cols + i;
  return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + cols] * (1 - a) + g[k + cols + 1] * a) * b;
}

/** Conservative sampling over a cell-maximum grid: takes the max of the four enclosing samples rather than attenuating by bilinear average. */
function sampleMax(g: Int16Array, cols: number, rows: number, x: number, y: number): number {
  const i = Math.max(0, Math.min(Math.floor(x), cols - 2)), j = Math.max(0, Math.min(Math.floor(y), rows - 2)), k = j * cols + i;
  return Math.max(g[k], g[k + 1], g[k + cols], g[k + cols + 1]);
}

export async function openTerrain(
  base: string,
  map: Streamed,
  get: typeof fetch = fetch,
  opts: { conservativeMax?: boolean; onLoad?: (bounds: Bounds) => void } = {},
): Promise<Terrain> {
  const file = async (name: string) => {
    const res = await get(`${base}${name}.bin`, { signal: AbortSignal.timeout(20_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${res.status} for ${name}`);
    return decodeDem(await res.arrayBuffer());
  };
  const edge = FAR[map], far = await file("far");
  if (!far) throw new Error(`no terrain at ${base}`);
  const maxFar = opts.conservativeMax ? await file("max-far").catch(() => null) : null;
  const farCols = (edge.e - edge.w) * FAR_PER_DEGREE + 1, farRows = (edge.n - edge.s) * FAR_PER_DEGREE + 1, { cols, rows } = blockShape(map);
  // By name, longest unused first. null: all sea, no file.
  const held = new Map<string, Int16Array | null>(), coming = new Map<string, Promise<boolean>>();
  const heldMax = new Map<string, Int16Array | null>(), comingMax = new Map<string, Promise<boolean>>();
  const corner = (v: number) => Math.floor(v / BLOCK) * BLOCK;
  return {
    at(lat, lon) {
      if (lon > edge.e) lon -= 360; // 174 E, past the date line
      if (!(lat >= edge.s && lat <= edge.n && lon >= edge.w && lon <= edge.e)) return 0;
      const s = corner(lat), w = corner(lon), g = held.get(blockName(s, w));
      if (g) return sample(g, cols, rows, ((lon - w) / BLOCK) * (cols - 1), ((s + BLOCK - lat) / BLOCK) * (rows - 1));
      return sample(far, farCols, farRows, (lon - edge.w) * FAR_PER_DEGREE, (edge.n - lat) * FAR_PER_DEGREE);
    },
    maxAt(lat, lon) {
      if (!maxFar && !heldMax.size) return null;
      if (lon > edge.e) lon -= 360;
      if (!(lat >= edge.s && lat <= edge.n && lon >= edge.w && lon <= edge.e)) return 0;
      const s = corner(lat), w = corner(lon), g = heldMax.get(blockName(s, w));
      if (g) return sampleMax(g, cols, rows, ((lon - w) / BLOCK) * (cols - 1), ((s + BLOCK - lat) / BLOCK) * (rows - 1));
      return maxFar ? sampleMax(maxFar, farCols, farRows, (lon - edge.w) * FAR_PER_DEGREE, (edge.n - lat) * FAR_PER_DEGREE) : null;
    },
    async near(b) {
      const want: Promise<boolean>[] = [];
      const seen = new Set<string>();
      const lonRanges: [number, number][] = [];
      if (b.w > b.e) {
        // Dateline-spanning box (e.g., w = 179, e = -179).
        if (edge.w < -180 && b.w > edge.e) lonRanges.push([b.w - 360, b.e]);
        else lonRanges.push([b.w, 180], [-180, b.e]);
      } else {
        lonRanges.push([b.w, b.e]);
        if (edge.w < -180 && b.e > edge.e) lonRanges.push([b.w - 360, b.e - 360]);
      }
      let minS = Infinity, maxN = -Infinity, minW = Infinity, maxE = -Infinity;
      const markLoaded = (s: number, w: number) => {
        if (s < minS) minS = s;
        if (s + BLOCK > maxN) maxN = s + BLOCK;
        if (w < minW) minW = w;
        if (w + BLOCK > maxE) maxE = w + BLOCK;
      };
      for (const [rw, re] of lonRanges) {
        for (let s = corner(Math.max(b.s, edge.s)); s < Math.min(b.n, edge.n); s += BLOCK) {
          for (let w = corner(Math.max(rw, edge.w)); w < Math.min(re, edge.e); w += BLOCK) {
            const name = blockName(s, w);
            if (seen.has(name)) continue;
            seen.add(name);
            const g = held.get(name);
            if (g !== undefined) {
              held.delete(name);
              held.set(name, g);
            } else {
              if (!coming.has(name)) {
                coming.set(
                  name,
                  file(`terrain/${name}`)
                    .then((got) => {
                      held.set(name, got);
                      if (got) markLoaded(s, w);
                      return true;
                    }, () => false)
                    .finally(() => coming.delete(name)),
                );
              }
              want.push(coming.get(name)!);
            }
            if (opts.conservativeMax) {
              const mg = heldMax.get(name);
              if (mg !== undefined) {
                heldMax.delete(name);
                heldMax.set(name, mg);
              } else {
                if (!comingMax.has(name)) {
                  comingMax.set(
                    name,
                    file(`terrain-max/${name}`)
                      .then((got) => {
                        heldMax.set(name, got);
                        if (got) markLoaded(s, w);
                        return true;
                      }, () => false)
                      .finally(() => comingMax.delete(name)),
                  );
                }
                want.push(comingMax.get(name)!);
              }
            }
          }
        }
      }
      const all = (await Promise.all(want)).every(Boolean);
      // What holds no heights costs nothing to keep.
      const full = [...held].filter(([, g]) => g);
      for (const [name] of full.slice(0, Math.max(0, full.length - HELD))) held.delete(name);
      const fullMax = [...heldMax].filter(([, g]) => g);
      for (const [name] of fullMax.slice(0, Math.max(0, fullMax.length - HELD))) heldMax.delete(name);
      if (minS < maxN) opts.onLoad?.({ s: minS, n: maxN, w: minW, e: maxE });
      return all;
    },
  };
}
