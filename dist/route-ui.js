// Route Planner 1.5.0 interactive desktop/mobile UI, SVG vertical profile, D-2 Add Point map
// picking, D-3 facility filters & badges, D-4 climb/cruise/descent performance & navlog,
// D-5 airspace emphasis coordination, D-6 illustrative SID climb warnings, offline route storage,
// share links, and 3D route walkthrough player.
// Strict CSP: zero inline scripts, zero eval, zero innerHTML with dynamic strings.
// Educational visualization only. Not for navigation.
import { DEFAULT_FACILITY_FILTER, facilityAccessLabel, facilityAccessWarning, facilityKind, facilityKindLabel, matchesFacilityFilter, } from "./airport.js";
import { geodesicNm } from "./geodesic.js";
import { DEFAULT_ROUTE_PERFORMANCE, ILLUSTRATIVE_CLIMB_LABEL, PERFORMANCE_PRESETS, ROUTE_PERFORMANCE_LIMITS, TERRAIN_DISCLAIMER, buildRouteProfileGeometry, buildRouteWalkthroughSteps, encodeRouteParam, joinRouteProcedures, parseTypedRoute, planRoute, sampleRouteCrossings, sanitizeRoutePerformance, searchRoutePoints, } from "./route.js";
import { clearDraftRoute, deleteSavedRoute, listSavedRoutes, loadDraftRoute, renameSavedRoute, saveDraftRoute, saveRoute, } from "./route-store.js";
const SVG_NS = "http://www.w3.org/2000/svg";
const PROFILE_DISCLAIMER = "Not for navigation. Terrain profile is not an obstacle check.";
const PRESET_NOTE = "Educational preset, verify POH.";
const WALKTHROUGH_SEC_PER_STEP = 7;
let routeUiMounts = 0;
const ROUTE_TABS = ["plan", "navlog", "profile", "saved"];
function el(tag, attrs = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === false)
            continue;
        if (k === "class")
            node.className = String(v);
        else
            node.setAttribute(k, v === true ? "" : v);
    }
    node.append(...kids);
    return node;
}
function svgEl(tag, attrs = {}, ...kids) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined)
            continue;
        node.setAttribute(k, String(v));
    }
    node.append(...kids);
    return node;
}
function formatMinutes(min) {
    if (min === null || !Number.isFinite(min))
        return "--";
    const total = Math.max(0, Math.round(min));
    const h = Math.floor(total / 60);
    const m = total % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}
function formatHeading(deg, ref) {
    if (deg === null || !Number.isFinite(deg))
        return "--";
    const rounded = Math.round(deg) % 360;
    const display = rounded === 0 ? 360 : rounded;
    return `${String(display).padStart(3, "0")}°${ref === "magnetic" ? "M" : "T"}`;
}
function formatCourse(deg) {
    const rounded = Math.round(deg) % 360;
    return `${String(rounded === 0 ? 360 : rounded).padStart(3, "0")}°`;
}
function clampNum(raw, fallback, min, max) {
    const n = Number(raw);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(min, Math.min(max, n));
}
/**
 * Build a concise, region-valid typed-route placeholder from the loaded area's public-use airports
 * (e.g. "e.g. KPHX KTUS" in Phoenix, "e.g. KDEN KAPA" in Denver, "e.g. PANC PAFA" in Alaska).
 */
export function routePlaceholderExample(data) {
    const pub = data.airports.filter((a) => matchesFacilityFilter(a, DEFAULT_FACILITY_FILTER));
    const pool = pub.length > 0 ? pub : data.airports;
    if (pool.length === 0)
        return "e.g. DEP DEST";
    const ranked = [...pool].sort((a, b) => b.procedures.length - a.procedures.length || a.id.localeCompare(b.id));
    const dep = ranked[0];
    if (ranked.length === 1)
        return `e.g. ${dep.id}`;
    const dest = ranked.find((a) => {
        if (a.id === dep.id)
            return false;
        const d = geodesicNm(dep.lat, dep.lon, a.lat, a.lon);
        return d >= 8 && d <= 400;
    }) ??
        ranked.find((a) => a.id !== dep.id) ??
        dep;
    return `e.g. ${dep.id} ${dest.id}`;
}
/** Human-readable restriction badges for non-standard facilities (D-3 Modified B). */
export function facilityBadgesOf(pt) {
    const badges = [];
    const access = facilityAccessLabel(pt);
    if (access)
        badges.push(access);
    const kind = facilityKind(pt);
    if (kind !== "airport")
        badges.push(facilityKindLabel(pt));
    return badges;
}
/**
 * Snap a map tap coordinate to the nearest matching landing facility (respecting D-3 FacilityFilter)
 * or enroute waypoint within `maxSnapNm` NM, or create a clean custom lat/lon RoutePoint.
 */
export function snapMapPoint(lat, lon, data, filter = DEFAULT_FACILITY_FILTER, maxSnapNm = 3) {
    let bestApt = null;
    let bestAptDist = maxSnapNm;
    for (const a of data.airports) {
        if (!matchesFacilityFilter(a, filter))
            continue;
        if (Math.abs(a.lat - lat) > 0.25)
            continue;
        const d = geodesicNm(lat, lon, a.lat, a.lon);
        if (d < bestAptDist) {
            bestAptDist = d;
            bestApt = a;
        }
    }
    if (bestApt) {
        const kind = facilityKind(bestApt);
        const use = facilityUseSafe(bestApt.use);
        const warning = facilityAccessWarning(bestApt);
        return {
            id: bestApt.id,
            name: bestApt.name || bestApt.id,
            lat: bestApt.lat,
            lon: bestApt.lon,
            kind: "airport",
            elevFt: bestApt.elev,
            ...(bestApt.variation !== undefined ? { variationDeg: bestApt.variation } : {}),
            ...(kind !== "airport" ? { facility: kind } : {}),
            ...(use !== "public" ? { use } : {}),
            ...(bestApt.ppr ? { ppr: true } : {}),
            ...(warning ? { accessWarning: warning } : {}),
        };
    }
    let bestWp = null;
    let bestWpDist = maxSnapNm;
    for (const w of data.waypoints) {
        if (Math.abs(w.lat - lat) > 0.25)
            continue;
        const d = geodesicNm(lat, lon, w.lat, w.lon);
        if (d < bestWpDist) {
            bestWpDist = d;
            bestWp = w;
        }
    }
    if (bestWp) {
        return {
            id: bestWp.name,
            name: bestWp.name,
            lat: bestWp.lat,
            lon: bestWp.lon,
            kind: "waypoint",
        };
    }
    const rLat = Math.round(lat * 1e4) / 1e4;
    const rLon = Math.round(lon * 1e4) / 1e4;
    return {
        name: `${rLat.toFixed(3)}, ${rLon.toFixed(3)}`,
        lat: rLat,
        lon: rLon,
        kind: "custom",
    };
}
function facilityUseSafe(use) {
    return use === "private" || use === "military" ? use : "public";
}
function slabColorClass(kind) {
    switch (kind) {
        case "B":
        case "D":
        case "R":
        case "P":
        case "W":
        case "SATR":
            return "sc-rp-slab-blue";
        case "C":
        case "E":
        case "E700":
        case "MOA":
        case "A":
        case "NSA":
            return "sc-rp-slab-magenta";
        case "SFRA":
            return "sc-rp-slab-orange";
        case "TFR":
            return "sc-rp-slab-red";
        case "CLASS_A":
            return "sc-rp-slab-classa";
        default:
            return "sc-rp-slab-gray";
    }
}
/**
 * Pure DOM SVG vertical profile renderer built strictly with createElementNS (zero innerHTML).
 * Renders terrain (dem + conservative maxDem), airspace slabs, airway MEAs, planned vertical path,
 * TOC/TOD markers, low-clearance warning bands, and conditional D-6 illustrative SID climb curves.
 */
