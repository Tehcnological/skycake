// The streamed ground's tiles: web mercator squares, each zoom halving the last, and the choice of which to draw and load.
// No three.js here; src/ground.ts draws what choose() returns.
import type { Bounds } from "./airspace.js";

export type Tile = { z: number; x: number; y: number };

export const key = (t: Tile) => `${t.z}/${t.x}/${t.y}`;

/** The four tiles a zoom finer: north west, north east, south west, south east. */
export const kids = ({ z, x, y }: Tile): [Tile, Tile, Tile, Tile] => [
  { z: z + 1, x: 2 * x, y: 2 * y },
  { z: z + 1, x: 2 * x + 1, y: 2 * y },
  { z: z + 1, x: 2 * x, y: 2 * y + 1 },
  { z: z + 1, x: 2 * x + 1, y: 2 * y + 1 },
];

/** The latitude y tiles down from the top at zoom z; y may be a fraction. */
export const latAt = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

export const box = ({ z, x, y }: Tile): Bounds => ({ s: latAt(y + 1, z), n: latAt(y, z), w: (x / 2 ** z) * 360 - 180, e: ((x + 1) / 2 ** z) * 360 - 180 });

/** How wide a tile is on the ground, NM. */
export const tileSize = ({ z, y }: Tile) => (21600 / 2 ** z) * Math.cos((latAt(y + 0.5, z) * Math.PI) / 180);

/** What is held of a tile. shown: its opacity, 0 to 1. seen: it was drawn last frame. blank: nothing of the map lies there. */
export type Slot = { ready: boolean; blank: boolean; shown: number; seen: boolean };

/**
 * sunk: the quarters, in kids' order, that finer tiles cover in full; they drop below the finer ground so it can't be poked
 * through. fading: the quarters a finer tile is fading in over; there it writes no depth, and the finer tile does. over: lies on a coarser tile, so it may fade in; otherwise it shows at once.
 */
type Quarters = [boolean, boolean, boolean, boolean];
export type Draw = { tile: Tile; sunk: Quarters; fading: Quarters; over: boolean };

export type Load = { tile: Tile; /** Lower loads first. */ pri: number };

/**
 * The tiles to draw this frame, coarser before finer, and those to load. Ground once drawn stays drawn: a tile whose finer ones
 * aren't all there lies under those that are, and finer tiles stay until the coarser one replacing them has arrived.
 * pixels: the tile's width on screen in device pixels. far: its distance from the camera, NM.
 */
export function choose(
  roots: Tile[],
  view: { sees(t: Tile): boolean; pixels(t: Tile): number; far(t: Tile): number },
  slot: (t: Tile) => Slot | undefined,
  { split = 614, max = 11 }: { split?: number; max?: number } = {},
): { draw: Draw[]; load: Load[] } {
  const load: Load[] = [];
  // Drawn at full strength from the first frame, whatever it lies on: finer tiles stand on it or it replaces them.
  const solid = new Set<Draw>();
  const plain = (tile: Tile): Draw => ({ tile, sunk: [false, false, false, false], fading: [false, false, false, false], over: false });

  // Collects finer tiles that showed last frame, up to three zooms down, directly into out without intermediate arrays.
  const collectFiner = (t: Tile, deep: number, out: Draw[]): void => {
    const z1 = t.z + 1, x2 = t.x * 2, y2 = t.y * 2;
    for (let q = 0; q < 4; q++) {
      const k: Tile = { z: z1, x: x2 + (q & 1), y: y2 + (q >> 1) };
      const s = slot(k);
      if (s?.ready && s.seen) {
        const d = plain(k);
        solid.add(d);
        out.push(d);
      } else if (deep > 1) {
        collectFiner(k, deep - 1, out);
      }
    }
  };

  // True when any finer tile up to `deep` zooms down showed last frame (zero array allocations).
  const hasFiner = (t: Tile, deep: number): boolean => {
    const z1 = t.z + 1, x2 = t.x * 2, y2 = t.y * 2;
    for (let q = 0; q < 4; q++) {
      const k: Tile = { z: z1, x: x2 + (q & 1), y: y2 + (q >> 1) };
      const s = slot(k);
      if (s?.ready && s.seen) return true;
      if (deep > 1 && hasFiner(k, deep - 1)) return true;
    }
    return false;
  };

  // Adds what to draw for t to out; true once everything in view under it is drawn in full.
  const pick = (t: Tile, out: Draw[]): boolean => {
    if (!view.sees(t)) return true;
    const s = slot(t);
    if (s?.blank) return true;
    if (t.z < max && view.pixels(t) > split) {
      const start = out.length;
      const z1 = t.z + 1, x2 = t.x * 2, y2 = t.y * 2;
      let full0 = false, full1 = false, full2 = false, full3 = false;
      let fade0 = false, fade1 = false, fade2 = false, fade3 = false;
      for (let q = 0; q < 4; q++) {
        const qStart = out.length;
        const k: Tile = { z: z1, x: x2 + (q & 1), y: y2 + (q >> 1) };
        const full = pick(k, out);
        const fade = !full && out.length > qStart && out[qStart].tile.z === z1;
        if (q === 0) { full0 = full; fade0 = fade; }
        else if (q === 1) { full1 = full; fade1 = fade; }
        else if (q === 2) { full2 = full; fade2 = fade; }
        else { full3 = full; fade3 = fade; }
      }
      if (full0 && full1 && full2 && full3) return true;
      if (!s?.ready) {
        load.push({ tile: t, pri: view.far(t) / tileSize(t) - 2 });
        return false;
      }
      for (let i = start; i < out.length; i++) out[i].over = !solid.has(out[i]);
      // Where a finer tile is still fading in, this one's rougher ground must not hide it. Only there: where it hid nothing,
      // airspace under the ground would show for as long as the fade.
      const self: Draw = { tile: t, sunk: [full0, full1, full2, full3], fading: [fade0, fade1, fade2, fade3], over: false };
      solid.add(self);
      out.splice(start, 0, self);
      return true;
    }
    if (!s?.ready) {
      load.push({ tile: t, pri: view.far(t) / tileSize(t) });
      collectFiner(t, 3, out);
      return false;
    }
    const self = plain(t);
    out.push(self);
    if (s.shown >= 1) return true;
    if (!hasFiner(t, 3)) return false;
    solid.add(self);
    return true;
  };

  const draw: Draw[] = [];
  for (const r of roots) pick(r, draw);
  return { draw, load };
}
