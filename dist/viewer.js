// 3D airspace over the FAA TAC: the chart, draped over real terrain, is the ground. Areas lie flat (the chart prints them)
// until raised, then stand from floor to ceiling in the chart's own colors and line styles. Approaches draw over it.
// Mouse: drag to orbit, scroll to zoom. Touch: one finger moves the map, pinch zooms, a twist turns, two fingers up or
// down tilt. Hover or tap for a label, tap to raise. Units are nautical miles;
// heights are stretched (exaggerate) so shelves read. Draw order: terrain, then lines and approaches, then a depth-only
// pass, then the fills, so only the nearest surface of a stack is tinted and shelves read as one piece of glass. Hatched
// areas and the SFRA draw last, over that, so what is behind them still shows.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { groundFt } from "./airclass.js";
import { areaCeilingHundreds, areaCeilingText, areaFloorHundreds, areaFloorText, deepest, drawn, groundOf, inPoly, inRing, isSurface, modeOf, resolveAreaId, shownIn, tappable as canTap } from "./airspace.js";
import { decodeDem } from "./dem.js";
import { drapeRing } from "./drape.js";
import { EXTENT } from "./fade.js";
import { farFloorFt, farLayer, thin } from "./far.js";
import { FT_PER_NM } from "./geodesic.js";
import { streamGround } from "./ground.js";
import { createObstacleIndex, decodeObstacles, obstacleBoundingSphere } from "./obstacles.js";
import { splitPathByStatus } from "./procedure.js";
import { projectionOf } from "./projection.js";
import { openTerrain } from "./terrain.js";
import { closeImageSource, createChartTexture, disposeChartTexture, isValidImageSource, loadDecodedImage, uploadTextureSafe } from "./texture.js";
import { flick, isTap, twoFingers } from "./gesture.js";
import { fixHit, fixTags, liftOver, placeOrder, tagOpen } from "./roam.js";
import { FAF_SVG, FIX_SVG } from "./symbols.js";
import { along, flightLine, flightShares } from "./fly.js";
import { createRouteSceneLayer, RouteEmphasisController } from "./route-scene.js";
const BLUE = 0x2f6bff;
const MAGENTA = 0xd0349c;
const GRAY = 0x7d8a96;
const ORANGE = 0xff7a1a;
const RED = 0xc8303c;
const RING_BLUE = 0x2b8fd6;
// After the chart legend: B solid blue, C solid magenta, D dashed blue, E dashed magenta, E 700 ft a magenta tint,
// Mode C a thin magenta outline, TRSA gray, restricted/prohibited/warning and special air traffic rules hatched blue,
// MOA/alert hatched magenta, permanent TFRs hatched red, national security areas dashed magenta,
// the DCA 60 NM ring a light blue dashed line on the ground, Class E from other floors a faint blue sheet at that floor.
// The SFRA is orange, not the chart's blue, so it stands apart from Class B in both modes.
export const STYLE = {
    B: { color: BLUE, wall: 0.42, roof: 0.24, line: "solid", walls: true },
    C: { color: MAGENTA, wall: 0.42, roof: 0.24, line: "solid", walls: true },
    D: { color: BLUE, wall: 0.34, roof: 0.2, line: "dashed", walls: true },
    E: { color: MAGENTA, wall: 0.28, roof: 0.14, line: "dashed", walls: true },
    E700: { color: MAGENTA, wall: 0, roof: 0.1, line: "none", walls: false },
    EFLOOR: { color: BLUE, wall: 0, roof: 0.1, line: "none", walls: false }, // not drawn: see drawn()
    MODEC: { color: MAGENTA, wall: 0, roof: 0, line: "solid", walls: false },
    TRSA: { color: GRAY, wall: 0.36, roof: 0.2, line: "solid", walls: true },
    SFRA: { color: ORANGE, wall: 0.16, roof: 0.06, line: "solid", walls: true, over: true },
    SATR: { color: BLUE, wall: 0.4, roof: 0.08, line: "hatch", walls: true, over: true },
    R: { color: BLUE, wall: 0.5, roof: 0.1, line: "hatch", walls: true, over: true },
    P: { color: BLUE, wall: 0.5, roof: 0.1, line: "hatch", walls: true, over: true },
    W: { color: BLUE, wall: 0.5, roof: 0.1, line: "hatch", walls: true, over: true },
    MOA: { color: MAGENTA, wall: 0.45, roof: 0.08, line: "hatch", walls: true, over: true },
    A: { color: MAGENTA, wall: 0.45, roof: 0.08, line: "hatch", walls: true, over: true },
    TFR: { color: RED, wall: 0.45, roof: 0.08, line: "hatch", walls: true, over: true },
    NSA: { color: MAGENTA, wall: 0.3, roof: 0.06, line: "dashed", walls: true, over: true },
    DC60: { color: RING_BLUE, wall: 0, roof: 0, line: "dashed", walls: false },
};
// Approaches: white transitions, green final, yellow missed. Departures and arrivals: white transitions, green common route.
// Radar vectors between the field and a departure or arrival are conditional (below).
const PATH = { transition: 0xffffff, final: 0x22d36b, common: 0x22d36b, missed: 0xffc21a, vectors: 0xffffff };
// A leg whose path depends on the airplane or on ATC, in any segment: one color no other path has, dotted, so it can't be
// taken for a published path or a missed approach. style.css has the same color for its legend.
const CONDITIONAL = 0x7dd3fc;
const AIRWAY = 0x00a7c4;
const RAISE_SECONDS = 0.35;
// In one pass: three's default for see-through surfaces draws each side apart and sets its shader up again every frame.
const BOTH_SIDES = { side: THREE.DoubleSide, forceSinglePass: true };
// A touch drag glides on after the finger lifts, slowing by this time constant.
const GLIDE_SECONDS = 0.24;
export const START_SCALE = 1;
// Vertical stripes for hatched walls.
function stripes() {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 6, 16);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 1);
    return t;
}
// Fades the chart out toward its edge, over 2% of it so approaches near the edge stay on solid chart. Per pixel because
// canvas blur filters don't exist in every browser.
function softEdge() {
    const S = 256;
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const g = c.getContext("2d");
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
            const v = Math.round(Math.min(1, Math.min(x, y, S - 1 - x, S - 1 - y) / 5) * 255);
            img.data.set([v, v, v, 255], (y * S + x) * 4);
        }
    }
    g.putImageData(img, 0, 0);
    return new THREE.CanvasTexture(c);
}
function el(tag, cls, ...kids) {
    const e = document.createElement(tag);
    e.className = cls;
    e.append(...kids);
    return e;
}
/** One altitude of a tag. AGL is set small, so the tag stays about as narrow as the chart's hundreds. */
const altitude = (t) => el("b", "", ...(t.endsWith(" AGL") ? [t.slice(0, -4).replace(",", ""), el("small", "", " AGL")] : [t]));
/** Ceiling over floor, as the chart prints them. Surface Class E mostly publishes no ceiling: its floor alone. */
export const fraction = (a, ground) => el("div", `frac ${STYLE[a.kind].color === MAGENTA ? "m" : "b"}`, ...(a.kind === "E" && a.ceilRef === "UNLTD" ? [] : [altitude(areaCeilingHundreds(a, ground))]), altitude(areaFloorHundreds(a, ground)));
const same = (a, b) => a.airport === b.airport && a.name === b.name;
export async function build(host, data, label, raised, 
/** A tap on an airport's tag on the chart. */
airport = () => { }, 
/** Accessibility mode at first; View.setA11y changes it. */
a11y = false, 
/** Optional hover tooltip callback for FAA DOF obstacles when the optional obstacle layer is enabled. */
obstacleTip) {
    const { bounds: b } = data;
    // Loading steps, for a page's loading screen: terrain, chart, airspace, then prepare (the GPU's first work).
    // Each waits for a paint, so the step shows before the work that follows holds the page (a background tab, which
    // paints nothing, goes on after 50 ms).
    const step = (name) => {
        host.dispatchEvent(new CustomEvent("skycake-loading", { bubbles: true, detail: { step: name } }));
        return new Promise((done) => {
            requestAnimationFrame(() => setTimeout(done));
            setTimeout(done, 50);
        });
    };
    await step("terrain");
    const { toMap, toLatLon } = projectionOf(data);
    const nm = (ft) => ft / FT_PER_NM;
    const toLocal = ([lat, lon, ft]) => {
        const [x, z] = toMap(lat, lon);
        return new THREE.Vector3(x, nm(ft), z);
    };
    // A whole-country map: its ground streams (src/ground.ts), and only airspace near the view stands in full.
    const country = data.projection && EXTENT[data.projection];
    const [[west, north], [east, south]] = [toMap(b.n, b.w), toMap(b.s, b.e)];
    const [width, depth] = country ? country.size : [east - west, south - north], middle = country ? toMap(...country.at) : [0, 0];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let still = reduced || a11y;
    let loose = a11y;
    const scene = new THREE.Scene();
    const world = new THREE.Group(); // scaled in y by the exaggeration
    world.scale.y = START_SCALE;
    scene.add(world);
    scene.add(new THREE.AmbientLight(0xffffff, Math.PI * 0.68));
    const sun = new THREE.DirectionalLight(0xfff4e0, Math.PI * 0.42);
    sun.position.set(-40, 26, -40); // from the northwest, as charts shade relief
    scene.add(sun);
    const hatch = stripes();
    const tagBox = el("div", "tags");
    host.append(tagBox);
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 1000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, country ? 3 : 2));
    host.prepend(renderer.domElement);
    let contextLost = renderer.getContext().isContextLost();
    const controls = new OrbitControls(camera, renderer.domElement);
    // The map keeps to the mouse and stops with it; a touch drag glides on (below).
    controls.enableDamping = false;
    controls.minDistance = 3;
    // Far enough back to see the whole area in a tall, narrow view.
    controls.maxDistance = Math.max(300, 4 * Math.max(width, depth));
    controls.maxPolarAngle = Math.PI / 2 - 0.03; // stay above the chart
    // A mouse as on a map app: a drag moves the map, a right drag (or Ctrl, Shift or Cmd and a drag) turns and tilts it,
    // the wheel zooms. A drag slides over the chart, not up off it.
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    controls.screenSpacePanning = false;
    controls.zoomToCursor = true;
    controls.enablePan = false; // a plain drag is slide()'s, below: it keeps the ground under the pointer at any tilt
    controls.touches = { ONE: null, TWO: null }; // touch is handled below, as on a maps app
    let dirty = true;
    controls.addEventListener("change", () => (dirty = true));
    // The ground: the chart draped over the representative elevation grid. Without the grid it lies flat at the field elevation.
    const { nx, ny, url } = data.dem;
    const [grid, maxGrid] = await Promise.all([
        fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
        data.maxDem ? fetch(data.maxDem.url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null) : Promise.resolve(null),
    ]);
    const dem = grid && (await decodeDem(grid));
    // Separate conservative cell-maximum grid (when available): used only for AGL anti-poke-through clearance, never as representative ground.
    const maxDem = maxGrid && (await decodeDem(maxGrid));
    // Bilinear between the grid points, which are the ground mesh's vertices; the same sampling the quizzes use.
    let onTerrainLoad;
    const terrain = country && (await openTerrain(new URL(".", url).href, data.projection, fetch, {
        conservativeMax: !!data.maxDem,
        onLoad: (loaded) => onTerrainLoad?.(loaded),
    }));
    const groundFtAt = (x, z) => (terrain ? terrain.at(...toLatLon(x, z)) : groundFt(data, dem, ...toLatLon(x, z)));
    const groundAt = (x, z) => nm(groundFtAt(x, z));
    // Conservative cell-maximum terrain sampler for AGL sheet anti-poke-through clearance only (never used for ground mesh or readouts).
    const drapeGroundAt = (x, z) => {
        const [lat, lon] = toLatLon(x, z);
        return nm(terrain ? (terrain.maxAt?.(lat, lon) ?? terrain.at(lat, lon)) : groundFt(data, dem, lat, lon));
    };
    // A sheet a set height above the ground, for floors written AGL. It lies on a grid of cells twice the terrain's,
    // each corner lifted above the highest ground around it (using conservative maxDem when available) so no ridge pokes
    // through; interior cells emit direct quads and only boundary cells are clipped.
    const S = 2, cx = Math.ceil((nx - 1) / S), cz = Math.ceil((ny - 1) / S), cw = width / cx, cd = depth / cz;
    let top = null;
    const drape = (ring, ringHoles, agl) => {
        if (terrain) {
            // Its own grid over the ring, a mile and a half a cell or coarser, each corner lifted over the ground half a cell around.
            const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
            const [x0, z0] = [Math.min(...xs), Math.min(...zs)], c = Math.max(1.5, (Math.max(...xs) - x0) / 16, (Math.max(...zs) - z0) / 16);
            const nx = Math.ceil((Math.max(...xs) - x0) / c) || 1, nz = Math.ceil((Math.max(...zs) - z0) / c) || 1;
            // Heights every half cell, from half a cell outside.
            const m = 2 * nx + 3, half = Float32Array.from({ length: m * (2 * nz + 3) }, (_, k) => drapeGroundAt(x0 + ((k % m) - 1) * (c / 2), z0 + (Math.floor(k / m) - 1) * (c / 2)));
            const t = new Float32Array((nx + 1) * (nz + 1));
            for (let j = 0; j <= nz; j++)
                for (let i = 0; i <= nx; i++) {
                    let h = -Infinity;
                    for (let q = 0; q < 3; q++)
                        for (let p = 0; p < 3; p++)
                            h = Math.max(h, half[(2 * j + q) * m + 2 * i + p]);
                    t[j * (nx + 1) + i] = h;
                }
            // drapeRing's grid is centered on 0, 0; this one on the ring.
            const [ox, oz] = [x0 + (nx * c) / 2, z0 + (nz * c) / 2], at = (r) => r.map(([x, z]) => [x - ox, z - oz]);
            const { verts } = drapeRing(at(ring), ringHoles.map(at), { width: nx * c, depth: nz * c, cx: nx, cz: nz, cw: c, cd: c, lift: (x, z) => {
                    const fi = Math.max(0, Math.min(nx, x / c + nx / 2)), fj = Math.max(0, Math.min(nz, z / c + nz / 2)), i = Math.min(Math.floor(fi), nx - 1), j = Math.min(Math.floor(fj), nz - 1), [a, e] = [fi - i, fj - j];
                    const h = (di, dj) => t[(j + dj) * (nx + 1) + i + di];
                    return (h(0, 0) * (1 - a) + h(1, 0) * a) * (1 - e) + (h(0, 1) * (1 - a) + h(1, 1) * a) * e + agl;
                } });
            return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(verts, 3)).translate(ox, 0, oz);
        }
        if (!top) {
            const src = maxDem ?? dem;
            top = new Float32Array((cx + 1) * (cz + 1));
            for (let j = 0; j <= cz; j++) {
                for (let i = 0; i <= cx; i++) {
                    let h = -Infinity;
                    for (let dj = -S; dj <= S; dj++)
                        for (let di = -S; di <= S; di++) {
                            const fi = Math.max(0, Math.min(nx - 1, i * S + di)), fj = Math.max(0, Math.min(ny - 1, j * S + dj));
                            h = Math.max(h, src ? src[fj * nx + fi] : data.ground);
                        }
                    top[j * (cx + 1) + i] = nm(h);
                }
            }
        }
        const t = top;
        const lift = (x, z) => {
            const fi = Math.max(0, Math.min(cx, (x + width / 2) / cw)), fj = Math.max(0, Math.min(cz, (z + depth / 2) / cd));
            const i = Math.min(Math.floor(fi), cx - 1), j = Math.min(Math.floor(fj), cz - 1);
            const [a, c] = [fi - i, fj - j];
            const h = (di, dj) => t[(j + dj) * (cx + 1) + i + di];
            return (h(0, 0) * (1 - a) + h(1, 0) * a) * (1 - c) + (h(0, 1) * (1 - a) + h(1, 1) * a) * c + agl;
        };
        const { verts } = drapeRing(ring, ringHoles, { width, depth, cx, cz, cw, cd, lift });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
        return geo;
    };
    // A chart over the whole area (sectional or low) and, when on, a sharper one over its own map (TAC or area chart).
    // Decoded explicitly into a pinned ImageBitmap (or strictly decoded HTMLImageElement fallback) clamped to
    // MAX_TEXTURE_SIZE, with retry on transient decode failures so Blink never feeds undecoded data into texSubImage2D.
    const textureUrls = new WeakMap();
    const load = async (url, maxTextureSize = renderer.capabilities.maxTextureSize) => {
        const decoded = await loadDecodedImage(url, { maxTextureSize });
        const t = createChartTexture(decoded, renderer.capabilities.getMaxAnisotropy());
        textureUrls.set(t, url);
        return t;
    };
    const ensureUploaded = async (t, url) => {
        if (disposed || contextLost || renderer.getContext().isContextLost())
            return false;
        const first = uploadTextureSafe(renderer, t);
        if (first.ok || first.reason === "context-lost")
            return first.ok;
        const srcUrl = url ?? textureUrls.get(t);
        if (!srcUrl)
            return false;
        console.warn(`skycake: chart upload failed (${first.reason}${first.glError ? ` GL ${first.glError}` : ""}), retrying decode for ${srcUrl}`);
        const retryCap = first.glError === 1285 ? Math.min(2048, renderer.capabilities.maxTextureSize) : renderer.capabilities.maxTextureSize;
        try {
            const decoded = await loadDecodedImage(srcUrl, { maxTextureSize: retryCap, maxAttempts: 2 });
            const prev = t.image;
            t.image = decoded.source;
            t.flipY = decoded.flipY;
            t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = renderer.capabilities.getMaxAnisotropy();
            t.needsUpdate = true;
            closeImageSource(prev);
            const retry = uploadTextureSafe(renderer, t);
            if (!retry.ok && retry.reason !== "context-lost") {
                console.warn(`skycake: chart upload retry failed (${retry.reason}${retry.glError ? ` GL ${retry.glError}` : ""}) for ${srcUrl}`);
            }
            return retry.ok;
        }
        catch (e) {
            console.warn(`skycake: chart re-decode failed for ${srcUrl}: ${e}`);
            return false;
        }
    };
    const textures = new Map();
    const texture = (url) => {
        if (!textures.has(url))
            textures.set(url, load(url).catch((e) => { textures.delete(url); throw e; }));
        return textures.get(url);
    };
    const releaseChartTexture = (t) => {
        if (!t)
            return;
        const u = textureUrls.get(t);
        if (u)
            textures.delete(u);
        disposeChartTexture(t);
    };
    const { tac, low, area } = data.charts;
    await step("chart");
    const [sectional, tacTex] = country ? [new THREE.Texture(), new THREE.Texture()] : await Promise.all([texture(data.charts.sectional), tac ? texture(tac.url) : new THREE.Texture()]);
    const fadeOf = async () => {
        const r = await fetch(new URL("fade.bin", url));
        if (!r.ok)
            throw new Error(`skycake: ${r.status} for fade.bin`);
        return new Uint8Array(await r.arrayBuffer());
    };
    const coastOf = async () => {
        let lastErr;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const r = await fetch(new URL("world.webp", url), attempt === 2 ? { cache: "reload" } : undefined);
                if (!r.ok)
                    throw new Error(`skycake: ${r.status} for world.webp`);
                const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
                if (isValidImageSource(bmp))
                    return bmp;
                closeImageSource(bmp);
                throw new Error("skycake: invalid world.webp dimensions");
            }
            catch (e) {
                lastErr = e;
                if (attempt < 2)
                    await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
            }
        }
        throw lastErr;
    };
    const [fadeBytes, coast] = terrain ? await Promise.all([fadeOf(), coastOf()]) : [null, null];
    let streamedBusy = true;
    const streamed = terrain && fadeBytes && coast && (await streamGround({ renderer, world, projection: projectionOf(data), charts: { sectional: data.charts.sectional, low: data.charts.low, tac: data.charts.tac?.url }, map: data.projection, terrain, fade: fadeBytes, coast, changed: () => { dirty = true; streamedBusy = true; } }));
    await step("airspace");
    const span = (lo, hi, a, b) => [(lo - a) / (b - a), (hi - a) / (b - a)];
    const rectOf = (m) => {
        const [u0, u1] = span(m.w, m.e, b.w, b.e);
        const [v0, v1] = span(m.s, m.n, b.s, b.n);
        return new THREE.Vector4(u0, v0, u1, v1);
    };
    let edgeAlpha = null;
    let chartUniforms = null;
    let material = null;
    let chartMesh = null;
    if (!country) {
        edgeAlpha = softEdge();
        chartUniforms = { overMap: { value: tacTex }, overRect: { value: tac ? rectOf(tac.bounds) : new THREE.Vector4() }, overOn: { value: tac ? 1 : 0 } };
        material = new THREE.MeshLambertMaterial({ map: sectional, alphaMap: edgeAlpha, transparent: true });
        // Both charts are sampled everywhere and mixed, so mipmaps stay right along the sharper chart's edge.
        const cu = chartUniforms;
        material.onBeforeCompile = (sh) => {
            Object.assign(sh.uniforms, cu);
            sh.fragmentShader = sh.fragmentShader
                .replace("#include <common>", "#include <common>\nuniform sampler2D overMap;\nuniform vec4 overRect;\nuniform float overOn;")
                .replace("#include <map_fragment>", `vec4 baseColor = texture2D( map, vMapUv );
        vec2 overUv = ( vMapUv - overRect.xy ) / ( overRect.zw - overRect.xy );
        vec4 overColor = texture2D( overMap, clamp( overUv, 0.0, 1.0 ) );
        float onOver = overOn * step( 0.0, overUv.x ) * step( overUv.x, 1.0 ) * step( 0.0, overUv.y ) * step( overUv.y, 1.0 );
        diffuseColor *= mix( baseColor, overColor, onOver );`);
        };
        const ground = new THREE.PlaneGeometry(width, depth, nx - 1, ny - 1);
        ground.rotateX(-Math.PI / 2);
        const pos = ground.attributes.position;
        for (let i = 0; i < pos.count; i++)
            pos.setY(i, nm(dem ? dem[i] : data.ground));
        ground.computeVertexNormals();
        chartMesh = new THREE.Mesh(ground, material);
        chartMesh.renderOrder = -1;
        world.add(chartMesh);
    }
    // The IFR charts load when first picked. The chart on screen stays until the new one is ready, and the latest pick wins.
    let chartTicket = 0;
    const showChart = async (name) => {
        if (streamed)
            return streamed.setChart(name === "area" ? "low" : name); // the maps' low has the area charts in it
        if (!material || !chartUniforms)
            return;
        const mine = ++chartTicket;
        const baseUrl = (name === "area" || name === "low") && low ? low : data.charts.sectional;
        const over = name === "tac" ? tac : name === "area" ? area : undefined;
        let base, overTex;
        try {
            [base, overTex] = await Promise.all([texture(baseUrl), over && texture(over.url)]);
        }
        catch (e) {
            // shortcut: the button then names a chart that is not showing, until the next pick tries again. Upgrade if it shows up in use.
            return console.warn(`skycake: ${e}`);
        }
        if (mine !== chartTicket || disposed)
            return;
        if (base !== material.map)
            await ensureUploaded(base, baseUrl);
        if (over && overTex && overTex !== chartUniforms.overMap.value)
            await ensureUploaded(overTex, over.url);
        if (mine !== chartTicket || disposed)
            return;
        const before = [material.map, chartUniforms.overMap.value];
        material.map = base;
        chartUniforms.overOn.value = over ? 1 : 0;
        if (over && overTex) {
            chartUniforms.overMap.value = overTex;
            chartUniforms.overRect.value = rectOf(over.bounds);
        }
        // Only two charts on the GPU and in decoded bitmap RAM at a time, as phones have little room.
        for (const t of before)
            if (t && t !== base && t !== chartUniforms.overMap.value)
                releaseChartTexture(t);
        dirty = true;
    };
    // Tags follow their spot on screen. Procedure tags first, then airspace tags, each highest priority first; one that
    // would overlap a shown tag hides, so an airspace tag never covers a procedure tag (style.css also stacks them over).
    const shelfTags = [];
    // An airspace tag's area: pointing at a shown tag picks it, even where another area is in front.
    const tagged = new Map();
    const airportTags = [];
    const airwayTags = [];
    let approachTags = [];
    let tagsOn = true;
    const addTag = (node, at, pri, live, list, more = {}) => {
        tagBox.append(node);
        node.style.visibility = "hidden";
        list.push({ el: node, at, pri, live, w: 0, h: 0, shown: false, tx: "", ...more });
        return list[list.length - 1];
    };
    const v = new THREE.Vector3();
    // While the view moves tags follow to a fraction of a pixel, as each rounded on its own would jitter; at rest they sit on
    // whole ones, where text is sharpest.
    let sliding = false;
    const px = (n) => (sliding ? n.toFixed(2) : Math.round(n));
    const taken = [];
    const place = () => {
        const w = sized[0] || host.clientWidth, h = sized[1] || host.clientHeight;
        const lists = [approachTags.length ? placeOrder(approachTags) : approachTags, routeLayer.tags, airportTags, airwayTags, shelfTags];
        // Measured together, before anything moves: a measure after a move makes the page lay itself out again.
        for (let li = 0; li < lists.length; li++) {
            const list = lists[li];
            for (let i = 0; i < list.length; i++) {
                const t = list[i];
                if (!t.w && (tagsOn || t.el.classList.contains("plane") || t.el.classList.contains("sym")) && t.live()) {
                    t.w = t.el.offsetWidth;
                    t.h = t.el.offsetHeight;
                }
            }
        }
        taken.length = 0;
        for (let li = 0; li < lists.length; li++) {
            const list = lists[li];
            for (let i = 0; i < list.length; i++) {
                const t = list[i];
                // The airplane's altitude stays with tags off: an airplane question is asked about it. Fix symbols are part of the path.
                let show = (tagsOn || t.el.classList.contains("plane") || t.el.classList.contains("sym")) && t.live();
                if (show) {
                    v.set(t.at.x, t.at.y * world.scale.y, t.at.z).project(camera);
                    const x = (v.x * 0.5 + 0.5) * w - t.w / 2, y = (-v.y * 0.5 + 0.5) * h - (t.centered ? t.h / 2 : t.h + (t.over ? liftOver(t.over.h || 16) : 6));
                    // One that shows gives a little before it hides, so two that just touch don't take turns.
                    const m = t.shown ? -1 : 2;
                    const bx0 = x - m, by0 = y - m, bx1 = x + t.w + m, by1 = y + t.h + m;
                    show = v.z < 1 && x > 0 && x + t.w < w && y > 0 && y + t.h < h;
                    if (show) {
                        for (let k = 0; k < taken.length; k += 4) {
                            if (bx0 < taken[k + 2] && bx1 > taken[k] && by0 < taken[k + 3] && by1 > taken[k + 1]) {
                                show = false;
                                break;
                            }
                        }
                    }
                    if (show) {
                        taken.push(bx0, by0, bx1, by1);
                        const tx = `translate(${px(x)}px, ${px(y)}px)`;
                        if (tx !== t.tx) {
                            t.tx = tx;
                            t.el.style.transform = tx;
                        }
                    }
                }
                if (show !== t.shown) {
                    t.shown = show;
                    t.el.style.visibility = show ? "visible" : "hidden";
                }
            }
        }
    };
    const span2 = ([p, q]) => {
        const [[x0, z0], [x1, z1]] = [toMap(...p), toMap(...q)];
        return Math.hypot(x1 - x0, z1 - z0);
    };
    const fat = (color, linewidth, dashed, opacity = 1) => new LineMaterial({ color, linewidth, transparent: true, opacity, dashed, dashSize: 0.5, gapSize: 0.35 });
    // Area rims and walls, drawn half again as wide in accessibility mode: each material with its normal width.
    const widened = [];
    const WIDE = 1.5;
    const wide = (m) => {
        widened.push([m, m.linewidth]);
        if (loose)
            m.linewidth *= WIDE;
        return m;
    };
    // VFR shows all the airspace; IFR only special use, airways and their fixes. Areas keep their raised state across modes.
    let mode = "vfr", keepRaised = false;
    let raisedAt = 0; // counts changes to what is raised
    let settled = false; // on a map: nothing is rising, sinking or changing mode
    const inMode = (l) => shownIn(mode, l.area.kind) || (keepRaised && l.goal === 1);
    // Each pixel takes one layer of airspace color: a depth-only pass finds the nearest surface, then only that surface draws.
    // The FAA's shelves overlap their cores in one plane (Tucson's 4,200-6,600 shelf covers its surface area, both up to 6,600),
    // and such ties would fight. So the depth pass sits just behind the surfaces, letting all tied ones through, and the first
    // to reach a pixel marks it in the stencil so the rest skip it.
    const oneLayer = { stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp };
    // Every area stands in its own group, squashed into the ground while flat.
    const lives = [];
    // Mode C veils that overlap draw as one: the part of an edge inside another veil hides while that veil shows.
    const veils = data.areas.filter((a) => a.kind === "MODEC").map((a) => ({ a, rings: a.rings.map((ring) => ring.map(([lat, lon]) => toMap(lat, lon))) }));
    const veiledBy = (a, p, n) => veils.find((o) => o.a !== a && o.rings.some((r) => inRing([(p[0] + n[0]) / 2, (p[1] + n[1]) / 2], r)))?.a;
    const inside = [];
    // Where an outline was cut at the map's edge, the cut is not part of it.
    const onEdge = (p, n) => country ? [p, n].every((q) => Math.abs(toLatLon(q[0], q[1])[1] + 180) < 1e-4) : [[0, width / 2], [1, depth / 2]].some(([i, h]) => Math.abs(Math.abs(p[i]) - h) < 1e-3 && Math.abs(n[i] - p[i]) < 1e-3);
    const onMap = (r) => r.map(([lat, lon]) => toMap(lat, lon));
    for (const area of data.areas)
        if (drawn(area.kind)) {
            const group = new THREE.Group();
            group.visible = false;
            const box = [Infinity, -Infinity, Infinity, -Infinity];
            for (const ring of area.rings)
                for (const [lat, lon] of ring) {
                    if (lat < box[0])
                        box[0] = lat;
                    if (lat > box[1])
                        box[1] = lat;
                    if (lon < box[2])
                        box[2] = lon;
                    if (lon > box[3])
                        box[3] = lon;
                }
            let rings, holes;
            const [x, z] = toMap((box[0] + box[1]) / 2, (box[2] + box[3]) / 2), w = (box[3] - box[2]) * 60 * Math.cos(((box[0] + box[1]) * Math.PI) / 360), h = (box[1] - box[0]) * 60;
            // Tapping the chart picks the smallest area there.
            const live = { area, group, get rings() { return (rings ??= area.rings.map(onMap)); }, get holes() { return (holes ??= area.rings.map((_, i) => (area.holes?.[i] ?? []).map(onMap))); }, picks: [], t: 0, goal: 0, size: w * h, at: [x, z, Math.hypot(w, h) / 2], box, dim: 1 };
            if (!country) {
                const xs = live.rings.flat().map((p) => p[0]), zs = live.rings.flat().map((p) => p[1]);
                live.size = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs));
            }
            lives.push(live);
        }
    const livesOf = new Map(lives.map((l) => [l.area, l]));
    const knownAreaIds = new Set(data.areas.map((a) => a.id));
    const liveById = (id) => {
        const resolved = resolveAreaId(id, knownAreaIds);
        return lives.find((x) => x.area.id === resolved);
    };
    // Where an area's tag goes: in its largest ring, off the smaller areas of its type lying over it (a Class B's core under a shelf).
    const spots = new Map();
    const tagSpot = (l) => {
        if (!spots.has(l)) {
            const lean = (r) => thin(r, country ? 0.5 : 0.2), sizeOf = (r) => Math.abs(r.reduce((t, p, i) => t + p[0] * r[(i + 1) % r.length][1] - p[1] * r[(i + 1) % r.length][0], 0));
            const at = l.rings.map((_, i) => i).reduce((a, i) => (sizeOf(l.rings[i]) > sizeOf(l.rings[a]) ? i : a)), [s, n, w, e] = l.box;
            const over = lives.filter((o) => o.area.kind === l.area.kind && o.size < l.size && o.box[0] < n && o.box[1] > s && o.box[2] < e && o.box[3] > w).flatMap((o) => o.rings);
            spots.set(l, deepest(lean(l.rings[at]), l.holes[at].map(lean), over.map(lean)));
        }
        return spots.get(l);
    };
    // Materials. A region's areas each have their own; a map's thousands share one a type and use, so the graphics card meets
    // each once. An area drawn faint has copies.
    const shared = new Map();
    const paint = (name, make) => {
        if (!country)
            return make();
        if (!shared.has(name)) {
            const m = make();
            shared.set(name, m);
        }
        return shared.get(name);
    };
    // An area's shapes and tag.
    const stand = (live) => {
        const { area, group, rings, holes } = live, s = STYLE[area.kind], surface = groundOf(area, data), tagsBefore = shelfTags.length;
        world.add(group);
        live.clear = () => {
            live.clear = undefined;
            live.draped = false;
            world.remove(group);
            group.traverse((o) => {
                const m = o;
                m.geometry?.dispose();
                for (const x of [m.material ?? []].flat())
                    if (!country || x.userData.own)
                        x.dispose();
            });
            group.clear();
            live.picks = [];
            for (let i = inside.length; i--;)
                if (inside[i].of === live)
                    inside.splice(i, 1);
            for (let i = shelfTags.length; i--;)
                if (tagged.get(shelfTags[i].el) === live) {
                    tagged.delete(shelfTags[i].el);
                    shelfTags[i].el.remove();
                    shelfTags.splice(i, 1);
                }
        };
        shape(live, s, surface, group, rings, holes, area);
        // Two types often share an edge (a restricted area in a MOA). At one depth their outlines would take turns as the view
        // moves, so each type's sits a hair nearer than the last's.
        group.traverse((o) => {
            if (o instanceof LineSegments2)
                Object.assign(o.material, { polygonOffset: true, polygonOffsetUnits: -16 - 1600 * turn(area.kind) });
        });
        if (country && live.dim < 1) {
            group.traverse((o) => {
                const mesh = o, own = (m) => {
                    const c = m.clone();
                    c.userData = { own: true };
                    [c.onBeforeCompile, c.customProgramCacheKey] = [m.onBeforeCompile, m.customProgramCacheKey];
                    return c;
                };
                if (mesh.material)
                    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
            });
            fade(group, live.dim);
        }
        settled = false;
        if (shelfTags.length > tagsBefore && country)
            shelfTags.sort((a, c) => a.pri - c.pri);
    };
    /** On a map areas come and go as the view moves. Types draw in a fixed order, so where they share a wall its color stays. */
    const turn = (k) => Object.keys(STYLE).indexOf(k) / 100;
    const shape = (live, s, surface, group, rings, holes, area) => {
        if (area.kind === "MODEC") {
            const parts = new Map();
            for (const r of rings) {
                r.forEach((p, i) => {
                    const n = r[(i + 1) % r.length];
                    if (onEdge(p, n))
                        return;
                    const by = veiledBy(area, p, n);
                    if (!parts.has(by))
                        parts.set(by, []);
                    parts.get(by).push(...[area.floor, area.ceiling].flatMap((alt) => [p[0], nm(alt), p[1], n[0], nm(alt), n[1]]));
                });
            }
            for (const [by, pts] of parts) {
                const line = new LineSegments2(new LineSegmentsGeometry().setPositions(pts), paint(`${area.kind} veil`, () => fat(s.color, 1, false, 0.6)));
                group.add(line);
                if (by)
                    inside.push({ line, by, of: live });
            }
            return;
        }
        if (area.kind === "DC60") {
            // On the ground, as the chart prints it, in steps of about a mile so it follows the hills.
            const pts = [];
            for (const r of rings) {
                r.forEach((p, i) => {
                    const n = r[(i + 1) % r.length];
                    if (onEdge(p, n))
                        return;
                    const steps = Math.max(1, Math.ceil(Math.hypot(n[0] - p[0], n[1] - p[1])));
                    for (let k = 0; k < steps; k++) {
                        const [xa, za, xb, zb] = [p[0] + ((n[0] - p[0]) * k) / steps, p[1] + ((n[1] - p[1]) * k) / steps, p[0] + ((n[0] - p[0]) * (k + 1)) / steps, p[1] + ((n[1] - p[1]) * (k + 1)) / steps];
                        pts.push(xa, groundAt(xa, za) + nm(100), za, xb, groundAt(xb, zb) + nm(100), zb);
                    }
                });
            }
            if (!pts.length)
                return;
            const line = new LineSegments2(new LineSegmentsGeometry().setPositions(pts), paint(`${area.kind} line`, () => wide(fat(s.color, 1.8, true))));
            line.computeLineDistances();
            group.add(line);
            return;
        }
        // SFC runs down into the terrain, which hides it: well below sea level, as a floor cap at 0 shares the chart's plane
        // over the sea and flickers there (W-291 off San Diego). Uses explicit floorRef so low MSL/AGL floors are never clamped.
        const grounded = isSurface(area, surface);
        const floor = grounded ? -1000 : area.floor;
        const aglDrapeFloor = area.floorRef === "AGL" && area.floorAgl !== undefined && area.groundRange && area.groundRange[1] - area.groundRange[0] > 300;
        for (let ringIdx = 0; ringIdx < rings.length; ringIdx++) {
            const r = rings[ringIdx];
            const rHoles = holes[ringIdx];
            const shape = new THREE.Shape(r.map((p) => new THREE.Vector2(p[0], -p[1])));
            for (const h of rHoles)
                shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], -p[1]))));
            if (!s.walls) {
                live.draped = true;
                const sheet = drape(r, rHoles, nm(area.floorAgl ?? (area.floor - surface)));
                // One layer, as the fills: overlapping 700 ft areas at one height tint once and don't fight.
                const mesh = new THREE.Mesh(sheet, paint(`${area.kind} sheet`, () => new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: s.roof, depthWrite: false, ...BOTH_SIDES, ...oneLayer })));
                mesh.renderOrder = country ? 2.5 : 2;
                live.picks.push(mesh);
                group.add(mesh);
                continue;
            }
            const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(nm(area.ceiling - floor), 0.01), bevelEnabled: false });
            // Group 0 holds the caps, the floor's first and the roof's second, the same size. A see-through area's flat floor is left
            // out (hills above it would hide it in patches, and one area on another would put two tints in one plane), and so is one
            // a sheet over the terrain stands in for.
            if (s.over || aglDrapeFloor)
                geo.groups[0] = { ...geo.groups[0], start: geo.groups[0].start + geo.groups[0].count / 2, count: geo.groups[0].count / 2 };
            geo.rotateX(-Math.PI / 2);
            geo.translate(0, nm(floor), 0);
            const layer = s.over ? {} : oneLayer;
            if (!s.over) {
                const pre = new THREE.Mesh(geo, paint("depth", () => new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, ...BOTH_SIDES, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
                pre.renderOrder = 1;
                group.add(pre);
            }
            const roof = paint(`${area.kind} roof`, () => new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: s.roof, depthWrite: false, ...BOTH_SIDES, ...layer }));
            const wall = paint(`${area.kind} wall`, () => new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: s.wall, depthWrite: false, ...BOTH_SIDES, ...layer, ...(s.line === "hatch" ? { map: hatch } : {}) }));
            const fill = new THREE.Mesh(geo, [roof, wall]);
            fill.renderOrder = (s.over ? 3 : 2) + (country ? turn(area.kind) : 0);
            live.picks.push(fill);
            group.add(fill);
            if (aglDrapeFloor) {
                live.draped = true;
                const aglSheet = drape(r, rHoles, nm(area.floorAgl));
                const aglMesh = new THREE.Mesh(aglSheet, roof);
                aglMesh.renderOrder = s.over ? 3 : 2;
                live.picks.push(aglMesh);
                group.add(aglMesh);
            }
            // Rims top and bottom (SFC and draped-AGL bottom rims follow local ground instead of floating at regional data.ground),
            // then ribs on corners and every 2.5 NM along the wall.
            const rims = [], ribs = [];
            for (const contour of [r, ...rHoles]) {
                let run = 0;
                contour.forEach((p, i) => {
                    const n = contour[(i + 1) % contour.length], o = contour[(i + contour.length - 1) % contour.length];
                    const botA = aglDrapeFloor ? groundAt(p[0], p[1]) + nm(area.floorAgl) : grounded ? groundAt(p[0], p[1]) + nm(15) : nm(area.floor);
                    const botB = aglDrapeFloor ? groundAt(n[0], n[1]) + nm(area.floorAgl) : grounded ? groundAt(n[0], n[1]) + nm(15) : nm(area.floor);
                    rims.push(p[0], botA, p[1], n[0], botB, n[1], p[0], nm(area.ceiling), p[1], n[0], nm(area.ceiling), n[1]);
                    const turn = Math.abs(Math.atan2(n[1] - p[1], n[0] - p[0]) - Math.atan2(p[1] - o[1], p[0] - o[0]));
                    run += Math.hypot(n[0] - p[0], n[1] - p[1]);
                    if (Math.min(turn, 2 * Math.PI - turn) > 0.5 || run > 2.5) {
                        ribs.push(p[0], aglDrapeFloor ? botA : nm(floor), p[1], p[0], nm(area.ceiling), p[1]);
                        run = 0;
                    }
                });
            }
            const rim = new LineSegments2(new LineSegmentsGeometry().setPositions(rims), paint(`${area.kind} rims`, () => wide(fat(s.color, 1.6, s.line === "dashed"))));
            if (s.line === "dashed")
                rim.computeLineDistances();
            group.add(rim);
            if (ribs.length)
                group.add(new LineSegments2(new LineSegmentsGeometry().setPositions(ribs), paint(`${area.kind} ribs`, () => wide(fat(s.color, 1, false, 0.45)))));
        }
        if (s.walls) {
            // The chart's own form: ceiling over floor, centered on the area's roof.
            const [x, z] = tagSpot(live);
            const node = fraction(area, surface);
            node.classList.add("tag");
            tagged.set(node, live);
            addTag(node, new THREE.Vector3(x, nm(area.ceiling), z), 5 - Math.min(4, Math.log10(live.size + 1)), () => live.t === 1 && inMode(live), shelfTags, { centered: true });
        }
    };
    if (!country)
        for (const l of lives)
            stand(l);
    shelfTags.sort((a, c) => a.pri - c.pri);
    // Airports with procedures get a tag at the field; tapping it makes the airport current, or answers a tap question there.
    let tapFn = null;
    const tapAirport = (id) => {
        const a = data.airports.find((x) => x.id === id);
        if (tapFn)
            tapFn({ area: null, at: [a.lat, a.lon] });
        else
            airport(id);
    };
    const airportTag = (a) => {
        const node = el("button", "tag apt", a.id);
        node.setAttribute("type", "button");
        // In accessibility mode the search box's airport list and In view reach them; the map is not dozens of tab stops.
        if (loose)
            node.tabIndex = -1;
        node.addEventListener("click", () => tapAirport(a.id));
        return addTag(node, toLocal([a.lat, a.lon, a.elev]), 0, () => true, airportTags);
    };
    if (!country)
        for (const a of data.airports)
            if (a.procedures.length)
                airportTag(a);
    const tappable = lives.filter((l) => canTap(l.area.kind)).sort((a, c) => a.size - c.size);
    // Optional FAA Digital Obstacle File (DOF >= 500 ft AGL) visualization layer: lazy-loaded on demand and rendered in
    // 2 static InstancedMesh draw calls total (slender hazard masts + pinnacle beacons); OFF by default.
    // Visualization only: the 500 ft AGL threshold does NOT establish obstacle clearance or terrain safety.
    const obstacleGroup = new THREE.Group();
    obstacleGroup.visible = false;
    world.add(obstacleGroup);
    const obsWide = { value: 1 };
    const OBS_PROGRAM_KEY = "skycake-obstacle-v1";
    const withObsWidth = (m) => {
        m.customProgramCacheKey = () => OBS_PROGRAM_KEY;
        m.onBeforeCompile = (sh) => {
            sh.uniforms.uObsWide = obsWide;
            sh.vertexShader = sh.vertexShader
                .replace("#include <common>", "#include <common>\nuniform float uObsWide;")
                .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.xz *= uObsWide;");
        };
        return m;
    };
    let obstacleIndex = null;
    let obstacleSpots = [];
    let obstacleMasts = null;
    let obstacleTips = null;
    let layObstacles = () => { };
    let updateObstaclesTerrain = (_loaded) => { };
    let obstacleLoad = null;
    const ensureObstacles = () => {
        if (obstacleLoad)
            return obstacleLoad;
        obstacleLoad = (async () => {
            if (!data.obstacles?.url)
                return;
            const file = await fetch(data.obstacles.url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
            if (!file)
                return void (obstacleLoad = null); // turning it on again tries again
            const { items } = decodeObstacles(file);
            if (!items.length)
                return;
            const cone = new THREE.ConeGeometry(0.09, 1, 6);
            cone.translate(0, 0.5, 0);
            const masts = new THREE.InstancedMesh(cone, withObsWidth(new THREE.MeshBasicMaterial({ color: 0xff5a26, transparent: true, opacity: 0.9 })), items.length);
            masts.renderOrder = 1.5;
            const tipGeo = new THREE.OctahedronGeometry(0.11, 0);
            const tips = new THREE.InstancedMesh(tipGeo, withObsWidth(new THREE.MeshBasicMaterial({ color: 0xffd166 })), items.length);
            tips.renderOrder = 1.6;
            const spots = new Array(items.length);
            const mArr = masts.instanceMatrix.array;
            const tArr = tips.instanceMatrix.array;
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                const [x, z] = toMap(it.lat, it.lon);
                // On national maps, anchor base cleanly into streamed terrain without ever raising the top above FAA AMSL.
                const baseY = country ? Math.min(groundAt(x, z), nm(it.amsl - it.agl - 250)) : groundAt(x, z);
                const topY = country ? nm(it.amsl) : Math.max(baseY + nm(it.agl), nm(it.amsl));
                const h = Math.max(nm(100), topY - baseY);
                spots[i] = { obstacle: it, x, z, baseY, topY: baseY + h };
                const o = i * 16;
                mArr[o] = 1;
                mArr[o + 1] = 0;
                mArr[o + 2] = 0;
                mArr[o + 3] = 0;
                mArr[o + 4] = 0;
                mArr[o + 5] = h;
                mArr[o + 6] = 0;
                mArr[o + 7] = 0;
                mArr[o + 8] = 0;
                mArr[o + 9] = 0;
                mArr[o + 10] = 1;
                mArr[o + 11] = 0;
                mArr[o + 12] = x;
                mArr[o + 13] = baseY;
                mArr[o + 14] = z;
                mArr[o + 15] = 1;
                tArr[o] = 1;
                tArr[o + 1] = 0;
                tArr[o + 2] = 0;
                tArr[o + 3] = 0;
                tArr[o + 4] = 0;
                tArr[o + 5] = 0.25;
                tArr[o + 6] = 0;
                tArr[o + 7] = 0;
                tArr[o + 8] = 0;
                tArr[o + 9] = 0;
                tArr[o + 10] = 1;
                tArr[o + 11] = 0;
                tArr[o + 12] = x;
                tArr[o + 13] = baseY + h;
                tArr[o + 14] = z;
                tArr[o + 15] = 1;
            }
            masts.count = tips.count = items.length;
            masts.instanceMatrix.needsUpdate = tips.instanceMatrix.needsUpdate = true;
            const sphere = obstacleBoundingSphere(spots);
            masts.boundingSphere = new THREE.Sphere(new THREE.Vector3(sphere.cx, sphere.cy, sphere.cz), sphere.radius);
            tips.boundingSphere = masts.boundingSphere.clone();
            obstacleSpots = spots;
            obstacleMasts = masts;
            obstacleTips = tips;
            obstacleIndex = createObstacleIndex(spots);
            // Scale mast width smoothly via shader uniform so GPU instance matrices stay static during pan/drag.
            if (country) {
                obsWide.value = Math.max(1, camera.position.distanceTo(controls.target) / 150);
                layObstacles = () => {
                    obsWide.value = Math.max(1, camera.position.distanceTo(controls.target) / 150);
                };
                updateObstaclesTerrain = (loaded) => {
                    let changed = false;
                    for (let i = 0; i < obstacleSpots.length; i++) {
                        const s = obstacleSpots[i];
                        const it = s.obstacle;
                        if (loaded && (it.lat < loaded.s || it.lat > loaded.n || it.lon < loaded.w || it.lon > loaded.e))
                            continue;
                        const baseY = Math.min(groundAt(s.x, s.z), nm(it.amsl - it.agl - 250));
                        if (Math.abs(baseY - s.baseY) < 1e-4)
                            continue;
                        const h = Math.max(nm(100), nm(it.amsl) - baseY);
                        s.baseY = baseY;
                        s.topY = baseY + h;
                        const o = i * 16;
                        mArr[o + 5] = h;
                        mArr[o + 13] = baseY;
                        tArr[o + 13] = baseY + h;
                        obstacleIndex?.expandY(baseY);
                        changed = true;
                    }
                    if (changed)
                        masts.instanceMatrix.needsUpdate = tips.instanceMatrix.needsUpdate = true;
                };
            }
            obstacleGroup.add(masts, tips);
            dirty = true;
        })();
        return obstacleLoad;
    };
    // Airways stand at their minimum enroute altitude; a leg with none lies on the chart. A stem from the ground up to each
    // fix shows its height and joins legs at different heights. Built lazily on first IFR switch on country maps.
    const airways = new THREE.Group();
    airways.visible = false;
    world.add(airways);
    const isIfr = () => mode === "ifr";
    /** Tags of a map's airways and fixes, made as they come near. */
    const awySpots = [];
    let airwaysBuilt = false;
    const ensureAirways = () => {
        if (airwaysBuilt)
            return;
        airwaysBuilt = true;
        const legs = [], stems = [];
        const awyTag = (node, at, pri) => {
            const make = () => addTag(node(), at, pri, isIfr, airwayTags);
            if (country)
                awySpots.push({ of: at, x: at.x, z: at.z, make, rank: 0 });
            else
                make();
        };
        const usedLegs = new Set();
        for (const a of data.airways) {
            const longest = [...a.legs].sort((l, m) => span2(m.pts) - span2(l.pts));
            // Each airway's name goes on its longest leg no other airway's name is on, so names on a shared route don't stack.
            const home = longest.find((l) => !usedLegs.has(String(l.pts))) ?? longest[0];
            usedLegs.add(String(home.pts));
            for (const l of a.legs) {
                const [[x0, z0], [x1, z1]] = l.pts.map(([lat, lon]) => toMap(lat, lon));
                const up = (x, z) => (l.ft === null ? groundAt(x, z) + nm(100) : nm(l.ft));
                // A leg on the chart follows the ground; one at altitude is straight.
                const steps = l.ft === null ? Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0))) : 1;
                for (let s = 0; s < steps; s++) {
                    const [xa, za, xb, zb] = [x0 + ((x1 - x0) * s) / steps, z0 + ((z1 - z0) * s) / steps, x0 + ((x1 - x0) * (s + 1)) / steps, z0 + ((z1 - z0) * (s + 1)) / steps];
                    legs.push(xa, up(xa, za), za, xb, up(xb, zb), zb);
                }
                if (l === home) {
                    const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
                    awyTag(() => el("div", "tag awy", a.name), new THREE.Vector3(x, up(x, z), z), 0);
                }
            }
        }
        for (const w of data.waypoints) {
            const [x, z] = toMap(w.lat, w.lon);
            if (w.ft !== null)
                stems.push(x, groundAt(x, z), z, x, nm(w.ft), z);
            awyTag(() => el("div", "tag wp", w.name), new THREE.Vector3(x, w.ft === null ? groundAt(x, z) + nm(100) : nm(w.ft), z), 1);
        }
        if (legs.length) {
            // As procedures: a black outline that writes no depth, under the color.
            const under = new LineSegments2(new LineSegmentsGeometry().setPositions(legs), new LineMaterial({ color: 0x000000, linewidth: 4.2, transparent: true, depthWrite: false }));
            under.renderOrder = 0.1;
            const line = new LineSegments2(new LineSegmentsGeometry().setPositions(legs), new LineMaterial({ color: AIRWAY, linewidth: 3, transparent: true }));
            line.renderOrder = 0.2;
            airways.add(under, line);
        }
        if (stems.length)
            airways.add(new LineSegments2(new LineSegmentsGeometry().setPositions(stems), fat(AIRWAY, 1.2, false, 0.8)));
    };
    if (!country)
        ensureAirways();
    // ---- A whole-country map. The raised areas nearest the view stand in full; the rest draw from one simplified mesh a type.
    const FULL = 80, KEEP = 110; // areas in full: built up to; kept while still among the nearest
    const AIRWAYS_WITHIN = 500; // past this they fade, and are gone by half again as far and a little
    let airwaysAt = 1;
    const FULL_WITHIN = 290; // the camera's distance past which none are, NM
    const TAGS = 90; // airports, and airways and fixes, with tags at once
    const far = new Map();
    const frustum = new THREE.Frustum(), viewMatrix = new THREE.Matrix4(), ball = new THREE.Sphere();
    const inView = (x, z, r) => {
        ball.center.set(x, 0, z);
        ball.radius = r + 3 * world.scale.y;
        return frustum.intersectsSphere(ball);
    };
    /** Within sight of the view, on a map; on a region always. */
    const near = (l) => !country || (inView(...l.at) && Math.hypot(l.at[0] - controls.target.x, l.at[1] - controls.target.z) - l.at[2] < 3 * camera.position.distanceTo(controls.target));
    const shown = new Map(), spotOf = new Map();
    /** Keeps tags for the spots nearest the view's center, making and removing them as it moves. */
    const nearTags = (all, list, on) => {
        const { x, z } = controls.target, reach = camera.position.distanceTo(controls.target);
        const pick = !on ? [] : all.filter((t) => inView(t.x, t.z, 0)).map((t) => ({ t, d: Math.hypot(t.x - x, t.z - z) / reach - t.rank })).sort((a, b) => a.d - b.d).slice(0, TAGS).map((q) => q.t);
        const keep = new Set(pick.map((t) => t.of));
        for (let i = list.length; i--;) {
            const of = spotOf.get(list[i]);
            if (!of || keep.has(of))
                continue;
            list[i].el.remove();
            spotOf.delete(list[i]);
            list.splice(i, 1);
            shown.delete(of);
        }
        for (const t of pick)
            if (!shown.has(t.of)) {
                const tag = t.make();
                shown.set(t.of, tag);
                spotOf.set(tag, t.of);
            }
    };
    const airportSpots = country ? data.airports.filter((a) => a.procedures.length).map((a) => {
        const [x, z] = toMap(a.lat, a.lon);
        // From far off the busiest fields keep their tags.
        return { of: a, x, z, make: () => airportTag(a), rank: Math.min(a.procedures.length, 60) / 40 };
    }) : [];
    let toStand = [], surveyed = "", surveyAt = 0;
    /** What stands in full, what is drawn from far, and whose tags show. True when anything changed. */
    const survey = (now) => {
        const { x, y, z } = camera.position, dist = camera.position.distanceTo(controls.target);
        const state = [x, y, z, controls.target.x, controls.target.z].map((n) => n.toFixed(dist > 100 ? 0 : 1)).join() + mode + keepRaised + world.scale.y + raisedAt;
        if (state !== surveyed && now - surveyAt > 120) {
            [surveyed, surveyAt] = [state, now];
            camera.updateMatrixWorld();
            frustum.setFromProjectionMatrix(viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
            const up = lives.filter((l) => (l.goal === 1 || l.t > 0) && inMode(l));
            const close = dist > FULL_WITHIN ? [] : up.filter(near).map((l) => ({ l, d: Math.hypot(l.at[0] - controls.target.x, l.at[1] - controls.target.z) - l.at[2] })).sort((a, b) => a.d - b.d).slice(0, KEEP).map((q) => q.l);
            const keep = new Set(close);
            for (const l of lives)
                if (l.clear && !keep.has(l))
                    l.clear();
            toStand = close.slice(0, FULL).filter((l) => !l.clear);
            nearTags(airportSpots, airportTags, tagsOn);
            if (mode === "ifr")
                ensureAirways();
            nearTags(awySpots, airwayTags, tagsOn && mode === "ifr" && dist < 1.2 * AIRWAYS_WITHIN);
            drawFar();
            if (obstacleGroup.visible)
                layObstacles();
            return true;
        }
        if (!toStand.length)
            return false;
        // A few milliseconds a frame, nearest first.
        for (const begun = performance.now(); toStand.length && performance.now() - begun < 4;) {
            const l = toStand.shift();
            stand(l);
            far.get(l.area.kind)?.one(l.area, false); // in one or the other, never both
        }
        if (!toStand.length)
            drawFar();
        return true;
    };
    const drawFar = () => {
        const from = (l) => !l.clear && (l.goal === 1 || l.t > 0) && inMode(l);
        for (const kind of new Set(lives.filter((l) => !far.has(l.area.kind) && from(l)).map((l) => l.area.kind))) {
            const s = STYLE[kind], flat = kind === "DC60", lines = flat || kind === "MODEC";
            const layer = farLayer(lives.filter((l) => l.area.kind === kind).map((l) => ({ area: l.area, rings: l.rings, holes: l.holes })), { color: s.color, roof: lines ? 0 : s.roof, wall: lines ? 0 : s.wall, walls: s.walls && !lines, over: !!s.over, turn: turn(kind) }, (a, x, z) => nm(farFloorFt(a, groundOf(a, data), groundFtAt, x, z)), (a, x, z) => (flat ? groundAt(x, z) + nm(100) : s.walls ? nm(a.ceiling) : groundAt(x, z) + nm(a.floorAgl ?? (a.floor - (a.ground ?? 0)))));
            if (emphasis.isActive())
                fade(layer.group, emphasis.currentDimFactor());
            far.set(kind, layer);
            world.add(layer.group);
        }
        for (const layer of far.values())
            layer.show((a) => from(livesOf.get(a)));
    };
    if (country) {
        onTerrainLoad = (loaded) => {
            let refreshed = false;
            for (const l of lives) {
                if (!l.clear || !l.draped)
                    continue;
                const [s, n, w, e] = l.box;
                if (n >= loaded.s && s <= loaded.n && e >= loaded.w && w <= loaded.e) {
                    l.clear();
                    refreshed = true;
                }
            }
            if (refreshed) {
                surveyed = "";
                surveyAt = 0;
                dirty = true;
            }
            if (obstacleGroup.visible) {
                updateObstaclesTerrain(loaded);
                dirty = true;
            }
        };
    }
    const setKind = (kind) => raised(kind, lives.some((l) => l.area.kind === kind && l.goal === 1));
    const put = (l, on) => {
        if (l.goal !== (on ? 1 : 0))
            raisedAt++;
        l.goal = on ? 1 : 0;
        if (still)
            l.t = l.goal;
        settled = false;
        dirty = true;
    };
    const set = (l, on) => {
        put(l, on);
        setKind(l.area.kind);
    };
    // Eases the camera to a view of the given spots, from the south so the chart reads upright, tilted the given
    // degrees above the horizon (90 looks straight down with north up).
    let fly = null;
    const frame = (spots, tiltDeg = 32, now = false) => {
        free = false;
        const box = new THREE.Box3();
        const scaled = spots.map((s) => new THREE.Vector3(s.x, s.y * world.scale.y, s.z));
        for (const s of scaled)
            box.expandByPoint(s);
        const center = box.getCenter(new THREE.Vector3());
        const tilt = (Math.min(tiltDeg, 89.9) * Math.PI) / 180;
        const back = new THREE.Vector3(0, Math.sin(tilt), Math.cos(tilt)), up = new THREE.Vector3(0, Math.cos(tilt), -Math.sin(tilt));
        const tv = Math.tan((camera.fov * Math.PI) / 360), th = tv * camera.aspect;
        // The nearest distance at which every spot is on screen, perspective included. Far spots look smaller, which
        // leaves empty sky, so a few rounds slide the view to center what shows, then fit again.
        let dist = 1;
        for (let round = 0; round < 4; round++) {
            dist = 1;
            for (const s of scaled) {
                const d = s.clone().sub(center);
                dist = Math.max(dist, d.dot(back) + Math.abs(d.x) / th, d.dot(back) + Math.abs(d.dot(up)) / tv);
            }
            let lo = Infinity, hi = -Infinity;
            for (const s of scaled) {
                const d = s.clone().sub(center);
                const y = d.dot(up) / ((dist - d.dot(back)) * tv);
                [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
            }
            center.addScaledVector(up, ((lo + hi) / 2) * dist * tv);
        }
        const p1 = center.clone().addScaledVector(back, dist * 1.04);
        if (now || still) {
            camera.position.copy(p1);
            controls.target.copy(center);
            fly = null;
            dirty = true;
        }
        else
            fly = { p0: camera.position.clone(), p1, t0: controls.target.clone(), t1: center, t: 0 };
    };
    // What is framed now, so a resize can frame it again.
    let framed = null;
    // Once someone moves the view it is theirs: no fly-in finishes, no resize refits it (a phone's toolbar hiding is a
    // resize), and they can't take it off the chart.
    let free = false;
    // The map's glide after a touch drag, NM a second.
    let glide = null;
    const takeOver = () => {
        fly = glide = null;
        framed = null;
        free = true;
        // What the label names moves away from under it.
        label(null, 0, 0);
        picked = null;
        host.dispatchEvent(new CustomEvent("skycake-moved", { bubbles: true }));
    };
    controls.addEventListener("start", takeOver);
    const keepOnChart = () => {
        const { target } = controls;
        // A little past the edge, more from far out, so a drag at the opening view isn't stopped short.
        const past = 0.15 * camera.position.distanceTo(target), [hw, hd] = [width / 2 + past, depth / 2 + past], [mx, mz] = middle;
        const dx = THREE.MathUtils.clamp(target.x, mx - hw, mx + hw) - target.x, dz = THREE.MathUtils.clamp(target.z, mz - hd, mz + hd) - target.z;
        if (!dx && !dz)
            return;
        target.x += dx;
        target.z += dz;
        camera.position.x += dx;
        camera.position.z += dz;
        dirty = true;
    };
    const WHOLE_TILT = 70; // a country is wide: from lower its far side is a sliver
    const whole = () => [new THREE.Vector3(middle[0] - width / 2, 0, middle[1] - depth / 2), new THREE.Vector3(middle[0] + width / 2, 0, middle[1] + depth / 2)];
    const ringSpots = (l) => l.rings.flat().map(([x, z]) => new THREE.Vector3(x, nm(l.area.ceiling), z));
    // Procedures: each path outlined in black at a constant width on screen, the missed approach dashed yellow and black.
    // A curtain drops from the path to the ground so its height reads from any angle.
    const route = new THREE.Group();
    world.add(route);
    const routeLayer = createRouteSceneLayer({
        world,
        tagBox,
        toMap,
        groundAt,
        nm,
        onDirty: () => (dirty = true),
    });
    const emphasis = new RouteEmphasisController();
    const emphasisRims = new THREE.Group();
    world.add(emphasisRims);
    const baseDim = new WeakMap();
    const path = (pts, color, dashed, opacity, style = {}) => {
        if (pts.length < 2)
            return [];
        const positions = pts.flatMap((p) => [p.x, p.y, p.z]);
        const lw = style.linewidth ?? 4.5;
        const ow = style.outlineWidth ?? 7.5;
        // The outline writes no depth: at the same depth as the color line, the two would flicker.
        const under = new Line2(new LineGeometry().setPositions(positions), new LineMaterial({ color: 0x000000, linewidth: ow, transparent: true, opacity: opacity * 0.9, depthWrite: false }));
        under.renderOrder = 0.1;
        const top = new Line2(new LineGeometry().setPositions(positions), new LineMaterial({ color, linewidth: lw, transparent: true, opacity, dashed, dashSize: style.dashSize ?? 0.7, gapSize: style.gapSize ?? 0.6 }));
        top.renderOrder = 0.2;
        if (dashed)
            top.computeLineDistances();
        route.add(under, top);
        return [under, top];
    };
    /** The mesh, and how many quads come before each point, so it can grow with the line. */
    const curtain = (pts, color, opacity) => {
        const verts = [], index = [], quads = [0];
        let n = 0;
        for (let i = 0; i < pts.length - 1; i++) {
            const steps = Math.max(1, Math.ceil(pts[i].distanceTo(pts[i + 1]) / 0.3));
            quads.push(quads[i] + steps);
            for (let s = 0; s <= steps; s++) {
                const p = pts[i].clone().lerp(pts[i + 1], s / steps);
                verts.push(p.x, p.y, p.z, p.x, groundAt(p.x, p.z) - 0.02, p.z);
                if (s < steps)
                    index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
                n += 2;
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
        geo.setIndex(index);
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, ...BOTH_SIDES }));
        route.add(mesh);
        return { mesh, quads };
    };
    // A closed line around x, z points: at height y, or on the ground following the terrain.
    const loop = (ring, color, linewidth, y) => {
        const pos = [];
        ring.forEach(([x0, z0], i) => {
            const [x1, z1] = ring[(i + 1) % ring.length];
            const steps = y === undefined ? Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.5)) : 1;
            for (let s = 0; s < steps; s++) {
                const [x, z] = [x0 + ((x1 - x0) * s) / steps, z0 + ((z1 - z0) * s) / steps];
                pos.push(x, y ?? groundAt(x, z) + nm(100), z);
            }
        });
        pos.push(pos[0], pos[1], pos[2]);
        const line = new Line2(new LineGeometry().setPositions(pos), new LineMaterial({ color, linewidth, transparent: true }));
        line.renderOrder = 0.2;
        return line;
    };
    const circle = (x, z, r) => Array.from({ length: 48 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 24), z + r * Math.sin((i * Math.PI) / 24)]);
    const dispose = (g) => g.traverse((o) => {
        const m = o;
        m.geometry?.dispose();
        m.material?.dispose();
    });
    const clearRoute = () => {
        dispose(route);
        route.clear();
        for (const t of approachTags)
            t.el.remove();
        approachTags = [];
        routePlaneTag = null;
        grows = [];
    };
    // The step timeline: procedures with draw grow path by path, fix tags show once drawn, the airplane flies.
    let tNow = 1, spunAt = 0;
    let grows = [];
    const grow = (g) => {
        const n = g.pts.length - 1;
        const d = THREE.MathUtils.clamp((tNow - g.from) / (g.to - g.from), 0, 1) * g.run[n];
        let j = 0;
        while (j < n - 1 && g.run[j + 1] < d)
            j++;
        const f = g.run[j + 1] > g.run[j] ? (d - g.run[j]) / (g.run[j + 1] - g.run[j]) : 1;
        const tip = g.pts[j].clone().lerp(g.pts[j + 1], f);
        for (const line of g.lines) {
            const end = line.geometry.attributes.instanceEnd;
            for (let i = 0; i < n; i++) {
                const q = i === j ? tip : g.pts[i + 1];
                end.setXYZ(i, q.x, q.y, q.z);
            }
            end.data.needsUpdate = true;
            line.geometry.instanceCount = d > 0 ? j + 1 : 0;
        }
        g.curtain.geometry.setDrawRange(0, d > 0 ? 6 * Math.round(g.quads[j] + f * (g.quads[j + 1] - g.quads[j])) : 0);
    };
    const runOf = (pts) => {
        let s = 0;
        return pts.map((p, i) => (s += i ? Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0));
    };
    // The airplane: outside the world, so a taller height scale lifts it without stretching it. Built on first use.
    let craft = null, prop = null, craftLoad = null;
    let flight = null, planeTag = null, routePlaneTag = null;
    const planeAt = new THREE.Vector3(), planeTagAt = new THREE.Vector3();
    let perNm = 1; // the model's scale for a 1 NM span
    const loadCraft = () => (craftLoad ??= import("./plane.js")
        .then(({ PLANE_GLB }) => new GLTFLoader().parseAsync(Uint8Array.from(atob(PLANE_GLB), (c) => c.charCodeAt(0)).buffer, ""))
        .then((gltf) => {
        const model = gltf.scene;
        // The propeller turns about its own centre, not the model's origin.
        prop = model.getObjectByName("Propeller_Cone") ?? null;
        if (prop) {
            const c = new THREE.Box3().setFromObject(prop).getCenter(new THREE.Vector3());
            prop.traverse((o) => o.geometry?.translate(-c.x, -c.y, -c.z));
            prop.position.add(c);
        }
        // Nose to -z (north), up +y; centred. Scaled in placePlane.
        const box = new THREE.Box3().setFromObject(model);
        model.position.sub(box.getCenter(new THREE.Vector3()));
        craft = new THREE.Group().add(model);
        perNm = 1 / (box.max.x - box.min.x);
        scene.add(craft);
        placePlane();
    })
        .catch((e) => console.warn(`skycake: no airplane: ${e}`)));
    const placePlane = () => {
        if (craft)
            craft.visible = !!flight;
        if (!flight)
            return;
        const p = along(flight, tNow);
        planeAt.copy(toLocal(p));
        // The altitude tag clears the airplane, whatever the height scale.
        planeTagAt.copy(planeAt).setY(planeAt.y + 0.6 / world.scale.y);
        const activePlaneTag = routePlaneTag ?? planeTag;
        if (activePlaneTag) {
            const text = Math.round(p[2]).toLocaleString("en-US");
            if (activePlaneTag.el.textContent !== text) {
                activePlaneTag.el.textContent = text;
                activePlaneTag.w = 0;
            }
        }
        if (!craft)
            return;
        craft.position.set(planeAt.x, planeAt.y * world.scale.y, planeAt.z);
        // A 1.2 NM span flying a procedure; parked for a question, 2 NM, to find in a frame 10 NM across.
        craft.scale.setScalar(perNm * (flight.length === 1 ? 2 : 1.2));
        // Along the line, or north on a single point.
        const [a, b] = tNow < 1 ? [p, along(flight, tNow + 0.001)] : [along(flight, tNow - 0.001), p];
        const [[xa, za], [xb, zb]] = [toMap(a[0], a[1]), toMap(b[0], b[1])], [dx, dz] = [xb - xa, zb - za];
        craft.rotation.y = dx || dz ? Math.atan2(-dx, -dz) : 0;
        dirty = true;
    };
    // What a scene highlights stands out, and what a keyboard user is on is focused.
    let focusMark = null;
    const unfocus = () => {
        if (!focusMark)
            return;
        world.remove(focusMark);
        dispose(focusMark);
        focusMark = null;
        dirty = true;
    };
    const fade = (o, f) => o.traverse((x) => {
        for (const m of [x.material ?? []].flat()) {
            m.userData.base ??= m.opacity;
            m.opacity = m.userData.base * f;
        }
    });
    let shownFixes = [];
    // What opens a fix's tag besides zoom and highlight: the mouse over it, a tap or keyboard focus on it, a question open.
    let pointedFix = null, openedFix = null, focusedFix = null, question = false;
    // Accessibility mode's number badges: their own layer, never hidden behind a tag, so every number on a list is on the map.
    const badgeBox = el("div", "badges");
    badgeBox.setAttribute("aria-hidden", "true");
    host.append(badgeBox);
    let badges = [];
    const placeBadges = () => {
        if (!badges.length)
            return;
        const w = sized[0] || host.clientWidth, h = sized[1] || host.clientHeight;
        for (let i = 0; i < badges.length; i++) {
            const b = badges[i];
            v.set(b.at.x, b.at.y * world.scale.y, b.at.z).project(camera);
            const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
            const show = v.z < 1 && x >= 0 && x <= w && y >= 0 && y <= h;
            if (show !== b.shown) {
                b.shown = show;
                b.el.style.visibility = show ? "visible" : "hidden";
            }
            if (show) {
                const tx = `translate(${px(x - 12)}px, ${px(y - 12)}px)`;
                if (tx !== b.tx) {
                    b.tx = tx;
                    b.el.style.transform = tx;
                }
            }
        }
    };
    // Where a candidate's badge goes: an area where its chart tag goes (raised: at its ceiling), a fix at its altitude, an airport on the ground.
    const badgeAt = (c) => {
        if ("area" in c) {
            const l = liveById(c.area);
            if (!l)
                return null;
            const [x, z] = tagSpot(l);
            return new THREE.Vector3(x, l.goal ? nm(l.area.ceiling) : groundAt(x, z), z);
        }
        const [lat, lon] = c.at;
        const fix = "fix" in c ? shownFixes.find(({ fix: f }) => f.name === c.fix && f.lat === lat && f.lon === lon)?.fix : undefined;
        const apt = "airport" in c ? data.airports.find((a) => a.id === c.airport) : undefined;
        const [x, z] = toMap(lat, lon);
        return new THREE.Vector3(x, fix ? nm(fix.ft) : apt ? nm(apt.elev) : groundAt(x, z), z);
    };
    // An airport diagram draped a little above the ground, or none. The same one again is left as it is.
    let plate = null, plateUrl = null, plateTicket = 0;
    const showDiagram = async (d) => {
        if ((d?.url ?? null) === plateUrl)
            return;
        const ticket = ++plateTicket;
        plateUrl = d?.url ?? null;
        if (plate) {
            world.remove(plate);
            plate.geometry.dispose();
            disposeChartTexture(plate.material.map);
            plate.material.dispose();
            plate = null;
            dirty = true;
        }
        if (!d)
            return;
        // With the heights the ground is drawn from there, or a hill would cover it.
        const [map] = await Promise.all([load(d.url).catch(() => null), terrain?.near(d.bounds)]);
        if (!map || ticket !== plateTicket || disposed)
            return disposeChartTexture(map);
        await ensureUploaded(map, d.url);
        if (ticket !== plateTicket || disposed)
            return disposeChartTexture(map);
        // The image's top is north, which leans on the USA and Alaska maps: each point goes by its own latitude and longitude.
        const { s, n, w, e } = d.bounds, geo = new THREE.PlaneGeometry(1, 1, 24, 24);
        const at = geo.attributes.position, uv = geo.attributes.uv;
        for (let i = 0; i < at.count; i++) {
            const [x, z] = toMap(s + uv.getY(i) * (n - s), w + uv.getX(i) * (e - w));
            at.setXYZ(i, x, groundAt(x, z) + nm(40), z);
        }
        plate = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
        plate.renderOrder = 0.05;
        world.add(plate);
        dirty = true;
    };
    // Where a scene's target is: an area's outline at its ceiling, a fix on a shown procedure, a procedure's paths, a
    // point on the ground.
    const onGround = (lat, lon) => {
        const [x, z] = toMap(lat, lon);
        return new THREE.Vector3(x, groundAt(x, z), z);
    };
    const targetSpots = (t, procs) => {
        if ("area" in t) {
            const resolved = resolveAreaId(t.area, knownAreaIds);
            return lives.filter((l) => l.area.id === resolved).flatMap(ringSpots);
        }
        if ("fix" in t)
            return procs.flatMap((p) => p.fixes).filter((f) => f.name === t.fix).slice(0, 1).map((f) => toLocal([f.lat, f.lon, f.ft]));
        if ("procedure" in t)
            return procs.filter((p) => p.airport === t.procedure.airport && p.name === t.procedure.name).flatMap((p) => p.paths.flatMap((x) => x.pts.map(toLocal)));
        if ("diagram" in t) {
            const d = data.airports.find((a) => a.id === t.diagram)?.diagram;
            if (!d)
                return [];
            return [[d.bounds.w, d.bounds.n], [d.bounds.e, d.bounds.n], [d.bounds.w, d.bounds.s], [d.bounds.e, d.bounds.s]].map(([lon, lat]) => onGround(lat, lon));
        }
        if ("airport" in t)
            return data.airports.filter((a) => a.id === t.airport).map((a) => onGround(a.lat, a.lon));
        return [onGround(...t.point)];
    };
    // Hover or tap picks raised airspace before flat airspace, with SFRAs yielding to smaller areas behind them.
    const ray = new THREE.Raycaster();
    // The ground under the ray. A march down it to the terrain; three's own raycast would test every triangle.
    const groundHit = () => {
        const { origin, direction: d } = ray.ray;
        if (d.y >= 0)
            return null;
        // Steps of 0.5 NM, as far as the camera can be from the chart.
        const p = origin.clone(), step = country ? Math.max(0.1, camera.position.distanceTo(controls.target) / 400) : 0.5;
        // On a map the camera can be a thousand miles up: start just over the highest ground.
        if (country)
            p.addScaledVector(d, Math.max(0, (origin.y - nm(20500) * world.scale.y) / -d.y));
        for (let s = 0, steps = country ? 4000 : Math.ceil((controls.maxDistance + Math.max(width, depth)) / 0.5); s < steps; s++) {
            p.addScaledVector(d, step);
            if (p.y <= groundAt(p.x, p.z) * world.scale.y)
                return p;
        }
        return null;
    };
    // A fix sits at its altitude, so the ground under a tap on it can be miles past it in a tilted view: a tap on a shown
    // fix's tag, or within 24 px of its point, is at the fix.
    const fixUnder = (e) => {
        if (!tagsOn)
            return null;
        const r = renderer.domElement.getBoundingClientRect();
        const live = shownFixes.filter(({ tag, sym }) => (sym ?? tag).live());
        const i = fixHit([e.clientX, e.clientY], live.map(({ tag }) => {
            const b = tag.el.style.visibility === "visible" ? tag.el.getBoundingClientRect() : null;
            v.set(tag.at.x, tag.at.y * world.scale.y, tag.at.z).project(camera);
            // Behind the camera, a fix is never the nearest point.
            const at = v.z < 1 ? [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height] : [Infinity, Infinity];
            return { at, ...(b && { tag: [b.left, b.top, b.right, b.bottom] }) };
        }));
        return i < 0 ? null : live[i].fix;
    };
    const fixAt = (e) => {
        const f = fixUnder(e);
        return f && [f.lat, f.lon];
    };
    const open = (f) => {
        if (f !== openedFix)
            [openedFix, dirty] = [f, true];
    };
    const pick = (e, bypassShelfTags = false) => {
        const r = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
        if (!bypassShelfTags) {
            for (const t of shelfTags) {
                if (t.el.style.visibility !== "visible")
                    continue;
                const b = t.el.getBoundingClientRect();
                if (e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom)
                    return tagged.get(t.el) ?? null;
            }
        }
        const up = lives.filter((l) => l.goal === 1 && inMode(l));
        let sfra;
        for (const hit of ray.intersectObjects(up.flatMap((l) => l.picks))) {
            const l = up.find((l) => l.picks.includes(hit.object));
            if (!l || (sfra && l.size >= sfra.size))
                continue;
            if (l.area.kind !== "SFRA")
                return l;
            sfra = l;
        }
        const p = groundHit();
        const flat = p && tappable.find((l) => near(l) && l.goal === 0 && (!sfra || l.size < sfra.size) && inMode(l) && l.rings.some((ring, idx) => inPoly([p.x, p.z], ring, l.holes[idx])));
        return flat ?? sfra ?? null;
    };
    const tell = (l, e) => {
        const r = renderer.domElement.getBoundingClientRect();
        label(l && l.area, e.clientX - r.left, e.clientY - r.top);
    };
    const el3d = renderer.domElement;
    const listeners = new AbortController();
    const { signal } = listeners;
    const usePointer = (e) => {
        const pen = e.pointerType === "pen";
        if (pen === host.hasAttribute("data-pen"))
            return;
        host.toggleAttribute("data-pen", pen);
        controls.enableZoom = !pen;
        label(null, 0, 0);
    };
    el3d.addEventListener("pointerover", usePointer, { signal });
    el3d.addEventListener("pointerdown", usePointer, { capture: true, signal });
    // The wheel zooms about the ground under the pointer. Taken before OrbitControls sees it.
    host.addEventListener("wheel", (e) => {
        // Over a tag too: it lies on the map.
        if (e.target !== el3d && !tagBox.contains(e.target))
            return;
        e.preventDefault();
        e.stopPropagation();
        glide = null;
        if (host.hasAttribute("data-pen"))
            return;
        // Lines or pages where a browser counts so; a trackpad's pinch comes with ctrl and small steps.
        const by = THREE.MathUtils.clamp(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1) * (e.ctrlKey ? 10 : 1), -300, 300);
        takeOver();
        about(groundUnder(at(e)) ?? controls.target.clone(), Math.exp(by * 0.0015));
        touchMoved();
    }, { capture: true, passive: false, signal });
    el3d.addEventListener("pointermove", (e) => {
        usePointer(e);
        if (e.pointerType === "mouse" && !e.buttons) {
            if (obstacleIndex && obstacleGroup.visible && obstacleTip) {
                const r = el3d.getBoundingClientRect();
                ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
                const hit = obstacleIndex.pickRay([ray.ray.origin.x, ray.ray.origin.y, ray.ray.origin.z], [ray.ray.direction.x, ray.ray.direction.y, ray.ray.direction.z], world.scale.y, obsWide.value);
                if (hit) {
                    obstacleTip(hit, e.clientX - r.left, e.clientY - r.top);
                    return;
                }
            }
            // As with a tap, a fix under the pointer comes first, and its tag isn't covered.
            const f = fixUnder(e);
            tell(f ? null : pick(e), e);
            if (f !== pointedFix)
                [pointedFix, dirty] = [f, true];
        }
    }, { signal });
    el3d.addEventListener("pointerleave", () => {
        label(null, 0, 0);
        if (pointedFix)
            [pointedFix, dirty] = [null, true];
    }, { signal });
    // A tap (not a drag): a flat area rises; a raised one is picked, then lowers on the next tap.
    let down = [0, 0], downAt = 0, most = 0;
    let downType = "";
    let picked = null;
    const fingers = new Map();
    let two = null;
    // Exactly two fingers on the view start a fresh gesture, also when a resting third one lifts.
    const regrip = () => {
        const [a, b] = [...fingers.values()];
        two = fingers.size === 2 ? twoFingers(a, b) : null;
    };
    const at = (e) => {
        const r = el3d.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
    };
    el3d.addEventListener("pointerdown", (e) => {
        downType = e.pointerType;
        glide = null;
        drag.clear();
        if (!fingers.size) {
            down = [e.clientX, e.clientY];
            downAt = performance.now();
        }
        if (e.pointerType !== "touch") {
            most = 1;
            held = e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey ? at(e) : null;
            return;
        }
        fingers.set(e.pointerId, at(e));
        most = Math.max(most, fingers.size);
        regrip();
        // Every finger's lift must reach the view, even over the tab bar, or it stays counted as down.
        el3d.setPointerCapture(e.pointerId);
    }, { signal });
    /** Where the mouse or pen holding the map was last. */
    let held = null;
    const UP = new THREE.Vector3(0, 1, 0);
    const drag = flick();
    // The spot on the ground under a point on screen. Near the horizon a finger has none to hold.
    const groundUnder = ([x, y]) => {
        ray.setFromCamera(new THREE.Vector2((x / el3d.clientWidth) * 2 - 1, -(y / el3d.clientHeight) * 2 + 1), camera);
        const { origin, direction: d } = ray.ray;
        if (d.y > -0.02)
            return null;
        const t = (controls.target.y - origin.y) / d.y;
        return t > 0 && t <= controls.maxDistance ? origin.clone().addScaledVector(d, t) : null;
    };
    // Keeps the ground under a finger as it moves. Toward the horizon a pixel spans miles, so there the map moves at most
    // half again as fast as at the middle of the view; over the sky, where a finger has no ground, it moves at that speed too.
    const slide = (from, to) => {
        const [a, c] = [groundUnder(from), groundUnder(to)];
        const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
        const off = camera.position.clone().sub(controls.target), dist = off.length();
        const perPx = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / el3d.clientHeight / Math.max(off.y / dist, 0.1);
        const most = 1.5 * perPx * Math.hypot(dx, dy);
        let shift;
        if (a && c)
            shift = a.sub(c);
        else {
            const side = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
            shift = side.clone().multiplyScalar(-dx).addScaledVector(UP.clone().cross(side), dy).setLength(most);
        }
        shift.clampLength(0, most);
        camera.position.add(shift);
        controls.target.add(shift);
        return shift;
    };
    /** Brings the view nearer to a spot (scale under 1) or farther, and turns it about it. */
    const about = (p, by, turn = 0) => {
        const off = camera.position.distanceTo(controls.target);
        const scale = THREE.MathUtils.clamp(off * by, controls.minDistance, controls.maxDistance) / off;
        for (const q of [camera.position, controls.target])
            q.sub(p).multiplyScalar(scale).applyAxisAngle(UP, turn).add(p);
    };
    const touchMoved = () => {
        label(null, 0, 0);
        keepOnChart();
        controls.update();
        camera.updateMatrixWorld();
        dirty = true;
    };
    // Run once a frame from the loop below, when both fingers' moves have arrived.
    let twoMoved = false;
    const readTwoFingers = () => {
        twoMoved = false;
        if (!two)
            return;
        const [a, b] = [...fingers.values()];
        const step = two(a, b);
        if (!step)
            return;
        takeOver();
        if (step.kind === "tilt") {
            view.orbit(0, (-step.dy / el3d.clientHeight) * Math.PI * 0.75);
        }
        else {
            // About the spot under the fingers, which a sure pinch takes with it.
            if (step.from[0] !== step.mid[0] || step.from[1] !== step.mid[1]) {
                slide(step.from, step.mid);
                camera.updateMatrixWorld();
            }
            about(groundUnder(step.mid) ?? controls.target.clone(), 1 / step.zoom, step.twist);
        }
        touchMoved();
    };
    el3d.addEventListener("pointermove", (e) => {
        if (held && e.pointerType !== "touch" && e.buttons & 1) {
            const now = at(e);
            if (host.hasAttribute("data-held") || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 3) {
                if (!host.hasAttribute("data-held")) {
                    host.toggleAttribute("data-held", true);
                    takeOver();
                }
                slide(held, now);
                held = now;
                touchMoved();
            }
            return;
        }
        const was = fingers.get(e.pointerId);
        if (!was)
            return;
        const now = at(e);
        fingers.set(e.pointerId, now);
        if (fingers.size !== 1) {
            twoMoved = true;
            return;
        }
        if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) <= 3)
            return;
        takeOver();
        const shift = slide(was, now);
        drag.move(shift.x, shift.z, e.timeStamp);
        touchMoved();
    }, { signal });
    el3d.addEventListener("pointercancel", (e) => {
        drag.clear();
        fingers.delete(e.pointerId);
        regrip();
    }, { signal });
    const pickAt = (e, touch) => {
        if (!isTap({ fingers: most, moved: Math.hypot(e.clientX - down[0], e.clientY - down[1]), ms: touch ? performance.now() - downAt : 0 }, loose))
            return;
        const quizzing = host.closest(".sc-quizzing") !== null;
        if (quizzing && !tapFn)
            return;
        // Where a finger can drag from a tag, the tag isn't the one receiving the tap (style.css).
        const tag = airportTags.find((t) => {
            const r = t.el.getBoundingClientRect();
            return t.el.style.visibility === "visible" && e.clientX > r.left - 6 && e.clientX < r.right + 6 && e.clientY > r.top - 6 && e.clientY < r.bottom + 6;
        });
        if (tag && !quizzing)
            return tapAirport(tag.el.textContent);
        const addPointPicking = host.closest(".sc-route-picking") !== null || (tapFn !== null && !quizzing);
        const l = pick(e, addPointPicking);
        if (tapFn) {
            const fix = fixAt(e), p = fix ? null : groundHit();
            if (fix || p)
                tapFn({ area: l?.area.id ?? null, at: fix ?? toLatLon(p.x, p.z) });
            return tell(l, e);
        }
        // A tap on a fix opens its tag (a finger has no hover), and leaves the airspace under it alone; a tap anywhere else
        // closes it.
        const f = fixUnder(e);
        open(f);
        if (f)
            return tell(null, e);
        // A second tap on the same area only hides its label; areas are lowered from the Airspace list.
        if (l && picked === l) {
            picked = null;
            return label(null, 0, 0);
        }
        if (l && l.goal === 0)
            set(l, true);
        picked = l;
        tell(l, e);
    };
    for (const type of ["pointerup", "pointercancel"])
        el3d.addEventListener(type, () => {
            held = null;
            host.removeAttribute("data-held");
        }, { signal });
    el3d.addEventListener("pointerup", (e) => {
        const touch = fingers.delete(e.pointerId);
        regrip();
        const speed = touch && !fingers.size && !still ? drag.lift(e.timeStamp) : null;
        if (speed)
            glide = new THREE.Vector3(speed[0], 0, speed[1]);
        drag.clear();
        if (!fingers.size && e.pointerType !== "mouse" && (touch || e.button === 0))
            pickAt(e, touch);
    }, { signal });
    el3d.addEventListener("click", (e) => {
        if (downType === "mouse")
            pickAt(e, false);
    }, { signal });
    let sized = [0, 0];
    let looping = false;
    let disposed = false;
    const size = () => {
        if (disposed)
            return;
        const { clientWidth: w, clientHeight: h } = host;
        const changed = sized[0] > 0 && (w !== sized[0] || h !== sized[1]);
        sized = [w, h];
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        // The farthest view of a map is all of it.
        if (country)
            controls.maxDistance = 1.15 * Math.max(width / camera.aspect, depth) / 2 / Math.tan((camera.fov * Math.PI) / 360);
        camera.updateProjectionMatrix();
        // A new shape (full screen, a turned phone) would clip what was in view.
        if (changed && framed)
            frame(framed.spots, framed.tilt, true);
        if (streamed)
            streamedBusy = true;
        // Drawn now: setSize clears the canvas, and waiting for the next frame shows it blank (a flash while dragging the
        // plate's divider). Not before the loop starts, when the scene is still being built.
        if (looping)
            draw();
        else
            dirty = true;
    };
    const resizeObserver = new ResizeObserver(size);
    resizeObserver.observe(host);
    size();
    const applyRouteEmphasis = (areaIds) => {
        dispose(emphasisRims);
        emphasisRims.clear();
        if (areaIds === null) {
            const res = emphasis.restore();
            if (!res.restored)
                return;
            const restoredRaised = res.raised ?? new Set();
            for (const l of lives) {
                put(l, restoredRaised.has(l.area.id));
                const nextDim = baseDim.get(l) ?? 1;
                if (country && l.dim !== nextDim)
                    l.clear?.();
                l.dim = nextDim;
                if (!country)
                    fade(l.group, l.dim);
            }
            if (country) {
                for (const f of far.values())
                    fade(f.group, 1);
                surveyed = "";
            }
            for (const k of new Set(lives.map((l) => l.area.kind)))
                setKind(k);
            dirty = true;
            return;
        }
        const resolvedIds = [];
        for (const id of areaIds) {
            const resolved = resolveAreaId(id, knownAreaIds);
            if (knownAreaIds.has(resolved))
                resolvedIds.push(resolved);
        }
        const state = emphasis.activate(lives.filter((l) => l.goal === 1).map((l) => l.area.id), resolvedIds);
        for (const l of lives) {
            put(l, state.raised.has(l.area.id));
            const nextDim = emphasis.dimFor(l.area.id, baseDim.get(l) ?? 1);
            if (country && l.dim !== nextDim)
                l.clear?.();
            l.dim = nextDim;
            if (!country)
                fade(l.group, l.dim);
            if (state.emphasized.has(l.area.id)) {
                for (const r of [...l.rings, ...l.holes.flat()]) {
                    emphasisRims.add(loop(r, new THREE.Color(STYLE[l.area.kind].color).lerp(new THREE.Color(0xffffff), 0.45), 2.4));
                }
            }
        }
        if (country) {
            for (const f of far.values())
                fade(f.group, state.dimFactor);
            surveyed = "";
        }
        for (const k of new Set(lives.map((l) => l.area.kind)))
            setKind(k);
        dirty = true;
    };
    const view = {
        dem: () => dem,
        maxDem: () => maxDem,
        obstacles: async (on) => {
            obstacleGroup.visible = on; // before the wait: turned off while the file loads, it stays off
            if (on) {
                const had = !!obstacleLoad;
                await ensureObstacles();
                if (had) {
                    updateObstaclesTerrain();
                    layObstacles();
                }
            }
            else {
                label(null, 0, 0);
            }
            dirty = true;
        },
        setA11y: (on) => {
            loose = on;
            still = reduced || on;
            for (const [m, w] of widened)
                m.linewidth = on ? w * WIDE : w;
            for (const t of airportTags)
                t.el.tabIndex = on ? -1 : 0;
            // The mode's tags are larger: measure them again.
            for (const t of [...approachTags, ...routeLayer.tags, ...airportTags, ...airwayTags, ...shelfTags])
                t.w = 0;
            dirty = true;
        },
        setRouteOverlay: (input) => {
            const model = routeLayer.update(input);
            if (!model) {
                applyRouteEmphasis(null);
            }
            else if (input && input.emphasizeAirspace !== false) {
                applyRouteEmphasis(model.enteredAreaIds);
            }
            else {
                applyRouteEmphasis(null);
            }
        },
        setRouteEmphasis: (areaIds) => {
            applyRouteEmphasis(areaIds);
        },
        focusPoint: (lat, lon, altFt, distanceNm = 20) => {
            const [x, z] = toMap(lat, lon);
            const y = (altFt !== undefined ? nm(altFt) : groundAt(x, z)) * world.scale.y;
            const target = new THREE.Vector3(x, y, z);
            const tilt = (38 * Math.PI) / 180;
            const dist = THREE.MathUtils.clamp(distanceNm, controls.minDistance, controls.maxDistance);
            const p1 = target.clone().add(new THREE.Vector3(0, Math.sin(tilt), Math.cos(tilt)).multiplyScalar(dist));
            framed = null;
            free = false;
            if (still) {
                camera.position.copy(p1);
                controls.target.copy(target);
                fly = null;
            }
            else {
                fly = { p0: camera.position.clone(), p1, t0: controls.target.clone(), t1: target, t: 0 };
            }
            dirty = true;
        },
        frameRoute: (points, tiltDeg = 36) => {
            if (!points.length)
                return;
            const spots = points.map(([lat, lon, altFt]) => {
                const [x, z] = toMap(lat, lon);
                return new THREE.Vector3(x, altFt !== undefined ? nm(altFt) : groundAt(x, z), z);
            });
            framed = { spots, tilt: tiltDeg };
            frame(spots, tiltDeg, false);
        },
        flyLine: (line, t = 0) => {
            if (routePlaneTag) {
                routePlaneTag.el.remove();
                const idx = approachTags.indexOf(routePlaneTag);
                if (idx >= 0)
                    approachTags.splice(idx, 1);
                routePlaneTag = null;
            }
            if (!line || !line.length) {
                flight = null;
                if (craft)
                    craft.visible = false;
                dirty = true;
                return;
            }
            flight = line;
            tNow = THREE.MathUtils.clamp(t, 0, 1);
            routePlaneTag = addTag(el("div", "tag plane"), planeTagAt, -2, () => true, approachTags);
            approachTags.sort((a, c) => a.pri - c.pri);
            void loadCraft();
            placePlane();
            dirty = true;
        },
        raise: (kind, on) => {
            for (const l of lives)
                if (l.area.kind === kind)
                    put(l, on);
            setKind(kind);
        },
        // Only the world stretches: the camera and what it looks at stay put.
        exaggerate: (n) => {
            world.scale.y = n;
            placePlane();
            dirty = true;
        },
        tags: (on) => {
            tagsOn = on;
            dirty = true;
        },
        orbit: (azimuth, polar) => {
            const off = camera.position.clone().sub(controls.target);
            const s = new THREE.Spherical().setFromVector3(off);
            s.theta += azimuth;
            s.phi = Math.min(Math.max(s.phi + polar, Math.max(controls.minPolarAngle, 0.05)), controls.maxPolarAngle);
            camera.position.copy(controls.target).add(off.setFromSpherical(s));
            takeOver();
            dirty = true;
        },
        zoom: (factor) => {
            const off = camera.position.clone().sub(controls.target);
            off.setLength(Math.min(Math.max(off.length() * factor, controls.minDistance), controls.maxDistance));
            camera.position.copy(controls.target).add(off);
            takeOver();
            dirty = true;
        },
        pan: (right, forward) => {
            // The camera's facing, flattened onto the ground; looking straight down, up on screen is forward.
            const off = controls.target.clone().sub(camera.position);
            const ahead = new THREE.Vector3(off.x, 0, off.z);
            if (ahead.lengthSq() < 1e-9)
                ahead.set(0, 1, 0).applyQuaternion(camera.quaternion).setY(0);
            ahead.normalize();
            const side = new THREE.Vector3(-ahead.z, 0, ahead.x);
            const shift = side.multiplyScalar(right).addScaledVector(ahead, forward).multiplyScalar(off.length());
            camera.position.add(shift);
            controls.target.add(shift);
            keepOnChart();
            controls.update();
            takeOver();
            dirty = true;
        },
        raiseArea: (id, on) => {
            const l = liveById(id);
            if (l)
                set(l, on);
        },
        raisedAreas: () => lives.filter((l) => l.goal === 1).map((l) => l.area.id),
        apply: async (sc, procs, now = false, framing = [], time = 1) => {
            glide = null;
            mode = modeOf(sc.chart);
            keepRaised = sc.keepRaised;
            settled = false;
            if (mode === "ifr")
                ensureAirways();
            airways.visible = mode === "ifr";
            for (const l of lives) {
                put(l, sc.raised.has(l.area.id));
            }
            for (const k of new Set(lives.map((l) => l.area.kind)))
                setKind(k);
            world.scale.y = sc.height;
            tagsOn = sc.tags;
            [pointedFix, openedFix, focusedFix] = [null, null, null];
            void showChart(sc.chart);
            clearRoute();
            unfocus();
            tNow = time;
            // With anything highlighted, what it does not name draws at 30% of its opacity.
            const hl = sc.highlight;
            const dim = (on) => (hl.length && !on ? 0.3 : 1);
            const hlProcs = procs.filter((p) => hl.some((t) => "procedure" in t && same(t.procedure, p)));
            const hlFix = (name) => hl.some((t) => "fix" in t && t.fix === name);
            for (const l of lives) {
                const on = hl.some((t) => "area" in t && t.area === l.area.id);
                const bd = dim(on);
                baseDim.set(l, bd);
                const effDim = emphasis.isActive() ? emphasis.dimFor(l.area.id, bd) : bd;
                // On a map a change stands the area again, in shared or faint materials.
                if (country && l.dim !== effDim)
                    l.clear?.();
                l.dim = effDim;
                if (!country)
                    fade(l.group, l.dim);
                // Flat or raised, a highlighted area gets a brighter outline on the ground (including any cutout holes).
                if (on)
                    for (const r of [...l.rings, ...l.holes.flat()])
                        route.add(loop(r, new THREE.Color(STYLE[l.area.kind].color).lerp(new THREE.Color(0xffffff), 0.4), 2));
            }
            for (const t of hl)
                if ("point" in t)
                    route.add(loop(circle(...toMap(...t.point), 0.25), 0xffffff, 2));
            for (const t of airportTags)
                t.el.classList.toggle("hl", hl.some((x) => "airport" in x && x.airport === t.el.textContent));
            // A procedure with draw grows path by path over the timeline; each fix tag shows once its point is drawn.
            const shows = new Map();
            // Flown by the airplane, a procedure's route grows under it, by distance, and the paths off the route draw at the end.
            const flown = sc.airplane && "along" in sc.airplane ? sc.airplane.along : null;
            procs.forEach((a) => {
                const draw = sc.procedures.find((r) => same(r, a))?.draw, n = a.paths.length, o = dim(hlProcs.includes(a));
                const shares = flown && same(flown, a) ? flightShares(a) : null;
                a.paths.forEach((p, k) => {
                    const [from, to] = shares ? (shares.get(p) ?? [0.999, 1]) : [k / n, (k + 1) / n];
                    const fullPts = p.pts.map(toLocal), fullRun = runOf(fullPts);
                    const fullLen = fullRun[fullRun.length - 1] || 1;
                    const pieces = splitPathByStatus(p);
                    let accLen = 0;
                    for (const piece of pieces) {
                        const pts = piece.pts.map(toLocal), run = runOf(pts);
                        const pieceLen = run[run.length - 1] || 0;
                        const subFrom = from + (to - from) * (accLen / fullLen);
                        accLen += pieceLen;
                        const subTo = pieces.length === 1 ? to : from + (to - from) * Math.min(1, accLen / fullLen);
                        const main = piece.seg === "final" || piece.seg === "common";
                        const isCond = piece.approx || piece.status === "conditional" || piece.seg === "vectors";
                        const isNominal = !isCond && piece.status === "nominal";
                        const color = isCond ? CONDITIONAL : PATH[piece.seg];
                        const curtainOpacity = isCond ? o * 0.06 : isNominal ? o * 0.12 : o * (main ? 0.28 : 0.14);
                        const dashed = isCond || isNominal || piece.seg === "missed";
                        const style = isCond
                            ? { dashSize: 0.3, gapSize: 0.3 }
                            : isNominal
                                ? { linewidth: 4.0, outlineWidth: 6.8, dashSize: 0.55, gapSize: 0.35 }
                                : {};
                        const c = curtain(pts, color, curtainOpacity);
                        const lines = path(pts, color, dashed, o, style);
                        if (draw && lines.length)
                            grows.push({ from: subFrom, to: subTo, pts, run, lines, curtain: c.mesh, quads: c.quads });
                    }
                    if (!draw)
                        return;
                    for (const f of a.fixes) {
                        const [x, z] = toMap(f.lat, f.lon), j = fullPts.findIndex((q) => Math.hypot(q.x - x, q.z - z) < 0.05);
                        // The earliest any path reaches it: an off-route transition can list a fix the route reaches sooner.
                        if (j >= 0)
                            shows.set(f, Math.min(shows.get(f) ?? 1, from + (to - from) * (fullRun[j] / fullLen)));
                    }
                });
                if (draw)
                    for (const f of a.fixes)
                        if (!shows.has(f))
                            shows.set(f, 1);
            });
            shownFixes = [];
            for (const f of fixTags(procs)) {
                const cls = f.seg === "final" || f.seg === "common" ? "g" : f.seg === "missed" ? "y" : "w";
                const lit = hlFix(f.name), limits = [f.alt, f.speed].filter(Boolean).join(" ");
                const node = el("div", `tag fix ${cls}${lit ? " hl" : ""}`, el("b", "", f.name, ...(f.role ? [el("i", "", f.role)] : [])), ...(limits ? [el("span", "alt", limits)] : []));
                const faded = dim(lit || hlProcs.some((p) => p.fixes.some((x) => x.name === f.name))) < 1;
                if (faded)
                    node.style.opacity = "0.3";
                const from = shows.get(f) ?? 0, at = toLocal([f.lat, f.lon, f.ft]);
                const opens = () => tagOpen({ kind: f.kind, highlighted: lit, pointed: f === pointedFix || f === openedFix || f === focusedFix, question, cameraNm: camera.position.distanceTo(controls.target) });
                // Symbols claim their space before every tag but the airplane's; a fix's tag sits clear above its symbol.
                let sym;
                if (f.kind) {
                    const mark = el("div", `tag sym ${cls}${lit ? " hl" : ""}`);
                    // While a question is open the final approach fix shows as any other (style.css), so the cross can't answer it.
                    mark.innerHTML = FIX_SVG[f.kind] + (f.role === "FAF" ? FAF_SVG : "");
                    if (faded)
                        mark.style.opacity = "0.3";
                    sym = addTag(mark, at, -1, () => tNow >= from, approachTags, { centered: true });
                }
                // A tag someone asked for (pointed at, tapped, highlighted, a question's answer) shows over nearby symbols.
                const first = () => lit || question || f === pointedFix || f === openedFix || f === focusedFix;
                const tag = addTag(node, at, f.role === "FAF" || f.role === "MAP" ? 0 : f.role ? 1 : 2, () => tNow >= from && opens(), approachTags, { over: sym, first });
                shownFixes.push({ fix: f, tag, sym });
            }
            // The airplane, at a point or flying a procedure's route; its tag is the altitude.
            const plane = sc.airplane;
            const file = plane && "along" in plane ? [...procs, ...framing].find((p) => same(p, plane.along)) : undefined;
            const flownLine = file ? flightLine(file) : null;
            flight = !plane ? null : "at" in plane ? [plane.at] : flownLine?.length ? flownLine : null;
            if (plane && !flight)
                console.warn("skycake: the airplane's procedure was not passed to apply");
            planeTag = null;
            if (flight?.length === 1) {
                // A parked airplane: a dashed line down to the ground and a ring there, so where it is reads at any angle.
                const [lat, lon, ft] = flight[0], [x, z] = toMap(lat, lon);
                path([new THREE.Vector3(x, nm(ft), z), new THREE.Vector3(x, groundAt(x, z), z)], 0xffffff, true, 0.9);
                route.add(loop(circle(x, z, 0.5), 0xffffff, 3));
            }
            if (flight) {
                // The altitude shows even if the model fails to load: an airplane question is asked about it.
                addTag(el("div", "tag plane"), planeTagAt, -2, () => true, approachTags);
                planeTag = approachTags[approachTags.length - 1];
                void loadCraft();
            }
            approachTags.sort((x, y) => x.pri - y.pri);
            const plateDone = showDiagram(sc.diagram ? (data.airports.find((a) => a.id === sc.diagram)?.diagram ?? null) : null);
            const cam = sc.camera;
            if (cam === null) {
                // Leave the camera where it is.
            }
            else if (typeof cam === "object" && "azimuth" in cam) {
                // Placed directly: looking toward the azimuth (degrees true), tilt degrees above the horizon, distance in NM.
                const [lat, lon] = cam.target;
                const [x, z] = toMap(lat, lon), target = new THREE.Vector3(x, groundAt(x, z) * world.scale.y, z);
                const [az, t] = [(cam.azimuth * Math.PI) / 180, (cam.tilt * Math.PI) / 180];
                const p1 = target.clone().add(new THREE.Vector3(-Math.sin(az) * Math.cos(t), Math.sin(t), Math.cos(az) * Math.cos(t)).multiplyScalar(cam.distance));
                framed = null;
                free = false;
                if (now || still) {
                    camera.position.copy(p1);
                    controls.target.copy(target);
                    fly = null;
                }
                else
                    fly = { p0: camera.position.clone(), p1, t0: controls.target.clone(), t1: target, t: 0 };
            }
            else {
                let spots;
                let tilt = 32;
                if (cam === "fit" || cam === "top") {
                    spots = lives.filter((l) => sc.raised.has(l.area.id) && inMode(l)).flatMap(ringSpots);
                    if (cam === "top")
                        tilt = 90;
                    else if (country)
                        [spots, tilt] = [whole(), WHOLE_TILT];
                }
                else {
                    spots = cam.frame.flatMap((t) => targetSpots(t, [...procs, ...framing]));
                    tilt = cam.tilt ?? 32;
                }
                if (!spots.length)
                    spots = whole();
                framed = { spots, tilt };
                frame(spots, tilt, now);
            }
            view.timeline(time);
            await plateDone;
        },
        timeline: (t) => {
            if (t !== tNow)
                spunAt = performance.now();
            tNow = t;
            for (const g of grows)
                grow(g);
            placePlane();
            dirty = true;
        },
        camera: () => {
            const off = camera.position.clone().sub(controls.target);
            const distance = off.length();
            return {
                azimuth: (THREE.MathUtils.radToDeg(Math.atan2(-off.x, off.z)) + 360) % 360,
                tilt: THREE.MathUtils.radToDeg(Math.asin(off.y / distance)),
                distance,
                target: toLatLon(controls.target.x, controls.target.z),
            };
        },
        tap: (fn) => {
            tapFn = fn;
        },
        onScreen: () => {
            const seen = (x, y, z) => {
                v.set(x, y * world.scale.y, z).project(camera);
                return v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
            };
            const { x: cx, z: cz } = controls.target;
            // shortcut: an area counts when a point of its outline is in view or it lies under the view's centre, so one only
            // crossing the view edge to edge is missed. Upgrade if tap to find misses areas in use.
            const areas = tappable.filter((l) => near(l) && inMode(l) && (l.rings.some((r, idx) => inPoly([cx, cz], r, l.holes[idx])) || l.rings.some((r) => r.some(([x, z]) => seen(x, l.goal ? nm(l.area.ceiling) : groundAt(x, z), z)))));
            const at = (lat, lon) => [lat, lon];
            return [
                ...areas.map((l) => ({ area: l.area.id, name: l.area.name, floor: areaFloorText(l.area, groundOf(l.area, data)), ceiling: areaCeilingText(l.area, groundOf(l.area, data)) })),
                ...shownFixes.filter(({ fix: f, tag, sym }) => (sym ?? tag).live() && seen(...toLocal([f.lat, f.lon, f.ft]).toArray())).map(({ fix: f }) => ({ fix: f.name, name: f.name, at: at(f.lat, f.lon) })),
                ...data.airports.filter((a) => a.procedures.length && seen(...toLocal([a.lat, a.lon, a.elev]).toArray())).map((a) => ({ airport: a.id, name: a.name, at: at(a.lat, a.lon) })),
            ];
        },
        focus: (c) => {
            unfocus();
            // A fix with keyboard focus opens its tag until focus moves on.
            if (focusedFix)
                [focusedFix, dirty] = [null, true];
            if (!c)
                return;
            if ("area" in c) {
                const l = liveById(c.area);
                focusMark = new THREE.Group().add(...(l ? [...l.rings, ...l.holes.flat()].map((r) => loop(r, 0xffffff, 3)) : []));
            }
            else {
                const [lat, lon] = c.at;
                // A fix is ringed at its altitude, an airport on the ground.
                const fix = "fix" in c ? shownFixes.find(({ fix: f }) => f.name === c.fix && f.lat === lat && f.lon === lon)?.fix : undefined;
                focusedFix = fix ?? null;
                focusMark = loop(circle(...toMap(lat, lon), 0.4), 0xffffff, 3, fix && nm(fix.ft));
            }
            world.add(focusMark);
            dirty = true;
        },
        numbers: (list) => {
            badgeBox.replaceChildren();
            badges = (list ?? []).flatMap((c, i) => {
                const at = badgeAt(c);
                if (!at)
                    return [];
                const b = el("span", "badge", String(i + 1));
                b.style.visibility = "hidden";
                badgeBox.append(b);
                return [{ el: b, at, shown: false, tx: "" }];
            });
            placeBadges();
        },
        preload: (name) => {
            if (country)
                return; // its charts come as tiles
            const over = name === "tac" ? tac : name === "area" ? area : undefined;
            for (const u of [(name === "area" || name === "low") && low ? low : data.charts.sectional, over?.url])
                if (u)
                    texture(u).catch(() => { });
        },
        hints: (on) => {
            host.classList.toggle("sc-no-hints", !on);
            question = !on;
            for (const t of approachTags)
                t.w = 0; // the altitudes change the tags' widths
            dirty = true;
        },
        dispose: () => {
            if (disposed)
                return;
            disposed = true;
            looping = false;
            renderer.setAnimationLoop(null);
            resizeObserver.disconnect();
            listeners.abort();
            controls.dispose();
            streamed?.dispose();
            for (const l of lives)
                l.clear?.();
            widened.length = 0;
            for (const m of shared.values())
                m.dispose();
            shared.clear();
            for (const f of far.values()) {
                dispose(f.group);
                world.remove(f.group);
            }
            far.clear();
            clearRoute();
            routeLayer.dispose();
            dispose(emphasisRims);
            world.remove(emphasisRims);
            dispose(airways);
            world.remove(airways);
            if (obstacleMasts || obstacleTips) {
                dispose(obstacleGroup);
                obstacleMasts = obstacleTips = null;
            }
            world.remove(obstacleGroup);
            unfocus();
            if (plate) {
                world.remove(plate);
                plate.geometry.dispose();
                disposeChartTexture(plate.material.map);
                plate.material.dispose();
                plate = null;
            }
            if (craft) {
                dispose(craft);
                scene.remove(craft);
                craft = null;
            }
            if (chartMesh) {
                chartMesh.geometry.dispose();
                world.remove(chartMesh);
                chartMesh = null;
            }
            material?.dispose();
            edgeAlpha?.dispose();
            hatch.dispose();
            disposeChartTexture(sectional);
            disposeChartTexture(tacTex);
            for (const p of textures.values())
                void p.then((t) => disposeChartTexture(t)).catch(() => { });
            textures.clear();
            tagBox.remove();
            badgeBox.remove();
            el3d.remove();
            renderer.dispose();
            renderer.forceContextLoss?.();
        },
    };
    frame(whole(), country ? WHOLE_TILT : 32, true);
    // The first frame's work, the chart uploads and every shader (hidden things too, for the first raise), done now,
    // under the page's loading screen, not as a stall once the map is up.
    const draw = () => {
        if (disposed || contextLost || renderer.getContext().isContextLost())
            return;
        dirty = false;
        renderer.render(scene, camera);
        place();
        placeBadges();
    };
    el3d.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        contextLost = true;
    }, { signal });
    el3d.addEventListener("webglcontextrestored", () => {
        contextLost = false;
        if (disposed)
            return;
        hatch.needsUpdate = true;
        if (edgeAlpha)
            edgeAlpha.needsUpdate = true;
        const tasks = [];
        if (!country && material && chartUniforms) {
            if (material.map && isValidImageSource(material.map.image)) {
                tasks.push(ensureUploaded(material.map));
            }
            if (chartUniforms.overOn.value > 0 && chartUniforms.overMap.value && isValidImageSource(chartUniforms.overMap.value.image)) {
                tasks.push(ensureUploaded(chartUniforms.overMap.value));
            }
        }
        const plateMap = plate?.material?.map;
        if (plateMap && isValidImageSource(plateMap.image)) {
            tasks.push(ensureUploaded(plateMap, plateUrl ?? undefined));
        }
        dirty = true;
        void Promise.all(tasks).then(() => {
            if (disposed || contextLost)
                return;
            dirty = true;
            if (looping)
                draw();
        });
    }, { signal });
    await step("prepare");
    if (!country && !contextLost && !renderer.getContext().isContextLost()) {
        await ensureUploaded(sectional, data.charts.sectional);
        if (tac)
            await ensureUploaded(tacTex, tac.url);
    }
    const hidden = [];
    scene.traverse((o) => {
        if (o.visible)
            return;
        hidden.push(o);
        o.visible = true;
    });
    if (!contextLost && !renderer.getContext().isContextLost()) {
        await renderer.compileAsync(scene, camera);
    }
    for (const o of hidden)
        o.visible = false;
    draw();
    looping = true;
    const seenFrom = new THREE.Matrix4();
    const heights = new Map(); // how far up each type's highest area is, 0 to 1
    const activeFrameMs = [];
    let last = performance.now(), lastDrawAt = 0, lastAt = [controls.target.x, controls.target.z];
    renderer.setAnimationLoop((now) => {
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        if (!settled) {
            settled = !!country; // a region's areas are few: looked at every frame
            let moved = false;
            heights.clear();
            for (const l of lives) {
                if (l.t !== l.goal) {
                    l.t = l.goal > l.t ? Math.min(1, l.t + dt / RAISE_SECONDS) : Math.max(0, l.t - dt / RAISE_SECONDS);
                    dirty = moved = true;
                    if (l.t !== l.goal)
                        settled = false;
                }
                if (l.t > (heights.get(l.area.kind) ?? 0))
                    heights.set(l.area.kind, l.t);
                const ease = l.t * (2 - l.t);
                l.group.visible = l.t > 0 && inMode(l);
                l.group.scale.y = Math.max(ease, 0.001);
            }
            // All the way down is out of the far view too.
            if (moved && settled)
                raisedAt++;
        }
        for (const v of inside)
            v.line.visible = !livesOf.get(v.by).group.visible;
        if (twoMoved)
            readTwoFingers();
        if (fly) {
            fly.t = Math.min(1, fly.t + dt / 0.7);
            const e = fly.t * fly.t * (3 - 2 * fly.t);
            camera.position.lerpVectors(fly.p0, fly.p1, e);
            controls.target.lerpVectors(fly.t0, fly.t1, e);
            dirty = true;
            if (fly.t === 1)
                fly = null;
        }
        if (glide) {
            const left = Math.exp(-dt / GLIDE_SECONDS), shift = glide.clone().multiplyScalar(GLIDE_SECONDS * (1 - left));
            camera.position.add(shift);
            controls.target.add(shift);
            glide.multiplyScalar(left);
            if (glide.length() < 0.01 * camera.position.distanceTo(controls.target))
                glide = null;
            dirty = true;
        }
        // The propeller turns while the timeline moves (a walkthrough playing), not when paused or with reduced motion.
        if (prop && craft?.visible && !still && now - spunAt < 250) {
            prop.rotation.z += dt * 40;
            dirty = true;
        }
        if (free) {
            keepOnChart();
            // On a country's map the view turns about the ground itself, mountains included.
            if (country) {
                const rise = (groundAt(controls.target.x, controls.target.z) * world.scale.y - controls.target.y) * Math.min(1, dt * 10);
                if (Math.abs(rise) > 1e-4) {
                    controls.target.y += rise;
                    camera.position.y += rise;
                    dirty = true;
                }
            }
            // Never under the ground.
            const least = (groundAt(camera.position.x, camera.position.z) + nm(700)) * world.scale.y;
            if (camera.position.y < least) {
                camera.position.y = least;
                dirty = true;
            }
        }
        controls.update();
        camera.updateMatrixWorld();
        const moving = !camera.matrixWorld.equals(seenFrom);
        if (streamed) {
            const d = camera.position.distanceTo(controls.target);
            if (Math.abs(camera.near / (d * 0.02) - 1) > 0.05) {
                [camera.near, camera.far] = [d * 0.02, d * 2 + 4000];
                camera.updateProjectionMatrix();
            }
            camera.updateMatrixWorld();
            if (streamedBusy || dirty || moving) {
                streamedBusy = streamed.update(camera, [controls.target.x - lastAt[0], controls.target.z - lastAt[1]]);
                if (streamedBusy)
                    dirty = true;
            }
            lastAt = [controls.target.x, controls.target.z];
            if (survey(now))
                dirty = true;
            // From far off the airways would hide the chart under them.
            if (mode === "ifr") {
                ensureAirways();
                const thin = 1 - THREE.MathUtils.smoothstep(d, AIRWAYS_WITHIN, 1.6 * AIRWAYS_WITHIN);
                if (thin !== airwaysAt) {
                    airwaysAt = thin;
                    fade(airways, thin);
                    dirty = true;
                }
                airways.visible = thin > 0;
            }
            else {
                airways.visible = false;
            }
            for (const [kind, f] of far) {
                const t = heights.get(kind) ?? 0;
                f.group.scale.y = Math.max(t * (2 - t), 0.001);
            }
        }
        seenFrom.copy(camera.matrixWorld);
        // Once more when it stops, for the whole pixels.
        if (moving !== sliding)
            [sliding, dirty] = [moving, true];
        if (dirty) {
            if (renderer.getPixelRatio() > 2) {
                if (lastDrawAt > 0) {
                    const gap = now - lastDrawAt;
                    if (gap < 100) {
                        activeFrameMs.push(gap);
                        if (activeFrameMs.length >= 60) {
                            const sorted = [...activeFrameMs].sort((a, b) => a - b);
                            if (sorted[30] > 24) {
                                renderer.setPixelRatio(2);
                                renderer.setSize(sized[0], sized[1], false);
                            }
                            activeFrameMs.length = 0;
                        }
                    }
                }
                lastDrawAt = now;
            }
            draw();
        }
    });
    return view;
}
