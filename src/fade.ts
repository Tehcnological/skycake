// How the USA and Alaska maps end: a small picture per map, two bytes a cell, built by scripts/build-charts.ts. The first is
// how strongly the map shows, 0 to 255, over the dark world round it (world.webp); the second whether the FAA's chart shows or
// plain land and water does.
import type { Tile } from "./tiles.js";

export type Streamed = "usa" | "alaska";

/** The picture's window in zoom 7 tiles, past -180 where Alaska crosses the date line, and the map's finest tiles of our own. */
export const WINDOW: Record<Streamed, { x0: number; x1: number; y0: number; y1: number; finest: number }> = {
  usa: { x0: 18, x1: 43, y0: 42, y1: 57, finest: 10 },
  alaska: { x0: -4, x1: 19, y0: 22, y1: 44, finest: 9 },
};
/** The window of world.webp, the coastlines round each map, in zoom 7 tiles too. */
export const WORLD: Record<Streamed, { x0: number; x1: number; y0: number; y1: number }> = {
  usa: { x0: 11, x1: 48, y0: 35, y1: 60 },
  alaska: { x0: -10, x1: 24, y0: 18, y1: 47 },
};
/** Pixels of world.webp along a zoom 7 tile, and its levels a pixel's way from a coast: 128 is the coast, more is land. */
export const COAST = { px: 40, step: 16 };
/** The middle of each map and its breadth and depth, NM: what the farthest view shows. */
export const EXTENT: Record<Streamed, { at: [lat: number, lon: number]; size: [w: number, d: number] }> = {
  usa: { at: [37.6, -96], size: [2750, 1900] },
  alaska: { at: [59.5, -163], size: [2500, 1600] },
};
/** Cells along a zoom 7 tile, about 4 NM each at 40 N. */
export const CELLS = 32;

export const fadeSize = (map: Streamed) => {
  const { x0, x1, y0, y1 } = WINDOW[map];
  return { w: (x1 - x0) * CELLS, h: (y1 - y0) * CELLS };
};

/** Where a place falls in the picture, in cells; cell centers lie at halves. */
export function cellAt(map: Streamed, lat: number, lon: number): [x: number, y: number] {
  const { x0, y0 } = WINDOW[map], s = Math.sin((lat * Math.PI) / 180);
  return [(((lon + 180) / 360) * 128 - x0) * CELLS, ((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 128 - y0) * CELLS];
}

/** How strongly the map shows at a place, 0 to 1, evenly between cells as the graphics card samples it. */
export function strengthAt(fade: Uint8Array, map: Streamed, lat: number, lon: number): number {
  // Places past the date line may come as 174 E.
  const { w, h } = fadeSize(map), [cx, cy] = cellAt(map, lat, (lon / 360 + 0.5) * 128 > WINDOW[map].x1 ? lon - 360 : lon), x = cx - 0.5, y = cy - 0.5;
  if (!(x > 0 && y > 0 && x < w - 1 && y < h - 1)) return 0;
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, at = (p: number, q: number) => fade[((j + q) * w + i + p) * 2];
  return ((at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b) / 255;
}

/** Whether any of the map shows on a tile, or with chart, any of the FAA's chart: past its end only paper and water do. */
export function onMap(fade: Uint8Array, map: Streamed, t: Tile, chart = false): boolean {
  const { x0, y0 } = WINDOW[map], { w, h } = fadeSize(map), n = (CELLS * 128) / 2 ** t.z;
  // A cell more each way: a cell's value reaches half a cell past it.
  const from = (v: number, o: number) => Math.max(0, Math.floor(v * n - o * CELLS) - 1), to = (v: number, o: number, most: number) => Math.min(most, Math.ceil((v + 1) * n - o * CELLS) + 1);
  for (let y = from(t.y, y0); y < to(t.y, y0, h); y++) for (let x = from(t.x, x0); x < to(t.x, x0, w); x++) if (fade[(y * w + x) * 2] && (!chart || fade[(y * w + x) * 2 + 1])) return true;
  return false;
}

/** The zoom 4 tiles that hold the map. */
export function roots(map: Streamed): Tile[] {
  const { x0, x1, y0, y1 } = WINDOW[map], out: Tile[] = [];
  for (let x = Math.floor(x0 / 8); x < x1 / 8; x++) for (let y = Math.floor(y0 / 8); y < y1 / 8; y++) out.push({ z: 4, x, y });
  return out;
}