export function buildProfileSvg(geom, samples, handlers = {}) {
    const { width, height } = geom.viewport;
    const { x: plotX, y: plotY, width: plotW, height: plotH } = geom.plot;
    const plotBottom = plotY + plotH;
    const svg = svgEl("svg", {
        class: "sc-rp-svg",
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        tabindex: "0",
        "aria-label": `Vertical route profile over ${geom.totalNm.toFixed(1)} nautical miles. ${PROFILE_DISCLAIMER}`,
    });
    // Plot background frame.
    svg.append(svgEl("rect", {
        class: "sc-rp-plot-bg",
        x: plotX,
        y: plotY,
        width: plotW,
        height: plotH,
    }));
    // Horizontal altitude grid lines & Y axis labels.
    for (const tick of geom.yTicksFt) {
        svg.append(svgEl("line", {
            class: "sc-rp-grid",
            x1: plotX,
            x2: plotX + plotW,
            y1: tick.pos,
            y2: tick.pos,
        }), svgEl("text", {
            class: "sc-rp-axis-y",
            x: plotX - 6,
            y: tick.pos + 3,
            "text-anchor": "end",
        }, tick.label));
    }
    // Vertical distance grid lines & X axis labels.
    geom.xTicksNm.forEach((tick, idx) => {
        const isFirst = idx === 0 && tick.pos - plotX < 18;
        const isLast = idx === geom.xTicksNm.length - 1 && geom.xTicksNm.length > 1;
        const anchor = isLast ? "end" : isFirst ? "start" : "middle";
        svg.append(svgEl("line", {
            class: "sc-rp-grid",
            x1: tick.pos,
            x2: tick.pos,
            y1: plotY,
            y2: plotBottom,
        }), svgEl("text", {
            class: "sc-rp-axis-x",
            x: tick.pos,
            y: plotBottom + 14,
            "text-anchor": anchor,
        }, tick.label));
    });
    // Airspace crossing slabs.
    for (const slab of geom.airspaceSlabs) {
        const rect = svgEl("rect", {
            class: `sc-rp-slab ${slabColorClass(slab.kind)}`,
            x: slab.x,
            y: slab.y,
            width: Math.max(2, slab.width),
            height: Math.max(2, slab.height),
        });
        const tip = svgEl("title", {}, `${slab.name} (${slab.kind}): ${slab.floorText} to ${slab.ceilingText}`);
        rect.append(tip);
        svg.append(rect);
        if (slab.width >= 34 && slab.height >= 12) {
            svg.append(svgEl("text", {
                class: "sc-rp-slab-label",
                x: slab.x + 3,
                y: slab.y + 10,
            }, slab.kind === "CLASS_A" ? "Class A" : slab.kind));
        }
    }
    // Low terrain clearance warning bands.
    for (const band of geom.lowClearanceBands) {
        const rect = svgEl("rect", {
            class: "sc-rp-warn-band",
            x: band.x,
            y: band.y,
            width: Math.max(3, band.width),
            height: band.height,
        });
        rect.append(svgEl("title", {}, band.note));
        svg.append(rect);
    }
    // Terrain fill (representative dem) + conservative maxDem outline.
    if (geom.terrainPoints.length >= 2) {
        const firstX = geom.terrainPoints[0][0];
        const lastX = geom.terrainPoints[geom.terrainPoints.length - 1][0];
        const polyPts = `${firstX},${plotBottom} ${geom.terrainPolyline} ${lastX},${plotBottom}`;
        svg.append(svgEl("polygon", { class: "sc-rp-terrain", points: polyPts }));
    }
    if (geom.maxTerrainPoints.length >= 2) {
        svg.append(svgEl("polyline", { class: "sc-rp-maxdem", points: geom.maxTerrainPolyline }));
    }
    // Published airway MEA segments.
    for (const seg of geom.meaSegments) {
        svg.append(svgEl("line", {
            class: "sc-rp-mea",
            x1: seg.x1,
            x2: seg.x2,
            y1: seg.y,
            y2: seg.y,
        }));
        if (seg.x2 - seg.x1 >= 28) {
            svg.append(svgEl("text", {
                class: "sc-rp-mea-label",
                x: (seg.x1 + seg.x2) / 2,
                y: seg.y - 3,
                "text-anchor": "middle",
            }, `MEA ${seg.meaFt.toLocaleString("en-US")}`));
        }
    }
    // Planned climb/cruise/descent vertical path.
    if (geom.plannedPoints.length >= 2) {
        svg.append(svgEl("polyline", { class: "sc-rp-planned", points: geom.plannedPolyline }));
    }
    // D-6 Conditional Illustrative SID Climb Curve (strictly separate from planned path).
    if (geom.illustrativeClimb && geom.illustrativeClimb.points.length >= 2) {
        const illLine = svgEl("polyline", {
            class: "sc-rp-illustrative",
            points: geom.illustrativeClimb.polyline,
        });
        illLine.append(svgEl("title", {}, geom.illustrativeClimb.label));
        svg.append(illLine);
        for (const cp of geom.illustrativeClimb.conflictPoints) {
            const dot = svgEl("circle", {
                class: "sc-rp-conflict-dot",
                cx: cp.x,
                cy: cp.y,
                r: 3.5,
            });
            dot.append(svgEl("title", {}, `Illustrative climb conflict at ${cp.nm.toFixed(1)} NM: ${Math.round(cp.altFt)} ft vs terrain ${Math.round(cp.terrainFt)} ft (${Math.round(cp.clearanceFt)} ft clearance)`));
            svg.append(dot);
        }
    }
    // TOC / TOD markers.
    for (const m of [geom.tocMarker, geom.todMarker]) {
        if (!m)
            continue;
        const cls = m.label === "TOC" ? "sc-rp-toc" : "sc-rp-tod";
        svg.append(svgEl("circle", { class: `sc-rp-phase-dot ${cls}`, cx: m.x, cy: m.y, r: 4 }), svgEl("text", {
            class: `sc-rp-phase-label ${cls}`,
            x: m.x,
            y: Math.max(plotY + 11, m.y - 7),
            "text-anchor": "middle",
        }, m.label));
    }
    // Interactive focus cursor & dot.
    const cursorLine = svgEl("line", {
        class: "sc-rp-cursor",
        x1: plotX,
        x2: plotX,
        y1: plotY,
        y2: plotBottom,
        visibility: "hidden",
    });
    const cursorDot = svgEl("circle", {
        class: "sc-rp-cursor-dot",
        cx: plotX,
        cy: plotY,
        r: 4,
        visibility: "hidden",
    });
    svg.append(cursorLine, cursorDot);
    if (samples.length > 0 && geom.plannedPoints.length === samples.length) {
        let activeIdx = -1;
        const showIndex = (idx) => {
            const clamped = Math.max(0, Math.min(samples.length - 1, idx));
            activeIdx = clamped;
            const [px, py] = geom.plannedPoints[clamped];
            cursorLine.setAttribute("x1", String(px));
            cursorLine.setAttribute("x2", String(px));
            cursorLine.setAttribute("visibility", "visible");
            cursorDot.setAttribute("cx", String(px));
            cursorDot.setAttribute("cy", String(py));
            cursorDot.setAttribute("visibility", "visible");
            handlers.onHover?.(samples[clamped]);
        };
        const indexFromClientX = (clientX) => {
            const rect = svg.getBoundingClientRect();
            if (!(rect.width > 0))
                return 0;
            const svgX = ((clientX - rect.left) / rect.width) * width;
            const frac = Math.max(0, Math.min(1, (svgX - plotX) / (plotW || 1)));
            const targetNm = frac * geom.totalNm;
            let bestIdx = 0;
            let bestDiff = Infinity;
            for (let i = 0; i < samples.length; i++) {
                const d = Math.abs(samples[i].distNm - targetNm);
                if (d < bestDiff) {
                    bestDiff = d;
                    bestIdx = i;
                }
            }
            return bestIdx;
        };
        svg.addEventListener("pointermove", (e) => showIndex(indexFromClientX(e.clientX)));
        svg.addEventListener("pointerleave", () => {
            activeIdx = -1;
            cursorLine.setAttribute("visibility", "hidden");
            cursorDot.setAttribute("visibility", "hidden");
            handlers.onHover?.(null);
        });
        svg.addEventListener("click", (e) => {
            const idx = indexFromClientX(e.clientX);
            showIndex(idx);
            handlers.onSelect?.(samples[idx]);
        });
        svg.addEventListener("keydown", (e) => {
            if (e.key === "ArrowRight") {
                e.preventDefault();
                showIndex(activeIdx < 0 ? 0 : activeIdx + Math.max(1, Math.floor(samples.length / 24)));
            }
            else if (e.key === "ArrowLeft") {
                e.preventDefault();
                showIndex(activeIdx < 0 ? 0 : activeIdx - Math.max(1, Math.floor(samples.length / 24)));
            }
            else if ((e.key === "Enter" || e.key === " ") && activeIdx >= 0) {
                e.preventDefault();
                handlers.onSelect?.(samples[activeIdx]);
            }
        });
    }
    return svg;
}
function defaultRoutePlan() {
    return {
        points: [],
        rules: "vfr",
        cruiseFt: 5500,
        tasKt: DEFAULT_ROUTE_PERFORMANCE.cruiseTasKt,
        windDirDeg: 0,
        windKt: 0,
        gph: DEFAULT_ROUTE_PERFORMANCE.cruiseGph,
        performance: { ...DEFAULT_ROUTE_PERFORMANCE },
        facilityFilter: { ...DEFAULT_FACILITY_FILTER },
    };
}
/**
 * Mounts the Route Planner 1.5.0 panel, D-2 map-picking banner, and 3D route walkthrough bar.
 * Coordinates cleanly with View (3D overlay, D-5 airspace emphasis, camera focus, airplane flight).
 */
