import * as THREE from "three";
import type { Area } from "./airspace.js";
/** A ring without the points too close to matter from far off; never fewer than its three widest apart. */
export declare function thin(ring: number[][], least?: number): number[][];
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
 * One type's areas. rings: on the map, NM. floor and ceiling: heights of an area at a point, NM; walls only where the type has
 * them. dress: finishes each material (the map's edge fade).
 */
export declare function farLayer(areas: {
    area: Area;
    rings: number[][][];
}[], s: FarStyle, floor: (a: Area, x: number, z: number) => number, ceiling: (a: Area, x: number, z: number) => number, dress: (m: THREE.Material) => void): FarLayer;
/**
 * Makes materials fade out with the map at its coasts and borders. strength: how much of the map shows at a spot, 0 to 1.
 * Works on three's basic materials and its wide lines.
 */
export declare function edgeFade(middle: [x: number, z: number], size: [w: number, d: number], strength: (x: number, z: number) => number): (m: THREE.Material) => void;
