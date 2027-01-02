export type Obstacle = {
    lat: number;
    lon: number;
    agl: number;
    amsl: number;
};
export type ObstacleSet = {
    minAgl: number;
    items: Obstacle[];
};
/** Encode obstacle records to compact little-endian SCO1 binary (12-byte header + 12 bytes/record). */
export declare function encodeObstacles(items: Obstacle[], minAgl?: number): Uint8Array;
/** Decode an SCO1 binary buffer back into obstacle records. */
export declare function decodeObstacles(input: ArrayBuffer | Uint8Array): ObstacleSet;
export type ObstacleSpot = {
    obstacle: Obstacle;
    x: number;
    z: number;
    baseY: number;
    topY: number;
};
export type ObstacleSphere = {
    cx: number;
    cy: number;
    cz: number;
    radius: number;
};
/** Analytical bounding sphere covering all obstacle masts and pinnacle beacons in map units. */
export declare function obstacleBoundingSphere(spots: readonly ObstacleSpot[], pad?: number): ObstacleSphere;
export type ObstacleIndex = {
    /** Fast 2D uniform-grid ray picker returning the closest obstacle hit along the ray, or null. */
    pickRay(origin: readonly [number, number, number], dir: readonly [number, number, number], scaleY: number, wide: number): Obstacle | null;
    /** Updates cached vertical floor bound if a streamed terrain tile lowers an obstacle base. */
    expandY(y: number): void;
};
/** Builds a 2D uniform spatial grid over map-space obstacles for sub-millisecond hover picking. */
export declare function createObstacleIndex(spots: readonly ObstacleSpot[], cellSize?: number): ObstacleIndex;
