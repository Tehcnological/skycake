// Route planner core: geodesic legs, wind triangle, 14 CFR 91.159/91.179 cruising altitude checks,
// airspace and SUA crossing detection, terrain clearance profiling, typed airway expansion, and
// untrusted URL parameter serialization. Pure TypeScript with zero DOM dependencies.
// Not for navigation.
import { DEFAULT_FACILITY_FILTER, facilityAccessWarning, facilityKind, facilityUse, matchesFacilityFilter, } from "./airport.js";
import { classAt, groundFt, needs } from "./airclass.js";
import { areaCeilingText, areaFloorText, areasAt, ceilingFtAt, floorFtAt, groundOf, } from "./airspace.js";
import { geodesicDirect, geodesicInverse, geodesicNm, geodesicRayIntersection, unwrapLonNear, } from "./geodesic.js";
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
/** Maximum waypoints accepted in a route link or plan to bound untrusted input. */
export const MAX_ROUTE_POINTS = 32;
/** Default terrain clearance advisory threshold in feet AGL (not an obstacle check). */
export const TERRAIN_CLEARANCE_FT = 1000;
/** Default climb gradient (ft per NM) when climbFpm is not supplied. */
export const DEFAULT_CLIMB_FT_PER_NM = 400;
/** Default descent gradient (ft per NM) when descentFpm is not supplied. */
export const DEFAULT_DESCENT_FT_PER_NM = 300;
/** Default horizontal sampling interval along geodesic legs in NM. */
export const DEFAULT_SAMPLE_STEP_NM = 0.5;
/** Maximum total interpolated samples across a route to bound CPU work on long multi-point routes. */
export const MAX_ROUTE_SAMPLES = 4000;
export const TERRAIN_DISCLAIMER = "Terrain clearance check uses elevation grid only; it is not an obstacle check.";
/** Special use and special-rule airspace kinds checked directly alongside classAt(). */
export const SPECIAL_CROSSING_KINDS = [
    "R",
    "P",
    "W",
    "MOA",
    "A",
    "TFR",
    "SFRA",
    "NSA",
    "TRSA",
    "SATR",
];
const SPECIAL_KIND_SET = new Set(SPECIAL_CROSSING_KINDS);
export const PERFORMANCE_PRESET_DISCLAIMER = "Educational planning presets only; always consult the FAA-approved POH/AFM for your aircraft.";
/** Default GA single-engine trainer performance figures (educational reference only). */
export const DEFAULT_ROUTE_PERFORMANCE = {
    climbRateFpm: 700,
    climbTasKt: 80,
    climbGph: 10.5,
    cruiseTasKt: 115,
    cruiseGph: 8.5,
    descentRateFpm: 500,
    descentTasKt: 120,
    descentGph: 6.5,
    reserveMin: 45,
};
/** Educational GA performance presets (explicitly tagged educationalOnly: true). */
export const PERFORMANCE_PRESETS = {
    "trainer-115": {
        id: "trainer-115",
        label: "Light Single (~115 KT)",
        description: "Four-seat fixed-gear trainer class (approx. 180 hp single piston).",
        educationalOnly: true,
        disclaimer: PERFORMANCE_PRESET_DISCLAIMER,
        performance: { ...DEFAULT_ROUTE_PERFORMANCE },
    },
    "xc-155": {
        id: "xc-155",
        label: "High-Performance Single (~155 KT)",
        description: "Complex or high-performance single-engine cross-country piston class.",
        educationalOnly: true,
        disclaimer: PERFORMANCE_PRESET_DISCLAIMER,
        performance: {
            climbRateFpm: 1000,
            climbTasKt: 105,
            climbGph: 18.0,
            cruiseTasKt: 155,
            cruiseGph: 13.5,
            descentRateFpm: 700,
            descentTasKt: 160,
            descentGph: 9.5,
            reserveMin: 45,
        },
    },
    "twin-180": {
        id: "twin-180",
        label: "Light Twin (~180 KT)",
        description: "Multi-engine light piston twin cross-country class.",
        educationalOnly: true,
        disclaimer: PERFORMANCE_PRESET_DISCLAIMER,
        performance: {
            climbRateFpm: 1200,
            climbTasKt: 115,
            climbGph: 28.0,
            cruiseTasKt: 180,
            cruiseGph: 22.0,
            descentRateFpm: 800,
            descentTasKt: 185,
            descentGph: 14.0,
            reserveMin: 45,
        },
    },
};
export const ROUTE_PERFORMANCE_LIMITS = {
    climbRateFpm: [100, 6000],
    climbTasKt: [40, 600],
    climbGph: [0, 500],
    cruiseTasKt: [40, 600],
    cruiseGph: [0, 500],
    descentRateFpm: [100, 6000],
    descentTasKt: [40, 600],
    descentGph: [0, 500],
    reserveMin: [0, 240],
};
export const ILLUSTRATIVE_CLIMB_LABEL = "Illustrative climb profile (not a published constraint)";
/** Default low-clearance conflict threshold for illustrative SID climb profiles (ft AGL). */
export const ILLUSTRATIVE_CLIMB_CONFLICT_FT = 500;
/** Normalize an angle in degrees to [0, 360). */
export function norm360(deg) {
    const r = deg % 360;
    return r < 0 ? r + 360 : r === 0 ? 0 : r;
}
/** Normalize longitude into an area's extended-western branch (e.g. Alaska bounds.w < -180). */
function lonInBounds(lon, bounds) {
    if (bounds && bounds.w < -180 && lon > bounds.e)
        return lon - 360;
    return lon;
}
function sampleElevation(data, sampler, lat, lon) {
    if (typeof sampler === "function")
        return sampler(lat, lon);
    return groundFt(data, sampler, lat, lonInBounds(lon, data.bounds));
}
function airportToRoutePoint(a) {
    const kind = facilityKind(a);
    const use = facilityUse(a);
    const warning = facilityAccessWarning(a);
    return {
        id: a.id,
        name: a.name || a.id,
        lat: a.lat,
        lon: a.lon,
        kind: "airport",
        elevFt: a.elev,
        ...(a.variation !== undefined ? { variationDeg: a.variation } : {}),
        ...(kind !== "airport" ? { facility: kind } : {}),
        ...(use !== "public" ? { use } : {}),
        ...(a.ppr ? { ppr: true } : {}),
        ...(warning ? { accessWarning: warning } : {}),
    };
}
/**
 * Resolve a single route token against landing facilities and waypoints.
 * Supports 3-4 character FAA LIDs (`id` or `faaId`, e.g. `2W6`, `0AZ0`, `PHX`) alongside 4-letter ICAO codes.
 * Applies `filter` (default: public-use airports only per D-3 Modified B).
 * Lookup order:
 * 1. Exact primary airport ID (`a.id`, including ICAO codes and standalone FAA LIDs like `2W6`, `0AZ0`) passing `filter`.
 * 2. Exact waypoint / navaid name (e.g. `PDZ`, `VNY`, `TUS`, `DARTS`), preferring nearest to `prev` when repeated,
 *    so airway VOR tokens (e.g. `PDZ V186 VNY`, `TUS V105 PXR`) resolve to the navaid rather than a co-coded airport's `faaId`.
 * 3. Airport `faaId` or US 3-letter shorthand ("K" + 3 chars, e.g. `PHX -> KPHX`, `CHD -> KCHD`) passing `filter`.
 */
export function resolvePoint(token, data, prev, filter) {
    const raw = token.trim().toUpperCase();
    if (!raw)
        return null;
    const exactAirport = data.airports.find((a) => matchesFacilityFilter(a, filter) && a.id.toUpperCase() === raw);
    if (exactAirport) {
        return airportToRoutePoint(exactAirport);
    }
    const wpMatches = data.waypoints.filter((w) => w.name.toUpperCase() === raw);
    if (wpMatches.length > 0) {
        let best = wpMatches[0];
        if (wpMatches.length > 1 && prev) {
            let bestDist = geodesicNm(prev.lat, prev.lon, best.lat, best.lon);
            for (let i = 1; i < wpMatches.length; i++) {
                const d = geodesicNm(prev.lat, prev.lon, wpMatches[i].lat, wpMatches[i].lon);
                if (d < bestDist) {
                    bestDist = d;
                    best = wpMatches[i];
                }
            }
        }
        return {
            id: best.name,
            name: best.name,
            lat: best.lat,
            lon: best.lon,
            kind: "waypoint",
        };
    }
    const faaMatch = data.airports.find((a) => matchesFacilityFilter(a, filter) &&
        a.faaId !== undefined &&
        a.faaId.toUpperCase() === raw);
    if (faaMatch) {
        return airportToRoutePoint(faaMatch);
    }
    if (/^[A-Z0-9]{3}$/.test(raw)) {
        const kId = `K${raw}`;
        const kAirport = data.airports.find((a) => matchesFacilityFilter(a, filter) && a.id.toUpperCase() === kId);
        if (kAirport) {
            return airportToRoutePoint(kAirport);
        }
    }
    return null;
}
/**
 * Search landing facilities (supporting 3-4 char FAA LIDs, 4-char ICAO codes, and names)
 * and waypoints for route-builder autocomplete. Defaults to public-use airports only (D-3 Modified B)
 * and attaches `facility`, `use`, `ppr`, and `accessWarning` metadata on non-standard facilities.
 */
export function searchRoutePoints(query, data, options = {}) {
    const q = query.trim().toUpperCase();
    const words = q.split(/[^A-Z0-9]+/).filter(Boolean);
    if (!q || !words.length)
        return [];
    const filter = options.filter ?? DEFAULT_FACILITY_FILTER;
    const limit = Math.max(1, options.limit ?? 12);
    const includeWaypoints = options.includeWaypoints ?? true;
    const near = options.near ?? null;
    const kq = /^[A-Z0-9]{3}$/.test(q) ? `K${q}` : null;
    const scored = [];
    for (const a of data.airports) {
        if (!matchesFacilityFilter(a, filter))
            continue;
        const idUp = a.id.toUpperCase();
        const faaUp = a.faaId?.toUpperCase() ?? "";
        const nameUp = (a.name || a.id).toUpperCase();
        let rank = 99;
        if (idUp === q || (faaUp && faaUp === q) || (kq && idUp === kq)) {
            rank = 0;
        }
        else if (idUp.startsWith(q) || (faaUp && faaUp.startsWith(q)) || (kq && idUp.startsWith(kq))) {
            rank = 1;
        }
        else if (q.length >= 2 && nameUp.startsWith(q)) {
            rank = 2;
        }
        else if (q.length >= 2) {
            const parts = nameUp.split(/[^A-Z0-9]+/).filter(Boolean);
            if (words.every((w) => parts.some((p) => p.startsWith(w))))
                rank = 3;
        }
        if (rank < 99) {
            const dist = near ? geodesicNm(near.lat, near.lon, a.lat, a.lon) : 0;
            scored.push({ pt: airportToRoutePoint(a), rank, dist, key: idUp });
        }
    }
    if (includeWaypoints) {
        for (const w of data.waypoints) {
            const nameUp = w.name.toUpperCase();
            let rank = 99;
            if (nameUp === q)
                rank = 0.5;
            else if (q.length >= 2 && nameUp.startsWith(q))
                rank = 2.5;
            if (rank < 99) {
                const dist = near ? geodesicNm(near.lat, near.lon, w.lat, w.lon) : 0;
                scored.push({
                    pt: { id: w.name, name: w.name, lat: w.lat, lon: w.lon, kind: "waypoint" },
                    rank,
                    dist,
                    key: nameUp,
                });
            }
        }
    }
    scored.sort((a, b) => a.rank - b.rank || a.dist - b.dist || a.key.localeCompare(b.key));
    return scored.slice(0, limit).map((s) => s.pt);
}
const WAYPOINT_SNAP_NM = 0.08;
function nodeKey(lat, lon) {
    return `${Math.round(lat * 1e4)},${Math.round(lon * 1e4)}`;
}
function pointForCoord(lat, lon, waypoints) {
    let best = null;
    let bestDist = WAYPOINT_SNAP_NM;
    for (const w of waypoints) {
        if (Math.abs(w.lat - lat) > 0.02)
            continue;
        const d = geodesicNm(lat, lon, w.lat, w.lon);
        if (d < bestDist) {
            bestDist = d;
            best = w;
        }
    }
    if (best) {
        return { id: best.name, name: best.name, lat: best.lat, lon: best.lon, kind: "waypoint" };
    }
    return {
        name: `${lat.toFixed(3)},${lon.toFixed(3)}`,
        lat,
        lon,
        kind: "custom",
    };
}
/**
 * Expand an airway between `entry` and `exit` fixes using shortest path on the airway's leg graph
 * (supports both forward and reverse directions). Returns null if either fix is not on the airway
 * or no connected chain joins them on that airway.
 */
function expandAirwaySegment(airway, entry, exit, waypoints) {
    const nodes = new Map();
    const adj = new Map();
    const ensureNode = (lat, lon) => {
        const k = nodeKey(lat, lon);
        if (!nodes.has(k)) {
            nodes.set(k, { key: k, lat, lon, point: pointForCoord(lat, lon, waypoints) });
            adj.set(k, []);
        }
        return k;
    };
    for (const leg of airway.legs) {
        if (leg.pts.length < 2)
            continue;
        const a = leg.pts[0];
        const b = leg.pts[leg.pts.length - 1];
        const ka = ensureNode(a[0], a[1]);
        const kb = ensureNode(b[0], b[1]);
        if (ka === kb)
            continue;
        const distNm = geodesicNm(a[0], a[1], b[0], b[1]);
        adj.get(ka).push({ to: kb, distNm, meaFt: leg.ft });
        adj.get(kb).push({ to: ka, distNm, meaFt: leg.ft });
    }
    const findNearestNode = (pt) => {
        let bestKey = null;
        let bestDist = WAYPOINT_SNAP_NM;
        for (const n of nodes.values()) {
            const d = geodesicNm(pt.lat, pt.lon, n.lat, n.lon);
            if (d < bestDist) {
                bestDist = d;
                bestKey = n.key;
            }
        }
        return bestKey;
    };
    const startKey = findNearestNode(entry);
    const endKey = findNearestNode(exit);
    if (!startKey || !endKey || startKey === endKey)
        return null;
    // Dijkstra shortest path over airway legs (typically < 100 nodes per airway).
    const dist = new Map([[startKey, 0]]);
    const prev = new Map();
    const visited = new Set();
    while (visited.size < nodes.size) {
        let cur = null;
        let curDist = Infinity;
        for (const [k, d] of dist) {
            if (!visited.has(k) && d < curDist) {
                cur = k;
                curDist = d;
            }
        }
        if (cur === null || cur === endKey)
            break;
        visited.add(cur);
        for (const edge of adj.get(cur) ?? []) {
            if (visited.has(edge.to))
                continue;
            const nd = curDist + edge.distNm;
            if (nd < (dist.get(edge.to) ?? Infinity)) {
                dist.set(edge.to, nd);
                prev.set(edge.to, { from: cur, meaFt: edge.meaFt });
            }
        }
    }
    if (!prev.has(endKey))
        return null;
    const keys = [];
    const meas = [];
    let cursor = endKey;
    while (cursor !== startKey) {
        keys.push(cursor);
        const step = prev.get(cursor);
        meas.push(step.meaFt);
        cursor = step.from;
    }
    keys.reverse();
    meas.reverse();
    const expandedPoints = keys.map((k, idx) => idx === keys.length - 1 ? exit : nodes.get(k).point);
    return { points: expandedPoints, meas };
}
/**
 * Find whether two consecutive route points form a direct published leg on any airway in `airways`.
 */
export function findAirwayLegMea(from, to, airways) {
    if (!airways?.length)
        return null;
    for (const aw of airways) {
        for (const leg of aw.legs) {
            if (leg.pts.length < 2)
                continue;
            const a = leg.pts[0];
            const b = leg.pts[leg.pts.length - 1];
            const forward = geodesicNm(from.lat, from.lon, a[0], a[1]) < WAYPOINT_SNAP_NM &&
                geodesicNm(to.lat, to.lon, b[0], b[1]) < WAYPOINT_SNAP_NM;
            const reverse = geodesicNm(from.lat, from.lon, b[0], b[1]) < WAYPOINT_SNAP_NM &&
                geodesicNm(to.lat, to.lon, a[0], a[1]) < WAYPOINT_SNAP_NM;
            if (forward || reverse)
                return { airway: aw.name, meaFt: leg.ft };
        }
    }
    return null;
}
/**
 * Parse a whitespace-separated typed route string (e.g. "PDZ V186 VNY" or "KCHD KCGZ KTUS").
 * Expands airways from `data.airways` into their published fixes when entry and exit fixes lie
 * connected on that airway (forward or reverse). Applies `filter` (default: public-use airports
 * only per D-3 Modified B). Any token that cannot be placed is returned in `unresolved` and left
 * out, never guessed.
 */
export function parseTypedRoute(text, data, filter) {
    const tokens = text
        .trim()
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean);
    const airwayByName = new Map();
    for (const aw of data.airways ?? []) {
        airwayByName.set(aw.name.toUpperCase(), aw);
    }
    const points = [];
    const airwayMeaByLeg = [];
    const airwayNameByLeg = [];
    const unresolved = [];
    for (let i = 0; i < tokens.length; i++) {
        const raw = tokens[i];
        const upper = raw.toUpperCase();
        if (upper === "DCT")
            continue;
        const airway = airwayByName.get(upper);
        if (airway) {
            const entry = points.length > 0 ? points[points.length - 1] : null;
            const nextRaw = i + 1 < tokens.length ? tokens[i + 1] : null;
            const exit = nextRaw ? resolvePoint(nextRaw, data, entry, filter) : null;
            if (entry && exit) {
                const expanded = expandAirwaySegment(airway, entry, exit, data.waypoints);
                if (expanded) {
                    for (let k = 0; k < expanded.points.length; k++) {
                        points.push(expanded.points[k]);
                        airwayMeaByLeg.push(expanded.meas[k]);
                        airwayNameByLeg.push(airway.name);
                    }
                    i++; // Consumed exit token.
                    continue;
                }
            }
            // Could not expand airway without guessing: mark airway unresolved (next token still processed normally).
            unresolved.push(raw);
            continue;
        }
        const prev = points.length > 0 ? points[points.length - 1] : null;
        const pt = resolvePoint(raw, data, prev, filter);
        if (!pt) {
            unresolved.push(raw);
            continue;
        }
        if (points.length > 0) {
            const match = findAirwayLegMea(points[points.length - 1], pt, data.airways);
            airwayMeaByLeg.push(match ? match.meaFt : null);
            airwayNameByLeg.push(match ? match.airway : null);
        }
        points.push(pt);
    }
    return { points, airwayMeaByLeg, airwayNameByLeg, unresolved };
}
/**
 * Exact aviation wind triangle solver.
 * - `courseDeg`: desired true course (degrees clockwise from north)
 * - `tasKt`: true airspeed in knots (must be > 0)
 * - `windDirDeg`: direction wind is blowing FROM (degrees true)
 * - `windKt`: wind speed in knots (>= 0)
 * - `variationDeg`: optional magnetic variation (+E / -W); when omitted, headingRef is "true"
 * Returns null whenever no valid heading/groundspeed solution exists (crosswind >= TAS or GS <= 0).
 */
