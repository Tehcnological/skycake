const RAD = Math.PI / 180;
/** Degrees as a grid, true to scale at the middle of the bounds. */
export function flat(b) {
    const lat0 = (b.s + b.n) / 2, lon0 = (b.w + b.e) / 2;
    const k = Math.cos((lat0 * Math.PI) / 180);
    return {
        toMap: (lat, lon) => [(lon - lon0) * 60 * k, -(lat - lat0) * 60],
        toLatLon: (x, z) => [lat0 - z / 60, lon0 + x / (60 * k)],
        north: () => 0,
    };
}
// GRS80, in nautical miles.
const A = 6378137 / 1852, F = 1 / 298.257222101, E = Math.sqrt(F * (2 - F));
/**
 * Lambert conformal conic on the ellipsoid (Snyder, Map Projections, USGS 1395, pages 107 to 109), true to scale on the
 * parallels p1 and p2, centered on lat0, lon0. Longitudes are taken within 180 of lon0, so those past the date line come back
 * below -180.
 */
export function conic(p1, p2, lat0, lon0) {
    const m = (lat) => Math.cos(lat) / Math.sqrt(1 - (E * Math.sin(lat)) ** 2);
    const t = (lat) => Math.tan(Math.PI / 4 - lat / 2) / ((1 - E * Math.sin(lat)) / (1 + E * Math.sin(lat))) ** (E / 2);
    const n = Math.log(m(p1 * RAD) / m(p2 * RAD)) / Math.log(t(p1 * RAD) / t(p2 * RAD));
    const c = (A * m(p1 * RAD)) / (n * t(p1 * RAD) ** n);
    const rho0 = c * t(lat0 * RAD) ** n;
    // The angle at the cone's tip, which is also how far the meridian leans.
    const tip = (x, z) => Math.atan2(x, rho0 + z);
    return {
        toMap(lat, lon) {
            const d = ((((lon - lon0 + 180) % 360) + 360) % 360) - 180, rho = c * t(lat * RAD) ** n, a = n * d * RAD;
            return [rho * Math.sin(a), rho * Math.cos(a) - rho0];
        },
        toLatLon(x, z) {
            const want = (Math.hypot(x, rho0 + z) / c) ** (1 / n);
            let lat = Math.PI / 2 - 2 * Math.atan(want);
            for (let i = 0, step = 1; i < 15 && step > 1e-12; i++) {
                const next = Math.PI / 2 - 2 * Math.atan(want * ((1 - E * Math.sin(lat)) / (1 + E * Math.sin(lat))) ** (E / 2));
                step = Math.abs(next - lat);
                lat = next;
            }
            return [lat / RAD, lon0 + tip(x, z) / n / RAD];
        },
        north: (x, z) => -tip(x, z),
    };
}
export const USA = conic(33, 45, 39, -96);
export const ALASKA = conic(55, 65, 60, -154);
/** The projection of an area's map. */
export const projectionOf = (f) => (f.projection === "usa" ? USA : f.projection === "alaska" ? ALASKA : flat(f.bounds));
