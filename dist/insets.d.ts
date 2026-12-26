import type { Bounds } from "./airspace.js";
import type { Streamed } from "./fade.js";
type Corner = [lat: number, lon: number];
export declare const INSETS: Record<Streamed, Corner[][]>;
/** Alaska's islands that no chart shows in place: kept lit, as plain land and water. */
export declare const UNCHARTED: Bounds[];
/** The insets that touch a box. */
export declare const insetsIn: (map: Streamed, b: Bounds) => Corner[][];
export {};
