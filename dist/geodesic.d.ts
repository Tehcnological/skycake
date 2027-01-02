export declare const METERS_PER_NM = 1852;
export declare const FT_PER_NM: number;
/** Unwrap longitude to the continuous branch nearest refLon (within +/-180 deg). */
export declare function unwrapLonNear(lon: number, refLon: number): number;
/** Point reached from (lat, lon) along initial true azimuth (degrees clockwise from north) for distNm nautical miles on WGS84. */
export declare function geodesicDirect(latDeg: number, lonDeg: number, azimuthDeg: number, distNm: number, continuous?: boolean): [lat: number, lon: number];
/** Ellipsoidal geodesic distance (NM) and initial true azimuth (deg) on WGS84. */
export declare function geodesicInverse(lat1: number, lon1: number, lat2: number, lon2: number): {
    nm: number;
    azimuth: number;
};
/** Exact WGS84 ellipsoidal distance in nautical miles. */
export declare const geodesicNm: (lat1: number, lon1: number, lat2: number, lon2: number) => number;
/**
 * Sample a WGS84 ellipsoidal arc around `(centerLat, centerLon)` from `(startLat, startLon)` to
 * `(endLat, endLon)` turning in `turnDir` ("R" = clockwise, "L" = counter-clockwise).
 * Linearly blends radius from start to end if they differ slightly, matching OpenFlightNav v2.
 */
export declare function geodesicArcPoints(centerLat: number, centerLon: number, startLat: number, startLon: number, endLat: number, endLon: number, turnDir: "L" | "R", maxStepDeg?: number, continuous?: boolean): [lat: number, lon: number][];
/**
 * Forward intersection of two WGS84 geodesic rays:
 * ray 1 from `(lat1, lon1)` along `az1Deg` (true), ray 2 from `(lat2, lon2)` along `az2Deg` (true).
 * `second`: where on course 2 the crossing may be. "forward", ahead of its start; "inbound", before it (a course to the
 * fix there); "either", both.
 */
export declare function geodesicRayIntersection(lat1: number, lon1: number, az1Deg: number, lat2: number, lon2: number, az2Deg: number, second?: "forward" | "inbound" | "either", maxDistNm?: number, continuous?: boolean): [lat: number, lon: number] | null;
/**
 * First forward intersection (dist > 0.02 NM) of a WGS84 geodesic ray from `(startLat, startLon)`
 * along true azimuth `azDeg` with a constant-radius WGS84 circle of radius `radiusNm` around
 * `(centerLat, centerLon)`. Used for CD/VD/FD DME-terminated legs (including split DME antennas).
 */
export declare function geodesicRayCircleIntersection(startLat: number, startLon: number, azDeg: number, centerLat: number, centerLon: number, radiusNm: number, maxDistNm?: number, continuous?: boolean): [lat: number, lon: number] | null;