export function windTriangle(courseDeg, tasKt, windDirDeg, windKt, variationDeg) {
    if (!Number.isFinite(courseDeg) ||
        !Number.isFinite(tasKt) ||
        !Number.isFinite(windDirDeg) ||
        !Number.isFinite(windKt) ||
        tasKt <= 0 ||
        windKt < 0) {
        return null;
    }
    const course = norm360(courseDeg);
    const rel = (norm360(windDirDeg) - course) * RAD;
    const crosswindKt = windKt * Math.sin(rel);
    const headwindKt = windKt * Math.cos(rel);
    const sinWca = crosswindKt / tasKt;
    if (Math.abs(sinWca) > 1)
        return null;
    const wcaRad = Math.asin(sinWca);
    const gsKt = tasKt * Math.cos(wcaRad) - headwindKt;
    if (!(gsKt > 1e-9))
        return null;
    const wcaDeg = wcaRad * DEG || 0;
    const trueHeadingDeg = norm360(course + wcaDeg);
    const hasVar = variationDeg !== undefined && Number.isFinite(variationDeg);
    const magneticHeadingDeg = hasVar ? norm360(trueHeadingDeg - variationDeg) : null;
    return {
        courseDeg: course,
        wcaDeg,
        trueHeadingDeg,
        magneticHeadingDeg,
        headingDeg: magneticHeadingDeg ?? trueHeadingDeg,
        headingRef: hasVar ? "magnetic" : "true",
        gsKt,
        headwindKt: headwindKt || 0,
        crosswindKt: crosswindKt || 0,
    };
}
/**
 * Evaluate cruising altitude compliance under 14 CFR 91.159 (VFR) or 14 CFR 91.179 (IFR).
 * - VFR 91.159: applies above 3,000 ft AGL (`altitudeFt > maxGroundFt + 3000`) and below 18,000 ft MSL.
 *   0 to 179.9 deg -> odd thousands + 500 (3500, 5500, ..., 17500).
 *   180 to 359.9 deg -> even thousands + 500 (4500, 6500, ..., 16500).
 *   18,000 ft MSL and above is Class A (IFR only).
 * - IFR 91.179: below 18,000 ft MSL (and FL180-FL410):
 *   0 to 179.9 deg -> odd thousands (3000, 5000, ..., 17000; FL190+).
 *   180 to 359.9 deg -> even thousands (2000, 4000, ..., 16000; FL180+).
 *   Also flags planned altitude below a published airway MEA.
 */
export function cruisingAltitudeNote(params) {
    const { rules, altitudeFt, courseDeg, courseRef = "true", maxGroundFt = 0, airwayMeaFt = null, } = params;
    const c = norm360(courseDeg);
    const hemisphere = c < 180 ? "east" : "west";
    const courseLabel = courseRef === "magnetic" ? "magnetic course" : "true course";
    const notes = [];
    if (rules === "vfr") {
        if (altitudeFt >= 18000) {
            const msg = "18,000 ft MSL and above is Class A airspace (IFR only; 14 CFR 91.135/91.159).";
            notes.push(msg);
            return {
                ok: false,
                rule: "91.159",
                exempt: false,
                hemisphere,
                courseRef,
                belowMea: false,
                meaFt: airwayMeaFt,
                suggestedFt: hemisphere === "east" ? 17500 : 16500,
                notes,
                note: msg,
            };
        }
        if (altitudeFt <= maxGroundFt + 3000) {
            return {
                ok: true,
                rule: "91.159",
                exempt: true,
                hemisphere,
                courseRef,
                belowMea: false,
                meaFt: airwayMeaFt,
                suggestedFt: null,
                notes,
                note: null,
            };
        }
        const isHalfThousand = Math.abs((altitudeFt % 1000) - 500) < 1e-6;
        const thousandDigit = Math.floor(altitudeFt / 1000);
        const matchesHemisphere = isHalfThousand &&
            (hemisphere === "east" ? thousandDigit % 2 === 1 : thousandDigit % 2 === 0);
        if (matchesHemisphere) {
            return {
                ok: true,
                rule: "91.159",
                exempt: false,
                hemisphere,
                courseRef,
                belowMea: false,
                meaFt: airwayMeaFt,
                suggestedFt: null,
                notes,
                note: null,
            };
        }
        const suggestedFt = nearestValidVfrAltitude(altitudeFt, hemisphere, maxGroundFt);
        const parityText = hemisphere === "east" ? "odd thousands + 500 (e.g. 3,500, 5,500)" : "even thousands + 500 (e.g. 4,500, 6,500)";
        const rangeText = hemisphere === "east" ? "000-179 deg" : "180-359 deg";
        const msg = `14 CFR 91.159 VFR cruising altitude for ${rangeText} (${courseLabel}) above 3,000 ft AGL requires ${parityText}.`;
        notes.push(msg);
        return {
            ok: false,
            rule: "91.159",
            exempt: false,
            hemisphere,
            courseRef,
            belowMea: false,
            meaFt: airwayMeaFt,
            suggestedFt,
            notes,
            note: msg,
        };
    }
    // IFR: 14 CFR 91.179
    const belowMea = airwayMeaFt !== null && altitudeFt < airwayMeaFt;
    if (belowMea) {
        notes.push(`Planned altitude (${Math.round(altitudeFt).toLocaleString("en-US")} ft) is below airway MEA (${Math.round(airwayMeaFt).toLocaleString("en-US")} ft MSL).`);
    }
    let matchesIfr = false;
    if (altitudeFt > 0 && altitudeFt <= 41000) {
        const isWholeThousand = Math.abs(altitudeFt % 1000) < 1e-6;
        const thousandDigit = Math.round(altitudeFt / 1000);
        matchesIfr =
            isWholeThousand &&
                (hemisphere === "east" ? thousandDigit % 2 === 1 : thousandDigit % 2 === 0);
    }
    else if (altitudeFt > 41000) {
        // Above FL410: 4,000 ft intervals (FL450 east, FL430 west).
        const isWholeThousand = Math.abs(altitudeFt % 1000) < 1e-6;
        const thousandDigit = Math.round(altitudeFt / 1000);
        matchesIfr =
            isWholeThousand &&
                (hemisphere === "east" ? (thousandDigit - 45) % 4 === 0 : (thousandDigit - 43) % 4 === 0);
    }
    const minFloor = airwayMeaFt ?? 0;
    let suggestedFt = null;
    if (!matchesIfr) {
        const parityText = hemisphere === "east" ? "odd thousands (e.g. 3,000, 5,000)" : "even thousands (e.g. 4,000, 6,000)";
        const rangeText = hemisphere === "east" ? "000-179 deg" : "180-359 deg";
        notes.push(`14 CFR 91.179 IFR cruising altitude for ${rangeText} (${courseLabel}) requires ${parityText}.`);
        suggestedFt = nearestValidIfrAltitude(Math.max(altitudeFt, minFloor), hemisphere, airwayMeaFt);
    }
    else if (belowMea) {
        suggestedFt = nearestValidIfrAltitude(minFloor, hemisphere, airwayMeaFt);
    }
    return {
        ok: matchesIfr && !belowMea,
        rule: "91.179",
        exempt: false,
        hemisphere,
        courseRef,
        belowMea,
        meaFt: airwayMeaFt,
        suggestedFt,
        notes,
        note: notes.length ? notes.join(" ") : null,
    };
}
function nearestValidVfrAltitude(altFt, hemisphere, maxGroundFt) {
    const candidates = [];
    const start = hemisphere === "east" ? 3500 : 4500;
    for (let a = start; a < 18000; a += 2000) {
        if (a > maxGroundFt + 3000)
            candidates.push(a);
    }
    if (!candidates.length)
        return hemisphere === "east" ? 17500 : 16500;
    return candidates.reduce((best, cur) => (Math.abs(cur - altFt) < Math.abs(best - altFt) ? cur : best));
}
function nearestValidIfrAltitude(altFt, hemisphere, minFloorFt = null) {
    const start = hemisphere === "east" ? 1000 : 2000;
    const candidates = [];
    for (let a = start; a <= 41000; a += 2000) {
        if (minFloorFt === null || a >= minFloorFt)
            candidates.push(a);
    }
    for (let a = hemisphere === "east" ? 45000 : 43000; a <= 60000; a += 4000) {
        if (minFloorFt === null || a >= minFloorFt)
            candidates.push(a);
    }
    if (!candidates.length)
        return hemisphere === "east" ? 17000 : 16000;
    return candidates.reduce((best, cur) => (Math.abs(cur - altFt) < Math.abs(best - altFt) ? cur : best));
}
function legVariation(from, to, data) {
    if (from.variationDeg !== undefined && to.variationDeg !== undefined) {
        return (from.variationDeg + to.variationDeg) / 2;
    }
    if (from.variationDeg !== undefined)
        return from.variationDeg;
    if (to.variationDeg !== undefined)
        return to.variationDeg;
    if (!data?.airports?.length)
        return undefined;
    // Step 5 readiness: if airports carry variation, pick the airport nearest the leg midpoint.
    const inv = geodesicInverse(from.lat, from.lon, to.lat, to.lon);
    const [midLat, midLon] = geodesicDirect(from.lat, from.lon, inv.azimuth, inv.nm * 0.5);
    let bestVar;
    let bestDist = Infinity;
    for (const a of data.airports) {
        if (a.variation === undefined || !Number.isFinite(a.variation))
            continue;
        const d = geodesicNm(midLat, midLon, a.lat, a.lon);
        if (d < bestDist) {
            bestDist = d;
            bestVar = a.variation;
        }
    }
    return bestVar;
}
function clampPerfValue(val, fallback, [min, max]) {
    if (typeof val !== "number" || !Number.isFinite(val))
        return fallback;
    return Math.max(min, Math.min(max, val));
}
/**
 * Sanitize and clamp partial RoutePerformance inputs into safe physical bounds,
 * filling omitted fields from `fallback` (defaulting to `DEFAULT_ROUTE_PERFORMANCE`).
 */
export function sanitizeRoutePerformance(input, fallback = DEFAULT_ROUTE_PERFORMANCE) {
    const p = input ?? {};
    return {
        climbRateFpm: clampPerfValue(p.climbRateFpm, fallback.climbRateFpm, ROUTE_PERFORMANCE_LIMITS.climbRateFpm),
        climbTasKt: clampPerfValue(p.climbTasKt, fallback.climbTasKt, ROUTE_PERFORMANCE_LIMITS.climbTasKt),
        climbGph: clampPerfValue(p.climbGph, fallback.climbGph, ROUTE_PERFORMANCE_LIMITS.climbGph),
        cruiseTasKt: clampPerfValue(p.cruiseTasKt, fallback.cruiseTasKt, ROUTE_PERFORMANCE_LIMITS.cruiseTasKt),
        cruiseGph: clampPerfValue(p.cruiseGph, fallback.cruiseGph, ROUTE_PERFORMANCE_LIMITS.cruiseGph),
        descentRateFpm: clampPerfValue(p.descentRateFpm, fallback.descentRateFpm, ROUTE_PERFORMANCE_LIMITS.descentRateFpm),
        descentTasKt: clampPerfValue(p.descentTasKt, fallback.descentTasKt, ROUTE_PERFORMANCE_LIMITS.descentTasKt),
        descentGph: clampPerfValue(p.descentGph, fallback.descentGph, ROUTE_PERFORMANCE_LIMITS.descentGph),
        reserveMin: clampPerfValue(p.reserveMin, fallback.reserveMin, ROUTE_PERFORMANCE_LIMITS.reserveMin),
    };
}
function resolveEffectivePerformance(plan, override) {
    const raw = { ...(plan.performance ?? {}), ...(override ?? {}) };
    const cruiseTasRaw = raw.cruiseTasKt ?? plan.tasKt;
    const cruiseGphRaw = raw.cruiseGph ?? plan.gph;
    const climbRateRaw = raw.climbRateFpm ?? plan.climbFpm ?? DEFAULT_ROUTE_PERFORMANCE.climbRateFpm;
    const descentRateRaw = raw.descentRateFpm ?? plan.descentFpm ?? DEFAULT_ROUTE_PERFORMANCE.descentRateFpm;
    const climbTasRaw = raw.climbTasKt ?? DEFAULT_ROUTE_PERFORMANCE.climbTasKt;
    const descentTasRaw = raw.descentTasKt ?? DEFAULT_ROUTE_PERFORMANCE.descentTasKt;
    const climbGphRaw = raw.climbGph ?? DEFAULT_ROUTE_PERFORMANCE.climbGph;
    const descentGphRaw = raw.descentGph ?? DEFAULT_ROUTE_PERFORMANCE.descentGph;
    const reserveMinRaw = raw.reserveMin ?? DEFAULT_ROUTE_PERFORMANCE.reserveMin;
    const invalidPhysics = !Number.isFinite(cruiseTasRaw) ||
        cruiseTasRaw <= 0 ||
        !Number.isFinite(cruiseGphRaw) ||
        cruiseGphRaw < 0 ||
        !Number.isFinite(climbRateRaw) ||
        climbRateRaw <= 0 ||
        !Number.isFinite(descentRateRaw) ||
        descentRateRaw <= 0 ||
        !Number.isFinite(climbTasRaw) ||
        climbTasRaw <= 0 ||
        !Number.isFinite(descentTasRaw) ||
        descentTasRaw <= 0 ||
        !Number.isFinite(climbGphRaw) ||
        climbGphRaw < 0 ||
        !Number.isFinite(descentGphRaw) ||
        descentGphRaw < 0 ||
        !Number.isFinite(reserveMinRaw) ||
        reserveMinRaw < 0 ||
        !Number.isFinite(plan.windDirDeg) ||
        !Number.isFinite(plan.windKt) ||
        plan.windKt < 0;
    const perf = {
        climbRateFpm: Number.isFinite(climbRateRaw) ? climbRateRaw : DEFAULT_ROUTE_PERFORMANCE.climbRateFpm,
        climbTasKt: Number.isFinite(climbTasRaw) ? climbTasRaw : DEFAULT_ROUTE_PERFORMANCE.climbTasKt,
        climbGph: Number.isFinite(climbGphRaw) ? climbGphRaw : DEFAULT_ROUTE_PERFORMANCE.climbGph,
        cruiseTasKt: Number.isFinite(cruiseTasRaw) ? cruiseTasRaw : DEFAULT_ROUTE_PERFORMANCE.cruiseTasKt,
        cruiseGph: Number.isFinite(cruiseGphRaw) ? cruiseGphRaw : DEFAULT_ROUTE_PERFORMANCE.cruiseGph,
        descentRateFpm: Number.isFinite(descentRateRaw) ? descentRateRaw : DEFAULT_ROUTE_PERFORMANCE.descentRateFpm,
        descentTasKt: Number.isFinite(descentTasRaw) ? descentTasRaw : DEFAULT_ROUTE_PERFORMANCE.descentTasKt,
        descentGph: Number.isFinite(descentGphRaw) ? descentGphRaw : DEFAULT_ROUTE_PERFORMANCE.descentGph,
        reserveMin: Number.isFinite(reserveMinRaw) ? reserveMinRaw : DEFAULT_ROUTE_PERFORMANCE.reserveMin,
    };
    return { perf, invalidPhysics };
}
function pointAlongLegs(legs, distNm) {
    let idx = legs.length - 1;
    for (let i = 0; i < legs.length; i++) {
        if (distNm <= legs[i].endNm + 1e-9 || i === legs.length - 1) {
            idx = i;
            break;
        }
    }
    const leg = legs[idx];
    const along = Math.max(0, Math.min(leg.distNm, distNm - leg.startNm));
    if (along <= 1e-9 || leg.distNm <= 1e-9) {
        return { legIndex: idx, lat: leg.from.lat, lon: leg.from.lon, leg };
    }
    if (along >= leg.distNm - 1e-9) {
        return { legIndex: idx, lat: leg.to.lat, lon: leg.to.lon, leg };
    }
    const [lat, rawLon] = geodesicDirect(leg.from.lat, leg.from.lon, leg.azimuth, along);
    return { legIndex: idx, lat, lon: unwrapLonNear(rawLon, leg.from.lon), leg };
}
/**
 * Unified D-4 multi-leg climb/cruise/descent vertical solver with applicable groundspeed
 * gradient conversion (`(rateFpm * 60) / gsKt`), exact multi-leg TOC/TOD placement, honest
 * short-hop overlap intersection, and strict impossible-wind `noSolution` guards.
 */
