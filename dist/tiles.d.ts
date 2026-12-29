import type { Bounds } from "./airspace.js";
export type Tile = {
    z: number;
    x: number;
    y: number;
};
export declare const key: (t: Tile) => string;
/** The four tiles a zoom finer: north west, north east, south west, south east. */
export declare const kids: ({ z, x, y }: Tile) => [Tile, Tile, Tile, Tile];
/** The latitude y tiles down from the top at zoom z; y may be a fraction. */
export declare const latAt: (y: number, z: number) => number;
export declare const box: ({ z, x, y }: Tile) => Bounds;
/** How wide a tile is on the ground, NM. */
export declare const tileSize: ({ z, y }: Tile) => number;
/** What is held of a tile. shown: its opacity, 0 to 1. seen: it was drawn last frame. blank: nothing of the map lies there. */
export type Slot = {
    ready: boolean;
    blank: boolean;
    shown: number;
    seen: boolean;
};
/**
 * sunk: the quarters, in kids' order, that finer tiles cover in full; they drop below the finer ground so it can't be poked
 * through. fading: the quarters a finer tile is fading in over; there it writes no depth, and the finer tile does. over: lies on a coarser tile, so it may fade in; otherwise it shows at once.
 */
type Quarters = [boolean, boolean, boolean, boolean];
export type Draw = {
    tile: Tile;
    sunk: Quarters;
    fading: Quarters;
    over: boolean;
};
export type Load = {
    tile: Tile; /** Lower loads first. */
    pri: number;
};
/**
 * The tiles to draw this frame, coarser before finer, and those to load. Ground once drawn stays drawn: a tile whose finer ones
 * aren't all there lies under those that are, and finer tiles stay until the coarser one replacing them has arrived.
 * pixels: the tile's width on screen in device pixels. far: its distance from the camera, NM.
 */
export declare function choose(roots: Tile[], view: {
    sees(t: Tile): boolean;
    pixels(t: Tile): number;
    far(t: Tile): number;
}, slot: (t: Tile) => Slot | undefined, { split, max }?: {
    split?: number;
    max?: number;
}): {
    draw: Draw[];
    load: Load[];
};
export {};
