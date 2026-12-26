import type { Tile } from "./tiles.js";
export type Streamed = "usa" | "alaska";
/** The picture's window in zoom 7 tiles, past -180 where Alaska crosses the date line, and the map's finest tiles of our own. */
export declare const WINDOW: Record<Streamed, {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    finest: number;
}>;
/** The window of world.webp, the coastlines round each map, in zoom 7 tiles too. */
export declare const WORLD: Record<Streamed, {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
}>;
/** Pixels of world.webp along a zoom 7 tile, and its levels a pixel's way from a coast: 128 is the coast, more is land. */
export declare const COAST: {
    px: number;
    step: number;
};
/** The middle of each map and its breadth and depth, NM: what the farthest view shows. */
export declare const EXTENT: Record<Streamed, {
    at: [lat: number, lon: number];
    size: [w: number, d: number];
}>;
/** Cells along a zoom 7 tile, about 4 NM each at 40 N. */
export declare const CELLS = 32;
export declare const fadeSize: (map: Streamed) => {
    w: number;
    h: number;
};
/** Where a place falls in the picture, in cells; cell centers lie at halves. */
export declare function cellAt(map: Streamed, lat: number, lon: number): [x: number, y: number];
/** How strongly the map shows at a place, 0 to 1, evenly between cells as the graphics card samples it. */
export declare function strengthAt(fade: Uint8Array, map: Streamed, lat: number, lon: number): number;
/** Whether any of the map shows on a tile, or with chart, any of the FAA's chart: past its end only paper and water do. */
export declare function onMap(fade: Uint8Array, map: Streamed, t: Tile, chart?: boolean): boolean;
/** The zoom 4 tiles that hold the map. */
export declare function roots(map: Streamed): Tile[];
