import * as THREE from "three";
import { type Area } from "./airspace.js";
/** A ring without the points too close to matter from far off; never fewer than its three widest apart. */
export declare function thin(ring: number[][], least?: number): number[][];
/** Far-layer floor altitude in feet MSL: SFC drops to -1,000 ft (sea-level Z-fight guard), AGL follows local ground + floorAgl. */
export declare function farFloorFt(a: Pick<Area, "floor" | "floorRef" | "floorAgl">, surface: number, groundFtAt: (x: number, z: number) => number, x: number, z: number): number;
/** over: seen through, so it lies over the other airspace instead of taking its pixels. */
export type FarStyle = {
    color: number;
    roof: number;
    wall: number;
    walls: boolean;
    over: boolean; /** Added to its place in the drawing order, under 0.5. */
    turn: number;
};
export type FarLayer = {
    group: THREE.Group; /** Draws the areas for which on is true. */
    show(on: (a: Area) => boolean): void; /** Draws one area, or stops. */
    one(a: Area, on: boolean): void; /** Its outlines. */
    rims: THREE.LineSegments;
};
/**
 * One type's areas. rings: on the map, NM; optional parallel holes array per ring.
 * floor and ceiling: heights of an area at a point, NM; walls only where the type has them.
 */
export declare function farLayer(areas: {
    area: Area;
    rings: number[][][];
    holes?: number[][][][];
}[], s: FarStyle, floor: (a: Area, x: number, z: number) => number, ceiling: (a: Area, x: number, z: number) => number): FarLayer;
