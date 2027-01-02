import { approachName, nm } from "./cifp.js";
import { geodesicInverse, unwrapLonNear } from "./geodesic.js";
import { clipPath, } from "./procedure.js";
const SID_COMMON = "25M";
const STAR_COMMON = "258M";
function segmentOf(p) {
    if (p.proc_type === "IAP") {
        if (p.is_missed_approach)
            return "missed";
        if (p.route_type === "A")
            return "transition";
        return "final";
    }
    if (p.proc_type === "SID") {
        return SID_COMMON.includes(p.route_type) ? "common" : "transition";
    }
    return STAR_COMMON.includes(p.route_type) ? "common" : "transition";
}
function formatAlt(desc, a1, a2) {
    if (a1 === null)
        return { alt: null, ft: null };
    const fmt = (ft) => (ft >= 18000 && ft % 100 === 0 ? `FL${Math.round(ft / 100)}` : String(Math.round(ft)));
    if (desc === "B" && a2 !== null)
        return { alt: `${fmt(a2)} to ${fmt(a1)}`, ft: a2 };
    return { alt: `${fmt(a1)}${desc === "+" || desc === "-" ? desc : ""}`, ft: a1 };
}
function formatSpeed(kt, desc) {
    if (kt === null)
        return null;
    return `${Math.round(kt)}K${desc === "+" || desc === "-" ? desc : ""}`;
}
function toRole(raw) {
    if (raw === "FACF")
        return "IF";
    return raw === "IAF" || raw === "IF" || raw === "FAF" || raw === "MAP" ? raw : null;
}
function toFixKind(p) {
    if (!p.fix_ident)
        return null;
    if (p.fix_ident.startsWith("RW"))
        return null;
    if (p.is_flyover)
        return "flyover";
    return "flyby";
}
function extractLineParts(geom, startFt, endFt, flatHold = false, bounds) {
    if (!geom)
        return [];
    // Distance runs on over the parts of a MultiLineString, so the leg climbs or descends once.
    const total = lengthNm(geom) || 1;
    let along = 0;
    let prevLon = null;
    const normLon = (rawLon) => {
        let lon = bounds && bounds.w < -180 && rawLon > bounds.e ? rawLon - 360 : rawLon;
        if (prevLon !== null)
            lon = unwrapLonNear(lon, prevLon);
        prevLon = lon;
        return lon;
    };
    const interpLine = (coords) => {
        const ll = coords.map((c) => [Math.round(c[1] * 1e5) / 1e5, Math.round(normLon(c[0]) * 1e5) / 1e5]);
        if (ll.length < 2)
            return [];
        if (flatHold || Math.abs(endFt - startFt) < 1e-6) {
            return ll.map(([la, lo]) => [la, lo, Math.round(endFt)]);
        }
        return ll.map(([la, lo], i) => {
            if (i)
                along += nm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
            return [la, lo, Math.round(startFt + (endFt - startFt) * (along / total))];
        });
    };
    const lines = geom.type === "LineString" ? [geom.coordinates] : geom.type === "MultiLineString" ? geom.coordinates : [];
    return lines.map(interpLine).filter((pts) => pts.length >= 2);
}
/** Holds and procedure turns: flown level. */
const FLAT_PATTERN = new Set(["HM", "HF", "HA", "PI"]);
/** ARINC 424 path terminators where fix_ident is the starting/anchor fix rather than the terminating endpoint. */
const START_ANCHORED_TERM = new Set(["FC", "FD", "FA", "FM", "PI", "HA", "HF", "HM"]);
function lengthNm(geom) {
    const lines = geom?.type === "LineString" ? [geom.coordinates] : geom?.type === "MultiLineString" ? geom.coordinates : [];
    return lines.reduce((sum, l) => sum + l.slice(1).reduce((t, c, i) => t + nm(l[i][1], l[i][0], c[1], c[0]), 0), 0);
}
/**
 * Convert an OpenFlightNav Schema v2 GeoJSON `FeatureCollection` (`openflightnav.procedure_geometry.v2`)
 * into SkyCake `Procedure[]`.
 *
 * Guarantees:
 * - Authoritative `RESOLVED` and `RESOLVED_NOMINAL` legs (`layer === "procedure_leg"`) carry
 *   `approx: false` and `status: "resolved" | "nominal"`.
 * - Opt-in conditional display approximations (`layer === "procedure_display_approximation"`)
 *   are strictly stamped `status: "conditional", approx: true` and are omitted when
 *   `includeApproximations: false`.
 * - Conditional metadata (`layer === "procedure_leg_conditional_metadata"`) is preserved in
 *   `procedure.conditionalLegs` with zero fabricated trajectory coordinates.
 */
