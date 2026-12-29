export declare const METERS_PER_NM = 1852;
/** Point reached from (lat, lon) along initial true azimuth (degrees clockwise from north) for distNm nautical miles on WGS84. */
export declare function geodesicDirect(latDeg: number, lonDeg: number, azimuthDeg: number, distNm: number): [lat: number, lon: number];
/** Ellipsoidal geodesic distance (NM) and initial true azimuth (deg) on WGS84. */
export declare function geodesicInverse(lat1: number, lon1: number, lat2: number, lon2: number): {
    nm: number;
    azimuth: number;
};
/** Exact WGS84 ellipsoidal distance in nautical miles. */
export declare const geodesicNm: (lat1: number, lon1: number, lat2: number, lon2: number) => number;
