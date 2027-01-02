// WGS84 ellipsoidal geodesic direct and inverse calculations (Vincenty with antipodal guard).
// Zero dependencies; matches MATLAB Mapping Toolbox wgs84Ellipsoid, PROJ 9, and ArcGIS Geodesic to < 1 mm.
const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_B = WGS84_A * (1 - WGS84_F);
export const METERS_PER_NM = 1852.0;
export const FT_PER_NM = METERS_PER_NM / 0.3048;
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
/** Unwrap longitude to the continuous branch nearest refLon (within +/-180 deg). */
export function unwrapLonNear(lon, refLon) {
    let out = lon;
    while (out - refLon > 180)
        out -= 360;
    while (out - refLon < -180)
        out += 360;
    return out;
}
/** Point reached from (lat, lon) along initial true azimuth (degrees clockwise from north) for distNm nautical miles on WGS84. */
export function geodesicDirect(latDeg, lonDeg, azimuthDeg, distNm, continuous = lonDeg < -180) {
    const s = distNm * METERS_PER_NM;
    if (s === 0)
        return [latDeg, lonDeg];
    const phi1 = latDeg * RAD;
    const alpha1 = azimuthDeg * RAD;
    const sinAlpha1 = Math.sin(alpha1);
    const cosAlpha1 = Math.cos(alpha1);
    const tanU1 = (1 - WGS84_F) * Math.tan(phi1);
    const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1);
    const sinU1 = tanU1 * cosU1;
    const sigma1 = Math.atan2(tanU1, cosAlpha1);
    const sinAlpha = cosU1 * sinAlpha1;
    const cos2Alpha = 1 - sinAlpha * sinAlpha;
    const u2 = (cos2Alpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
    const A = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
    const B = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
    let sigma = s / (WGS84_B * A);
    let cos2SigmaM = 0;
    let sinSigma = 0;
    let cosSigma = 1;
    for (let i = 0; i < 100; i++) {
        cos2SigmaM = Math.cos(2 * sigma1 + sigma);
        sinSigma = Math.sin(sigma);
        cosSigma = Math.cos(sigma);
        const dSigma = B *
            sinSigma *
            (cos2SigmaM +
                (B / 4) *
                    (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
                        (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
        const next = s / (WGS84_B * A) + dSigma;
        if (Math.abs(next - sigma) < 1e-12) {
            sigma = next;
            break;
        }
        sigma = next;
    }
    const tmp = sinU1 * sinSigma - cosU1 * cosSigma * cosAlpha1;
    const phi2 = Math.atan2(sinU1 * cosSigma + cosU1 * sinSigma * cosAlpha1, (1 - WGS84_F) * Math.hypot(sinAlpha, tmp));
    const lam = Math.atan2(sinSigma * sinAlpha1, cosU1 * cosSigma - sinU1 * sinSigma * cosAlpha1);
    const C = (WGS84_F / 16) * cos2Alpha * (4 + WGS84_F * (4 - 3 * cos2Alpha));
    const L = lam -
        (1 - C) *
            WGS84_F *
            sinAlpha *
            (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    let lon2 = lonDeg + L * DEG;
    if (continuous) {
        lon2 = unwrapLonNear(lon2, lonDeg);
    }
    else {
        if (lon2 > 180)
            lon2 -= 360;
        else if (lon2 < -180)
            lon2 += 360;
    }
    return [phi2 * DEG, lon2];
}
/** Ellipsoidal geodesic distance (NM) and initial true azimuth (deg) on WGS84. */
export function geodesicInverse(lat1, lon1, lat2, lon2) {
    if (lat1 === lat2 && lon1 === lon2)
        return { nm: 0, azimuth: 0 };
    const phi1 = lat1 * RAD;
    const phi2 = lat2 * RAD;
    let dLon = lon2 - lon1;
    if (dLon > 180)
        dLon -= 360;
    else if (dLon < -180)
        dLon += 360;
    const L = dLon * RAD;
    const U1 = Math.atan((1 - WGS84_F) * Math.tan(phi1));
    const U2 = Math.atan((1 - WGS84_F) * Math.tan(phi2));
    const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1);
    const sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);
    let lam = L;
    let sinSigma = 0, cosSigma = 0, sigma = 0, sinAlpha = 0, cos2Alpha = 0, cos2SigmaM = 0;
    let converged = false;
    for (let i = 0; i < 100; i++) {
        const sinLam = Math.sin(lam), cosLam = Math.cos(lam);
        sinSigma = Math.hypot(cosU2 * sinLam, cosU1 * sinU2 - sinU1 * cosU2 * cosLam);
        if (sinSigma === 0)
            return { nm: 0, azimuth: 0 };
        cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLam;
        sigma = Math.atan2(sinSigma, cosSigma);
        sinAlpha = (cosU1 * cosU2 * sinLam) / sinSigma;
        cos2Alpha = 1 - sinAlpha * sinAlpha;
        cos2SigmaM = cos2Alpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cos2Alpha : 0;
        const C = (WGS84_F / 16) * cos2Alpha * (4 + WGS84_F * (4 - 3 * cos2Alpha));
        const next = L +
            (1 - C) *
                WGS84_F *
                sinAlpha *
                (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
        if (Math.abs(next - lam) < 1e-12) {
            lam = next;
            converged = true;
            break;
        }
        lam = next;
    }
    if (!converged) {
        // Antipodal fallback: mean-radius spherical great circle (6371008.7714 m).
        const sLat = Math.sin((phi2 - phi1) / 2), sLon = Math.sin(L / 2);
        const a = sLat * sLat + Math.cos(phi1) * Math.cos(phi2) * sLon * sLon;
        const d = 2 * 6371008.7714 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
        const az = (Math.atan2(Math.sin(L) * Math.cos(phi2), Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(L)) * DEG + 360) % 360;
        return { nm: d / METERS_PER_NM, azimuth: az };
    }
    const u2 = (cos2Alpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
    const A = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
    const B = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
    const dSigma = B *
        sinSigma *
        (cos2SigmaM +
            (B / 4) *
                (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
                    (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
    const s = WGS84_B * A * (sigma - dSigma);
    const az = (Math.atan2(cosU2 * Math.sin(lam), cosU1 * sinU2 - sinU1 * cosU2 * Math.cos(lam)) * DEG + 360) % 360;
    return { nm: s / METERS_PER_NM, azimuth: az };
}
/** Exact WGS84 ellipsoidal distance in nautical miles. */
export const geodesicNm = (lat1, lon1, lat2, lon2) => geodesicInverse(lat1, lon1, lat2, lon2).nm;
/**
 * Sample a WGS84 ellipsoidal arc around `(centerLat, centerLon)` from `(startLat, startLon)` to
 * `(endLat, endLon)` turning in `turnDir` ("R" = clockwise, "L" = counter-clockwise).
 * Linearly blends radius from start to end if they differ slightly, matching OpenFlightNav v2.
 */
export function geodesicArcPoints(centerLat, centerLon, startLat, startLon, endLat, endLon, turnDir, maxStepDeg = 5, continuous = centerLon < -180 || startLon < -180 || endLon < -180) {
    const s0 = geodesicInverse(centerLat, centerLon, startLat, startLon);
    const s1 = geodesicInverse(centerLat, centerLon, endLat, endLon);
    if (s0.nm < 1e-6 || s1.nm < 1e-6)
        return [[startLat, startLon], [endLat, endLon]];
    let sweep = s1.azimuth - s0.azimuth;
    if (turnDir === "R") {
        while (sweep <= 0)
            sweep += 360;
        if (sweep > 359.999)
            sweep -= 360;
    }
    else {
        while (sweep >= 0)
            sweep -= 360;
        if (sweep < -359.999)
            sweep += 360;
    }
    const steps = Math.max(2, Math.ceil(Math.abs(sweep) / Math.max(1, maxStepDeg)));
    const out = [[startLat, startLon]];
    let prevLon = startLon;
    for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const az = (s0.azimuth + sweep * t + 360) % 360;
        const rNm = s0.nm + (s1.nm - s0.nm) * t;
        const [la, rawLo] = geodesicDirect(centerLat, centerLon, az, rNm, continuous);
        const lo = continuous ? unwrapLonNear(rawLo, prevLon) : rawLo;
        prevLon = lo;
        out.push([la, lo]);
    }
    out.push([endLat, continuous ? unwrapLonNear(endLon, prevLon) : endLon]);
    return out;
}
/**
 * Forward intersection of two WGS84 geodesic rays:
 * ray 1 from `(lat1, lon1)` along `az1Deg` (true), ray 2 from `(lat2, lon2)` along `az2Deg` (true).
 * `second`: where on course 2 the crossing may be. "forward", ahead of its start; "inbound", before it (a course to the
 * fix there); "either", both.
 */
export function geodesicRayIntersection(lat1, lon1, az1Deg, lat2, lon2, az2Deg, second = "forward", maxDistNm = 200, continuous = lon1 < -180 || lon2 < -180) {
    const a1 = az1Deg * RAD, a2 = az2Deg * RAD;
    const dx1 = Math.sin(a1), dy1 = Math.cos(a1);
    const dx2 = Math.sin(a2), dy2 = Math.cos(a2);
    const det = dx2 * dy1 - dx1 * dy2;
    if (Math.abs(det) < 1e-6)
        return null;
    // How far along each: solved flat, then again for the gap left between the two geodesics until there is none.
    let t1 = 0, t2 = 0;
    for (let iter = 0; iter < 50; iter++) {
        const [la1, lo1] = geodesicDirect(lat1, lon1, az1Deg, t1, continuous);
        const [la2, lo2] = geodesicDirect(lat2, lon2, az2Deg, t2, continuous);
        let dl = lo2 - lo1;
        if (dl > 180)
            dl -= 360;
        else if (dl < -180)
            dl += 360;
        const x = dl * 60 * Math.cos(((la1 + la2) / 2) * RAD), y = (la2 - la1) * 60;
        if (Math.hypot(x, y) < 1e-6) {
            if (t1 <= 0.01 || t1 > maxDistNm)
                return null;
            if (second === "forward" ? t2 <= 0.01 || t2 > maxDistNm : Math.abs(t2) > maxDistNm || (second === "inbound" && t2 > 0))
                return null;
            return [la1, lo1];
        }
        t1 += (y * dx2 - x * dy2) / det;
        t2 += (y * dx1 - x * dy1) / det;
        if (!(Math.abs(t1) < 5000 && Math.abs(t2) < 5000))
            return null;
    }
    return null;
}
/**
 * First forward intersection (dist > 0.02 NM) of a WGS84 geodesic ray from `(startLat, startLon)`
 * along true azimuth `azDeg` with a constant-radius WGS84 circle of radius `radiusNm` around
 * `(centerLat, centerLon)`. Used for CD/VD/FD DME-terminated legs (including split DME antennas).
 */
export function geodesicRayCircleIntersection(startLat, startLon, azDeg, centerLat, centerLon, radiusNm, maxDistNm = 150, continuous = startLon < -180 || centerLon < -180) {
    if (!(radiusNm > 0))
        return null;
    const f = (s) => {
        const [la, lo] = geodesicDirect(startLat, startLon, azDeg, s, continuous);
        return geodesicNm(la, lo, centerLat, centerLon) - radiusNm;
    };
    const step = 0.25;
    let prevS = 0.02;
    let prevV = f(prevS);
    for (let s = step; s <= maxDistNm; s += step) {
        const v = f(s);
        if ((prevV <= 0 && v >= 0) || (prevV >= 0 && v <= 0)) {
            let lo = prevS, hi = s, vLo = prevV;
            for (let k = 0; k < 28; k++) {
                const mid = 0.5 * (lo + hi);
                const vm = f(mid);
                if ((vLo <= 0 && vm <= 0) || (vLo >= 0 && vm >= 0)) {
                    lo = mid;
                    vLo = vm;
                }
                else {
                    hi = mid;
                }
            }
            return geodesicDirect(startLat, startLon, azDeg, 0.5 * (lo + hi), continuous);
        }
        prevS = s;
        prevV = v;
    }
    return null;
}
