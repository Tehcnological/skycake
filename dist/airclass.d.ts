import { type AirspaceFile } from "./airspace.js";
export type Class = {
    kind: "A" | "B" | "C" | "D" | "E" | "G";
    area: string | null;
    veil: boolean;
    overBC: boolean;
    agl: number;
};
export type GroundSource = Int16Array | ((lat: number, lon: number) => number) | null;
/** Ground height in feet: bilinear over the representative DEM (row 0 north, column 0 west, over the bounds), a terrain
 * sampler callback, or the field elevation without a grid. */
export declare function groundFt(data: AirspaceFile, grid: GroundSource, lat: number, lon: number): number;
export declare function classAt(data: AirspaceFile, grid: GroundSource, lat: number, lon: number, ft: number): Class;
export declare function needs(c: Class, ft: number): {
    clearance: boolean;
    radio: boolean;
    transponder: boolean;
};
/** Within 0.5 NM of an outline edge (outer or hole), or 300 ft of a floor, ceiling, or level where the class changes. */
export declare function nearBoundary(data: AirspaceFile, grid: GroundSource, lat: number, lon: number, ft: number): boolean;