function solveVerticalPhases(plan, depElevFt, arrElevFt, options = {}) {
    const { perf, invalidPhysics } = resolveEffectivePerformance(plan, options.performance);
    const legs = [];
    let totalNm = 0;
    for (let i = 0; i + 1 < plan.points.length; i++) {
        const from = plan.points[i];
        const to = plan.points[i + 1];
        const { nm, azimuth } = geodesicInverse(from.lat, from.lon, to.lat, to.lon);
        const cruiseFt = plan.legAlts?.[i] ?? plan.cruiseFt;
        const variationDeg = legVariation(from, to, options.data);
        const cruiseWind = invalidPhysics
            ? null
            : windTriangle(azimuth, perf.cruiseTasKt, plan.windDirDeg, plan.windKt, variationDeg);
        const climbWind = invalidPhysics
            ? null
            : windTriangle(azimuth, perf.climbTasKt, plan.windDirDeg, plan.windKt, variationDeg);
        const descentWind = invalidPhysics
            ? null
            : windTriangle(azimuth, perf.descentTasKt, plan.windDirDeg, plan.windKt, variationDeg);
        const climbGradientFtPerNm = climbWind && climbWind.gsKt > 1e-9 ? (perf.climbRateFpm * 60) / climbWind.gsKt : null;
        const descentGradientFtPerNm = descentWind && descentWind.gsKt > 1e-9 ? (perf.descentRateFpm * 60) / descentWind.gsKt : null;
        legs.push({
            index: i,
            from,
            to,
            distNm: nm,
            azimuth,
            startNm: totalNm,
            endNm: totalNm + nm,
            cruiseFt,
            variationDeg,
            cruiseWind,
            climbWind,
            descentWind,
            climbGradientFtPerNm,
            descentGradientFtPerNm,
        });
        totalNm += nm;
    }
    const fallbackAltAt = (_distNm, legIndex) => ({
        altFt: legs[legIndex]?.cruiseFt ?? plan.cruiseFt,
        phase: "cruise",
    });
    if (legs.length === 0 || invalidPhysics) {
        return {
            legs,
            totalNm,
            perf,
            noSolution: true,
            toc: null,
            tod: null,
            climbEndNm: 0,
            descentStartNm: totalNm,
            cruiseReached: false,
            peakAltFt: null,
            climbStartElevFt: depElevFt,
            descentEndElevFt: arrElevFt,
            climbJunctionAlt: null,
            descentJunctionAlt: null,
            altAt: fallbackAltAt,
        };
    }
    const firstCruiseFt = legs[0].cruiseFt;
    const lastCruiseFt = legs[legs.length - 1].cruiseFt;
    const maxCruiseFt = legs.reduce((m, l) => Math.max(m, l.cruiseFt), -Infinity);
    const climbNeeded = depElevFt !== null && depElevFt < firstCruiseFt;
    const descentNeeded = arrElevFt !== null && arrElevFt < lastCruiseFt;
    // Check if any cruise leg has no wind solution, or if required climb/descent phases fail wind triangle.
    if (legs.some((l) => l.cruiseWind === null)) {
        return {
            legs,
            totalNm,
            perf,
            noSolution: true,
            toc: null,
            tod: null,
            climbEndNm: 0,
            descentStartNm: totalNm,
            cruiseReached: false,
            peakAltFt: null,
            climbStartElevFt: depElevFt,
            descentEndElevFt: arrElevFt,
            climbJunctionAlt: null,
            descentJunctionAlt: null,
            altAt: fallbackAltAt,
        };
    }
    // Zero-distance route (all waypoints identical): valid cruise wind, zero time/fuel, no climb/descent distance.
    if (totalNm <= 1e-12) {
        const startAlt = depElevFt ?? firstCruiseFt;
        return {
            legs,
            totalNm: 0,
            perf,
            noSolution: false,
            toc: null,
            tod: null,
            climbEndNm: 0,
            descentStartNm: 0,
            cruiseReached: !climbNeeded && !descentNeeded,
            peakAltFt: startAlt,
            climbStartElevFt: depElevFt,
            descentEndElevFt: arrElevFt,
            climbJunctionAlt: null,
            descentJunctionAlt: null,
            altAt: () => ({ altFt: startAlt, phase: "cruise" }),
        };
    }
    // Forward climb envelope across all legs.
    let climbJunctionAlt = null;
    let nominalTocNm = null;
    let nominalTocAlt = firstCruiseFt;
    let climbWindFailed = false;
    if (climbNeeded && depElevFt !== null) {
        climbJunctionAlt = new Array(legs.length + 1);
        climbJunctionAlt[0] = depElevFt;
        let curAlt = depElevFt;
        for (let i = 0; i < legs.length; i++) {
            const leg = legs[i];
            if (leg.climbGradientFtPerNm === null) {
                if (nominalTocNm === null)
                    climbWindFailed = true;
                climbJunctionAlt[i + 1] = curAlt;
                continue;
            }
            const g = leg.climbGradientFtPerNm;
            const nextAlt = curAlt + g * leg.distNm;
            climbJunctionAlt[i + 1] = nextAlt;
            if (nominalTocNm === null && nextAlt >= leg.cruiseFt - 1e-9) {
                const neededFt = Math.max(0, leg.cruiseFt - curAlt);
                const deltaNm = leg.distNm > 0 ? Math.min(leg.distNm, neededFt / g) : 0;
                nominalTocNm = leg.startNm + deltaNm;
                nominalTocAlt = leg.cruiseFt;
            }
            curAlt = nextAlt;
        }
    }
    // Backward descent envelope across all legs.
    let descentJunctionAlt = null;
    let nominalTodNm = null;
    let nominalTodAlt = lastCruiseFt;
    let descentWindFailed = false;
    if (descentNeeded && arrElevFt !== null) {
        descentJunctionAlt = new Array(legs.length + 1);
        descentJunctionAlt[legs.length] = arrElevFt;
        let curAlt = arrElevFt;
        for (let i = legs.length - 1; i >= 0; i--) {
            const leg = legs[i];
            if (leg.descentGradientFtPerNm === null) {
                if (nominalTodNm === null)
                    descentWindFailed = true;
                descentJunctionAlt[i] = curAlt;
                continue;
            }
            const g = leg.descentGradientFtPerNm;
            const prevAlt = curAlt + g * leg.distNm;
            descentJunctionAlt[i] = prevAlt;
            if (nominalTodNm === null && prevAlt >= leg.cruiseFt - 1e-9) {
                const neededFt = Math.max(0, leg.cruiseFt - curAlt);
                const deltaNm = leg.distNm > 0 ? Math.min(leg.distNm, neededFt / g) : 0;
                nominalTodNm = leg.endNm - deltaNm;
                nominalTodAlt = leg.cruiseFt;
            }
            curAlt = prevAlt;
        }
    }
    // If climb or descent phase traversed a leg with impossible wind (gsKt <= 0), return honest noSolution.
    if (climbWindFailed || descentWindFailed) {
        return {
            legs,
            totalNm,
            perf,
            noSolution: true,
            toc: null,
            tod: null,
            climbEndNm: 0,
            descentStartNm: totalNm,
            cruiseReached: false,
            peakAltFt: null,
            climbStartElevFt: depElevFt,
            descentEndElevFt: arrElevFt,
            climbJunctionAlt: null,
            descentJunctionAlt: null,
            altAt: fallbackAltAt,
        };
    }
    const makePhasePoint = (nmVal, altFt, phase) => {
        const pos = pointAlongLegs(legs, nmVal);
        const wind = phase === "climb" ? pos.leg.climbWind : pos.leg.descentWind;
        const grad = phase === "climb" ? pos.leg.climbGradientFtPerNm : pos.leg.descentGradientFtPerNm;
        if (!wind || grad === null)
            return null;
        return {
            nm: nmVal,
            lat: round5(pos.lat),
            lon: round5(pos.lon),
            altFt,
            legIndex: pos.legIndex,
            gsKt: wind.gsKt,
            gradientFtPerNm: grad,
        };
    };
    let climbEndNm = 0;
    let descentStartNm = totalNm;
    let cruiseReached = true;
    let peakAltFt = maxCruiseFt;
    let toc = null;
    let tod = null;
    if (climbNeeded && descentNeeded && climbJunctionAlt && descentJunctionAlt) {
        const reachedBothWithoutOverlap = nominalTocNm !== null && nominalTodNm !== null && nominalTocNm <= nominalTodNm + 1e-9;
        if (reachedBothWithoutOverlap) {
            climbEndNm = nominalTocNm;
            descentStartNm = Math.max(climbEndNm, nominalTodNm);
            cruiseReached = true;
            peakAltFt = maxCruiseFt;
            toc = makePhasePoint(climbEndNm, nominalTocAlt, "climb");
            tod = makePhasePoint(descentStartNm, nominalTodAlt, "descent");
        }
        else {
            // Short-hop overlap: find exact piecewise-linear intersection of climb and descent envelopes.
            cruiseReached = false;
            const diff0 = climbJunctionAlt[0] - descentJunctionAlt[0];
            const diffN = climbJunctionAlt[legs.length] - descentJunctionAlt[legs.length];
            if (diff0 >= 0) {
                // Departure elevation already at or above backward descent envelope: full descent from s = 0.
                climbEndNm = 0;
                descentStartNm = 0;
                peakAltFt = depElevFt;
                toc = null;
                tod = makePhasePoint(0, peakAltFt, "descent");
            }
            else if (diffN <= 0) {
                // Even continuous climb over entire route stays at or below destination elevation: full climb to s = D.
                climbEndNm = totalNm;
                descentStartNm = totalNm;
                peakAltFt = climbJunctionAlt[legs.length];
                toc = makePhasePoint(totalNm, peakAltFt, "climb");
                tod = null;
            }
            else {
                // Strictly crossing: unique leg k where diff(S_k) <= 0 <= diff(E_k).
                let hitNm = totalNm * 0.5;
                let hitAlt = depElevFt;
                for (let k = 0; k < legs.length; k++) {
                    const dStart = climbJunctionAlt[k] - descentJunctionAlt[k];
                    const dEnd = climbJunctionAlt[k + 1] - descentJunctionAlt[k + 1];
                    if (dStart <= 1e-12 && dEnd >= -1e-12) {
                        const leg = legs[k];
                        const gc = leg.climbGradientFtPerNm;
                        const gd = leg.descentGradientFtPerNm;
                        const denom = gc + gd;
                        const delta = denom > 0 ? Math.max(0, Math.min(leg.distNm, (descentJunctionAlt[k] - climbJunctionAlt[k]) / denom)) : 0;
                        hitNm = leg.startNm + delta;
                        hitAlt = climbJunctionAlt[k] + gc * delta;
                        break;
                    }
                }
                climbEndNm = hitNm;
                descentStartNm = hitNm;
                peakAltFt = hitAlt;
                toc = makePhasePoint(hitNm, hitAlt, "climb");
                tod = makePhasePoint(hitNm, hitAlt, "descent");
            }
        }
    }
    else if (climbNeeded && climbJunctionAlt) {
        if (nominalTocNm !== null) {
            climbEndNm = nominalTocNm;
            descentStartNm = totalNm;
            cruiseReached = true;
            peakAltFt = maxCruiseFt;
            toc = makePhasePoint(climbEndNm, nominalTocAlt, "climb");
        }
        else {
            climbEndNm = totalNm;
            descentStartNm = totalNm;
            cruiseReached = false;
            peakAltFt = climbJunctionAlt[legs.length];
            toc = null;
        }
    }
    else if (descentNeeded && descentJunctionAlt) {
        if (nominalTodNm !== null) {
            climbEndNm = 0;
            descentStartNm = nominalTodNm;
            cruiseReached = true;
            peakAltFt = maxCruiseFt;
            tod = makePhasePoint(descentStartNm, nominalTodAlt, "descent");
        }
        else {
            climbEndNm = 0;
            descentStartNm = 0;
            cruiseReached = false;
            peakAltFt = descentJunctionAlt[0];
            tod = makePhasePoint(0, peakAltFt, "descent");
        }
    }
    else {
        climbEndNm = 0;
        descentStartNm = totalNm;
        cruiseReached = true;
        peakAltFt = maxCruiseFt;
    }
    // Verify wind availability on every leg that actually carries climb or descent distance.
    for (const leg of legs) {
        const legClimbNm = Math.max(0, Math.min(leg.endNm, climbEndNm) - leg.startNm);
        const legDescNm = Math.max(0, leg.endNm - Math.max(leg.startNm, descentStartNm));
        if ((legClimbNm > 1e-9 && leg.climbWind === null) || (legDescNm > 1e-9 && leg.descentWind === null)) {
            return {
                legs,
                totalNm,
                perf,
                noSolution: true,
                toc: null,
                tod: null,
                climbEndNm: 0,
                descentStartNm: totalNm,
                cruiseReached: false,
                peakAltFt: null,
                climbStartElevFt: depElevFt,
                descentEndElevFt: arrElevFt,
                climbJunctionAlt: null,
                descentJunctionAlt: null,
                altAt: fallbackAltAt,
            };
        }
    }
    const altAt = (distNm, legIndex) => {
        const leg = legs[Math.max(0, Math.min(legs.length - 1, legIndex))];
        const along = Math.max(0, Math.min(leg.distNm, distNm - leg.startNm));
        const rem = Math.max(0, leg.distNm - along);
        let plannedFt = leg.cruiseFt;
        let phase = "cruise";
        if (climbJunctionAlt && leg.climbGradientFtPerNm !== null) {
            const cAlt = climbJunctionAlt[leg.index] + leg.climbGradientFtPerNm * along;
            if (cAlt < plannedFt - 1e-9) {
                plannedFt = cAlt;
                phase = "climb";
            }
        }
        if (descentJunctionAlt && leg.descentGradientFtPerNm !== null) {
            const dAlt = descentJunctionAlt[leg.index + 1] + leg.descentGradientFtPerNm * rem;
            if (dAlt < plannedFt - 1e-9) {
                plannedFt = dAlt;
                phase = "descent";
            }
        }
        return { altFt: plannedFt, phase };
    };
    return {
        legs,
        totalNm,
        perf,
        noSolution: false,
        toc,
        tod,
        climbEndNm,
        descentStartNm,
        cruiseReached,
        peakAltFt,
        climbStartElevFt: depElevFt,
        descentEndElevFt: arrElevFt,
        climbJunctionAlt,
        descentJunctionAlt,
        altAt,
    };
}
/**
 * Compute full per-leg and total climb/cruise/descent navigation log (D-4 B) including
 * wind-adjusted climb/descent gradients, TOC/TOD placement, honest short-hop intersection,
 * phase fuel breakdown, and configurable cruise-burn fuel reserve.
 */
export function computeRouteNavlog(plan, options = {}) {
    const includeClimbDescent = options.includeClimbDescent ?? true;
    const startPt = plan.points[0];
    const endPt = plan.points[plan.points.length - 1];
    const depElevFt = includeClimbDescent && startPt && (startPt.kind === "airport" || startPt.elevFt !== undefined)
        ? (startPt.elevFt ?? 0)
        : null;
    const arrElevFt = includeClimbDescent && endPt && (endPt.kind === "airport" || endPt.elevFt !== undefined)
        ? (endPt.elevFt ?? 0)
        : null;
    const vert = solveVerticalPhases(plan, depElevFt, arrElevFt, {
        data: options.data,
        performance: options.performance,
    });
    const navLegs = [];
    let totalEteMin = 0;
    let climbFuelGal = 0;
    let cruiseFuelGal = 0;
    let descentFuelGal = 0;
    for (const leg of vert.legs) {
        const hasVar = leg.variationDeg !== undefined && Number.isFinite(leg.variationDeg);
        const magCourseDeg = hasVar ? norm360(leg.azimuth - leg.variationDeg) : null;
        const headingRef = hasVar ? "magnetic" : "true";
        let meaFt = options.airwayMeaByLeg?.[leg.index] ?? null;
        let airwayName = options.airwayNameByLeg?.[leg.index] ?? null;
        if (meaFt === null && airwayName === null && options.data?.airways) {
            const match = findAirwayLegMea(leg.from, leg.to, options.data.airways);
            if (match) {
                meaFt = match.meaFt;
                airwayName = match.airway;
            }
        }
        const enteredAirspace = options.crossings
            ? options.crossings.filter((c) => c.legs.includes(leg.index))
            : [];
        if (vert.noSolution || !leg.cruiseWind) {
            navLegs.push({
                index: leg.index,
                from: leg.from,
                to: leg.to,
                trueCourseDeg: leg.azimuth,
                magCourseDeg,
                windCorrectionDeg: leg.cruiseWind ? leg.cruiseWind.wcaDeg : null,
                headingDeg: leg.cruiseWind ? leg.cruiseWind.headingDeg : null,
                headingRef,
                gsKt: null,
                cruiseGsKt: leg.cruiseWind ? leg.cruiseWind.gsKt : null,
                distNm: leg.distNm,
                eteMin: null,
                fuelGal: null,
                phaseBreakdown: {
                    climb: { nm: 0, min: 0, gal: 0, gsKt: leg.climbWind ? leg.climbWind.gsKt : null, gradientFtPerNm: leg.climbGradientFtPerNm },
                    cruise: { nm: 0, min: 0, gal: 0, gsKt: leg.cruiseWind ? leg.cruiseWind.gsKt : null },
                    descent: { nm: 0, min: 0, gal: 0, gsKt: leg.descentWind ? leg.descentWind.gsKt : null, gradientFtPerNm: leg.descentGradientFtPerNm },
                },
                meaFt,
                airwayName,
                enteredAirspace,
                noSolution: true,
            });
            continue;
        }
        const cStart = leg.startNm;
        const cEnd = leg.endNm;
        const climbNm = Math.max(0, Math.min(cEnd, vert.climbEndNm) - cStart);
        const descentNm = Math.max(0, cEnd - Math.max(cStart, vert.descentStartNm));
        const cruiseNm = Math.max(0, leg.distNm - climbNm - descentNm);
        const climbGs = leg.climbWind?.gsKt ?? null;
        const cruiseGs = leg.cruiseWind.gsKt;
        const descentGs = leg.descentWind?.gsKt ?? null;
        const climbMin = climbNm > 0 && climbGs ? (climbNm / climbGs) * 60 : 0;
        const cruiseMin = cruiseNm > 0 ? (cruiseNm / cruiseGs) * 60 : 0;
        const descentMin = descentNm > 0 && descentGs ? (descentNm / descentGs) * 60 : 0;
        const climbGal = (climbMin / 60) * vert.perf.climbGph;
        const cruiseGal = (cruiseMin / 60) * vert.perf.cruiseGph;
        const descentGal = (descentMin / 60) * vert.perf.descentGph;
        const legMin = climbMin + cruiseMin + descentMin;
        const legGal = climbGal + cruiseGal + descentGal;
        const avgGsKt = legMin > 1e-12 ? leg.distNm / (legMin / 60) : cruiseGs;
        totalEteMin += legMin;
        climbFuelGal += climbGal;
        cruiseFuelGal += cruiseGal;
        descentFuelGal += descentGal;
        navLegs.push({
            index: leg.index,
            from: leg.from,
            to: leg.to,
            trueCourseDeg: leg.azimuth,
            magCourseDeg,
            windCorrectionDeg: leg.cruiseWind.wcaDeg,
            headingDeg: leg.cruiseWind.headingDeg,
            headingRef,
            gsKt: avgGsKt,
            cruiseGsKt: cruiseGs,
            distNm: leg.distNm,
            eteMin: legMin,
            fuelGal: legGal,
            phaseBreakdown: {
                climb: {
                    nm: climbNm,
                    min: climbMin,
                    gal: climbGal,
                    gsKt: climbGs,
                    gradientFtPerNm: leg.climbGradientFtPerNm,
                },
                cruise: {
                    nm: cruiseNm,
                    min: cruiseMin,
                    gal: cruiseGal,
                    gsKt: cruiseGs,
                },
                descent: {
                    nm: descentNm,
                    min: descentMin,
                    gal: descentGal,
                    gsKt: descentGs,
                    gradientFtPerNm: leg.descentGradientFtPerNm,
                },
            },
            meaFt,
            airwayName,
            enteredAirspace,
            noSolution: false,
        });
    }
    if (vert.noSolution) {
        return {
            legs: navLegs,
            performance: vert.perf,
            noSolution: true,
            totalDistNm: vert.totalNm,
            totalEteMin: null,
            climbFuelGal: null,
            cruiseFuelGal: null,
            descentFuelGal: null,
            tripFuelGal: null,
            reserveFuelGal: null,
            totalFuelGal: null,
            toc: null,
            tod: null,
            cruiseReached: false,
            peakAltFt: null,
        };
    }
    const tripFuelGal = climbFuelGal + cruiseFuelGal + descentFuelGal;
    const reserveFuelGal = (vert.perf.reserveMin / 60) * vert.perf.cruiseGph;
    const totalFuelGal = tripFuelGal + reserveFuelGal;
    return {
        legs: navLegs,
        performance: vert.perf,
        noSolution: false,
        totalDistNm: vert.totalNm,
        totalEteMin,
        climbFuelGal,
        cruiseFuelGal,
        descentFuelGal,
        tripFuelGal,
        reserveFuelGal,
        totalFuelGal,
        toc: vert.toc,
        tod: vert.tod,
        cruiseReached: vert.cruiseReached,
        peakAltFt: vert.peakAltFt,
    };
}
/**
 * Compute geodesic leg distances, true/magnetic courses, wind triangles, leg times, fuel burn,
 * cruising altitude advisories, D-4 climb/cruise/descent navlog, TOC/TOD, and route totals.
 * When `plan.performance` or `options.performance` is provided, leg and route times/fuel use the
 * full climb/cruise/descent phase model; when omitted, legacy top-level cruise totals are preserved
 * for backward compatibility while `navlog` always exposes the complete D-4 breakdown.
 */