export function importOpenFlightNavProcedures(fc, options = {}) {
    if (fc.type !== "FeatureCollection" || !fc.metadata?.contract?.startsWith("openflightnav.procedure_geometry.")) {
        throw new Error(`Unsupported OpenFlightNav procedure contract: ${fc.metadata?.contract ?? "unknown"}`);
    }
    const includeApprox = options.includeApproximations ?? true;
    const bounds = options.bounds;
    const unwrapLon = (lon) => (bounds && bounds.w < -180 && lon > bounds.e ? lon - 360 : lon);
    const inside = (lat, lon) => !bounds || (lat >= bounds.s && lat <= bounds.n && lon >= bounds.w && lon <= bounds.e);
    const elevFt = options.airportElevFt ?? 0;
    const grouped = new Map();
    for (const feat of fc.features) {
        const p = feat.properties;
        const key = `${p.airport_id}|${p.proc_type}|${p.proc_id}`;
        const list = grouped.get(key);
        if (list)
            list.push(feat);
        else
            grouped.set(key, [feat]);
    }
    const out = [];
    const rank = { final: 0, common: 1, transition: 2, missed: 3, vectors: 4 };
    for (const feats of grouped.values()) {
        const firstProps = feats[0].properties;
        const airport = firstProps.airport_id;
        const procType = firstProps.proc_type;
        const procId = firstProps.proc_id;
        const name = procType === "IAP" ? approachName(procId) : procId;
        // Sort deterministically by transition + sequence number
        const ordered = [...feats].sort((a, b) => a.properties.route_type.localeCompare(b.properties.route_type) ||
            a.properties.transition_id.localeCompare(b.properties.transition_id) ||
            a.properties.seq_no - b.properties.seq_no);
        const fallbackFt = ordered.map((f) => formatAlt(f.properties.alt_desc, f.properties.alt1_ft, f.properties.alt2_ft).ft).find((v) => v !== null) ??
            elevFt + 3000;
        // Propagate altitudes along each (route_type, transition_id) chain for smooth continuous 3D profiles
        const lastAltByTrans = new Map();
        const paths = [];
        const fixes = new Map();
        const conditionalLegs = [];
        const seenCondUid = new Set();
        const vpas = [];
        let fafFix = null;
        let mapFix = null;
        let mapCourseDeg = null;
        let hadResolvedLine = false;
        // Each transition's legs in order: published altitude, and how far along the transition each ends, NM. Legs with no
        // altitude climb or descend evenly by distance between the ones that have one.
        const transLegs = new Map();
        for (const feat of ordered) {
            const p = feat.properties;
            const { ft } = formatAlt(p.alt_desc, p.alt1_ft, p.alt2_ft);
            const tk = `${p.route_type}|${p.transition_id}`;
            const legs = transLegs.get(tk) ?? [];
            transLegs.set(tk, legs);
            let leg = legs[legs.length - 1];
            if (leg?.seq !== p.seq_no)
                legs.push((leg = { seq: p.seq_no, ft: null, nm: 0, at: 0 }));
            if (p.layer !== "procedure_display_approximation")
                leg.ft ??= ft;
            if (!FLAT_PATTERN.has(p.path_term))
                leg.nm = Math.max(leg.nm, lengthNm(feat.geometry));
        }
        for (const legs of transLegs.values())
            legs.reduce((sum, l) => (l.at = sum + l.nm), 0);
        for (const feat of ordered) {
            const p = feat.properties;
            const seg = segmentOf(p);
            const transKey = `${p.route_type}|${p.transition_id}`;
            const { alt, ft } = formatAlt(p.alt_desc, p.alt1_ft, p.alt2_ft);
            // A leg can come as several features (its line, its fix): each starts where the leg before ended.
            const last = lastAltByTrans.get(transKey);
            const prevFt = last?.seq === p.seq_no ? last.from : last?.ft;
            const legs = transLegs.get(transKey);
            const leg = legs.find((x) => x.seq === p.seq_no);
            const nextAltEntry = legs.find((x) => x.seq > p.seq_no && x.ft !== null);
            const defaultStartFt = procType === "SID" && prevFt === undefined && p.transition_id.startsWith("RW")
                ? elevFt
                : (prevFt ?? ft ?? nextAltEntry?.ft ?? fallbackFt);
            // The rest of the way to the next altitude, from this leg's start: the same slope whichever leg asks.
            const left = nextAltEntry ? nextAltEntry.at - leg.at + leg.nm : 0;
            const endFt = ft ?? (nextAltEntry && left > 0 ? defaultStartFt + (nextAltEntry.ft - defaultStartFt) * (leg.nm / left) : defaultStartFt);
            const startFt = prevFt ?? defaultStartFt;
            if (p.layer !== "procedure_leg_conditional_metadata") {
                lastAltByTrans.set(transKey, { seq: p.seq_no, from: prevFt, ft: endFt });
            }
            const isFlatPattern = FLAT_PATTERN.has(p.path_term);
            if (p.vpa_deg !== null && Number.isFinite(p.vpa_deg) && seg === "final") {
                vpas.push(Math.abs(p.vpa_deg));
            }
            if (p.layer === "procedure_leg_conditional_metadata") {
                if (!seenCondUid.has(p.leg_uid)) {
                    seenCondUid.add(p.leg_uid);
                    const params = p.parameters ?? {};
                    const rawTurn = params.turn_dir;
                    conditionalLegs.push({
                        seg,
                        pathTerm: p.path_term,
                        fix: p.fix_ident || null,
                        courseDeg: typeof params.course_deg === "number" ? params.course_deg : p.true_course_deg,
                        courseIsTrue: Boolean(params.course_is_true),
                        alt,
                        altFt: ft,
                        turn: rawTurn === "L" || rawTurn === "R" ? rawTurn : null,
                        reason: p.status_reason || p.geom_status,
                    });
                }
                continue;
            }
            if (p.layer === "procedure_display_approximation") {
                if (!includeApprox)
                    continue;
                // Strict non-confusion guard: approximations must always be marked conditional & approx=true
                const parts = extractLineParts(feat.geometry, startFt, endFt, isFlatPattern, bounds);
                for (const rawPts of parts) {
                    const clipped = bounds ? clipPath(rawPts, bounds) : [rawPts];
                    for (const pts of clipped) {
                        paths.push({ seg, pts, status: "conditional", approx: true, pathTerm: p.path_term });
                    }
                }
                continue;
            }
            // Authoritative resolved or nominal published leg (`layer === "procedure_leg"`)
            if (p.is_approximation)
                continue;
            const status = p.geom_status === "RESOLVED_NOMINAL" ? "nominal" : "resolved";
            if (feat.geometry?.type === "Point") {
                const [rawLon, lat] = feat.geometry.coordinates;
                const lon = unwrapLon(rawLon);
                if (p.fix_ident && inside(lat, lon)) {
                    const role = seg === "missed" ? null : toRole(p.fix_role);
                    const cand = {
                        name: p.fix_ident,
                        lat: Math.round(lat * 1e5) / 1e5,
                        lon: Math.round(lon * 1e5) / 1e5,
                        ft: Math.round(endFt),
                        alt,
                        role,
                        seg,
                        kind: toFixKind(p),
                        speed: formatSpeed(p.speed_kt, p.speed_desc),
                    };
                    const prev = fixes.get(cand.name);
                    if (!prev || rank[cand.seg] < rank[prev.seg] || (prev.alt === null && cand.alt !== null)) {
                        fixes.set(cand.name, cand);
                    }
                    if (role === "FAF")
                        fafFix = cand;
                    if (role === "MAP") {
                        mapFix = cand;
                        const magVar = p.mag_var_used_deg ?? fc.metadata.airport_mag_var_deg ?? null;
                        if (p.true_course_deg !== null && magVar !== null) {
                            mapCourseDeg = Math.round(((p.true_course_deg - magVar) % 360 + 360) % 360);
                        }
                    }
                }
                continue;
            }
            const parts = extractLineParts(feat.geometry, startFt, endFt, isFlatPattern, bounds);
            if (parts.length)
                hadResolvedLine = true;
            for (const rawPts of parts) {
                const clipped = bounds ? clipPath(rawPts, bounds) : [rawPts];
                for (const pts of clipped) {
                    paths.push({ seg, pts, status, approx: false, pathTerm: p.path_term });
                }
            }
            // Register anchor fix: start point for start-anchored terminators (FC/FD/FA/FM/PI/HA/HF/HM), endpoint for fix-terminating legs.
            const lastPart = parts[parts.length - 1];
            const anchorPt = START_ANCHORED_TERM.has(p.path_term)
                ? parts[0]?.[0]
                : lastPart?.[lastPart.length - 1];
            if (p.fix_ident && anchorPt && inside(anchorPt[0], anchorPt[1])) {
                const role = seg === "missed" ? null : toRole(p.fix_role);
                const cand = {
                    name: p.fix_ident,
                    lat: anchorPt[0],
                    lon: anchorPt[1],
                    ft: anchorPt[2],
                    alt,
                    role,
                    seg,
                    kind: toFixKind(p),
                    speed: formatSpeed(p.speed_kt, p.speed_desc),
                };
                const prev = fixes.get(cand.name);
                if (!prev || rank[cand.seg] < rank[prev.seg] || (prev.alt === null && cand.alt !== null)) {
                    fixes.set(cand.name, cand);
                }
                if (role === "FAF")
                    fafFix = cand;
                if (role === "MAP") {
                    mapFix = cand;
                    const magVar = p.mag_var_used_deg ?? fc.metadata.airport_mag_var_deg ?? null;
                    const trueCrs = p.true_course_deg ??
                        (lastPart && lastPart.length >= 2
                            ? geodesicInverse(lastPart[lastPart.length - 2][0], lastPart[lastPart.length - 2][1], lastPart[lastPart.length - 1][0], lastPart[lastPart.length - 1][1]).azimuth
                            : null);
                    if (trueCrs !== null && magVar !== null) {
                        mapCourseDeg = Math.round(((trueCrs - magVar) % 360 + 360) % 360);
                    }
                }
            }
        }
        if (!paths.length && (!conditionalLegs.length || hadResolvedLine))
            continue;
        const fafToMap = fafFix && mapFix ? Math.round(nm(fafFix.lat, fafFix.lon, mapFix.lat, mapFix.lon) * 10) / 10 : null;
        const glidepath = vpas.length ? Math.max(...vpas) : null;
        out.push({
            airport,
            type: procType,
            name,
            paths,
            fixes: [...fixes.values()],
            course: mapCourseDeg,
            glidepath,
            fafToMap,
            ...(conditionalLegs.length ? { conditionalLegs } : {}),
        });
    }
    return out.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}
