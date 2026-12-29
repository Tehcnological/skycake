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