export function planRoute(plan, options = {}) {
    const navlog = computeRouteNavlog(plan, options);
    const usePhaseTotals = Boolean(plan.performance || options.performance);
    const legs = [];
    let totalNm = 0;
    let totalHours = 0;
    let totalFuelGal = 0;
    let allCruiseValid = plan.points.length >= 2;
    let anyMagnetic = false;
    let allMagnetic = plan.points.length >= 2;
    for (let i = 0; i + 1 < plan.points.length; i++) {
        const from = plan.points[i];
        const to = plan.points[i + 1];
        const navLeg = navlog.legs[i];
        const { nm, azimuth } = geodesicInverse(from.lat, from.lon, to.lat, to.lon);
        const altitudeFt = plan.legAlts?.[i] ?? plan.cruiseFt;
        const variationDeg = legVariation(from, to, options.data);
        const hasVar = variationDeg !== undefined && Number.isFinite(variationDeg);
        if (hasVar)
            anyMagnetic = true;
        else
            allMagnetic = false;
        const courseRef = hasVar ? "magnetic" : "true";
        const magneticCourseDeg = hasVar ? norm360(azimuth - variationDeg) : null;
        const airwayMeaFt = navLeg?.meaFt ?? null;
        const airwayName = navLeg?.airwayName ?? null;
        const cruiseTas = navlog.performance.cruiseTasKt;
        const cruiseGph = navlog.performance.cruiseGph;
        const wind = windTriangle(azimuth, cruiseTas, plan.windDirDeg, plan.windKt, variationDeg);
        let hours;
        let minutes;
        let fuelGal;
        let gsKt;
        if (usePhaseTotals) {
            minutes = navLeg && !navlog.noSolution ? navLeg.eteMin : null;
            hours = minutes !== null ? minutes / 60 : null;
            fuelGal = navLeg && !navlog.noSolution ? navLeg.fuelGal : null;
            gsKt = navLeg && !navlog.noSolution ? navLeg.gsKt : null;
            if (hours === null || fuelGal === null)
                allCruiseValid = false;
        }
        else {
            hours = wind ? nm / wind.gsKt : null;
            minutes = hours !== null ? hours * 60 : null;
            fuelGal = hours !== null && Number.isFinite(cruiseGph) && cruiseGph >= 0 ? hours * cruiseGph : null;
            gsKt = wind ? wind.gsKt : null;
            if (!wind || hours === null || fuelGal === null) {
                allCruiseValid = false;
            }
            else {
                totalHours += hours;
                totalFuelGal += fuelGal;
            }
        }
        totalNm += nm;
        const maxGroundFt = options.maxGroundByLeg?.[i] ??
            Math.max(from.elevFt ?? 0, to.elevFt ?? 0);
        const altitudeCheck = cruisingAltitudeNote({
            rules: plan.rules,
            altitudeFt,
            courseDeg: magneticCourseDeg ?? azimuth,
            courseRef,
            maxGroundFt,
            airwayMeaFt,
        });
        legs.push({
            index: i,
            from,
            to,
            distanceNm: nm,
            trueCourseDeg: azimuth,
            magneticCourseDeg,
            courseRef,
            variationDeg: hasVar ? variationDeg : null,
            altitudeFt,
            airwayName,
            airwayMeaFt,
            wind,
            headingDeg: wind ? wind.headingDeg : null,
            headingRef: courseRef,
            gsKt,
            hours,
            minutes,
            fuelGal,
            ...(navLeg ? { phaseBreakdown: navLeg.phaseBreakdown } : {}),
            altitudeCheck,
        });
    }
    const valid = usePhaseTotals ? !navlog.noSolution && plan.points.length >= 2 : allCruiseValid;
    const outHours = usePhaseTotals
        ? navlog.totalEteMin !== null
            ? navlog.totalEteMin / 60
            : null
        : valid
            ? totalHours
            : null;
    const outMinutes = outHours !== null ? outHours * 60 : null;
    const outFuel = usePhaseTotals ? navlog.tripFuelGal : valid ? totalFuelGal : null;
    return {
        legs,
        totalNm,
        totalHours: outHours,
        totalMinutes: outMinutes,
        totalFuelGal: outFuel,
        valid,
        noSolution: !valid || navlog.noSolution,
        headingRef: anyMagnetic && allMagnetic ? "magnetic" : "true",
        performance: navlog.performance,
        navlog,
        toc: navlog.toc,
        tod: navlog.tod,
        cruiseReached: navlog.cruiseReached,
        peakAltFt: navlog.peakAltFt,
        climbFuelGal: navlog.climbFuelGal,
        cruiseFuelGal: navlog.cruiseFuelGal,
        descentFuelGal: navlog.descentFuelGal,
        tripFuelGal: navlog.tripFuelGal,
        reserveFuelGal: navlog.reserveFuelGal,
        totalFuelWithReserveGal: navlog.totalFuelGal,
    };
}
function resolveClimbDescentGradients(plan, vert) {
    const firstClimb = vert.toc?.gradientFtPerNm ?? vert.legs[0]?.climbGradientFtPerNm;
    const lastDesc = vert.tod?.gradientFtPerNm ?? vert.legs[vert.legs.length - 1]?.descentGradientFtPerNm;
    const tas = plan.tasKt > 0 && Number.isFinite(plan.tasKt) ? plan.tasKt : 100;
    const climbFtPerNm = firstClimb !== null && firstClimb !== undefined && Number.isFinite(firstClimb)
        ? firstClimb
        : plan.climbFpm !== undefined && plan.climbFpm > 0 && Number.isFinite(plan.climbFpm)
            ? (plan.climbFpm * 60) / tas
            : DEFAULT_CLIMB_FT_PER_NM;
    const descentFtPerNm = lastDesc !== null && lastDesc !== undefined && Number.isFinite(lastDesc)
        ? lastDesc
        : plan.descentFpm !== undefined && plan.descentFpm > 0 && Number.isFinite(plan.descentFpm)
            ? (plan.descentFpm * 60) / tas
            : DEFAULT_DESCENT_FT_PER_NM;
    return { climbFtPerNm, descentFtPerNm };
}
/**
 * Sample vertical elevation profile and terrain clearance along WGS84 geodesic legs.
 * Uses D-4 groundspeed-adjusted climb/descent gradients and TOC/TOD intersection math when wind
 * triangles are solvable; flags segments where the planned profile is below 1,000 ft above terrain
 * (excluding normal terminal takeoff/landing climb/descent within the airport 1,000 ft AGL envelope
 * unless terrain rises above the flight path). Always sets `notObstacleCheck: true`.
 */
export function sampleRouteProfile(plan, data, grid, options = {}) {
    const requestedStepNm = options.stepNm && options.stepNm > 0 ? options.stepNm : DEFAULT_SAMPLE_STEP_NM;
    const includeClimbDescent = options.includeClimbDescent ?? true;
    const maxSampler = options.maxGrid ?? grid;
    const startPt = plan.points[0];
    const endPt = plan.points[plan.points.length - 1];
    const startIsAirport = includeClimbDescent && startPt?.kind === "airport";
    const endIsAirport = includeClimbDescent && endPt?.kind === "airport";
    const depElevFt = startIsAirport
        ? (startPt.elevFt ?? sampleElevation(data, grid, startPt.lat, startPt.lon))
        : null;
    const arrElevFt = endIsAirport
        ? (endPt.elevFt ?? sampleElevation(data, grid, endPt.lat, endPt.lon))
        : null;
    const vert = solveVerticalPhases(plan, depElevFt, arrElevFt, {
        data,
        performance: options.performance,
    });
    const { climbFtPerNm, descentFtPerNm } = resolveClimbDescentGradients(plan, vert);
    const legMeta = vert.legs.map((l) => ({
        distNm: l.distNm,
        azimuth: l.azimuth,
        startDistNm: l.startNm,
        cruiseFt: l.cruiseFt,
        meaFt: options.airwayMeaByLeg?.[l.index] ?? null,
    }));
    const totalNm = vert.totalNm;
    const widenedStepNm = totalNm > 0 ? totalNm / MAX_ROUTE_SAMPLES : requestedStepNm;
    const stepWidened = widenedStepNm > requestedStepNm + 1e-12;
    const stepNm = stepWidened ? widenedStepNm : requestedStepNm;
    // Terminal climb/descent exemption distance (only while climbing out of / descending into an airport).
    const depTerminalNm = startIsAirport && climbFtPerNm > 0 ? TERRAIN_CLEARANCE_FT / climbFtPerNm : 0;
    const arrTerminalNm = endIsAirport && descentFtPerNm > 0 ? TERRAIN_CLEARANCE_FT / descentFtPerNm : 0;
    const samples = [];
    const tuples = [];
    const maxGroundByLeg = legMeta.map(() => -Infinity);
    const terrainWarnings = [];
    let activeWarning = null;
    let overallMaxGround = -Infinity;
    let minClearanceFt = Infinity;
    let peakAltFt = -Infinity;
    for (let i = 0; i < legMeta.length; i++) {
        const meta = legMeta[i];
        const from = plan.points[i];
        const to = plan.points[i + 1];
        const steps = Math.max(1, Math.ceil(meta.distNm / stepNm));
        for (let s = 0; s <= steps; s++) {
            const isSharedJunction = i > 0 && s === 0;
            const frac = s / steps;
            const alongLegNm = meta.distNm * frac;
            const distNm = meta.startDistNm + alongLegNm;
            const distToEndNm = Math.max(0, totalNm - distNm);
            let lat;
            let lon;
            if (s === 0) {
                lat = from.lat;
                lon = from.lon;
            }
            else if (s === steps) {
                lat = to.lat;
                lon = to.lon;
            }
            else {
                const [dLat, dLon] = geodesicDirect(from.lat, from.lon, meta.azimuth, alongLegNm);
                lat = dLat;
                lon = unwrapLonNear(dLon, from.lon);
            }
            const prevSample = isSharedJunction && samples.length > 0 ? samples[samples.length - 1] : null;
            const gFt = prevSample ? prevSample.groundFt : sampleElevation(data, grid, lat, lon);
            const mgFt = prevSample
                ? prevSample.maxGroundFt
                : Math.max(gFt, sampleElevation(data, maxSampler, lat, lon));
            if (mgFt > maxGroundByLeg[i])
                maxGroundByLeg[i] = mgFt;
            if (mgFt > overallMaxGround)
                overallMaxGround = mgFt;
            // Planned altitude from unified D-4 vertical envelope (or safe cruise level when noSolution).
            const { altFt: plannedFt, phase } = vert.altAt(distNm, i);
            if (plannedFt > peakAltFt)
                peakAltFt = plannedFt;
            const clearanceFt = plannedFt - mgFt;
            if (clearanceFt < minClearanceFt)
                minClearanceFt = clearanceFt;
            const inDepRamp = startIsAirport && phase === "climb" && distNm <= depTerminalNm && plannedFt >= gFt;
            const inArrRamp = endIsAirport && phase === "descent" && distToEndNm <= arrTerminalNm && plannedFt >= gFt;
            const terrainWarning = plannedFt < mgFt || (!inDepRamp && !inArrRamp && plannedFt < mgFt + TERRAIN_CLEARANCE_FT);
            // Update per-leg contiguous terrain-warning segments (including shared leg junction vertices).
            if (terrainWarning) {
                if (!activeWarning || activeWarning.legIndex !== i) {
                    if (activeWarning)
                        terrainWarnings.push(activeWarning);
                    activeWarning = {
                        legIndex: i,
                        startNm: distNm,
                        endNm: distNm,
                        minClearanceFt: clearanceFt,
                        maxTerrainFt: mgFt,
                        plannedFt,
                        notObstacleCheck: true,
                        note: "",
                    };
                }
                else {
                    activeWarning.endNm = distNm;
                    if (clearanceFt < activeWarning.minClearanceFt) {
                        activeWarning.minClearanceFt = clearanceFt;
                        activeWarning.plannedFt = plannedFt;
                    }
                    if (mgFt > activeWarning.maxTerrainFt)
                        activeWarning.maxTerrainFt = mgFt;
                }
            }
            else if (activeWarning) {
                terrainWarnings.push(activeWarning);
                activeWarning = null;
            }
            // Avoid duplicating interior leg junction points at identical distance in plotted series.
            if (isSharedJunction)
                continue;
            samples.push({
                distNm,
                legIndex: i,
                lat,
                lon,
                groundFt: gFt,
                maxGroundFt: mgFt,
                plannedFt,
                cruiseFt: meta.cruiseFt,
                phase,
                meaFt: meta.meaFt,
                clearanceFt,
                terrainWarning,
            });
            tuples.push([distNm, gFt, mgFt, plannedFt, meta.meaFt]);
        }
    }
    if (activeWarning)
        terrainWarnings.push(activeWarning);
    for (const w of terrainWarnings) {
        const clr = Math.round(w.minClearanceFt);
        const terr = Math.round(w.maxTerrainFt).toLocaleString("en-US");
        w.note =
            clr <= 0
                ? `Planned altitude intersects terrain (up to ${terr} ft MSL). ${TERRAIN_DISCLAIMER}`
                : `Less than ${TERRAIN_CLEARANCE_FT.toLocaleString("en-US")} ft above terrain (min ${clr.toLocaleString("en-US")} ft AGL over ${terr} ft MSL). ${TERRAIN_DISCLAIMER}`;
    }
    return {
        samples,
        tuples,
        maxGroundFt: Number.isFinite(overallMaxGround) ? overallMaxGround : data.ground,
        maxGroundByLeg: maxGroundByLeg.map((v) => (Number.isFinite(v) ? v : data.ground)),
        minClearanceFt: Number.isFinite(minClearanceFt) ? minClearanceFt : 0,
        terrainWarnings,
        hasTerrainWarning: terrainWarnings.length > 0,
        notObstacleCheck: true,
        disclaimer: TERRAIN_DISCLAIMER,
        climbFtPerNm,
        descentFtPerNm,
        toc: vert.toc,
        tod: vert.tod,
        cruiseReached: vert.cruiseReached,
        peakAltFt: vert.peakAltFt ?? (Number.isFinite(peakAltFt) ? peakAltFt : plan.cruiseFt),
        noSolution: vert.noSolution,
        ...(options.illustrativeClimb !== undefined ? { illustrativeClimb: options.illustrativeClimb } : {}),
        sampleStepNm: stepNm,
        stepWidened,
    };
}
/** Alias for `sampleRouteProfile` for Route Planner 1.5.0 callers. */
export const profileRoute = sampleRouteProfile;
function mergeRequirements(a, b) {
    return {
        clearance: a.clearance || b.clearance,
        radio: a.radio || b.radio,
        transponder: a.transponder || b.transponder,
    };
}
/**
 * Sample airspace and Special Use Airspace crossings along the planned 3D route profile.
 * Samples both `classAt()` / `needs()` (for Class A, B, C, D, surface E) AND direct polygon/altitude
 * tests against all SUA and special areas (R, P, W, MOA, A, TFR, SFRA, NSA, TRSA, SATR).
 * Returns deduplicated crossings in route order alongside the full terrain/elevation profile.
 */
