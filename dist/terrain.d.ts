import type { Bounds } from "./airspace.js";
import type { Streamed } from "./fade.js";
/** The ground covered. Longitudes run past -180 in Alaska. */
export declare const FAR: Record<Streamed, Bounds>;
/** Points to a degree in the coarse grid. */
export declare const FAR_PER_DEGREE = 20;
/** A block's degrees a side. */
export declare const BLOCK = 2;
/** A block's points: every 30 seconds, every minute of longitude in Alaska, where they lie half as far apart. Sides are shared. */
export declare const blockShape: (map: Streamed) => {
    cols: number;
    rows: number;
};
export declare const blockName: (s: number, w: number) => string;
export type Terrain = {
    /** Representative elevation in feet, bilinear between points of the finest grid held; 0 off the map. */
    at(lat: number, lon: number): number;
    /** Separate conservative cell-maximum elevation in feet when max grids are loaded, else null. Not for operational obstacle clearance. */
    maxAt?(lat: number, lon: number): number | null;
    /** Loads the blocks under a box. False when one didn't come: that ground keeps the coarse grid, and is asked for again next time. */
    near(b: Bounds): Promise<boolean>;
};
export declare function openTerrain(base: string, map: Streamed, get?: typeof fetch, opts?: {
    conservativeMax?: boolean;
    onLoad?: (bounds: Bounds) => void;
}): Promise<Terrain>;