export function createRoutePlanner(c, callbacks = {}) {
    const { fig, view, data } = c;
    const storage = callbacks.storage;
    const areaId = callbacks.areaId;
    let open = false;
    let destroyed = false;
    let addPointMode = false;
    const uid = String(++routeUiMounts);
    const routeExample = routePlaceholderExample(data);
    let activeTab = "plan";
    let plan = defaultRoutePlan();
    let airwayMeaByLeg = [];
    let airwayNameByLeg = [];
    let unresolvedTokens = [];
    // Optional procedure join selections.
    let sidName = "";
    let starName = "";
    let iapName = "";
    let transitionName = "";
    let joinedResult = null;
    let joinTicket = 0;
    // Latest computed route outputs.
    let effectivePlan = plan;
    let latestPlanned = null;
    let latestProfile = null;
    let latestCrossings = [];
    let latestIllustrative = null;
    // Route walkthrough playback state.
    let wtSteps = [];
    let wtActive = false;
    let wtStepIdx = 0;
    let wtPlaying = false;
    let wtElapsed = 0;
    let wtRaf = null;
    let wtLastNow = 0;
    let wtReturnToPanel = true;
    let wtKeyAbort = null;
    // Restore initialRoute (?route=) if valid, else fall back to saved offline draft for this area.
    if (callbacks.initialRoute && callbacks.initialRoute.points.length > 0) {
        plan = normalizeIncomingPlan(callbacks.initialRoute);
    }
    else {
        const draft = loadDraftRoute(storage);
        if (draft && (!areaId || !draft.areaId || draft.areaId === areaId)) {
            plan = normalizeIncomingPlan(draft.plan);
        }
    }
    function normalizeIncomingPlan(incoming) {
        const perf = sanitizeRoutePerformance(incoming.performance, {
            ...DEFAULT_ROUTE_PERFORMANCE,
            cruiseTasKt: incoming.tasKt,
            cruiseGph: incoming.gph,
            ...(incoming.climbFpm !== undefined ? { climbRateFpm: incoming.climbFpm } : {}),
            ...(incoming.descentFpm !== undefined ? { descentRateFpm: incoming.descentFpm } : {}),
        });
        return {
            points: incoming.points.map((p) => ({ ...p })),
            rules: incoming.rules,
            cruiseFt: incoming.cruiseFt,
            ...(incoming.legAlts ? { legAlts: [...incoming.legAlts] } : {}),
            tasKt: perf.cruiseTasKt,
            windDirDeg: incoming.windDirDeg,
            windKt: incoming.windKt,
            gph: perf.cruiseGph,
            climbFpm: perf.climbRateFpm,
            descentFpm: perf.descentRateFpm,
            performance: perf,
            facilityFilter: {
                ...DEFAULT_FACILITY_FILTER,
                ...(incoming.facilityFilter ?? {}),
            },
        };
    }
    const getFilter = () => ({
        ...DEFAULT_FACILITY_FILTER,
        ...(plan.facilityFilter ?? {}),
    });
    const getPerformance = () => sanitizeRoutePerformance(plan.performance, {
        ...DEFAULT_ROUTE_PERFORMANCE,
        cruiseTasKt: plan.tasKt,
        cruiseGph: plan.gph,
    });
    // --- Root DOM Elements (strictly createElement + textContent, zero innerHTML) ---
    const liveStatus = el("p", { class: "sc-hidden", role: "status", "aria-live": "polite" });
    const announce = (msg) => {
        liveStatus.textContent = msg;
    };
    // D-2 floating map-picking banner ("Tap map to add point" + Done).
    const pickDoneBtn = el("button", { type: "button", class: "sc-rp-btn sc-rp-btn-primary" }, "Done");
    const pickBanner = el("div", { class: "sc-panel sc-rp-pick-banner", hidden: true, role: "status", "aria-live": "polite" }, el("span", { class: "sc-rp-pick-text" }, "Tap map to add point"), pickDoneBtn);
    pickDoneBtn.addEventListener("click", () => setAddPointMode(false));
    // Route Walkthrough floating bar.
    const wtCaption = el("p", { class: "sc-rp-wt-caption", "aria-live": "polite" });
    const wtMeta = el("p", { class: "sc-rp-wt-meta" });
    const wtPrevBtn = el("button", { type: "button", class: "sc-rp-btn", "aria-label": "Previous leg" }, "Prev");
    const wtPlayBtn = el("button", { type: "button", class: "sc-rp-btn sc-rp-btn-primary", "aria-label": "Pause walkthrough" }, "Pause");
    const wtNextBtn = el("button", { type: "button", class: "sc-rp-btn", "aria-label": "Next leg" }, "Next");
    const wtStepCount = el("span", { class: "sc-rp-wt-count" }, "1/1");
    const wtExitBtn = el("button", { type: "button", class: "sc-rp-btn", "aria-label": "Exit walkthrough" }, "Exit");
    const walkthroughBar = el("section", { class: "sc-panel sc-rp-walkthrough", hidden: true, "aria-label": "Route walkthrough" }, wtCaption, wtMeta, el("div", { class: "sc-rp-wt-controls" }, wtPrevBtn, wtPlayBtn, wtNextBtn, wtStepCount, wtExitBtn));
    // Main Route Planner panel/sheet.
    const addPointBtn = el("button", {
        type: "button",
        class: "sc-rp-btn sc-rp-add-pt",
        "aria-pressed": "false",
        "aria-label": "Add point by tapping map",
    }, "Add point");
    const closeBtn = el("button", { type: "button", class: "sc-x", "aria-label": "Close route planner" }, "×");
    const panelHeader = el("div", { class: "sc-rp-head" }, el("h2", { class: "sc-rp-title" }, "Route planner"), addPointBtn, closeBtn);
    // Sub-tabs inside Route panel: Plan / Navlog / Profile / Saved.
    const tabId = (k) => `sc-rp-tab-${k}-${uid}`;
    const panelId = (k) => `sc-rp-panel-${k}-${uid}`;
    const tabBtns = {
        plan: el("button", { type: "button", id: tabId("plan"), role: "tab", "aria-selected": "true", "aria-controls": panelId("plan"), tabindex: "0", class: "sc-rp-tab" }, "Plan"),
        navlog: el("button", { type: "button", id: tabId("navlog"), role: "tab", "aria-selected": "false", "aria-controls": panelId("navlog"), tabindex: "-1", class: "sc-rp-tab" }, "Navlog"),
        profile: el("button", { type: "button", id: tabId("profile"), role: "tab", "aria-selected": "false", "aria-controls": panelId("profile"), tabindex: "-1", class: "sc-rp-tab" }, "Profile"),
        saved: el("button", { type: "button", id: tabId("saved"), role: "tab", "aria-selected": "false", "aria-controls": panelId("saved"), tabindex: "-1", class: "sc-rp-tab" }, "Saved"),
    };
    const subTabBar = el("div", { class: "sc-rp-tabs", role: "tablist", "aria-label": "Route planner sections" }, tabBtns.plan, tabBtns.navlog, tabBtns.profile, tabBtns.saved);
    const planView = el("div", { class: "sc-rp-body", id: panelId("plan"), role: "tabpanel", "aria-labelledby": tabId("plan") });
    const navlogView = el("div", { class: "sc-rp-body", id: panelId("navlog"), role: "tabpanel", "aria-labelledby": tabId("navlog"), hidden: true });
    const profileView = el("div", { class: "sc-rp-body", id: panelId("profile"), role: "tabpanel", "aria-labelledby": tabId("profile"), hidden: true });
    const savedView = el("div", { class: "sc-rp-body", id: panelId("saved"), role: "tabpanel", "aria-labelledby": tabId("saved"), hidden: true });
    const statusLine = el("p", { class: "sc-rp-status", hidden: true });
    const panel = el("aside", { class: "sc-panel sc-route-panel", "aria-label": "Route planner", hidden: true }, panelHeader, subTabBar, statusLine, planView, navlogView, profileView, savedView, liveStatus);
    const setActiveTab = (tab) => {
        activeTab = tab;
        for (const k of ROUTE_TABS) {
            const active = k === tab;
            tabBtns[k].setAttribute("aria-selected", String(active));
            tabBtns[k].setAttribute("tabindex", active ? "0" : "-1");
        }
        planView.hidden = tab !== "plan";
        navlogView.hidden = tab !== "navlog";
        profileView.hidden = tab !== "profile";
        savedView.hidden = tab !== "saved";
        if (tab === "navlog")
            renderNavlog();
        else if (tab === "profile")
            renderProfile();
        else if (tab === "saved")
            renderSaved();
    };
    for (const k of ROUTE_TABS) {
        tabBtns[k].addEventListener("click", () => setActiveTab(k));
    }
    subTabBar.addEventListener("keydown", (e) => {
        const idx = ROUTE_TABS.indexOf(activeTab);
        let nextIdx = -1;
        if (e.key === "ArrowRight")
            nextIdx = (idx + 1) % ROUTE_TABS.length;
        else if (e.key === "ArrowLeft")
            nextIdx = (idx - 1 + ROUTE_TABS.length) % ROUTE_TABS.length;
        else if (e.key === "Home")
            nextIdx = 0;
        else if (e.key === "End")
            nextIdx = ROUTE_TABS.length - 1;
        if (nextIdx < 0)
            return;
        e.preventDefault();
        const nextTab = ROUTE_TABS[nextIdx];
        setActiveTab(nextTab);
        tabBtns[nextTab].focus();
    });
    // --- PLAN TAB CONTROLS ---
    // 1. Typed route string input (dynamic region-valid placeholder)
    const routeStringInput = el("input", {
        type: "text",
        class: "sc-rp-input",
        placeholder: routeExample,
        "aria-label": "Typed route string",
        autocomplete: "off",
        spellcheck: "false",
    });
    const applyRouteBtn = el("button", { type: "submit", class: "sc-rp-btn sc-rp-btn-primary" }, "Apply");
    const unresolvedNote = el("p", { class: "sc-rp-warn", hidden: true });
    const typedRouteForm = el("form", { class: "sc-rp-row-form" }, routeStringInput, applyRouteBtn);
    typedRouteForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = routeStringInput.value.trim();
        if (!text)
            return;
        const parsed = parseTypedRoute(text, data, getFilter());
        unresolvedTokens = parsed.unresolved;
        if (parsed.points.length > 0) {
            plan = { ...plan, points: parsed.points };
            airwayMeaByLeg = parsed.airwayMeaByLeg;
            airwayNameByLeg = parsed.airwayNameByLeg;
            sidName = "";
            starName = "";
            iapName = "";
            recompute({ frameCamera: true });
            announce(`Route updated with ${parsed.points.length} waypoints.`);
        }
        else {
            renderUnresolved();
            announce("No valid route points found.");
        }
    });
    function renderUnresolved() {
        if (unresolvedTokens.length === 0) {
            unresolvedNote.hidden = true;
            unresolvedNote.textContent = "";
            return;
        }
        unresolvedNote.hidden = false;
        unresolvedNote.textContent = `Unresolved tokens: ${unresolvedTokens.join(", ")}`;
    }
    // 2. Facility Search / Autocomplete + D-3 Modified B Filter Toggles
    const searchInput = el("input", {
        type: "search",
        class: "sc-rp-input",
        placeholder: "Add airport, FAA LID, or fix...",
        "aria-label": "Search landing facilities or waypoints",
        autocomplete: "off",
        spellcheck: "false",
    });
    const searchResults = el("div", { class: "sc-rp-search-list", role: "listbox", hidden: true });
    const makeFilterCheck = (label, key) => {
        const box = el("input", { type: "checkbox" });
        box.checked = Boolean(getFilter()[key]);
        box.addEventListener("change", () => {
            plan = {
                ...plan,
                facilityFilter: {
                    ...getFilter(),
                    [key]: box.checked,
                },
            };
            persistDraft();
            renderSearchResults();
            announce(`${label} filter ${box.checked ? "enabled" : "disabled"}.`);
        });
        return {
            box,
            el: el("label", { class: "sc-rp-filter-pill" }, box, el("span", {}, label)),
        };
    };
    const filterPrivate = makeFilterCheck("Private", "includePrivate");
    const filterHeliports = makeFilterCheck("Heliports", "includeHeliports");
    const filterOther = makeFilterCheck("Other", "includeOther");
    const filterMilitary = makeFilterCheck("Military", "includeMilitary");
    const filterBar = el("div", { class: "sc-rp-filters", role: "group", "aria-label": "Facility visibility filters" }, el("span", { class: "sc-rp-filter-note" }, "Public airports default:"), filterPrivate.el, filterHeliports.el, filterOther.el, filterMilitary.el);
    function renderSearchResults() {
        const q = searchInput.value.trim();
        if (!q) {
            searchResults.hidden = true;
            searchResults.replaceChildren();
            return;
        }
        const near = plan.points.length > 0 ? plan.points[plan.points.length - 1] : null;
        const hits = searchRoutePoints(q, data, {
            filter: getFilter(),
            limit: 10,
            includeWaypoints: true,
            near,
        });
        searchResults.replaceChildren();
        if (hits.length === 0) {
            searchResults.append(el("p", { class: "sc-rp-empty" }, "No matching facilities or fixes."));
            searchResults.hidden = false;
            return;
        }
        for (const pt of hits) {
            const badges = facilityBadgesOf(pt);
            const badgeNodes = badges.map((b) => el("span", { class: "sc-rp-badge sc-rp-badge-warn" }, b));
            const rowBtn = el("button", { type: "button", role: "option", class: "sc-rp-search-item" }, el("b", { class: "sc-rp-code" }, pt.id || pt.name), el("span", { class: "sc-rp-label" }, pt.name), ...badgeNodes);
            if (pt.accessWarning)
                rowBtn.title = pt.accessWarning;
            rowBtn.addEventListener("click", () => {
                appendPoint(pt);
                searchInput.value = "";
                searchResults.hidden = true;
            });
            searchResults.append(rowBtn);
        }
        searchResults.hidden = false;
    }
    searchInput.addEventListener("input", renderSearchResults);
    // 3. Waypoint List & Quick Actions
    const waypointList = el("ol", { class: "sc-rp-waypoints", "aria-label": "Route waypoints" });
    const reverseBtn = el("button", { type: "button", class: "sc-rp-btn" }, "Reverse");
    const clearBtn = el("button", { type: "button", class: "sc-rp-btn" }, "Clear");
    const flyBtn = el("button", { type: "button", class: "sc-rp-btn sc-rp-btn-primary" }, "Fly route");
    const copyLinkBtn = el("button", { type: "button", class: "sc-rp-btn" }, "Copy link");
    const actionRow = el("div", { class: "sc-rp-actions" }, reverseBtn, clearBtn, flyBtn, copyLinkBtn);
    reverseBtn.addEventListener("click", () => {
        if (plan.points.length < 2)
            return;
        plan = { ...plan, points: [...plan.points].reverse() };
        airwayMeaByLeg = [];
        airwayNameByLeg = [];
        sidName = "";
        starName = "";
        iapName = "";
        recompute();
        announce("Route reversed.");
    });
    clearBtn.addEventListener("click", () => clearRoute());
    flyBtn.addEventListener("click", () => startWalkthrough());
    copyLinkBtn.addEventListener("click", () => void copyShareLink());
    // 4. Procedure Join Selector (SID / STAR / IAP + Transition) & D-6 Alerts
    const sidSelect = el("select", { class: "sc-rp-select", "aria-label": "Departure procedure (SID)" });
    const starSelect = el("select", { class: "sc-rp-select", "aria-label": "Arrival procedure (STAR)" });
    const iapSelect = el("select", { class: "sc-rp-select", "aria-label": "Instrument approach (IAP)" });
    const transInput = el("input", {
        type: "text",
        class: "sc-rp-input sc-rp-input-sm",
        placeholder: "Optional transition fix",
        "aria-label": "Procedure transition fix",
    });
    const procAlertBox = el("div", { class: "sc-rp-proc-alerts", hidden: true });
    const procSection = el("details", { class: "sc-rp-section" }, el("summary", {}, "Procedures (SID / STAR / IAP)"), el("div", { class: "sc-rp-grid-2" }, el("label", { class: "sc-rp-field" }, el("span", {}, "SID"), sidSelect), el("label", { class: "sc-rp-field" }, el("span", {}, "STAR"), starSelect), el("label", { class: "sc-rp-field" }, el("span", {}, "Approach"), iapSelect), el("label", { class: "sc-rp-field" }, el("span", {}, "Transition"), transInput)), procAlertBox);
    const onProcChange = () => {
        sidName = sidSelect.value;
        starName = starSelect.value;
        iapName = iapSelect.value;
        transitionName = transInput.value.trim().toUpperCase();
        void refreshProcedureJoins();
    };
    sidSelect.addEventListener("change", onProcChange);
    starSelect.addEventListener("change", onProcChange);
    iapSelect.addEventListener("change", onProcChange);
    transInput.addEventListener("change", onProcChange);
    // 5. D-4 Flight Rules, Cruise Altitude, Wind & Performance Controls
    const vfrBtn = el("button", { type: "button", class: "sc-rp-seg-btn", "aria-pressed": "true" }, "VFR");
    const ifrBtn = el("button", { type: "button", class: "sc-rp-seg-btn", "aria-pressed": "false" }, "IFR");
    const rulesGroup = el("div", { class: "sc-rp-seg", role: "group", "aria-label": "Flight rules" }, vfrBtn, ifrBtn);
    const cruiseInput = el("input", { type: "number", class: "sc-rp-input", min: "500", max: "45000", step: "500", "aria-label": "Cruise altitude feet MSL" });
    const windDirInput = el("input", { type: "number", class: "sc-rp-input", min: "0", max: "360", step: "10", "aria-label": "Wind direction degrees true" });
    const windKtInput = el("input", { type: "number", class: "sc-rp-input", min: "0", max: "200", step: "5", "aria-label": "Wind speed knots" });
    const altRuleNote = el("div", { class: "sc-rp-rule-note", hidden: true });
    const presetSelect = el("select", { class: "sc-rp-select", "aria-label": "Educational aircraft performance preset" });
    presetSelect.append(el("option", { value: "" }, "Custom performance"));
    for (const id of Object.keys(PERFORMANCE_PRESETS)) {
        presetSelect.append(el("option", { value: id }, PERFORMANCE_PRESETS[id].label));
    }
    const makePerfInput = (label, min, max, step) => {
        const inp = el("input", { type: "number", class: "sc-rp-input", min: String(min), max: String(max), step, "aria-label": label });
        return {
            inp,
            field: el("label", { class: "sc-rp-field" }, el("span", {}, label), inp),
        };
    };
    const climbFpmIn = makePerfInput("Climb FPM", ROUTE_PERFORMANCE_LIMITS.climbRateFpm[0], ROUTE_PERFORMANCE_LIMITS.climbRateFpm[1], "50");
    const climbTasIn = makePerfInput("Climb TAS (KT)", ROUTE_PERFORMANCE_LIMITS.climbTasKt[0], ROUTE_PERFORMANCE_LIMITS.climbTasKt[1], "5");
    const climbGphIn = makePerfInput("Climb GPH", ROUTE_PERFORMANCE_LIMITS.climbGph[0], ROUTE_PERFORMANCE_LIMITS.climbGph[1], "0.5");
    const cruiseTasIn = makePerfInput("Cruise TAS (KT)", ROUTE_PERFORMANCE_LIMITS.cruiseTasKt[0], ROUTE_PERFORMANCE_LIMITS.cruiseTasKt[1], "5");
    const cruiseGphIn = makePerfInput("Cruise GPH", ROUTE_PERFORMANCE_LIMITS.cruiseGph[0], ROUTE_PERFORMANCE_LIMITS.cruiseGph[1], "0.5");
    const descFpmIn = makePerfInput("Descent FPM", ROUTE_PERFORMANCE_LIMITS.descentRateFpm[0], ROUTE_PERFORMANCE_LIMITS.descentRateFpm[1], "50");
    const descTasIn = makePerfInput("Descent TAS (KT)", ROUTE_PERFORMANCE_LIMITS.descentTasKt[0], ROUTE_PERFORMANCE_LIMITS.descentTasKt[1], "5");
    const descGphIn = makePerfInput("Descent GPH", ROUTE_PERFORMANCE_LIMITS.descentGph[0], ROUTE_PERFORMANCE_LIMITS.descentGph[1], "0.5");
    const reserveMinIn = makePerfInput("Reserve (min)", ROUTE_PERFORMANCE_LIMITS.reserveMin[0], ROUTE_PERFORMANCE_LIMITS.reserveMin[1], "5");
    const perfDetails = el("details", { class: "sc-rp-section" }, el("summary", {}, "Aircraft performance (climb / cruise / descent)"), el("p", { class: "sc-rp-hint" }, PRESET_NOTE), el("label", { class: "sc-rp-field" }, el("span", {}, "Educational preset"), presetSelect), el("div", { class: "sc-rp-grid-3" }, climbFpmIn.field, climbTasIn.field, climbGphIn.field, cruiseTasIn.field, cruiseGphIn.field, reserveMinIn.field, descFpmIn.field, descTasIn.field, descGphIn.field));
    const setRules = (rules) => {
        plan = { ...plan, rules };
        syncControlsFromPlan();
        recompute();
    };
    vfrBtn.addEventListener("click", () => setRules("vfr"));
    ifrBtn.addEventListener("click", () => setRules("ifr"));
    const applyFlightInputs = () => {
        const cur = getPerformance();
        const nextPerf = {
            climbRateFpm: clampNum(climbFpmIn.inp.value, cur.climbRateFpm, ...ROUTE_PERFORMANCE_LIMITS.climbRateFpm),
            climbTasKt: clampNum(climbTasIn.inp.value, cur.climbTasKt, ...ROUTE_PERFORMANCE_LIMITS.climbTasKt),
            climbGph: clampNum(climbGphIn.inp.value, cur.climbGph, ...ROUTE_PERFORMANCE_LIMITS.climbGph),
            cruiseTasKt: clampNum(cruiseTasIn.inp.value, cur.cruiseTasKt, ...ROUTE_PERFORMANCE_LIMITS.cruiseTasKt),
            cruiseGph: clampNum(cruiseGphIn.inp.value, cur.cruiseGph, ...ROUTE_PERFORMANCE_LIMITS.cruiseGph),
            descentRateFpm: clampNum(descFpmIn.inp.value, cur.descentRateFpm, ...ROUTE_PERFORMANCE_LIMITS.descentRateFpm),
            descentTasKt: clampNum(descTasIn.inp.value, cur.descentTasKt, ...ROUTE_PERFORMANCE_LIMITS.descentTasKt),
            descentGph: clampNum(descGphIn.inp.value, cur.descentGph, ...ROUTE_PERFORMANCE_LIMITS.descentGph),
            reserveMin: clampNum(reserveMinIn.inp.value, cur.reserveMin, ...ROUTE_PERFORMANCE_LIMITS.reserveMin),
        };
        plan = {
            ...plan,
            cruiseFt: Math.round(clampNum(cruiseInput.value, plan.cruiseFt, -1000, 60000)),
            windDirDeg: Math.round(clampNum(windDirInput.value, plan.windDirDeg, 0, 360)) % 360,
            windKt: clampNum(windKtInput.value, plan.windKt, 0, 300),
            tasKt: nextPerf.cruiseTasKt,
            gph: nextPerf.cruiseGph,
            climbFpm: nextPerf.climbRateFpm,
            descentFpm: nextPerf.descentRateFpm,
            performance: nextPerf,
        };
        recompute();
    };
    for (const inp of [
        cruiseInput,
        windDirInput,
        windKtInput,
        climbFpmIn.inp,
        climbTasIn.inp,
        climbGphIn.inp,
        cruiseTasIn.inp,
        cruiseGphIn.inp,
        descFpmIn.inp,
        descTasIn.inp,
        descGphIn.inp,
        reserveMinIn.inp,
    ]) {
        inp.addEventListener("change", applyFlightInputs);
    }
    presetSelect.addEventListener("change", () => {
        const id = presetSelect.value;
        if (!id || !Object.hasOwn(PERFORMANCE_PRESETS, id))
            return;
        const p = PERFORMANCE_PRESETS[id].performance;
        plan = {
            ...plan,
            tasKt: p.cruiseTasKt,
            gph: p.cruiseGph,
            climbFpm: p.climbRateFpm,
            descentFpm: p.descentRateFpm,
            performance: { ...p },
        };
        syncControlsFromPlan();
        recompute();
        announce(`Applied ${PERFORMANCE_PRESETS[id].label}. ${PRESET_NOTE}`);
    });
    const flightBar = el("div", { class: "sc-rp-section sc-rp-flight-bar" }, el("div", { class: "sc-rp-grid-4" }, el("div", { class: "sc-rp-field" }, el("span", {}, "Rules"), rulesGroup), el("label", { class: "sc-rp-field" }, el("span", {}, "Cruise ft"), cruiseInput), el("label", { class: "sc-rp-field" }, el("span", {}, "Wind deg"), windDirInput), el("label", { class: "sc-rp-field" }, el("span", {}, "Wind kt"), windKtInput)), altRuleNote);
    // Compact summary strip at top of Plan view.
    const quickSummary = el("div", { class: "sc-rp-summary-strip", hidden: true });
    const planFooter = el("p", { class: "sc-rp-disclaimer" }, PROFILE_DISCLAIMER);
    planView.append(typedRouteForm, unresolvedNote, searchInput, filterBar, searchResults, actionRow, quickSummary, waypointList, procSection, flightBar, perfDetails, planFooter);
    // --- Helper Logic ---
    function syncControlsFromPlan() {
        const f = getFilter();
        filterPrivate.box.checked = f.includePrivate;
        filterHeliports.box.checked = f.includeHeliports;
        filterOther.box.checked = f.includeOther;
        filterMilitary.box.checked = f.includeMilitary;
        vfrBtn.setAttribute("aria-pressed", String(plan.rules === "vfr"));
        ifrBtn.setAttribute("aria-pressed", String(plan.rules === "ifr"));
        cruiseInput.value = String(plan.cruiseFt);
        windDirInput.value = String(plan.windDirDeg);
        windKtInput.value = String(plan.windKt);
        const perf = getPerformance();
        climbFpmIn.inp.value = String(perf.climbRateFpm);
        climbTasIn.inp.value = String(perf.climbTasKt);
        climbGphIn.inp.value = String(perf.climbGph);
        cruiseTasIn.inp.value = String(perf.cruiseTasKt);
        cruiseGphIn.inp.value = String(perf.cruiseGph);
        descFpmIn.inp.value = String(perf.descentRateFpm);
        descTasIn.inp.value = String(perf.descentTasKt);
        descGphIn.inp.value = String(perf.descentGph);
        reserveMinIn.inp.value = String(perf.reserveMin);
        let matchedPreset = "";
        for (const id of Object.keys(PERFORMANCE_PRESETS)) {
            const pp = PERFORMANCE_PRESETS[id].performance;
            if (pp.climbRateFpm === perf.climbRateFpm &&
                pp.cruiseTasKt === perf.cruiseTasKt &&
                pp.cruiseGph === perf.cruiseGph &&
                pp.descentRateFpm === perf.descentRateFpm) {
                matchedPreset = id;
                break;
            }
        }
        presetSelect.value = matchedPreset;
    }
    function populateProcedureSelectors() {
        const fillSelect = (sel, items, selected, emptyLabel) => {
            sel.replaceChildren(el("option", { value: "" }, emptyLabel));
            for (const name of items) {
                sel.append(el("option", { value: name }, name));
            }
            sel.value = items.includes(selected) ? selected : "";
            sel.disabled = items.length === 0;
        };
        const depId = plan.points[0]?.kind === "airport" ? (plan.points[0].id ?? plan.points[0].name) : null;
        const destPt = plan.points.length >= 2 ? plan.points[plan.points.length - 1] : null;
        const destId = destPt?.kind === "airport" ? (destPt.id ?? destPt.name) : null;
        const depApt = depId ? data.airports.find((a) => a.id.toUpperCase() === depId.toUpperCase()) : undefined;
        const destApt = destId ? data.airports.find((a) => a.id.toUpperCase() === destId.toUpperCase()) : undefined;
        const sids = depApt ? depApt.procedures.filter((p) => p.type === "SID").map((p) => p.name) : [];
        const stars = destApt ? destApt.procedures.filter((p) => p.type === "STAR").map((p) => p.name) : [];
        const iaps = destApt ? destApt.procedures.filter((p) => p.type === "IAP").map((p) => p.name) : [];
        fillSelect(sidSelect, sids, sidName, depApt ? "None" : "Pick departure airport");
        fillSelect(starSelect, stars, starName, destApt ? "None" : "Pick destination airport");
        fillSelect(iapSelect, iaps, iapName, destApt ? "None" : "Pick destination airport");
        sidName = sidSelect.value;
        starName = starSelect.value;
        iapName = iapSelect.value;
    }
    async function refreshProcedureJoins() {
        if (destroyed)
            return false;
        const mine = ++joinTicket;
        if (!sidName && !starName && !iapName) {
            joinedResult = null;
            recomputeCore();
            return true;
        }
        const depId = plan.points[0]?.kind === "airport" ? (plan.points[0].id ?? plan.points[0].name) : null;
        const destPt = plan.points.length >= 2 ? plan.points[plan.points.length - 1] : null;
        const destId = destPt?.kind === "airport" ? (destPt.id ?? destPt.name) : null;
        const [depProcs, destProcs] = await Promise.all([
            depId && sidName ? c.procedures(depId) : Promise.resolve([]),
            destId && (starName || iapName) ? c.procedures(destId) : Promise.resolve([]),
        ]);
        if (destroyed || mine !== joinTicket || c.signal?.aborted)
            return false;
        const sid = sidName ? depProcs.find((p) => p.name === sidName && p.type === "SID") ?? null : null;
        const star = starName ? destProcs.find((p) => p.name === starName && p.type === "STAR") ?? null : null;
        const iap = iapName ? destProcs.find((p) => p.name === iapName && p.type === "IAP") ?? null : null;
        if (!sid && !star && !iap) {
            joinedResult = null;
        }
        else {
            joinedResult = joinRouteProcedures(plan, { sid, star, iap }, {
                data,
                grid: view.dem(),
                maxGrid: view.maxDem(),
                performance: getPerformance(),
                ...(transitionName ? { transition: transitionName } : {}),
            });
        }
        recomputeCore();
        return true;
    }
    function renderProcedureAlerts() {
        procAlertBox.replaceChildren();
        const alerts = [];
        if (latestIllustrative) {
            const box = el("div", {
                class: `sc-rp-alert ${latestIllustrative.hasTerrainConflict ? "sc-rp-alert-danger" : "sc-rp-alert-info"}`,
            });
            box.append(el("strong", {}, ILLUSTRATIVE_CLIMB_LABEL));
            if (latestIllustrative.unknownConstraintFixes.length > 0) {
                box.append(el("span", {}, ` Unconstrained fixes (altitudes not published): ${latestIllustrative.unknownConstraintFixes.join(", ")}.`));
            }
            if (latestIllustrative.hasTerrainConflict) {
                box.append(el("span", { class: "sc-rp-conflict-text" }, " Terrain conflict detected along illustrative climb. Verify published ODP / climb gradient."));
            }
            alerts.push(box);
        }
        if (joinedResult && joinedResult.conditionalLegs.length > 0) {
            alerts.push(el("p", { class: "sc-rp-hint" }, `Attached procedures include ${joinedResult.conditionalLegs.length} conditional leg(s) (headings/vectors/altitude terminations).`));
        }
        if (joinedResult && joinedResult.notes.length > 0) {
            for (const note of joinedResult.notes) {
                alerts.push(el("p", { class: "sc-rp-hint" }, note));
            }
        }
        procAlertBox.hidden = alerts.length === 0;
        procAlertBox.append(...alerts);
    }
    function renderWaypoints() {
        waypointList.replaceChildren();
        if (plan.points.length === 0) {
            waypointList.append(el("li", { class: "sc-rp-empty" }, `Type a route (${routeExample}), search above, or press Add point to tap the map.`));
            return;
        }
        plan.points.forEach((pt, idx) => {
            const role = idx === 0 ? "DEP" : idx === plan.points.length - 1 && plan.points.length > 1 ? "DEST" : "WPT";
            const badges = facilityBadgesOf(pt);
            const focusBtn = el("button", { type: "button", class: "sc-rp-wpt-main", "aria-label": `Focus ${pt.id || pt.name}` }, el("span", { class: `sc-rp-role sc-rp-role-${role.toLowerCase()}` }, role), el("b", { class: "sc-rp-code" }, pt.id || pt.name), ...(pt.id && pt.name && pt.id !== pt.name ? [el("span", { class: "sc-rp-wpt-name" }, pt.name)] : []), ...badges.map((b) => el("span", { class: "sc-rp-badge sc-rp-badge-warn" }, b)));
            focusBtn.addEventListener("click", () => view.focusPoint(pt.lat, pt.lon, pt.elevFt));
            const upBtn = el("button", { type: "button", class: "sc-rp-icon-btn", "aria-label": `Move ${pt.id || pt.name} up`, disabled: idx === 0 }, "↑");
            const downBtn = el("button", { type: "button", class: "sc-rp-icon-btn", "aria-label": `Move ${pt.id || pt.name} down`, disabled: idx === plan.points.length - 1 }, "↓");
            const delBtn = el("button", { type: "button", class: "sc-rp-icon-btn", "aria-label": `Remove ${pt.id || pt.name}` }, "×");
            upBtn.addEventListener("click", () => movePoint(idx, idx - 1));
            downBtn.addEventListener("click", () => movePoint(idx, idx + 1));
            delBtn.addEventListener("click", () => removePoint(idx));
            const row = el("li", { class: "sc-rp-wpt-row" }, focusBtn, el("div", { class: "sc-rp-wpt-btns" }, upBtn, downBtn, delBtn));
            if (pt.accessWarning) {
                row.append(el("p", { class: "sc-rp-access-warn" }, pt.accessWarning));
            }
            waypointList.append(row);
        });
    }
    function renderQuickSummary() {
        quickSummary.replaceChildren();
        if (!latestPlanned || latestPlanned.legs.length === 0) {
            quickSummary.hidden = true;
            return;
        }
        const nav = latestPlanned.navlog;
        quickSummary.hidden = false;
        if (nav.noSolution) {
            quickSummary.append(el("p", { class: "sc-rp-alert sc-rp-alert-danger" }, "No solution (headwind >= TAS). Reduce wind or increase TAS."));
        }
        const items = [
            ["Dist", `${nav.totalDistNm.toFixed(1)} NM`],
            ["ETE", formatMinutes(nav.totalEteMin)],
            ["Fuel", nav.totalFuelGal !== null ? `${nav.totalFuelGal.toFixed(1)} gal` : "--"],
            ["Crossings", String(latestCrossings.length)],
        ];
        const grid = el("div", { class: "sc-rp-stat-row" });
        for (const [k, v] of items) {
            grid.append(el("div", { class: "sc-rp-stat" }, el("span", {}, k), el("b", {}, v)));
        }
        quickSummary.append(grid);
        if (!nav.cruiseReached && nav.peakAltFt !== null) {
            quickSummary.append(el("p", { class: "sc-rp-hint" }, `Short hop: cruise altitude not reached (peak ${Math.round(nav.peakAltFt).toLocaleString("en-US")} ft MSL).`));
        }
        // 14 CFR 91.159 / 91.179 check on primary leg.
        const check = latestPlanned.legs[0]?.altitudeCheck;
        altRuleNote.replaceChildren();
        if (check && check.note) {
            altRuleNote.hidden = false;
            altRuleNote.append(el("span", {}, check.note));
            if (!check.ok && check.suggestedFt !== null) {
                const fixBtn = el("button", { type: "button", class: "sc-rp-link-btn" }, `Use ${check.suggestedFt.toLocaleString("en-US")} ft`);
                fixBtn.addEventListener("click", () => {
                    plan = { ...plan, cruiseFt: check.suggestedFt };
                    syncControlsFromPlan();
                    recompute();
                });
                altRuleNote.append(" ", fixBtn);
            }
        }
        else {
            altRuleNote.hidden = true;
        }
    }
    function renderNavlog() {
        navlogView.replaceChildren();
        if (!latestPlanned || latestPlanned.legs.length === 0) {
            navlogView.append(el("p", { class: "sc-rp-empty" }, "Add at least two waypoints to compute a navigation log."));
            return;
        }
        const nav = latestPlanned.navlog;
        if (nav.noSolution) {
            navlogView.append(el("p", { class: "sc-rp-alert sc-rp-alert-danger" }, "No solution (headwind >= TAS). Wind exceeds aircraft climb, cruise, or descent TAS."));
        }
        const summary = el("div", { class: "sc-rp-nav-summary" }, el("div", { class: "sc-rp-stat" }, el("span", {}, "Total Dist"), el("b", {}, `${nav.totalDistNm.toFixed(1)} NM`)), el("div", { class: "sc-rp-stat" }, el("span", {}, "Total ETE"), el("b", {}, formatMinutes(nav.totalEteMin))), el("div", { class: "sc-rp-stat" }, el("span", {}, "Trip Fuel"), el("b", {}, nav.tripFuelGal !== null ? `${nav.tripFuelGal.toFixed(1)} gal` : "--")), el("div", { class: "sc-rp-stat" }, el("span", {}, "Reserve"), el("b", {}, nav.reserveFuelGal !== null ? `${nav.reserveFuelGal.toFixed(1)} gal` : "--")), el("div", { class: "sc-rp-stat" }, el("span", {}, "Total Fuel"), el("b", {}, nav.totalFuelGal !== null ? `${nav.totalFuelGal.toFixed(1)} gal` : "--")));
        navlogView.append(summary);
        const phaseNote = nav.cruiseReached
            ? `TOC ${nav.toc ? `${nav.toc.nm.toFixed(1)} NM (${Math.round(nav.toc.altFt).toLocaleString("en-US")} ft)` : "n/a"} · TOD ${nav.tod ? `${nav.tod.nm.toFixed(1)} NM` : "n/a"}`
            : `Cruise not reached; peak ${nav.peakAltFt !== null ? `${Math.round(nav.peakAltFt).toLocaleString("en-US")} ft MSL` : "--"}`;
        navlogView.append(el("p", { class: "sc-rp-hint" }, phaseNote));
        const table = el("table", { class: "sc-rp-table" });
        const thead = el("thead", {}, el("tr", {}, el("th", {}, "Leg"), el("th", {}, "Crs"), el("th", {}, "Hdg / WCA"), el("th", {}, "GS"), el("th", {}, "Dist"), el("th", {}, "ETE"), el("th", {}, "Fuel"), el("th", {}, "MEA"), el("th", {}, "Airspace")));
        const tbody = el("tbody");
        for (const leg of nav.legs) {
            const fromLbl = leg.from.id || leg.from.name;
            const toLbl = leg.to.id || leg.to.name;
            const crsText = leg.magCourseDeg !== null
                ? `${formatCourse(leg.magCourseDeg)}M / ${formatCourse(leg.trueCourseDeg)}T`
                : `${formatCourse(leg.trueCourseDeg)}T`;
            const wcaText = leg.windCorrectionDeg === null
                ? "No sol"
                : `${formatHeading(leg.headingDeg, leg.headingRef)} (${leg.windCorrectionDeg >= 0 ? "+" : ""}${Math.round(leg.windCorrectionDeg)}°)`;
            const airspaceNames = leg.enteredAirspace.map((a) => `${a.name} (${a.kind})`).join(", ") || "None";
            tbody.append(el("tr", { class: leg.noSolution ? "sc-rp-tr-warn" : undefined }, el("td", {}, `${fromLbl} -> ${toLbl}${leg.airwayName ? ` (${leg.airwayName})` : ""}`), el("td", { class: "sc-rp-mono" }, crsText), el("td", { class: "sc-rp-mono" }, wcaText), el("td", { class: "sc-rp-mono" }, leg.gsKt !== null ? `${Math.round(leg.gsKt)} kt` : "--"), el("td", { class: "sc-rp-mono" }, `${leg.distNm.toFixed(1)}`), el("td", { class: "sc-rp-mono" }, formatMinutes(leg.eteMin)), el("td", { class: "sc-rp-mono" }, leg.fuelGal !== null ? `${leg.fuelGal.toFixed(1)}` : "--"), el("td", { class: "sc-rp-mono" }, leg.meaFt !== null ? `${leg.meaFt.toLocaleString("en-US")}` : "--"), el("td", {}, airspaceNames)));
        }
        table.append(thead, tbody);
        navlogView.append(el("div", { class: "sc-rp-table-wrap" }, table));
        navlogView.append(el("p", { class: "sc-rp-disclaimer" }, `${PRESET_NOTE} ${PROFILE_DISCLAIMER}`));
    }
    function renderProfile() {
        profileView.replaceChildren();
        if (!latestProfile || latestProfile.samples.length < 2) {
            profileView.append(el("p", { class: "sc-rp-empty" }, "Add at least two waypoints to view the vertical terrain and airspace profile."), el("p", { class: "sc-rp-disclaimer" }, PROFILE_DISCLAIMER));
            return;
        }
        const readout = el("div", { class: "sc-rp-profile-readout", "aria-live": "polite" }, "Hover or tap profile to inspect clearance and focus 3D view.");
        const geom = buildRouteProfileGeometry(latestProfile, latestCrossings, { width: 380, height: 196, padLeft: 52, padRight: 20, padTop: 14, padBottom: 24 }, { illustrativeClimb: latestIllustrative });
        const svg = buildProfileSvg(geom, latestProfile.samples, {
            onHover: (smp) => {
                if (!smp) {
                    readout.textContent = "Hover or tap profile to inspect clearance and focus 3D view.";
                    return;
                }
                readout.textContent =
                    `${smp.distNm.toFixed(1)} NM · Plan ${Math.round(smp.plannedFt).toLocaleString("en-US")} ft · ` +
                        `Terrain ${Math.round(smp.maxGroundFt).toLocaleString("en-US")} ft · ` +
                        `Clr ${Math.round(smp.clearanceFt).toLocaleString("en-US")} ft (${smp.phase})`;
            },
            onSelect: (smp) => {
                view.focusPoint(smp.lat, smp.lon, smp.plannedFt, 16);
                announce(`Focused 3D view at ${smp.distNm.toFixed(1)} nautical miles.`);
            },
        });
        profileView.append(readout, svg);
        // Legend row
        const legend = el("div", { class: "sc-rp-legend" }, el("span", { class: "sc-rp-leg-item sc-rp-leg-plan" }, "Planned path"), el("span", { class: "sc-rp-leg-item sc-rp-leg-terr" }, "Terrain / max DEM"), ...(geom.meaSegments.length > 0 ? [el("span", { class: "sc-rp-leg-item sc-rp-leg-mea" }, "Airway MEA")] : []), ...(geom.illustrativeClimb
            ? [el("span", { class: "sc-rp-leg-item sc-rp-leg-ill" }, ILLUSTRATIVE_CLIMB_LABEL)]
            : []));
        profileView.append(legend);
        if (latestProfile.hasTerrainWarning) {
            const warnList = el("div", { class: "sc-rp-alert sc-rp-alert-danger" });
            warnList.append(el("strong", {}, `Low terrain clearance (${Math.round(latestProfile.minClearanceFt).toLocaleString("en-US")} ft min): `), el("span", {}, `${latestProfile.terrainWarnings.length} segment(s) below 1,000 ft AGL.`));
            profileView.append(warnList);
        }
        if (geom.illustrativeClimb?.hasTerrainConflict) {
            profileView.append(el("p", { class: "sc-rp-alert sc-rp-alert-danger" }, `${ILLUSTRATIVE_CLIMB_LABEL}: terrain conflict detected on unconstrained SID climb.`));
        }
        profileView.append(el("p", { class: "sc-rp-disclaimer" }, `${PROFILE_DISCLAIMER} ${TERRAIN_DISCLAIMER}`));
    }
    function renderSaved() {
        savedView.replaceChildren();
        const defaultName = plan.points.length >= 2
            ? `${plan.points[0].id || plan.points[0].name} to ${plan.points[plan.points.length - 1].id || plan.points[plan.points.length - 1].name}`
            : "";
        const nameInput = el("input", {
            type: "text",
            class: "sc-rp-input",
            placeholder: "Route name (stored offline)",
            "aria-label": "Save route name",
        });
        nameInput.value = defaultName;
        const saveBtn = el("button", { type: "submit", class: "sc-rp-btn sc-rp-btn-primary", disabled: plan.points.length < 1 }, "Save offline");
        const saveForm = el("form", { class: "sc-rp-row-form" }, nameInput, saveBtn);
        saveForm.addEventListener("submit", (e) => {
            e.preventDefault();
            if (plan.points.length < 1)
                return;
            const res = saveRoute({
                name: nameInput.value.trim() || defaultName || "Saved Route",
                areaId,
                plan,
            }, storage);
            if (res.ok && res.route) {
                showStatus(`Saved "${res.route.name}" offline.`);
                renderSaved();
            }
            else {
                showStatus(`Could not save route (${res.error ?? "storage error"}).`);
            }
        });
        savedView.append(saveForm);
        const savedList = listSavedRoutes(storage);
        if (savedList.length === 0) {
            savedView.append(el("p", { class: "sc-rp-empty" }, "No routes saved on this device yet."));
            return;
        }
        const ul = el("ul", { class: "sc-rp-saved-list" });
        for (const item of savedList) {
            ul.append(renderSavedRow(item));
        }
        savedView.append(ul);
    }
    function renderSavedRow(item) {
        const loadBtn = el("button", { type: "button", class: "sc-rp-saved-load" }, el("b", {}, item.name), el("span", { class: "sc-rp-saved-meta" }, `${item.plan.points.map((p) => p.id || p.name).join(" -> ")} · ${item.plan.rules.toUpperCase()} ${item.plan.cruiseFt.toLocaleString("en-US")} ft`));
        loadBtn.addEventListener("click", () => {
            setPlan(item.plan);
            setActiveTab("plan");
            showStatus(`Loaded "${item.name}".`);
        });
        const renameBtn = el("button", { type: "button", class: "sc-rp-icon-btn", "aria-label": `Rename ${item.name}` }, "✎");
        const delBtn = el("button", { type: "button", class: "sc-rp-icon-btn", "aria-label": `Delete ${item.name}` }, "×");
        const li = el("li", { class: "sc-rp-saved-row" }, loadBtn, el("div", { class: "sc-rp-wpt-btns" }, renameBtn, delBtn));
        renameBtn.addEventListener("click", () => {
            const inp = el("input", { type: "text", class: "sc-rp-input sc-rp-input-sm", "aria-label": "New route name" });
            inp.value = item.name;
            const okBtn = el("button", { type: "submit", class: "sc-rp-btn sc-rp-btn-primary" }, "Save");
            const cancelBtn = el("button", { type: "button", class: "sc-rp-btn" }, "Cancel");
            const form = el("form", { class: "sc-rp-row-form" }, inp, okBtn, cancelBtn);
            form.addEventListener("submit", (e) => {
                e.preventDefault();
                const nextName = inp.value.trim();
                if (nextName)
                    renameSavedRoute(item.id, nextName, storage);
                renderSaved();
            });
            cancelBtn.addEventListener("click", () => renderSaved());
            li.replaceChildren(form);
            inp.focus();
        });
        delBtn.addEventListener("click", () => {
            deleteSavedRoute(item.id, storage);
            renderSaved();
            announce(`Deleted saved route ${item.name}.`);
        });
        return li;
    }
    let statusTimer = null;
    function showStatus(msg) {
        statusLine.textContent = msg;
        statusLine.hidden = false;
        announce(msg);
        if (statusTimer)
            clearTimeout(statusTimer);
        statusTimer = setTimeout(() => {
            statusLine.hidden = true;
        }, 4500);
    }
    async function copyShareLink() {
        if (effectivePlan.points.length === 0) {
            showStatus("Add waypoints before copying a share link.");
            return;
        }
        const encoded = encodeRouteParam(effectivePlan);
        const shareUrl = new URL(location.href);
        shareUrl.searchParams.set("route", encoded);
        if (areaId && !shareUrl.searchParams.has("area")) {
            shareUrl.searchParams.set("area", areaId);
        }
        const text = shareUrl.href;
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                await navigator.clipboard.writeText(text);
                if (destroyed)
                    return;
                showStatus("Route link copied to clipboard.");
                return;
            }
        }
        catch {
            // Fall through to URL bar update.
        }
        if (destroyed)
            return;
        try {
            history.replaceState(null, "", shareUrl.search);
            showStatus("Route link updated in address bar.");
        }
        catch {
            showStatus("Route encoded in link parameter.");
        }
    }
    function persistDraft() {
        if (plan.points.length > 0)
            saveDraftRoute(plan, areaId, storage);
        else
            clearDraftRoute(storage);
    }
    function appendPoint(pt) {
        plan = { ...plan, points: [...plan.points, pt] };
        airwayMeaByLeg = [];
        airwayNameByLeg = [];
        recompute();
        announce(`Added ${pt.id || pt.name} to route.`);
    }
    function movePoint(from, to) {
        if (to < 0 || to >= plan.points.length)
            return;
        const pts = [...plan.points];
        const [moved] = pts.splice(from, 1);
        pts.splice(to, 0, moved);
        plan = { ...plan, points: pts };
        airwayMeaByLeg = [];
        airwayNameByLeg = [];
        recompute();
    }
    function removePoint(idx) {
        const removed = plan.points[idx];
        const pts = plan.points.filter((_, i) => i !== idx);
        plan = { ...plan, points: pts };
        airwayMeaByLeg = [];
        airwayNameByLeg = [];
        if (pts.length < 2) {
            sidName = "";
            starName = "";
            iapName = "";
        }
        recompute();
        if (removed)
            announce(`Removed ${removed.id || removed.name}.`);
    }
    function recompute(opts = {}) {
        if (destroyed)
            return;
        persistDraft();
        populateProcedureSelectors();
        if (sidName || starName || iapName) {
            void refreshProcedureJoins().then((applied) => {
                if (applied && opts.frameCamera && !destroyed && !c.signal?.aborted)
                    frameActiveRoute();
            });
        }
        else {
            joinTicket++;
            joinedResult = null;
            recomputeCore();
            if (opts.frameCamera)
                frameActiveRoute();
        }
    }
    function frameActiveRoute() {
        if (effectivePlan.points.length === 0)
            return;
        const pts = effectivePlan.points.map((p) => [p.lat, p.lon, p.elevFt ?? effectivePlan.cruiseFt]);
        if (pts.length === 1)
            view.focusPoint(pts[0][0], pts[0][1], pts[0][2], 25);
        else
            view.frameRoute(pts, 36);
    }
    function recomputeCore() {
        if (destroyed)
            return;
        effectivePlan = joinedResult ? joinedResult.plan : plan;
        latestIllustrative = joinedResult?.illustrativeClimb ?? null;
        if (effectivePlan.points.length >= 2) {
            const sampled = sampleRouteCrossings(effectivePlan, data, view.dem(), {
                maxGrid: view.maxDem(),
                airwayMeaByLeg: joinedResult ? undefined : airwayMeaByLeg,
                performance: getPerformance(),
                illustrativeClimb: latestIllustrative,
            });
            latestCrossings = sampled.crossings;
            latestProfile = sampled.profile;
            latestPlanned = planRoute(effectivePlan, {
                data,
                airwayMeaByLeg: joinedResult ? undefined : airwayMeaByLeg,
                airwayNameByLeg: joinedResult ? undefined : airwayNameByLeg,
                maxGroundByLeg: sampled.profile.maxGroundByLeg,
                performance: getPerformance(),
                crossings: sampled.crossings,
            });
        }
        else {
            latestCrossings = [];
            latestProfile = null;
            latestPlanned = null;
        }
        sync3DScene();
        renderUnresolved();
        renderWaypoints();
        renderQuickSummary();
        renderProcedureAlerts();
        flyBtn.disabled = effectivePlan.points.length < 2;
        reverseBtn.disabled = plan.points.length < 2;
        clearBtn.disabled = plan.points.length === 0;
        copyLinkBtn.disabled = effectivePlan.points.length === 0;
        if (activeTab === "navlog")
            renderNavlog();
        else if (activeTab === "profile")
            renderProfile();
        else if (activeTab === "saved")
            renderSaved();
    }
    function sync3DScene() {
        if (effectivePlan.points.length === 0) {
            view.setRouteOverlay(null);
            return;
        }
        if (latestProfile) {
            view.setRouteOverlay({
                plan: effectivePlan,
                profile: latestProfile,
                crossings: latestCrossings,
                illustrativeClimb: latestIllustrative,
                // D-5: Emphasize route-intersecting airspace while Route editing or Route walkthrough is active;
                // cleanly restore normal airspace appearance when exiting Route mode.
                emphasizeAirspace: open || wtActive,
            });
        }
        else {
            // Single point pin only (no legs yet), restore normal airspace appearance.
            const dummyProfile = {
                samples: [],
                tuples: [],
                maxGroundFt: effectivePlan.points[0].elevFt ?? data.ground,
                maxGroundByLeg: [],
                minClearanceFt: Infinity,
                terrainWarnings: [],
                hasTerrainWarning: false,
                notObstacleCheck: true,
                disclaimer: TERRAIN_DISCLAIMER,
                climbFtPerNm: 0,
                descentFtPerNm: 0,
                toc: null,
                tod: null,
                cruiseReached: false,
                peakAltFt: effectivePlan.cruiseFt,
                noSolution: false,
                sampleStepNm: 0.5,
                stepWidened: false,
            };
            view.setRouteOverlay({
                plan: effectivePlan,
                profile: dummyProfile,
                crossings: [],
                emphasizeAirspace: false,
            });
        }
    }
    // --- D-2 Explicit Add Point Map Picking ---
    function setAddPointMode(on) {
        if (addPointMode === on)
            return;
        addPointMode = on;
        addPointBtn.setAttribute("aria-pressed", String(on));
        fig.classList.toggle("sc-route-picking", on);
        pickBanner.hidden = !on;
        if (on) {
            view.tap((hit) => {
                const pt = snapMapPoint(hit.at[0], hit.at[1], data, getFilter());
                appendPoint(pt);
            });
            announce("Add point mode active. Tap map to insert a route waypoint.");
        }
        else {
            view.tap(null);
            announce("Add point mode off. Normal airspace inspection restored.");
        }
    }
    addPointBtn.addEventListener("click", () => setAddPointMode(!addPointMode));
    // --- Route Walkthrough Player (fly.ts + buildRouteWalkthroughSteps) ---
    function renderWalkthroughStep(idx) {
        if (!wtSteps.length)
            return;
        wtStepIdx = Math.max(0, Math.min(wtSteps.length - 1, idx));
        const step = wtSteps[wtStepIdx];
        wtElapsed = 0;
        const hdg = formatHeading(step.headingDeg, step.headingRef);
        wtCaption.textContent = `Leg ${wtStepIdx + 1}: ${step.fromName} to ${step.toName} (${step.distNm.toFixed(1)} NM, ${hdg}, ${Math.round(step.plannedFt).toLocaleString("en-US")} ft)`;
        const airspaceText = step.airspaceEntered.length > 0
            ? `Airspace: ${step.airspaceEntered.map((a) => `${a.name} (${a.kind})`).join(", ")}`
            : "Airspace: none entered";
        const warnText = step.terrainWarning ? " · Low terrain clearance warning (not an obstacle check)" : "";
        wtMeta.textContent = `${formatMinutes(step.timeMin)} · ${step.fuelGal !== null ? `${step.fuelGal.toFixed(1)} gal` : "--"} · ${airspaceText}${warnText}`;
        wtStepCount.textContent = `${wtStepIdx + 1}/${wtSteps.length}`;
        wtPrevBtn.disabled = wtStepIdx === 0;
        wtNextBtn.disabled = wtStepIdx === wtSteps.length - 1;
        // Frame antimeridian-safe bounds + drive 3D airplane along the leg's WGS84 geodesic line.
        const [s, w, n, e] = step.bounds;
        view.frameRoute([
            [s, w, step.plannedFt],
            [n, e, step.plannedFt],
            ...step.flightLine,
        ], 34);
        view.flyLine(step.flightLine, 0);
    }
    function tickWalkthrough(now) {
        if (!wtActive)
            return;
        const dt = Math.min(Math.max((now - wtLastNow) / 1000, 0), 0.25);
        wtLastNow = now;
        if (wtPlaying && wtSteps.length > 0) {
            wtElapsed += dt;
            const frac = Math.min(1, wtElapsed / WALKTHROUGH_SEC_PER_STEP);
            view.timeline(frac);
            if (frac >= 1) {
                if (wtStepIdx + 1 < wtSteps.length) {
                    if (c.a11y) {
                        wtPlaying = false;
                        wtPlayBtn.textContent = "Play";
                        wtPlayBtn.setAttribute("aria-label", "Play walkthrough");
                    }
                    else {
                        renderWalkthroughStep(wtStepIdx + 1);
                    }
                }
                else {
                    wtPlaying = false;
                    wtPlayBtn.textContent = "Replay";
                    wtPlayBtn.setAttribute("aria-label", "Replay walkthrough");
                }
            }
        }
        wtRaf = requestAnimationFrame(tickWalkthrough);
    }
    function startWalkthrough() {
        if (destroyed || effectivePlan.points.length < 2)
            return;
        setAddPointMode(false);
        wtSteps = buildRouteWalkthroughSteps(effectivePlan, data, view.dem(), view.maxDem(), {
            airwayMeaByLeg: joinedResult ? undefined : airwayMeaByLeg,
            airwayNameByLeg: joinedResult ? undefined : airwayNameByLeg,
            performance: getPerformance(),
        });
        if (!wtSteps.length)
            return;
        wtReturnToPanel = open;
        wtActive = true;
        wtPlaying = !c.a11y;
        wtPlayBtn.textContent = wtPlaying ? "Pause" : "Play";
        wtPlayBtn.setAttribute("aria-label", wtPlaying ? "Pause walkthrough" : "Play walkthrough");
        if (open) {
            open = false;
            panel.hidden = true;
            fig.classList.remove("sc-open-route");
            callbacks.onOpenChange?.(false);
        }
        else {
            panel.hidden = true;
            fig.classList.remove("sc-open-route");
        }
        fig.classList.add("sc-route-wt");
        walkthroughBar.hidden = false;
        if (wtKeyAbort) {
            wtKeyAbort.abort();
            wtKeyAbort = null;
        }
        wtKeyAbort = new AbortController();
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
            window.addEventListener("keydown", (e) => {
                if (e.key === "Escape" && wtActive) {
                    e.preventDefault?.();
                    e.stopPropagation?.();
                    stopWalkthrough();
                }
            }, { signal: wtKeyAbort.signal });
        }
        callbacks.onWalkthroughChange?.(true);
        sync3DScene();
        renderWalkthroughStep(0);
        wtPlayBtn.focus();
        wtLastNow = performance.now();
        if (wtRaf !== null)
            cancelAnimationFrame(wtRaf);
        wtRaf = requestAnimationFrame(tickWalkthrough);
        announce(`Started route walkthrough with ${wtSteps.length} legs.`);
    }
    function stopWalkthrough(opts = {}) {
        if (!wtActive)
            return;
        wtActive = false;
        wtPlaying = false;
        if (wtKeyAbort) {
            wtKeyAbort.abort();
            wtKeyAbort = null;
        }
        if (wtRaf !== null) {
            cancelAnimationFrame(wtRaf);
            wtRaf = null;
        }
        view.flyLine(null);
        walkthroughBar.hidden = true;
        fig.classList.remove("sc-route-wt");
        callbacks.onWalkthroughChange?.(false);
        const shouldReopen = opts.reopenRoute ?? wtReturnToPanel;
        if (shouldReopen && !destroyed) {
            setOpen(true);
        }
        else if (!destroyed) {
            sync3DScene();
        }
        announce("Exited route walkthrough.");
    }
    walkthroughBar.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && wtActive) {
            e.preventDefault();
            e.stopPropagation?.();
            stopWalkthrough();
        }
    });
    wtPrevBtn.addEventListener("click", () => renderWalkthroughStep(wtStepIdx - 1));
    wtNextBtn.addEventListener("click", () => renderWalkthroughStep(wtStepIdx + 1));
    wtPlayBtn.addEventListener("click", () => {
        if (!wtActive)
            return;
        if (wtStepIdx === wtSteps.length - 1 && wtElapsed >= WALKTHROUGH_SEC_PER_STEP) {
            renderWalkthroughStep(0);
            wtPlaying = true;
        }
        else {
            wtPlaying = !wtPlaying;
        }
        wtPlayBtn.textContent = wtPlaying ? "Pause" : "Play";
        wtPlayBtn.setAttribute("aria-label", wtPlaying ? "Pause walkthrough" : "Play walkthrough");
    });
    wtExitBtn.addEventListener("click", () => stopWalkthrough());
    // --- Open / Close / Public API ---
    function setOpen(next) {
        if (destroyed)
            return;
        if (wtActive && next) {
            stopWalkthrough({ reopenRoute: false });
        }
        if (open === next && panel.hidden === !next)
            return;
        open = next;
        panel.hidden = !next;
        fig.classList.toggle("sc-open-route", next);
        if (!next) {
            setAddPointMode(false);
            // D-5: Exiting Route editing cleanly restores normal airspace appearance.
            if (!wtActive)
                view.setRouteEmphasis(null);
        }
        else {
            syncControlsFromPlan();
            recomputeCore();
        }
        callbacks.onOpenChange?.(next);
    }
    closeBtn.addEventListener("click", () => setOpen(false));
    function clearRoute() {
        joinTicket++;
        setAddPointMode(false);
        if (wtActive)
            stopWalkthrough({ reopenRoute: false });
        plan = {
            ...plan,
            points: [],
            legAlts: undefined,
        };
        airwayMeaByLeg = [];
        airwayNameByLeg = [];
        unresolvedTokens = [];
        sidName = "";
        starName = "";
        iapName = "";
        transitionName = "";
        joinedResult = null;
        routeStringInput.value = "";
        clearDraftRoute(storage);
        recomputeCore();
        announce("Route cleared. Normal airspace restored.");
    }
    function setPlan(next) {
        if (destroyed)
            return;
        joinTicket++;
        plan = normalizeIncomingPlan(next);
        airwayMeaByLeg = [];
        airwayNameByLeg = [];
        unresolvedTokens = [];
        sidName = "";
        starName = "";
        iapName = "";
        joinedResult = null;
        syncControlsFromPlan();
        recompute({ frameCamera: true });
    }
    function destroy() {
        destroyed = true;
        joinTicket++;
        if (statusTimer)
            clearTimeout(statusTimer);
        if (wtKeyAbort) {
            wtKeyAbort.abort();
            wtKeyAbort = null;
        }
        if (wtRaf !== null)
            cancelAnimationFrame(wtRaf);
        wtRaf = null;
        if (addPointMode)
            view.tap(null);
        if (wtActive)
            view.flyLine(null);
        wtActive = false;
        open = false;
        view.setRouteOverlay(null);
        fig.classList.remove("sc-open-route", "sc-route-picking", "sc-route-wt");
        panel.remove();
        pickBanner.remove();
        walkthroughBar.remove();
    }
    // Initial sync.
    syncControlsFromPlan();
    if (plan.points.length > 0) {
        recomputeCore();
    }
    else {
        renderWaypoints();
    }
    return {
        panel,
        pickBanner,
        walkthroughBar,
        isOpen: () => open,
        setOpen,
        isAddPointMode: () => addPointMode,
        setAddPointMode,
        isWalkthroughActive: () => wtActive,
        getPlan: () => ({ ...plan, points: plan.points.map((p) => ({ ...p })) }),
        setPlan,
        clearRoute,
        startWalkthrough,
        stopWalkthrough,
        destroy,
    };
}
