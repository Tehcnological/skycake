export type DrapeGrid = {
    width: number;
    depth: number;
    cx: number;
    cz: number;
    cw: number;
    cd: number;
    lift: (x: number, z: number) => number;
};
export type DrapeStats = {
    verts: number[];
    cellsTested: number;
    cellsInteriorDirect: number;
    cellsClipped: number;
};
/**
 * Triangulate a terrain-following polygon (outer ring + optional holes) over a regular grid without clipping
 * strictly interior or strictly exterior cells. Interior cells are classified via O(1) row-scanline parity
 * and emit two direct triangles; boundary cells use exact even-odd horizontal slab trapezoidation clipped to
 * [x0, x1] x [z0, z1], guaranteeing zero stray triangles inside holes or outside concave re-entries.
 */
export declare function drapeRing(outer: number[][], holes: number[][][], grid: DrapeGrid, _triangulate?: (contour: [number, number][], holeContours: [number, number][][]) => number[][]): DrapeStats;
