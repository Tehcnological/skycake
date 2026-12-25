import type { AirspaceFile, Bounds } from "./airspace.js";
export type Projection = {
    toMap(lat: number, lon: number): [x: number, z: number];
    toLatLon(x: number, z: number): [lat: number, lon: number];
    /** The way true north points at a place on the map, in radians clockwise from map up. */
    north(x: number, z: number): number;
};
/** Degrees as a grid, true to scale at the middle of the bounds. */
export declare function flat(b: Bounds): Projection;
/**
 * Lambert conformal conic on the ellipsoid (Snyder, Map Projections, USGS 1395, pages 107 to 109), true to scale on the
 * parallels p1 and p2, centered on lat0, lon0. Longitudes are taken within 180 of lon0, so those past the date line come back
 * below -180.
 */
export declare function conic(p1: number, p2: number, lat0: number, lon0: number): Projection;
export declare const USA: Projection;
export declare const ALASKA: Projection;
/** The projection of an area's map. */
export declare const projectionOf: (f: Pick<AirspaceFile, "bounds" | "projection">) => Projection;