export function sampleRouteCrossings(plan, data, grid, options = {}) {
    const profile = sampleRouteProfile(plan, data, grid, options);
    const areaById = new Map();
    for (const a of data.areas)
        areaById.set(a.id, a);
    const crossings = [];
    const activeById = new Map();
    const record = (id, kind, name, isSpecialUse, floorText, ceilingText, distNm, legIndex, sampleIdx, req, floorFt, ceilingFt) => {
        const existing = activeById.get(id);
        if (existing && sampleIdx - existing.lastIdx <= 1) {
            existing.entry.exitNm = Math.max(existing.entry.exitNm, distNm);
            if (!existing.entry.legs.includes(legIndex))
                existing.entry.legs.push(legIndex);
            existing.entry.requirements = mergeRequirements(existing.entry.requirements, req);
            if (floorFt !== undefined) {
                existing.entry.floorFt =
                    existing.entry.floorFt !== undefined ? Math.min(existing.entry.floorFt, floorFt) : floorFt;
            }
            if (ceilingFt !== undefined) {
                existing.entry.ceilingFt =
                    existing.entry.ceilingFt !== undefined ? Math.max(existing.entry.ceilingFt, ceilingFt) : ceilingFt;
            }
            existing.lastIdx = sampleIdx;
        }
        else {
            const entry = {
                id,
                kind,
                name,
                isSpecialUse,
                floorText,
                ceilingText,
                ...(floorFt !== undefined ? { floorFt } : {}),
                ...(ceilingFt !== undefined ? { ceilingFt } : {}),
                entryNm: distNm,
                exitNm: distNm,
                legs: [legIndex],
                requirements: { ...req },
            };
            activeById.set(id, { entry, lastIdx: sampleIdx });
            crossings.push(entry);
        }
    };
    for (let sampleIdx = 0; sampleIdx < profile.samples.length; sampleIdx++) {
        const smp = profile.samples[sampleIdx];
        const qLon = lonInBounds(smp.lon, data.bounds);
        const cls = classAt(data, grid, smp.lat, qLon, smp.plannedFt);
        const req = needs(cls, smp.plannedFt);
        if (cls.kind === "A") {
            record("class-a", "CLASS_A", "Class A", false, "18,000", "FL600", smp.distNm, smp.legIndex, sampleIdx, req, 18000, 60000);
        }
        else if (cls.area) {
            const area = areaById.get(cls.area);
            if (area) {
                const gRef = groundOf(area, data);
                const lo = floorFtAt(area, smp.groundFt, gRef);
                const hi = ceilingFtAt(area, smp.groundFt);
                record(area.id, area.kind, area.name, false, areaFloorText(area, gRef), areaCeilingText(area, gRef), smp.distNm, smp.legIndex, sampleIdx, req, lo, hi);
            }
        }
        for (const area of areasAt(data, smp.lat, qLon)) {
            if (!SPECIAL_KIND_SET.has(area.kind))
                continue;
            const gRef = groundOf(area, data);
            const lo = floorFtAt(area, smp.groundFt, gRef);
            const hi = ceilingFtAt(area, smp.groundFt);
            if (lo <= smp.plannedFt && smp.plannedFt < hi) {
                record(area.id, area.kind, area.name, true, areaFloorText(area, gRef), areaCeilingText(area, gRef), smp.distNm, smp.legIndex, sampleIdx, req, lo, hi);
            }
        }
    }
    return {
        crossings,
        profile,
        sampleStepNm: profile.sampleStepNm,
        stepWidened: profile.stepWidened,
    };
}
// --- Untrusted URL parameter serialization (`?route=...`) ---
const MAX_ENCODED_LEN = 8192;
const KIND_TO_CODE = {
    airport: "a",
    waypoint: "w",
    custom: "c",
};
const CODE_TO_KIND = {
    a: "airport",
    w: "waypoint",
    c: "custom",
};
const utf8Encoder = new TextEncoder();
/** Truncate text at whole Unicode code points so both UTF-16 length and JSON-escaped UTF-8 bytes stay within budget. */
function truncateUtf8Json(text, maxChars, maxJsonUtf8Bytes) {
    const stripped = text.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    let out = "";
    let bytes = 0;
    for (const ch of stripped) {
        if (out.length + ch.length > maxChars)
            break;
        const chBytes = utf8Encoder.encode(JSON.stringify(ch)).length - 2;
        if (bytes + chBytes > maxJsonUtf8Bytes)
            break;
        out += ch;
        bytes += chBytes;
    }
    return out.trim();
}
function toBase64Url(text) {
    const bytes = utf8Encoder.encode(text);
    let bin = "";
    for (let i = 0; i < bytes.length; i++)
        bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64Url(encoded) {
    if (!encoded || encoded.length > MAX_ENCODED_LEN || !/^[A-Za-z0-9_-]+$/.test(encoded))
        return null;
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((encoded.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++)
        bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
const round5 = (n) => Math.round(n * 1e5) / 1e5;
const round1 = (n) => Math.round(n * 10) / 10;
function finiteInRange(v, min, max) {
    return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}
function cleanText(v, maxLen) {
    if (typeof v !== "string")
        return null;
    const cleaned = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLen);
    return cleaned.length > 0 ? cleaned : null;
}
const FACILITY_TO_CODE = {
    airport: "a",
    heliport: "h",
    seaplane: "s",
    gliderport: "g",
    ultralight: "u",
    balloonport: "b",
    other: "o",
};
const CODE_TO_FACILITY = {
    a: "airport",
    h: "heliport",
    s: "seaplane",
    g: "gliderport",
    u: "ultralight",
    b: "balloonport",
    o: "other",
};
const USE_TO_CODE = {
    public: "pu",
    private: "pr",
    military: "mi",
};
const CODE_TO_USE = {
    pu: "public",
    pr: "private",
    mi: "military",
};
function encodeFacilityFilterMask(filter) {
    if (!filter)
        return 0;
    let mask = 0;
    if (filter.includePrivate)
        mask |= 1;
    if (filter.includeHeliports)
        mask |= 2;
    if (filter.includeOther)
        mask |= 4;
    if (filter.includeMilitary)
        mask |= 8;
    return mask;
}
function decodeFacilityFilterMask(mask) {
    return {
        includePrivate: (mask & 1) !== 0,
        includeHeliports: (mask & 2) !== 0,
        includeOther: (mask & 4) !== 0,
        includeMilitary: (mask & 8) !== 0,
    };
}
/**
 * Deterministically encode a RoutePlan into a compact URL-safe `?route=...` parameter string.
 * Emits `v: 1` when only v1 fields are present (100% backward-compatible with v1 links), and
 * `v: 2` when D-4 performance, D-3 facilityFilter, or non-default facility access metadata is present.
 * Caps encoded points at `MAX_ROUTE_POINTS` (32) and guarantees output <= `MAX_ENCODED_LEN` (8192).
 */
export function encodeRouteParam(plan) {
    const hasPerf = plan.performance !== undefined && Object.keys(plan.performance).length > 0;
    const filterMask = encodeFacilityFilterMask(plan.facilityFilter);
    const hasPointFacilityMeta = plan.points.some((p) => (p.facility !== undefined && p.facility !== "airport") ||
        (p.use !== undefined && p.use !== "public") ||
        p.ppr === true);
    const useV2 = hasPerf || filterMask !== 0 || hasPointFacilityMeta;
    const pts = plan.points.slice(0, MAX_ROUTE_POINTS).map((p) => {
        const cleanId = typeof p.id === "string" ? truncateUtf8Json(p.id, 16, 16) : "";
        const fallbackName = cleanId ||
            (Number.isFinite(p.lat) && Number.isFinite(p.lon)
                ? `${round5(p.lat).toFixed(3)},${round5(p.lon).toFixed(3)}`
                : "WPT");
        const cleanName = (typeof p.name === "string" ? truncateUtf8Json(p.name, 64, 64) : "") || fallbackName;
        const tuple = [
            KIND_TO_CODE[p.kind],
            round5(p.lat),
            round5(p.lon),
            cleanName,
        ];
        const hasVar = p.variationDeg !== undefined && Number.isFinite(p.variationDeg);
        const hasElev = p.elevFt !== undefined && Number.isFinite(p.elevFt);
        const hasId = cleanId.length > 0;
        const hasMeta = useV2 &&
            ((p.facility !== undefined && p.facility !== "airport") ||
                (p.use !== undefined && p.use !== "public") ||
                p.ppr === true);
        if (hasId || hasElev || hasVar || hasMeta)
            tuple.push(hasId ? cleanId : null);
        if (hasElev || hasVar || hasMeta)
            tuple.push(hasElev ? Math.round(p.elevFt) : null);
        if (hasVar || hasMeta)
            tuple.push(hasVar ? round1(p.variationDeg) : null);
        if (hasMeta) {
            const fCode = FACILITY_TO_CODE[p.facility ?? "airport"] ?? "a";
            const uCode = USE_TO_CODE[p.use ?? "public"] ?? "pu";
            tuple.push(`${fCode}:${uCode}:${p.ppr ? "1" : "0"}`);
        }
        return tuple;
    });
    const payload = {
        v: useV2 ? 2 : 1,
        r: plan.rules === "ifr" ? "i" : "v",
        a: Math.round(plan.cruiseFt),
        t: round1(plan.tasKt),
        wd: Math.round(norm360(plan.windDirDeg)),
        ws: round1(plan.windKt),
        g: round1(plan.gph),
        p: pts,
    };
    if (plan.legAlts && plan.legAlts.length === Math.max(0, pts.length - 1) && plan.legAlts.some((x) => x !== null)) {
        payload.la = plan.legAlts.map((x) => (x === null ? null : Math.round(x)));
    }
    if (plan.climbFpm !== undefined && Number.isFinite(plan.climbFpm))
        payload.c = Math.round(plan.climbFpm);
    if (plan.descentFpm !== undefined && Number.isFinite(plan.descentFpm))
        payload.d = Math.round(plan.descentFpm);
    if (useV2) {
        if (hasPerf) {
            const perf = sanitizeRoutePerformance(plan.performance, {
                ...DEFAULT_ROUTE_PERFORMANCE,
                cruiseTasKt: finiteInRange(plan.tasKt, 40, 600) ? plan.tasKt : DEFAULT_ROUTE_PERFORMANCE.cruiseTasKt,
                cruiseGph: finiteInRange(plan.gph, 0, 500) ? plan.gph : DEFAULT_ROUTE_PERFORMANCE.cruiseGph,
            });
            payload.pf = [
                Math.round(perf.climbRateFpm),
                round1(perf.climbTasKt),
                round1(perf.climbGph),
                round1(perf.cruiseTasKt),
                round1(perf.cruiseGph),
                Math.round(perf.descentRateFpm),
                round1(perf.descentTasKt),
                round1(perf.descentGph),
                Math.round(perf.reserveMin),
            ];
        }
        if (filterMask !== 0) {
            payload.ff = filterMask;
        }
    }
    return toBase64Url(JSON.stringify(payload));
}
/**
 * Decode an untrusted `?route=...` parameter string (v1 or v2) back into a validated RoutePlan.
 * Rejects oversized strings (> 8192 chars), oversized point counts (> 32), non-finite numbers,
 * out-of-range coordinates or flight parameters, prototype keys, invalid types, and
 * malformed/truncated encodings cleanly with `null` (never throws).
 */
export function decodeRouteParam(param) {
    if (typeof param !== "string")
        return null;
    try {
        const jsonText = fromBase64Url(param.trim());
        if (!jsonText)
            return null;
        const raw = JSON.parse(jsonText);
        if (!raw || typeof raw !== "object" || Array.isArray(raw))
            return null;
        const obj = raw;
        if (obj.v !== 1 && obj.v !== 2)
            return null;
        const version = obj.v;
        if (obj.r !== "v" && obj.r !== "i")
            return null;
        const rules = obj.r === "i" ? "ifr" : "vfr";
        if (!finiteInRange(obj.a, -1000, 60000))
            return null;
        if (!finiteInRange(obj.t, 10, 1000))
            return null;
        if (!finiteInRange(obj.wd, 0, 360))
            return null;
        if (!finiteInRange(obj.ws, 0, 300))
            return null;
        if (!finiteInRange(obj.g, 0, 500))
            return null;
        if (!Array.isArray(obj.p) || obj.p.length < 1 || obj.p.length > MAX_ROUTE_POINTS)
            return null;
        const maxTupleLen = version === 2 ? 8 : 7;
        const points = [];
        for (const item of obj.p) {
            if (!Array.isArray(item) || item.length < 4 || item.length > maxTupleLen)
                return null;
            const [code, lat, lon, rawName, rawId, rawElev, rawVar, rawMeta] = item;
            if (typeof code !== "string" || !Object.hasOwn(CODE_TO_KIND, code))
                return null;
            if (!finiteInRange(lat, -90, 90))
                return null;
            // Allow Alaska western-extended longitudes down to -195 while rejecting arbitrary out-of-range numbers.
            if (!finiteInRange(lon, -195, 180))
                return null;
            const name = cleanText(rawName, 64);
            if (!name)
                return null;
            const pt = {
                name,
                lat,
                lon,
                kind: CODE_TO_KIND[code],
            };
            if (rawId !== undefined && rawId !== null) {
                const id = cleanText(rawId, 16);
                if (!id)
                    return null;
                pt.id = id;
            }
            if (rawElev !== undefined && rawElev !== null) {
                if (!finiteInRange(rawElev, -1500, 30000))
                    return null;
                pt.elevFt = rawElev;
            }
            if (rawVar !== undefined && rawVar !== null) {
                if (!finiteInRange(rawVar, -45, 45))
                    return null;
                pt.variationDeg = rawVar;
            }
            if (version === 2 && rawMeta !== undefined && rawMeta !== null) {
                if (typeof rawMeta !== "string")
                    return null;
                const parts = rawMeta.split(":");
                if (parts.length !== 3)
                    return null;
                const [fCode, uCode, pprFlag] = parts;
                if (!Object.hasOwn(CODE_TO_FACILITY, fCode) || !Object.hasOwn(CODE_TO_USE, uCode))
                    return null;
                if (pprFlag !== "0" && pprFlag !== "1")
                    return null;
                const fac = CODE_TO_FACILITY[fCode];
                const use = CODE_TO_USE[uCode];
                const ppr = pprFlag === "1";
                if (fac !== "airport")
                    pt.facility = fac;
                if (use !== "public")
                    pt.use = use;
                if (ppr)
                    pt.ppr = true;
                const warning = facilityAccessWarning({ facility: fac, use, ppr });
                if (warning)
                    pt.accessWarning = warning;
            }
            points.push(pt);
        }
        const out = {
            points,
            rules,
            cruiseFt: obj.a,
            tasKt: obj.t,
            windDirDeg: norm360(obj.wd),
            windKt: obj.ws,
            gph: obj.g,
        };
        if (obj.la !== undefined) {
            if (!Array.isArray(obj.la) || obj.la.length !== Math.max(0, points.length - 1))
                return null;
            const legAlts = [];
            for (const alt of obj.la) {
                if (alt === null) {
                    legAlts.push(null);
                }
                else if (finiteInRange(alt, -1000, 60000)) {
                    legAlts.push(alt);
                }
                else {
                    return null;
                }
            }
            out.legAlts = legAlts;
        }
        if (obj.c !== undefined) {
            if (!finiteInRange(obj.c, 50, 10000))
                return null;
            out.climbFpm = obj.c;
        }
        if (obj.d !== undefined) {
            if (!finiteInRange(obj.d, 50, 10000))
                return null;
            out.descentFpm = obj.d;
        }
        if (version === 2) {
            if (obj.pf !== undefined) {
                if (!Array.isArray(obj.pf) || obj.pf.length !== 9)
                    return null;
                const [cRate, cTas, cGph, crTas, crGph, dRate, dTas, dGph, resMin] = obj.pf;
                if (!finiteInRange(cRate, ROUTE_PERFORMANCE_LIMITS.climbRateFpm[0], ROUTE_PERFORMANCE_LIMITS.climbRateFpm[1]) ||
                    !finiteInRange(cTas, ROUTE_PERFORMANCE_LIMITS.climbTasKt[0], ROUTE_PERFORMANCE_LIMITS.climbTasKt[1]) ||
                    !finiteInRange(cGph, ROUTE_PERFORMANCE_LIMITS.climbGph[0], ROUTE_PERFORMANCE_LIMITS.climbGph[1]) ||
                    !finiteInRange(crTas, ROUTE_PERFORMANCE_LIMITS.cruiseTasKt[0], ROUTE_PERFORMANCE_LIMITS.cruiseTasKt[1]) ||
                    !finiteInRange(crGph, ROUTE_PERFORMANCE_LIMITS.cruiseGph[0], ROUTE_PERFORMANCE_LIMITS.cruiseGph[1]) ||
                    !finiteInRange(dRate, ROUTE_PERFORMANCE_LIMITS.descentRateFpm[0], ROUTE_PERFORMANCE_LIMITS.descentRateFpm[1]) ||
                    !finiteInRange(dTas, ROUTE_PERFORMANCE_LIMITS.descentTasKt[0], ROUTE_PERFORMANCE_LIMITS.descentTasKt[1]) ||
                    !finiteInRange(dGph, ROUTE_PERFORMANCE_LIMITS.descentGph[0], ROUTE_PERFORMANCE_LIMITS.descentGph[1]) ||
                    !finiteInRange(resMin, ROUTE_PERFORMANCE_LIMITS.reserveMin[0], ROUTE_PERFORMANCE_LIMITS.reserveMin[1])) {
                    return null;
                }
                out.performance = {
                    climbRateFpm: cRate,
                    climbTasKt: cTas,
                    climbGph: cGph,
                    cruiseTasKt: crTas,
                    cruiseGph: crGph,
                    descentRateFpm: dRate,
                    descentTasKt: dTas,
                    descentGph: dGph,
                    reserveMin: resMin,
                };
            }
            if (obj.ff !== undefined) {
                if (typeof obj.ff !== "number" || !Number.isInteger(obj.ff) || obj.ff < 0 || obj.ff > 15)
                    return null;
                if (obj.ff !== 0)
                    out.facilityFilter = decodeFacilityFilterMask(obj.ff);
            }
        }
        return out;
    }
    catch {
        return null;
    }
}
/**
 * Build one pure walkthrough step descriptor per leg with WGS84 geodesic 3D flightLine (ready for fly.ts),
 * leg heading/distance/time/fuel, entered airspace list, terrain warning flag, and framing bounds.
 */
export function buildRouteWalkthroughSteps(plan, data, grid, maxGrid, options = {}) {
    if (plan.points.length < 2)
        return [];
    const { crossings, profile } = sampleRouteCrossings(plan, data, grid, {
        ...options,
        ...(maxGrid !== undefined ? { maxGrid } : {}),
    });
    const planned = planRoute(plan, {
        data,
        maxGroundByLeg: profile.maxGroundByLeg,
        airwayMeaByLeg: options.airwayMeaByLeg,
        airwayNameByLeg: options.airwayNameByLeg,
        ...(options.performance !== undefined ? { performance: options.performance } : {}),
    });
    const samplesByLeg = planned.legs.map(() => []);
    for (const smp of profile.samples) {
        if (smp.legIndex >= 0 && smp.legIndex < samplesByLeg.length) {
            samplesByLeg[smp.legIndex].push(smp);
        }
    }
    const warningLegs = new Set();
    for (const w of profile.terrainWarnings)
        warningLegs.add(w.legIndex);
    const steps = [];
    for (const leg of planned.legs) {
        const legSamples = samplesByLeg[leg.index];
        const prevLegSamples = leg.index > 0 ? samplesByLeg[leg.index - 1] : null;
        const rawPts = [];
        if (leg.index > 0 && prevLegSamples && prevLegSamples.length > 0) {
            const junction = prevLegSamples[prevLegSamples.length - 1];
            rawPts.push([round5(junction.lat), round5(junction.lon), Math.round(junction.plannedFt)]);
        }
        for (const smp of legSamples) {
            const prevLon = rawPts.length > 0 ? rawPts[rawPts.length - 1][1] : leg.from.lon;
            const uLon = unwrapLonNear(smp.lon, prevLon);
            rawPts.push([round5(smp.lat), round5(uLon), Math.round(smp.plannedFt)]);
        }
        if (rawPts.length === 0) {
            const endLon = unwrapLonNear(leg.to.lon, leg.from.lon);
            rawPts.push([round5(leg.from.lat), round5(leg.from.lon), Math.round(leg.altitudeFt)]);
            rawPts.push([round5(leg.to.lat), round5(endLon), Math.round(leg.altitudeFt)]);
        }
        else if (rawPts.length === 1) {
            const endLon = unwrapLonNear(leg.to.lon, rawPts[0][1]);
            rawPts.push([round5(leg.to.lat), round5(endLon), Math.round(leg.altitudeFt)]);
        }
        // Remove consecutive duplicate vertices while preserving at least start and end.
        const flightLine = [rawPts[0]];
        for (let k = 1; k < rawPts.length; k++) {
            const prev = flightLine[flightLine.length - 1];
            const cur = rawPts[k];
            if (k === rawPts.length - 1 ||
                Math.abs(cur[0] - prev[0]) > 1e-6 ||
                Math.abs(cur[1] - prev[1]) > 1e-6 ||
                cur[2] !== prev[2]) {
                flightLine.push(cur);
            }
        }
        let minLat = Infinity;
        let maxLat = -Infinity;
        let minLon = Infinity;
        let maxLon = -Infinity;
        for (const [la, lo] of flightLine) {
            if (la < minLat)
                minLat = la;
            if (la > maxLat)
                maxLat = la;
            if (lo < minLon)
                minLon = lo;
            if (lo > maxLon)
                maxLon = lo;
        }
        const padLat = Math.max(0.05, (maxLat - minLat) * 0.15);
        const padLon = Math.max(0.05, (maxLon - minLon) * 0.15);
        const bounds = [
            round5(Math.max(-90, minLat - padLat)),
            round5(minLon - padLon),
            round5(Math.min(90, maxLat + padLat)),
            round5(maxLon + padLon),
        ];
        const airspaceEntered = crossings.filter((c) => c.legs.includes(leg.index));
        steps.push({
            index: leg.index,
            from: leg.from,
            to: leg.to,
            fromName: leg.from.name,
            toName: leg.to.name,
            headingDeg: leg.headingDeg,
            headingRef: leg.headingRef,
            distNm: leg.distanceNm,
            timeMin: leg.minutes,
            fuelGal: leg.fuelGal,
            plannedFt: leg.altitudeFt,
            airspaceEntered,
            terrainWarning: warningLegs.has(leg.index),
            flightLine,
            bounds,
            notObstacleCheck: true,
        });
    }
    return steps;
}
function niceStep(span, targetTicks, steps) {
    if (!(span > 0))
        return steps[0];
    const raw = span / Math.max(1, targetTicks);
    for (const s of steps) {
        if (s >= raw)
            return s;
    }
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const mult of [1, 2, 5, 10]) {
        if (mult * mag >= raw)
            return mult * mag;
    }
    return Math.ceil(raw);
}
function parseAltText(text, refGroundFt, fallbackFt) {
    const t = text.trim().toUpperCase();
    if (!t)
        return fallbackFt;
    if (t === "SFC" || t === "GND")
        return refGroundFt;
    if (t === "UNL")
        return fallbackFt;
    const fl = t.match(/^FL\s*(\d+)$/);
    if (fl)
        return Number(fl[1]) * 100;
    const agl = t.match(/^([\d,]+)\s*AGL$/);
    if (agl)
        return refGroundFt + Number(agl[1].replace(/,/g, ""));
    const num = t.match(/^(-?[\d,]+)(?:\s*(?:FT|MSL))?$/);
    if (num)
        return Number(num[1].replace(/,/g, ""));
    return fallbackFt;
}
function polylineString(pts) {
    return pts.map(([x, y]) => `${x},${y}`).join(" ");
}
/**
 * Pure SVG-coordinate projector for the vertical route profile tab.
 * Converts terrain/planned samples, MEAs, low-clearance warnings, TOC/TOD markers, separate
 * illustrative SID climb curves (D-6 B), and airspace crossings into deterministic pixel
 * coordinates and tick marks within the given viewport.
 */
export function buildRouteProfileGeometry(profile, crossings, viewport, options = {}) {
    const width = Math.max(1, Number.isFinite(viewport.width) ? viewport.width : 1);
    const height = Math.max(1, Number.isFinite(viewport.height) ? viewport.height : 1);
    const padLeft = Math.max(0, Number.isFinite(viewport.padLeft) ? viewport.padLeft : 0);
    const padRight = Math.max(0, Number.isFinite(viewport.padRight) ? viewport.padRight : 0);
    const padTop = Math.max(0, Number.isFinite(viewport.padTop) ? viewport.padTop : 0);
    const padBottom = Math.max(0, Number.isFinite(viewport.padBottom) ? viewport.padBottom : 0);
    const plotX = padLeft;
    const plotY = padTop;
    const plotW = Math.max(1, width - padLeft - padRight);
    const plotH = Math.max(1, height - padTop - padBottom);
    const plotRight = plotX + plotW;
    const plotBottom = plotY + plotH;
    const samples = profile.samples;
    const totalNm = samples.length > 0 ? samples[samples.length - 1].distNm : 0;
    const rawIllustrative = options.illustrativeClimb ?? profile.illustrativeClimb ?? null;
    let rawMinAlt = 0;
    let rawMaxAlt = 2000;
    for (const s of samples) {
        if (s.groundFt < rawMinAlt)
            rawMinAlt = s.groundFt;
        if (s.plannedFt < rawMinAlt)
            rawMinAlt = s.plannedFt;
        if (s.groundFt > rawMaxAlt)
            rawMaxAlt = s.groundFt;
        if (s.maxGroundFt > rawMaxAlt)
            rawMaxAlt = s.maxGroundFt;
        if (s.plannedFt > rawMaxAlt)
            rawMaxAlt = s.plannedFt;
        if (s.meaFt !== null && s.meaFt > rawMaxAlt)
            rawMaxAlt = s.meaFt;
    }
    if (rawIllustrative) {
        for (const pt of rawIllustrative.points) {
            if (pt.altFt > rawMaxAlt)
                rawMaxAlt = pt.altFt;
            if (pt.altFt < rawMinAlt)
                rawMinAlt = pt.altFt;
        }
    }
    const minAltFt = rawMinAlt < 0 ? Math.floor(rawMinAlt / 1000) * 1000 : 0;
    const paddedMax = rawMaxAlt + Math.max(1000, (rawMaxAlt - minAltFt) * 0.1);
    const yStep = niceStep(paddedMax - minAltFt, 5, [500, 1000, 2000, 2500, 5000, 10000]);
    const maxAltFt = Math.max(minAltFt + yStep * 2, Math.ceil(paddedMax / yStep) * yStep);
    const xOf = (nmVal) => {
        if (!(totalNm > 0))
            return round1(plotX);
        const clamped = Math.max(0, Math.min(totalNm, nmVal));
        return round1(plotX + (clamped / totalNm) * plotW);
    };
    const yOf = (altFt) => {
        const clamped = Math.max(minAltFt, Math.min(maxAltFt, altFt));
        const frac = (clamped - minAltFt) / (maxAltFt - minAltFt || 1);
        return round1(plotBottom - frac * plotH);
    };
    const terrainPoints = [];
    const maxTerrainPoints = [];
    const plannedPoints = [];
    for (const s of samples) {
        const x = xOf(s.distNm);
        terrainPoints.push([x, yOf(s.groundFt)]);
        maxTerrainPoints.push([x, yOf(s.maxGroundFt)]);
        plannedPoints.push([x, yOf(s.plannedFt)]);
    }
    // Merge contiguous samples sharing identical non-null MEA into horizontal segments.
    const meaSegments = [];
    let activeMea = null;
    for (const s of samples) {
        if (s.meaFt !== null && Number.isFinite(s.meaFt)) {
            if (activeMea && activeMea.meaFt === s.meaFt) {
                activeMea.endNm = s.distNm;
            }
            else {
                if (activeMea) {
                    meaSegments.push({
                        x1: xOf(activeMea.startNm),
                        x2: xOf(activeMea.endNm),
                        y: yOf(activeMea.meaFt),
                        meaFt: activeMea.meaFt,
                        startNm: activeMea.startNm,
                        endNm: activeMea.endNm,
                    });
                }
                activeMea = { meaFt: s.meaFt, startNm: s.distNm, endNm: s.distNm };
            }
        }
        else if (activeMea) {
            meaSegments.push({
                x1: xOf(activeMea.startNm),
                x2: xOf(activeMea.endNm),
                y: yOf(activeMea.meaFt),
                meaFt: activeMea.meaFt,
                startNm: activeMea.startNm,
                endNm: activeMea.endNm,
            });
            activeMea = null;
        }
    }
    if (activeMea) {
        meaSegments.push({
            x1: xOf(activeMea.startNm),
            x2: xOf(activeMea.endNm),
            y: yOf(activeMea.meaFt),
            meaFt: activeMea.meaFt,
            startNm: activeMea.startNm,
            endNm: activeMea.endNm,
        });
    }
    // Project low terrain clearance warning bands.
    const lowClearanceBands = profile.terrainWarnings.map((w) => {
        const x1 = xOf(w.startNm);
        const x2 = xOf(w.endNm);
        const bandW = round1(Math.min(plotRight - x1, Math.max(2, x2 - x1)));
        return {
            x: x1,
            y: round1(plotY),
            width: Math.max(0, bandW),
            height: round1(plotH),
            legIndex: w.legIndex,
            startNm: w.startNm,
            endNm: w.endNm,
            minClearanceFt: w.minClearanceFt,
            maxTerrainFt: w.maxTerrainFt,
            note: w.note,
        };
    });
    // Helper to estimate local ground at crossing midpoint when floorFt/ceilingFt were omitted.
    const groundNearNm = (distNm) => {
        if (!samples.length)
            return 0;
        let best = samples[0];
        let bestDiff = Math.abs(best.distNm - distNm);
        for (let i = 1; i < samples.length; i++) {
            const d = Math.abs(samples[i].distNm - distNm);
            if (d < bestDiff) {
                best = samples[i];
                bestDiff = d;
            }
        }
        return best.groundFt;
    };
    // Project airspace crossing slabs into plot coordinates.
    const airspaceSlabs = crossings.map((c) => {
        const x1 = xOf(c.entryNm);
        const x2 = xOf(c.exitNm);
        const slabW = round1(Math.min(plotRight - x1, Math.max(2, x2 - x1)));
        const midGround = groundNearNm((c.entryNm + c.exitNm) * 0.5);
        const floorFt = c.floorFt !== undefined && Number.isFinite(c.floorFt)
            ? c.floorFt
            : parseAltText(c.floorText, midGround, minAltFt);
        const ceilingFt = c.ceilingFt !== undefined && Number.isFinite(c.ceilingFt)
            ? c.ceilingFt
            : parseAltText(c.ceilingText, midGround, maxAltFt);
        const yTop = yOf(Math.min(maxAltFt, Math.max(floorFt, ceilingFt)));
        const yBot = yOf(Math.max(minAltFt, Math.min(floorFt, ceilingFt)));
        const y = Math.min(yTop, yBot);
        const slabH = round1(Math.max(1, Math.abs(yBot - yTop)));
        return {
            id: c.id,
            kind: c.kind,
            name: c.name,
            isSpecialUse: c.isSpecialUse,
            x: x1,
            y,
            width: Math.max(0, slabW),
            height: slabH,
            entryNm: c.entryNm,
            exitNm: c.exitNm,
            floorFt,
            ceilingFt,
            floorText: c.floorText,
            ceilingText: c.ceilingText,
        };
    });
    // Deterministic X (distance NM) ticks with pixel-based final-tick collision suppression.
    const xTicksNm = [];
    if (totalNm > 0) {
        const xStep = niceStep(totalNm, 6, [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000]);
        const endPos = xOf(totalNm);
        const endVal = Math.round(totalNm * 10) / 10;
        const minEndGapPx = Math.min(56, plotW * 0.45);
        for (let v = 0; v <= totalNm + 1e-6; v += xStep) {
            const val = Math.round(v * 10) / 10;
            const pos = xOf(val);
            if (val > 0 && Math.abs(totalNm - val) > 1e-6 && endPos - pos < minEndGapPx) {
                continue;
            }
            xTicksNm.push({ value: val, pos, label: `${val} NM` });
        }
        const lastTick = xTicksNm[xTicksNm.length - 1];
        if (!lastTick || Math.abs(endVal - lastTick.value) > 1e-6) {
            xTicksNm.push({ value: endVal, pos: endPos, label: `${endVal} NM` });
        }
    }
    else {
        xTicksNm.push({ value: 0, pos: round1(plotX), label: "0 NM" });
    }
    // Deterministic Y (altitude ft MSL) ticks.
    const yTicksFt = [];
    for (let alt = minAltFt; alt <= maxAltFt + 1e-6; alt += yStep) {
        const label = alt >= 18000 ? `FL${Math.round(alt / 100)}` : `${Math.round(alt).toLocaleString("en-US")} ft`;
        yTicksFt.push({ value: alt, pos: yOf(alt), label });
    }
    const tocMarker = profile.toc
        ? {
            x: xOf(profile.toc.nm),
            y: yOf(profile.toc.altFt),
            nm: profile.toc.nm,
            altFt: profile.toc.altFt,
            label: "TOC",
            gsKt: profile.toc.gsKt,
            gradientFtPerNm: profile.toc.gradientFtPerNm,
        }
        : null;
    const todMarker = profile.tod
        ? {
            x: xOf(profile.tod.nm),
            y: yOf(profile.tod.altFt),
            nm: profile.tod.nm,
            altFt: profile.tod.altFt,
            label: "TOD",
            gsKt: profile.tod.gsKt,
            gradientFtPerNm: profile.tod.gradientFtPerNm,
        }
        : null;
    let illustrativeClimb = null;
    if (rawIllustrative && rawIllustrative.points.length > 0) {
        const icPoints = [];
        const conflictPoints = [];
        for (const pt of rawIllustrative.points) {
            const px = xOf(pt.nm);
            const py = yOf(pt.altFt);
            icPoints.push([px, py]);
            if (pt.conflict && pt.terrainFt !== null && pt.clearanceFt !== null) {
                conflictPoints.push({
                    x: px,
                    y: py,
                    nm: pt.nm,
                    altFt: pt.altFt,
                    terrainFt: pt.terrainFt,
                    clearanceFt: pt.clearanceFt,
                });
            }
        }
        illustrativeClimb = {
            label: rawIllustrative.label,
            illustrative: true,
            points: icPoints,
            polyline: polylineString(icPoints),
            conflictPoints,
            hasTerrainConflict: rawIllustrative.hasTerrainConflict,
            unknownConstraintFixes: [...rawIllustrative.unknownConstraintFixes],
        };
    }
    return {
        viewport: { width, height, padLeft, padRight, padTop, padBottom },
        plot: { x: round1(plotX), y: round1(plotY), width: round1(plotW), height: round1(plotH) },
        totalNm,
        minAltFt,
        maxAltFt,
        terrainPoints,
        maxTerrainPoints,
        plannedPoints,
        terrainPolyline: polylineString(terrainPoints),
        maxTerrainPolyline: polylineString(maxTerrainPoints),
        plannedPolyline: polylineString(plannedPoints),
        meaSegments,
        lowClearanceBands,
        airspaceSlabs,
        tocMarker,
        todMarker,
        illustrativeClimb,
        xTicksNm,
        yTicksFt,
        notObstacleCheck: true,
        disclaimer: profile.disclaimer || TERRAIN_DISCLAIMER,
    };
}
const SAME_FIX_NM = 0.25;
function matchesPoint(a, b) {
    const aKey = (a.id ?? a.name).trim().toUpperCase();
    const bKey = (b.id ?? b.name).trim().toUpperCase();
    if (aKey && bKey && aKey === bKey && geodesicNm(a.lat, a.lon, b.lat, b.lon) < 2)
        return true;
    return geodesicNm(a.lat, a.lon, b.lat, b.lon) < SAME_FIX_NM;
}
function isFixUnconstrained(fix) {
    return fix.alt === null || fix.alt === undefined;
}
function fixToJoinedPoint(fix, proc, source) {
    const unconstrained = isFixUnconstrained(fix);
    return {
        id: fix.name,
        name: fix.name,
        lat: fix.lat,
        lon: fix.lon,
        kind: "waypoint",
        source,
        procedureName: proc.name,
        procedureType: proc.type,
        publishedAlt: unconstrained ? null : fix.alt,
        publishedAltFt: !unconstrained && Number.isFinite(fix.ft) ? fix.ft : null,
        publishedSpeed: fix.speed ?? null,
        role: fix.role,
        fixKind: fix.kind ?? null,
        seg: fix.seg,
    };
}
function clonePath(p) {
    return {
        ...p,
        pts: p.pts.map((pt) => [pt[0], pt[1], pt[2]]),
        ...(p.spans ? { spans: p.spans.map((s) => ({ ...s })) } : {}),
    };
}
function extractProcedureFixes(proc, source) {
    const out = [];
    const seen = new Set();
    for (const f of proc.fixes) {
        // Keep missed-approach fixes in attached procedure metadata rather than active route legs/fuel totals.
        if (source === "iap" && f.seg === "missed")
            continue;
        const key = `${f.name.toUpperCase()}|${round5(f.lat)}|${round5(f.lon)}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push({ ...f });
        // Stop IAP route chaining at MAP (OFN NG contract: never auto-chain missed-approach legs).
        if (source === "iap" && f.role === "MAP")
            break;
    }
    return out;
}
const MAX_BRANCH_CANDIDATES = 64;
function fixIdentityKey(f) {
    return `${f.name.trim().toUpperCase()}|${round5(f.lat)}|${round5(f.lon)}`;
}
function matchFixAtPoint(pt, seg, fixes) {
    let best = null;
    let bestDist = SAME_FIX_NM;
    for (const f of fixes) {
        const d = geodesicNm(pt[0], pt[1], f.lat, f.lon);
        if (d >= SAME_FIX_NM)
            continue;
        if (!best ||
            d < bestDist - 1e-4 ||
            (Math.abs(d - bestDist) <= 1e-4 && f.seg === seg && best.seg !== seg)) {
            best = f;
            bestDist = d;
        }
    }
    return best;
}
function extractFixesAlongPath(path, fixes, stopAtMap) {
    const out = [];
    const seen = new Set();
    let endsAtMap = false;
    for (const pt of path.pts) {
        const matched = matchFixAtPoint(pt, path.seg, fixes);
        if (!matched)
            continue;
        const key = fixIdentityKey(matched);
        if (!seen.has(key)) {
            seen.add(key);
            out.push({ ...matched });
        }
        if (stopAtMap && matched.role === "MAP") {
            endsAtMap = true;
            break;
        }
    }
    return { fixes: out, endsAtMap };
}
function buildProcedureBranches(proc, source) {
    const validFixes = proc.fixes.filter((f) => !(source === "iap" && f.seg === "missed"));
    const stopAtMap = source === "iap";
    // Build deduplicated walkable path nodes (excluding missed-approach and synthetic vectors paths).
    const nodes = [];
    const nodeKeys = new Set();
    for (let i = 0; i < proc.paths.length; i++) {
        const p = proc.paths[i];
        if (p.seg === "missed" || p.seg === "vectors" || p.pts.length < 2)
            continue;
        const { fixes, endsAtMap } = extractFixesAlongPath(p, validFixes, stopAtMap);
        const start = p.pts[0];
        const end = p.pts[p.pts.length - 1];
        const key = [
            p.seg,
            round5(start[0]),
            round5(start[1]),
            round5(end[0]),
            round5(end[1]),
            fixes.map(fixIdentityKey).join(","),
        ].join("|");
        if (nodeKeys.has(key))
            continue;
        nodeKeys.add(key);
        nodes.push({ seg: p.seg, start, end, fixes, endsAtMap, order: i });
    }
    const branchMap = new Map();
    if (nodes.length > 0) {
        const nextNodes = nodes.map(() => []);
        const hasIncoming = nodes.map(() => false);
        for (let i = 0; i < nodes.length; i++) {
            const a = nodes[i];
            if (stopAtMap && a.endsAtMap)
                continue;
            for (let j = 0; j < nodes.length; j++) {
                if (i === j)
                    continue;
                const b = nodes[j];
                if (source === "iap" && a.seg === "final" && b.seg === "transition")
                    continue;
                if (geodesicNm(a.end[0], a.end[1], b.start[0], b.start[1]) < SAME_FIX_NM) {
                    nextNodes[i].push(j);
                    hasIncoming[j] = true;
                }
            }
        }
        const startIndices = nodes.map((_, i) => i).filter((i) => !hasIncoming[i]);
        const roots = startIndices.length > 0 ? startIndices : nodes.map((_, i) => i);
        const recordBranch = (fixes, hasCommon, hasFinal, order) => {
            if (fixes.length === 0)
                return;
            const key = fixes.map(fixIdentityKey).join(">");
            const existing = branchMap.get(key);
            if (existing) {
                existing.hasCommon = existing.hasCommon || hasCommon;
                existing.hasFinal = existing.hasFinal || hasFinal;
                existing.order = Math.min(existing.order, order);
            }
            else if (branchMap.size < MAX_BRANCH_CANDIDATES) {
                branchMap.set(key, { fixes, hasCommon, hasFinal, order });
            }
        };
        const maxDfsSteps = Math.max(2048, nodes.length * MAX_BRANCH_CANDIDATES);
        let dfsSteps = 0;
        const dfs = (idx, visited, accFixes, accKeys, hasCommon, hasFinal, minOrder) => {
            if (branchMap.size >= MAX_BRANCH_CANDIDATES || dfsSteps >= maxDfsSteps)
                return;
            dfsSteps++;
            const node = nodes[idx];
            const nextFixes = [...accFixes];
            const nextKeys = new Set(accKeys);
            let hitMap = false;
            for (const f of node.fixes) {
                const k = fixIdentityKey(f);
                if (!nextKeys.has(k)) {
                    nextKeys.add(k);
                    nextFixes.push({ ...f });
                }
                if (stopAtMap && f.role === "MAP") {
                    hitMap = true;
                    break;
                }
            }
            const nextCommon = hasCommon || node.seg === "common";
            const nextFinal = hasFinal || node.seg === "final";
            const nextOrder = Math.min(minOrder, node.order);
            visited.add(idx);
            const neighbors = hitMap ? [] : nextNodes[idx].filter((n) => !visited.has(n));
            if (neighbors.length === 0) {
                recordBranch(nextFixes, nextCommon, nextFinal, nextOrder);
            }
            else {
                for (const n of neighbors) {
                    dfs(n, visited, nextFixes, nextKeys, nextCommon, nextFinal, nextOrder);
                }
            }
            visited.delete(idx);
        };
        for (const root of roots) {
            dfs(root, new Set(), [], new Set(), false, false, nodes[root].order);
        }
    }
    if (branchMap.size > 0) {
        return [...branchMap.values()].sort((a, b) => a.order - b.order);
    }
    const fallback = extractProcedureFixes(proc, source);
    return fallback.length > 0
        ? [
            {
                fixes: fallback,
                hasCommon: fallback.some((f) => f.seg === "common"),
                hasFinal: fallback.some((f) => f.seg === "final"),
                order: 0,
            },
        ]
        : [];
}
function selectConnectedSidFixes(sid, depAirport, nextEnroute, transitionName, notes) {
    let candidates = buildProcedureBranches(sid, "sid");
    if (candidates.length === 0)
        return [];
    const pref = transitionName?.trim().toUpperCase() || null;
    if (pref) {
        const txMatches = candidates.filter((b) => b.fixes.some((f) => f.name.trim().toUpperCase() === pref));
        if (txMatches.length > 0) {
            candidates = txMatches;
        }
        else {
            notes.push(`${sid.type} ${sid.name} has no connected branch containing transition "${pref}"; using primary branch.`);
        }
    }
    let matchedRouteJoin = false;
    if (nextEnroute && candidates.length > 1) {
        const exact = candidates.filter((b) => b.fixes.some((f) => matchesPoint(f, nextEnroute)));
        if (exact.length > 0) {
            candidates = exact;
            matchedRouteJoin = true;
        }
    }
    if (candidates.length > 1) {
        const withCommon = candidates.filter((b) => b.hasCommon);
        if (withCommon.length > 0)
            candidates = withCommon;
    }
    if (candidates.length > 1 && nextEnroute && !matchedRouteJoin) {
        const distOf = (b) => {
            const edge = b.fixes[b.fixes.length - 1];
            return geodesicNm(edge.lat, edge.lon, nextEnroute.lat, nextEnroute.lon);
        };
        let bestDist = Infinity;
        for (const b of candidates) {
            const d = distOf(b);
            if (d < bestDist)
                bestDist = d;
        }
        candidates = candidates.filter((b) => distOf(b) <= bestDist + 0.1);
    }
    const chosen = candidates[0].fixes.map((f) => ({ ...f }));
    return depAirport ? chosen.filter((f) => !matchesPoint(f, depAirport)) : chosen;
}
function selectConnectedStarFixes(star, prevPoint, destAirport, iap, transitionName, notes) {
    let candidates = buildProcedureBranches(star, "star");
    if (candidates.length === 0)
        return [];
    const pref = transitionName?.trim().toUpperCase() || null;
    if (pref) {
        const txMatches = candidates.filter((b) => b.fixes.some((f) => f.name.trim().toUpperCase() === pref));
        if (txMatches.length > 0) {
            candidates = txMatches;
        }
        else {
            notes.push(`${star.type} ${star.name} has no connected branch containing transition "${pref}"; using primary branch.`);
        }
    }
    let matchedRouteJoin = false;
    if (prevPoint && candidates.length > 1) {
        const exact = candidates.filter((b) => b.fixes.some((f) => matchesPoint(f, prevPoint)));
        if (exact.length > 0) {
            candidates = exact;
            matchedRouteJoin = true;
        }
    }
    if (iap && candidates.length > 1) {
        const iapActiveFixes = extractProcedureFixes(iap, "iap");
        const terminusMatch = candidates.filter((b) => {
            const last = b.fixes[b.fixes.length - 1];
            return iapActiveFixes.some((f) => matchesPoint(last, f));
        });
        if (terminusMatch.length > 0) {
            candidates = terminusMatch;
        }
        else {
            const anyMatch = candidates.filter((b) => b.fixes.some((bf) => iapActiveFixes.some((f) => matchesPoint(bf, f))));
            if (anyMatch.length > 0)
                candidates = anyMatch;
        }
    }
    if (candidates.length > 1) {
        const withCommon = candidates.filter((b) => b.hasCommon);
        if (withCommon.length > 0)
            candidates = withCommon;
    }
    if (candidates.length > 1 && prevPoint && !matchedRouteJoin) {
        const distOf = (b) => {
            const edge = b.fixes[0];
            return geodesicNm(edge.lat, edge.lon, prevPoint.lat, prevPoint.lon);
        };
        let bestDist = Infinity;
        for (const b of candidates) {
            const d = distOf(b);
            if (d < bestDist)
                bestDist = d;
        }
        candidates = candidates.filter((b) => distOf(b) <= bestDist + 0.1);
    }
    const chosen = candidates[0].fixes.map((f) => ({ ...f }));
    return destAirport ? chosen.filter((f) => !matchesPoint(f, destAirport)) : chosen;
}
/**
 * Select ONE connected IAP fix chain (stopping strictly at MAP, excluding missed-approach legs):
 * 1. Explicit `transitionName` match (if supplied)
 * 2. Exact shared fix with `prevPoint` (STAR exit or last enroute point) -> slice forward through MAP
 * 3. Prefer nearest `IAF` (`role === "IAF"`) to `prevPoint` -> chain forward through IF -> FAF -> MAP
 * 4. Fallback to `IF` (`role === "IF"`) through MAP
 * 5. Fallback to first non-missed IAP fix through MAP
 */
function selectConnectedIapChain(iap, prevPoint, transitionName, notes) {
    let branches = buildProcedureBranches(iap, "iap");
    const withFinal = branches.filter((b) => b.hasFinal);
    if (withFinal.length > 0)
        branches = withFinal;
    const candidateChains = branches.map((b) => b.fixes).filter((c) => c.length > 0);
    // Fallback for synthetic procedures without matching path geometry.
    if (candidateChains.length === 0) {
        const rawFixes = extractProcedureFixes(iap, "iap").map((f) => fixToJoinedPoint(f, iap, "iap"));
        return selectIapChain(rawFixes, prevPoint);
    }
    const toJoined = (fixes) => fixes.map((f) => fixToJoinedPoint(f, iap, "iap"));
    const pref = transitionName?.trim().toUpperCase() || null;
    // 1. Explicit transition preference.
    if (pref) {
        for (const br of candidateChains) {
            const idx = br.findIndex((f) => f.name.trim().toUpperCase() === pref);
            if (idx >= 0) {
                const sliced = toJoined(br.slice(idx));
                const matchedPrev = Boolean(prevPoint && matchesPoint(sliced[0], prevPoint));
                return { chain: sliced, matchedPrev, joinFix: sliced[0].name };
            }
        }
        notes.push(`${iap.type} ${iap.name} has no connected branch containing transition "${pref}"; using primary branch.`);
    }
    // 2. Shared fix match with prevPoint (e.g. STAR exit lands directly on GIPSE, FIXAR, or HAMEK).
    if (prevPoint) {
        for (const br of candidateChains) {
            const idx = br.findIndex((f) => matchesPoint(f, prevPoint));
            if (idx >= 0) {
                const sliced = toJoined(br.slice(idx));
                return { chain: sliced, matchedPrev: true, joinFix: sliced[0].name };
            }
        }
    }
    // 3. Prefer joining to an IAF (nearest to prevPoint when multiple IAFs exist).
    const iafCandidates = [];
    for (const br of candidateChains) {
        for (let i = 0; i < br.length; i++) {
            if (br[i].role === "IAF") {
                const dist = prevPoint ? geodesicNm(prevPoint.lat, prevPoint.lon, br[i].lat, br[i].lon) : 0;
                iafCandidates.push({ br, idx: i, dist });
            }
        }
    }
    if (iafCandidates.length > 0) {
        iafCandidates.sort((a, b) => a.dist - b.dist);
        const best = iafCandidates[0];
        const sliced = toJoined(best.br.slice(best.idx));
        return { chain: sliced, matchedPrev: false, joinFix: sliced[0].name };
    }
    // 4. Fallback to IF.
    for (const br of candidateChains) {
        const ifIdx = br.findIndex((f) => f.role === "IF");
        if (ifIdx >= 0) {
            const sliced = toJoined(br.slice(ifIdx));
            return { chain: sliced, matchedPrev: false, joinFix: sliced[0].name };
        }
    }
    // 5. Fallback to first connected chain.
    const first = toJoined(candidateChains[0]);
    return { chain: first, matchedPrev: false, joinFix: first[0]?.name ?? null };
}
/**
 * Fallback IAP chain selector for procedures without populated path vertices.
 */
function selectIapChain(iapFixes, prevPoint) {
    if (iapFixes.length === 0)
        return { chain: [], matchedPrev: false, joinFix: null };
    const appendFinalAfter = (startIdx) => {
        const start = iapFixes[startIdx];
        if (start.seg !== "transition")
            return iapFixes.slice(startIdx);
        const chain = [start];
        let i = startIdx + 1;
        while (i < iapFixes.length && iapFixes[i].seg === "transition" && iapFixes[i].role !== "IAF") {
            chain.push(iapFixes[i]);
            i++;
        }
        const finalFixes = iapFixes.filter((f) => f.seg === "final");
        for (const ff of finalFixes) {
            if (!chain.some((c) => matchesPoint(c, ff)))
                chain.push(ff);
        }
        return chain;
    };
    if (prevPoint) {
        const exactIdx = iapFixes.findIndex((f) => matchesPoint(f, prevPoint));
        if (exactIdx >= 0) {
            const chain = appendFinalAfter(exactIdx);
            return { chain, matchedPrev: true, joinFix: chain[0].name };
        }
    }
    const iafIndices = [];
    for (let i = 0; i < iapFixes.length; i++) {
        if (iapFixes[i].role === "IAF")
            iafIndices.push(i);
    }
    if (iafIndices.length > 0) {
        let bestIdx = iafIndices[0];
        if (prevPoint && iafIndices.length > 1) {
            let bestDist = geodesicNm(prevPoint.lat, prevPoint.lon, iapFixes[bestIdx].lat, iapFixes[bestIdx].lon);
            for (let k = 1; k < iafIndices.length; k++) {
                const idx = iafIndices[k];
                const d = geodesicNm(prevPoint.lat, prevPoint.lon, iapFixes[idx].lat, iapFixes[idx].lon);
                if (d < bestDist) {
                    bestDist = d;
                    bestIdx = idx;
                }
            }
        }
        const chain = appendFinalAfter(bestIdx);
        return { chain, matchedPrev: false, joinFix: chain[0].name };
    }
    const ifIdx = iapFixes.findIndex((f) => f.role === "IF");
    if (ifIdx >= 0) {
        const chain = appendFinalAfter(ifIdx);
        return { chain, matchedPrev: false, joinFix: chain[0].name };
    }
    return { chain: iapFixes, matchedPrev: false, joinFix: iapFixes[0].name };
}
/**
 * Compute a separate, honestly labeled illustrative climb profile for a SID with unconstrained fixes
 * (D-6 B). Never mutates or fabricates published fix altitudes, never pushes the climb above terrain
 * to hide conflicts, and surfaces every unconstrained fix and terrain conflict (< 0 or < 500 ft AGL).
 */
export function buildIllustrativeSidClimb(sid, sidTrackPoints, plan, options = {}) {
    const unknownConstraintFixes = sid.fixes
        .filter((f) => isFixUnconstrained(f))
        .map((f) => f.name);
    if (unknownConstraintFixes.length === 0)
        return null;
    const { perf, invalidPhysics } = resolveEffectivePerformance(plan, options.performance);
    const conflictThresholdFt = options.conflictClearanceFt !== undefined && options.conflictClearanceFt >= 0
        ? options.conflictClearanceFt
        : ILLUSTRATIVE_CLIMB_CONFLICT_FT;
    const stepNm = options.stepNm && options.stepNm > 0 ? options.stepNm : DEFAULT_SAMPLE_STEP_NM;
    if (sidTrackPoints.length < 2 || invalidPhysics) {
        return {
            label: ILLUSTRATIVE_CLIMB_LABEL,
            illustrative: true,
            climbRateFpm: perf.climbRateFpm,
            climbGsKt: null,
            gradientFtPerNm: null,
            noSolution: true,
            points: [],
            hasTerrainConflict: false,
            unknownConstraintFixes,
        };
    }
    const hasTerrain = options.data !== undefined && (options.grid !== undefined || options.maxGrid !== undefined);
    const sampleTerr = (lat, lon) => {
        if (!hasTerrain || !options.data)
            return null;
        const rep = options.grid !== undefined ? sampleElevation(options.data, options.grid, lat, lon) : -Infinity;
        const hi = options.maxGrid !== undefined ? sampleElevation(options.data, options.maxGrid, lat, lon) : rep;
        const val = Math.max(rep, hi);
        return Number.isFinite(val) ? val : null;
    };
    const first = sidTrackPoints[0];
    const depElevFt = first.elevFt ?? sampleTerr(first.lat, first.lon) ?? options.data?.ground ?? 0;
    // Precompute leg geometry and per-leg climb groundspeed/gradient along the SID ground track.
    const segs = [];
    for (let i = 0; i + 1 < sidTrackPoints.length; i++) {
        const a = sidTrackPoints[i];
        const b = sidTrackPoints[i + 1];
        const { nm, azimuth } = geodesicInverse(a.lat, a.lon, b.lat, b.lon);
        if (nm <= 1e-9)
            continue;
        const w = windTriangle(azimuth, perf.climbTasKt, plan.windDirDeg, plan.windKt);
        if (!w || !(w.gsKt > 1e-9)) {
            return {
                label: ILLUSTRATIVE_CLIMB_LABEL,
                illustrative: true,
                climbRateFpm: perf.climbRateFpm,
                climbGsKt: null,
                gradientFtPerNm: null,
                noSolution: true,
                points: [],
                hasTerrainConflict: false,
                unknownConstraintFixes,
            };
        }
        segs.push({
            from: a,
            to: b,
            distNm: nm,
            azimuth,
            gsKt: w.gsKt,
            grad: (perf.climbRateFpm * 60) / w.gsKt,
        });
    }
    if (segs.length === 0) {
        return {
            label: ILLUSTRATIVE_CLIMB_LABEL,
            illustrative: true,
            climbRateFpm: perf.climbRateFpm,
            climbGsKt: null,
            gradientFtPerNm: null,
            noSolution: true,
            points: [],
            hasTerrainConflict: false,
            unknownConstraintFixes,
        };
    }
    const totalSidNm = segs.reduce((s, g) => s + g.distNm, 0);
    const effStepNm = totalSidNm > 0 ? Math.max(stepNm, totalSidNm / 1000) : stepNm;
    const initialLiftoffNm = segs[0].grad > 0 ? conflictThresholdFt / segs[0].grad : 0;
    const points = [];
    let cumNm = 0;
    let cumAlt = depElevFt;
    let hasTerrainConflict = false;
    let weightedGsSum = 0;
    let weightedGradSum = 0;
    for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        weightedGsSum += seg.gsKt * seg.distNm;
        weightedGradSum += seg.grad * seg.distNm;
        const steps = Math.max(1, Math.ceil(seg.distNm / effStepNm));
        for (let s = 0; s <= steps; s++) {
            if (i > 0 && s === 0)
                continue;
            const frac = s / steps;
            const along = seg.distNm * frac;
            const nmVal = cumNm + along;
            const rawAlt = cumAlt + seg.grad * along;
            const altFt = plan.cruiseFt > depElevFt ? Math.min(plan.cruiseFt, rawAlt) : depElevFt;
            let lat;
            let lon;
            let fixName;
            if (s === 0) {
                lat = seg.from.lat;
                lon = seg.from.lon;
                fixName = seg.from.name;
            }
            else if (s === steps) {
                lat = seg.to.lat;
                lon = seg.to.lon;
                fixName = seg.to.name;
            }
            else {
                const [dLat, dLon] = geodesicDirect(seg.from.lat, seg.from.lon, seg.azimuth, along);
                lat = dLat;
                lon = unwrapLonNear(dLon, seg.from.lon);
            }
            const terrainFt = sampleTerr(lat, lon);
            const clearanceFt = terrainFt !== null ? altFt - terrainFt : null;
            const inFlatLiftoff = terrainFt !== null &&
                clearanceFt !== null &&
                clearanceFt >= 0 &&
                nmVal <= initialLiftoffNm &&
                terrainFt <= depElevFt + 100;
            const conflict = clearanceFt !== null && (clearanceFt < 0 || (!inFlatLiftoff && clearanceFt < conflictThresholdFt));
            if (conflict)
                hasTerrainConflict = true;
            points.push({
                nm: nmVal,
                lat: round5(lat),
                lon: round5(lon),
                altFt,
                terrainFt,
                clearanceFt,
                conflict,
                ...(fixName ? { fixName } : {}),
            });
        }
        cumNm += seg.distNm;
        cumAlt += seg.grad * seg.distNm;
    }
    return {
        label: ILLUSTRATIVE_CLIMB_LABEL,
        illustrative: true,
        climbRateFpm: perf.climbRateFpm,
        climbGsKt: totalSidNm > 0 ? weightedGsSum / totalSidNm : segs[0].gsKt,
        gradientFtPerNm: totalSidNm > 0 ? weightedGradSum / totalSidNm : segs[0].grad,
        noSolution: false,
        points,
        hasTerrainConflict,
        unknownConstraintFixes,
    };
}
function isAirportForProcedure(pt, airportId) {
    if (!pt || pt.kind !== "airport")
        return false;
    const target = airportId.trim().toUpperCase();
    const ptId = (pt.id ?? pt.name).trim().toUpperCase();
    return ptId === target || (target.length === 4 && target.startsWith("K") && ptId === target.slice(1));
}
/**
 * Pure procedure-join helper attaching published SID, STAR, and/or IAP waypoints and paths onto the
 * departure and destination ends of a RoutePlan.
 * - Strictly preserves published altitudes (`publishedAlt`), speeds (`publishedSpeed`), path epistemic
 *   metadata (`resolved` / `nominal` / `conditional`), and `conditionalLegs` without fabricating altitudes.
 * - For unconstrained SIDs (D-6 B), emits a separate `illustrativeClimb` object computed honestly from
 *   departure elevation and D-4 climb rate/groundspeed without mutating `fix.alt` or `fix.ft`.
 * - For IAP joins (OFN NG contract), prefers joining STAR exit to IAP `IAF` (fallback `IF`) and stops
 *   active route chaining at `MAP` (never chaining missed-approach legs into active legs/fuel totals).
 */
export function joinRouteProcedures(plan, procs, options = {}) {
    const notes = [];
    const basePoints = plan.points.map((p) => ({
        ...p,
        source: "route",
        publishedAlt: null,
        publishedAltFt: null,
        publishedSpeed: null,
    }));
    const attached = { sid: null, star: null, iap: null };
    const conditionalLegs = [];
    let sid = procs.sid ?? null;
    let star = procs.star ?? null;
    let iap = procs.iap ?? null;
    if (sid && sid.type !== "SID") {
        notes.push(`Ignored sid "${sid.name}": expected type SID, got ${sid.type}.`);
        sid = null;
    }
    if (star && star.type !== "STAR") {
        notes.push(`Ignored star "${star.name}": expected type STAR, got ${star.type}.`);
        star = null;
    }
    if (iap && iap.type !== "IAP") {
        notes.push(`Ignored iap "${iap.name}": expected type IAP, got ${iap.type}.`);
        iap = null;
    }
    const recordAttached = (role, proc, joinFix) => {
        const conds = (proc.conditionalLegs ?? []).map((c) => ({ ...c }));
        for (const c of conds) {
            conditionalLegs.push({ ...c, procedure: proc.name, procedureType: proc.type, airport: proc.airport });
        }
        const fixes = proc.fixes.map((f) => ({ ...f }));
        const hasUnconstrainedFixes = fixes.some((f) => isFixUnconstrained(f));
        if (hasUnconstrainedFixes && fixes.every((f) => isFixUnconstrained(f))) {
            notes.push(`${proc.type} ${proc.name} publishes no fix altitude constraints; altitudes left unset.`);
        }
        return {
            role,
            airport: proc.airport,
            type: proc.type,
            name: proc.name,
            joinFix,
            paths: proc.paths.map(clonePath),
            fixes,
            conditionalLegs: conds,
            hasUnconstrainedFixes,
            course: proc.course,
            glidepath: proc.glidepath,
            fafToMap: proc.fafToMap,
        };
    };
    // Separate optional departure airport (front) and destination airport (back) from interior enroute points.
    let depAirport = null;
    let destAirport = null;
    let enroute = [...basePoints];
    if (sid && enroute.length > 0 && isAirportForProcedure(enroute[0], sid.airport)) {
        depAirport = enroute.shift();
    }
    const arrAirportId = iap?.airport ?? star?.airport ?? null;
    if (arrAirportId && enroute.length > 0 && isAirportForProcedure(enroute[enroute.length - 1], arrAirportId)) {
        destAirport = enroute.pop();
    }
    const joined = [];
    if (depAirport)
        joined.push(depAirport);
    let illustrativeClimb = null;
    // Attach ONE connected SID branch onto departure end (never concatenate mutually exclusive runway/enroute branches).
    if (sid) {
        let sidFixes = selectConnectedSidFixes(sid, depAirport, enroute[0] ?? null, options.sidTransition ?? procs.sidTransition ?? options.transition, notes).map((f) => fixToJoinedPoint(f, sid, "sid"));
        if (depAirport) {
            sidFixes = sidFixes.filter((f) => !matchesPoint(f, depAirport));
        }
        let joinFix = null;
        if (enroute.length > 0 && sidFixes.length > 0) {
            // If the first enroute waypoint matches a SID fix, truncate SID there and replace the duplicate enroute point with the published SID fix.
            const matchIdx = sidFixes.findIndex((f) => matchesPoint(f, enroute[0]));
            if (matchIdx >= 0) {
                joinFix = sidFixes[matchIdx].name;
                sidFixes = sidFixes.slice(0, matchIdx + 1);
                enroute.shift();
            }
            else {
                joinFix = sidFixes[sidFixes.length - 1].name;
            }
        }
        else if (sidFixes.length > 0) {
            joinFix = sidFixes[sidFixes.length - 1].name;
        }
        joined.push(...sidFixes);
        attached.sid = recordAttached("sid", sid, joinFix);
        if (attached.sid.hasUnconstrainedFixes) {
            const trackPts = [
                ...(depAirport ? [depAirport] : []),
                ...sidFixes,
            ];
            illustrativeClimb = buildIllustrativeSidClimb(sid, trackPts, plan, options);
        }
    }
    // Append remaining enroute waypoints (deduplicating against the previous point).
    for (const pt of enroute) {
        if (joined.length === 0 || !matchesPoint(joined[joined.length - 1], pt)) {
            joined.push(pt);
        }
    }
    // Attach ONE connected STAR branch onto arrival end (never concatenate mutually exclusive runway/enroute branches).
    if (star) {
        const prevPt = joined.length > 0 ? joined[joined.length - 1] : null;
        let starFixes = selectConnectedStarFixes(star, prevPt, destAirport, iap, options.starTransition ?? procs.starTransition ?? options.transition, notes).map((f) => fixToJoinedPoint(f, star, "star"));
        if (destAirport) {
            starFixes = starFixes.filter((f) => !matchesPoint(f, destAirport));
        }
        let joinFix = null;
        if (joined.length > 0 && starFixes.length > 0) {
            const last = joined[joined.length - 1];
            const matchIdx = starFixes.findIndex((f) => matchesPoint(f, last));
            if (matchIdx >= 0) {
                // Upgrade the shared join fix with published STAR altitude/speed metadata and continue from there.
                joinFix = starFixes[matchIdx].name;
                joined[joined.length - 1] = starFixes[matchIdx];
                starFixes = starFixes.slice(matchIdx + 1);
            }
            else {
                joinFix = starFixes[0].name;
            }
        }
        else if (starFixes.length > 0) {
            joinFix = starFixes[0].name;
        }
        joined.push(...starFixes);
        attached.star = recordAttached("star", star, joinFix);
    }
    // Attach ONE connected IAP branch onto destination end: prefer IAF (fallback IF), stop at MAP (never chain missed approach).
    if (iap) {
        const prevPt = joined.length > 0 ? joined[joined.length - 1] : null;
        const { chain, matchedPrev, joinFix } = selectConnectedIapChain(iap, prevPt, options.iapTransition ?? procs.iapTransition ?? options.transition, notes);
        if (matchedPrev && chain.length > 0) {
            joined[joined.length - 1] = chain[0];
            joined.push(...chain.slice(1));
        }
        else {
            joined.push(...chain);
        }
        attached.iap = recordAttached("iap", iap, joinFix);
    }
    if (destAirport && (joined.length === 0 || !matchesPoint(joined[joined.length - 1], destAirport))) {
        joined.push(destAirport);
    }
    const plainPoints = joined.map((p) => {
        const out = { name: p.name, lat: p.lat, lon: p.lon, kind: p.kind };
        if (p.id !== undefined)
            out.id = p.id;
        if (p.elevFt !== undefined)
            out.elevFt = p.elevFt;
        if (p.variationDeg !== undefined)
            out.variationDeg = p.variationDeg;
        if (p.facility !== undefined)
            out.facility = p.facility;
        if (p.use !== undefined)
            out.use = p.use;
        if (p.ppr !== undefined)
            out.ppr = p.ppr;
        if (p.accessWarning !== undefined)
            out.accessWarning = p.accessWarning;
        return out;
    });
    const nextPlan = {
        points: plainPoints,
        rules: plan.rules,
        cruiseFt: plan.cruiseFt,
        tasKt: plan.tasKt,
        windDirDeg: plan.windDirDeg,
        windKt: plan.windKt,
        gph: plan.gph,
        ...(plan.climbFpm !== undefined ? { climbFpm: plan.climbFpm } : {}),
        ...(plan.descentFpm !== undefined ? { descentFpm: plan.descentFpm } : {}),
        ...(plan.performance !== undefined ? { performance: { ...plan.performance } } : {}),
        ...(plan.facilityFilter !== undefined ? { facilityFilter: { ...plan.facilityFilter } } : {}),
    };
    if (plan.legAlts && plainPoints.length >= 2) {
        // Preserve explicit leg overrides only on legs whose endpoints both come directly from original enroute legs.
        const nextLegAlts = new Array(plainPoints.length - 1).fill(null);
        for (let i = 0; i + 1 < plainPoints.length; i++) {
            for (let j = 0; j + 1 < plan.points.length; j++) {
                if (matchesPoint(plainPoints[i], plan.points[j]) && matchesPoint(plainPoints[i + 1], plan.points[j + 1])) {
                    nextLegAlts[i] = plan.legAlts[j] ?? null;
                    break;
                }
            }
        }
        if (nextLegAlts.some((v) => v !== null))
            nextPlan.legAlts = nextLegAlts;
    }
    return {
        plan: nextPlan,
        points: joined,
        procedures: attached,
        conditionalLegs,
        illustrativeClimb,
        notes,
    };
}
// --- FAA 28-day Preferred Route (PFR) low-altitude and TEC CSV parser ---
/** Default projection distance (NM) for radial-only PFR tokens (e.g. "EMI321") when not paired as an intersection. */
const DEFAULT_RADIAL_DISTANCE_NM = 10;
/** RFC 4180 CSV parser handling quoted fields, embedded commas, escaped quotes, and CRLF/LF newlines. */
function parseCsvRows(csvText) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                }
                else {
                    inQuotes = false;
                }
            }
            else {
                field += ch;
            }
        }
        else if (ch === '"') {
            inQuotes = true;
        }
        else if (ch === ",") {
            row.push(field);
            field = "";
        }
        else if (ch === "\r" || ch === "\n") {
            if (ch === "\r" && text[i + 1] === "\n")
                i++;
            row.push(field);
            if (row.some((cell) => cell.trim().length > 0))
                rows.push(row);
            row = [];
            field = "";
        }
        else {
            field += ch;
        }
    }
    // Guard against an unclosed trailing quote: drop the unterminated record instead of silently
    // swallowing malformed multi-line CSV input.
    if (inQuotes)
        return rows;
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0))
        rows.push(row);
    return rows;
}
function nearestVariation(lat, lon, data) {
    let bestVar = 0;
    let bestDist = Infinity;
    for (const a of data.airports) {
        if (a.variation === undefined || !Number.isFinite(a.variation))
            continue;
        const d = geodesicNm(lat, lon, a.lat, a.lon);
        if (d < bestDist) {
            bestDist = d;
            bestVar = a.variation;
        }
    }
    return bestVar;
}
/**
 * Parse FAA radial/distance tokens:
 * - "EMI321015" (ident + 3-digit radial + 3-digit DME distance)
 * - "EMI321/15" or "EMI/321/15" (slash-delimited radial and distance)
 * - "EMI321" (ident + 3-digit radial, no explicit distance)
 */
function parseRadialToken(token) {
    const upper = token.trim().toUpperCase();
    const frd = upper.match(/^([A-Z]{2,5})(\d{3})(\d{3})$/);
    if (frd) {
        const radialDeg = Number(frd[2]);
        const distNm = Number(frd[3]);
        if (radialDeg <= 360 && distNm > 0 && distNm <= 500) {
            return { ident: frd[1], radialDeg, distNm };
        }
        return null;
    }
    const slash = upper.match(/^([A-Z]{2,5})\/?(\d{3})\/(\d{1,3})$/);
    if (slash) {
        const radialDeg = Number(slash[2]);
        const distNm = Number(slash[3]);
        if (radialDeg <= 360 && distNm > 0 && distNm <= 500) {
            return { ident: slash[1], radialDeg, distNm };
        }
        return null;
    }
    const radOnly = upper.match(/^([A-Z]{2,3})(\d{3})$/);
    if (radOnly) {
        const radialDeg = Number(radOnly[2]);
        if (radialDeg <= 360) {
            return { ident: radOnly[1], radialDeg, distNm: null };
        }
    }
    return null;
}
function resolveRadialPoint(token, parsed, data, prev) {
    const base = resolvePoint(parsed.ident, data, prev);
    if (!base)
        return null;
    const variation = base.variationDeg ?? nearestVariation(base.lat, base.lon, data);
    const azimuth = norm360(parsed.radialDeg + variation);
    const distNm = parsed.distNm ?? DEFAULT_RADIAL_DISTANCE_NM;
    const [lat, lon] = geodesicDirect(base.lat, base.lon, azimuth, distNm);
    return {
        id: token.trim().toUpperCase(),
        name: token.trim().toUpperCase(),
        lat: round5(lat),
        lon: round5(lon),
        kind: "waypoint",
    };
}
function isHighAltitudePreferredRoute(typeRaw, routeString, altitudeRaw) {
    const t = typeRaw.trim().toUpperCase();
    if (t === "H" || t === "SH" || t === "HIGH" || t === "NAR")
        return true;
    // High-altitude jet/Q routes (e.g. J80, Q100) are excluded per spec.
    const routeTokens = routeString.trim().toUpperCase().split(/[\s,]+/).filter(Boolean);
    if (routeTokens.some((tok) => /^[JQ]\d+$/.test(tok)))
        return true;
    // Explicit FL180+ only altitude floor when not labeled L/TEC.
    if (t !== "L" && t !== "SL" && t !== "LOW" && t !== "TEC") {
        const alt = altitudeRaw.trim().toUpperCase();
        const fl = alt.match(/\bFL\s*(\d{3})\b/);
        if (fl && Number(fl[1]) >= 180)
            return true;
    }
    return false;
}
function sameAirportCode(a, b) {
    const ua = a.trim().toUpperCase();
    const ub = b.trim().toUpperCase();
    if (!ua || !ub)
        return false;
    if (ua === ub)
        return true;
    if (ua.length === 3 && ub === `K${ua}`)
        return true;
    if (ub.length === 3 && ua === `K${ub}`)
        return true;
    return false;
}
/**
 * Pure FAA 28-day Preferred Route (PFR) low-altitude and TEC CSV parser.
 * Filters out high-altitude jet routes per spec, expands published airways, resolves radial/distance
 * tokens (e.g. `EMI321`, `EMI321015`, `EMI321/15`) via WGS84 `geodesicDirect` (or radial intersection
 * when two radials are paired) when the base navaid/waypoint exists in `data`, and reports whole-route
 * load coverage (`{ routes, totalRows, skippedHigh, loadedWhole, partial }`).
 */
export function parsePreferredRoutes(csvText, data) {
    const rawRows = parseCsvRows(csvText);
    if (rawRows.length < 2) {
        return { routes: [], totalRows: 0, skippedHigh: 0, loadedWhole: 0, partial: 0 };
    }
    const header = rawRows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
    const col = (...names) => header.findIndex((h) => names.includes(h));
    const idxOrig = col("orig", "origin", "dep", "departure");
    const idxRoute = col("route string", "route", "route_string");
    const idxDest = col("dest", "destination", "arr", "arrival");
    const idxType = col("type", "route type");
    const idxAlt = col("altitude", "alt");
    const idxAcft = col("aircraft", "acft");
    const idxDir = col("direction", "dir");
    const idxArea = col("area");
    const idxH1 = col("hours1", "hours 1");
    const idxH2 = col("hours2", "hours 2");
    const idxH3 = col("hours3", "hours 3");
    if (idxOrig < 0 || idxRoute < 0 || idxDest < 0) {
        return { routes: [], totalRows: 0, skippedHigh: 0, loadedWhole: 0, partial: 0 };
    }
    const airwayByName = new Map();
    for (const aw of data.airways ?? []) {
        airwayByName.set(aw.name.toUpperCase(), aw);
    }
    const routes = [];
    let totalRows = 0;
    let skippedHigh = 0;
    let loadedWhole = 0;
    let partial = 0;
    const cell = (r, idx) => (idx >= 0 && idx < r.length ? r[idx].trim() : "");
    for (let rIdx = 1; rIdx < rawRows.length; rIdx++) {
        const r = rawRows[rIdx];
        const origin = cell(r, idxOrig).toUpperCase();
        const routeString = cell(r, idxRoute);
        const destination = cell(r, idxDest).toUpperCase();
        if (!origin && !destination && !routeString)
            continue;
        totalRows++;
        const type = cell(r, idxType).toUpperCase();
        const altitude = cell(r, idxAlt);
        const aircraft = cell(r, idxAcft);
        const direction = cell(r, idxDir);
        const area = cell(r, idxArea);
        const hours = [cell(r, idxH1), cell(r, idxH2), cell(r, idxH3)].filter(Boolean);
        if (isHighAltitudePreferredRoute(type, routeString, altitude)) {
            skippedHigh++;
            continue;
        }
        const tokens = routeString
            .trim()
            .split(/[\s,]+/)
            .map((t) => t.trim())
            .filter(Boolean);
        if (origin && (tokens.length === 0 || !sameAirportCode(tokens[0], origin))) {
            tokens.unshift(origin);
        }
        if (destination && (tokens.length === 0 || !sameAirportCode(tokens[tokens.length - 1], destination))) {
            tokens.push(destination);
        }
        const points = [];
        const airwayMeaByLeg = [];
        const airwayNameByLeg = [];
        const unresolved = [];
        const resolveRouteToken = (raw, prev) => {
            const direct = resolvePoint(raw, data, prev);
            if (direct)
                return direct;
            const rad = parseRadialToken(raw);
            if (rad)
                return resolveRadialPoint(raw, rad, data, prev);
            return null;
        };
        const pushPoint = (pt) => {
            if (points.length > 0) {
                const match = findAirwayLegMea(points[points.length - 1], pt, data.airways);
                airwayMeaByLeg.push(match ? match.meaFt : null);
                airwayNameByLeg.push(match ? match.airway : null);
            }
            points.push(pt);
        };
        for (let i = 0; i < tokens.length; i++) {
            const raw = tokens[i];
            const upper = raw.toUpperCase();
            if (upper === "DCT")
                continue;
            const airway = airwayByName.get(upper);
            if (airway) {
                const entry = points.length > 0 ? points[points.length - 1] : null;
                const nextRaw = i + 1 < tokens.length ? tokens[i + 1] : null;
                const exit = nextRaw ? resolveRouteToken(nextRaw, entry) : null;
                if (entry && exit) {
                    const expanded = expandAirwaySegment(airway, entry, exit, data.waypoints);
                    if (expanded) {
                        for (let k = 0; k < expanded.points.length; k++) {
                            points.push(expanded.points[k]);
                            airwayMeaByLeg.push(expanded.meas[k]);
                            airwayNameByLeg.push(airway.name);
                        }
                        i++;
                        continue;
                    }
                }
                unresolved.push(raw);
                continue;
            }
            const prev = points.length > 0 ? points[points.length - 1] : null;
            // Check paired radial intersection (e.g. "EMI321 HAR190") before falling back to single-radial geodesicDirect.
            const radA = parseRadialToken(raw);
            const nextRaw = i + 1 < tokens.length ? tokens[i + 1] : null;
            const radB = radA && radA.distNm === null && nextRaw && !airwayByName.has(nextRaw.toUpperCase())
                ? parseRadialToken(nextRaw)
                : null;
            if (radA && radB && radB.distNm === null && !resolvePoint(raw, data, prev) && !resolvePoint(nextRaw, data, prev)) {
                const baseA = resolvePoint(radA.ident, data, prev);
                const baseB = resolvePoint(radB.ident, data, baseA ?? prev);
                if (baseA && baseB) {
                    const azA = norm360(radA.radialDeg + (baseA.variationDeg ?? nearestVariation(baseA.lat, baseA.lon, data)));
                    const azB = norm360(radB.radialDeg + (baseB.variationDeg ?? nearestVariation(baseB.lat, baseB.lon, data)));
                    const hit = geodesicRayIntersection(baseA.lat, baseA.lon, azA, baseB.lat, baseB.lon, azB, "forward", 200);
                    if (hit) {
                        const label = `${upper}/${nextRaw.toUpperCase()}`;
                        pushPoint({
                            id: label,
                            name: label,
                            lat: round5(hit[0]),
                            lon: round5(hit[1]),
                            kind: "waypoint",
                        });
                        i++;
                        continue;
                    }
                }
            }
            const pt = resolveRouteToken(raw, prev);
            if (!pt) {
                unresolved.push(raw);
                continue;
            }
            pushPoint(pt);
        }
        const complete = unresolved.length === 0 && points.length >= 2;
        if (complete)
            loadedWhole++;
        else
            partial++;
        routes.push({
            origin,
            destination,
            routeString,
            type,
            altitude,
            aircraft,
            direction,
            area,
            hours,
            points,
            airwayMeaByLeg,
            airwayNameByLeg,
            unresolved,
            complete,
        });
    }
    return { routes, totalRows, skippedHigh, loadedWhole, partial };
}
