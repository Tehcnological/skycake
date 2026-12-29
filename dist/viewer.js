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
import { areaCeilingHundreds, areaCeilingText, areaFloorHundreds, areaFloorText, deepest, inPoly, inRing, isSurface, modeOf, shownIn, tappable as canTap } from "./airspace.js";
import { decodeDem } from "./dem.js";
import { drapeRing } from "./drape.js";
import { decodeObstacles } from "./obstacles.js";
import { splitPathByStatus } from "./procedure.js";
import { projectionOf } from "./projection.js";
import { flick, isTap, twoFingers } from "./gesture.js";
import { fixHit, fixTags, liftOver, placeOrder, tagOpen } from "./roam.js";
import { FIX_SVG } from "./symbols.js";
import { along, flightLine, flightShares } from "./fly.js";
import { PLANE_GLB } from "./plane.js";
const FT_PER_NM = 6076;
const BLUE = 0x2f6bff;
const MAGENTA = 0xd0349c;
const GRAY = 0x7d8a96;
const ORANGE = 0xff7a1a;
const RED = 0xc8303c;
const RING_BLUE = 0x2b8fd6;
// After the chart legend: B solid blue, C solid magenta, D dashed blue, E dashed magenta, E 700 ft a magenta tint,
// Mode C a thin magenta outline, TRSA gray, restricted/prohibited/warning and special air traffic rules hatched blue,
// MOA/alert hatched magenta, permanent TFRs hatched red, national security areas dashed magenta, the ADIZ a red line,
// the DCA 60 NM ring a light blue dashed line on the ground, Class E from other floors a faint blue sheet at that floor.
// The SFRA is orange, not the chart's blue, so it stands apart from Class B in both modes.
export const STYLE = {
    B: { color: BLUE, wall: 0.42, roof: 0.24, line: "solid", walls: true },
    C: { color: MAGENTA, wall: 0.42, roof: 0.24, line: "solid", walls: true },
    D: { color: BLUE, wall: 0.34, roof: 0.2, line: "dashed", walls: true },
    E: { color: MAGENTA, wall: 0.28, roof: 0.14, line: "dashed", walls: true },
    E700: { color: MAGENTA, wall: 0, roof: 0.1, line: "none", walls: false },
    EFLOOR: { color: BLUE, wall: 0, roof: 0.07, line: "solid", walls: false },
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
    ADIZ: { color: RED, wall: 0, roof: 0, line: "dashed", walls: false },
    DC60: { color: RING_BLUE, wall: 0, roof: 0, line: "dashed", walls: false },
};
// Approaches: white transitions, green final, yellow missed. Departures and arrivals: white transitions, green common route.
// Radar vectors between the field and a departure or arrival: white and black dashes.
const PATH = { transition: 0xffffff, final: 0x22d36b, common: 0x22d36b, missed: 0xffc21a, vectors: 0xffffff };
// Conditional / aircraft-dependent display approximations use distinct fine-dashed translucent tones so they can never
// be mistaken for resolved published trajectories.
const PATH_CONDITIONAL = { transition: 0x7dd3fc, final: 0x7dd3fc, common: 0x7dd3fc, missed: 0xffd978, vectors: 0xd8e2ec };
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
/** Ceiling over floor, as the chart prints them. */
export const fraction = (a, ground) => el("div", `frac ${STYLE[a.kind].color === MAGENTA ? "m" : "b"}`, el("b", "", areaCeilingHundreds(a, ground)), el("b", "", areaFloorHundreds(a, ground)));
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
    const [[west, north], [east, south]] = [toMap(b.n, b.w), toMap(b.s, b.e)];
    const width = east - west, depth = south - north;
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
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.prepend(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minDistance = 3;
    // Far enough back to see the whole area in a tall, narrow view.
    controls.maxDistance = Math.max(300, 4 * Math.max(width, depth));
    controls.maxPolarAngle = Math.PI / 2 - 0.03; // stay above the chart
    // A mouse as on a map app: a drag moves the map, a right drag (or Ctrl, Shift or Cmd and a drag) turns and tilts it,
    // the wheel zooms. A drag slides over the chart, not up off it.
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    controls.screenSpacePanning = false;
    controls.zoomToCursor = true;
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
    const groundAt = (x, z) => nm(groundFt(data, dem, ...toLatLon(x, z)));
    const ground = new THREE.PlaneGeometry(width, depth, nx - 1, ny - 1);
    ground.rotateX(-Math.PI / 2);
    const pos = ground.attributes.position;
    for (let i = 0; i < pos.count; i++)
        pos.setY(i, nm(dem ? dem[i] : data.ground));
    ground.computeVertexNormals();
    // A sheet a set height above the ground, for floors written AGL. It lies on a grid of cells twice the terrain's,
    // each corner lifted above the highest ground around it (using conservative maxDem when available) so no ridge pokes
    // through; interior cells emit direct quads and only boundary cells are clipped.
    const S = 2, cx = Math.ceil((nx - 1) / S), cz = Math.ceil((ny - 1) / S), cw = width / cx, cd = depth / cz;
    let top = null;
    const drape = (ring, ringHoles, agl) => {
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
    const load = async (url) => {
        const t = await new THREE.TextureLoader().loadAsync(url);
        // Decoded off the main thread now, not in the frame that first draws it.
        await t.image.decode?.().catch(() => { });
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        return t;
    };
    const textures = new Map();
    const texture = (url) => {
        if (!textures.has(url))
            textures.set(url, load(url).catch((e) => { textures.delete(url); throw e; }));
        return textures.get(url);
    };
    const { tac, low, area } = data.charts;
    await step("chart");
    const [sectional, tacTex] = await Promise.all([texture(data.charts.sectional), tac ? texture(tac.url) : new THREE.Texture()]);
    await step("airspace");
    const span = (lo, hi, a, b) => [(lo - a) / (b - a), (hi - a) / (b - a)];
    const rectOf = (m) => {
        const [u0, u1] = span(m.w, m.e, b.w, b.e);
        const [v0, v1] = span(m.s, m.n, b.s, b.n);
        return new THREE.Vector4(u0, v0, u1, v1);
    };
    const chartUniforms = { overMap: { value: tacTex }, overRect: { value: tac ? rectOf(tac.bounds) : new THREE.Vector4() }, overOn: { value: tac ? 1 : 0 } };
    const material = new THREE.MeshLambertMaterial({ map: sectional, alphaMap: softEdge(), transparent: true });
    // Both charts are sampled everywhere and mixed, so mipmaps stay right along the sharper chart's edge.
    material.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, chartUniforms);
        sh.fragmentShader = sh.fragmentShader
            .replace("#include <common>", "#include <common>\nuniform sampler2D overMap;\nuniform vec4 overRect;\nuniform float overOn;")
            .replace("#include <map_fragment>", `vec4 baseColor = texture2D( map, vMapUv );
        vec2 overUv = ( vMapUv - overRect.xy ) / ( overRect.zw - overRect.xy );
        vec4 overColor = texture2D( overMap, clamp( overUv, 0.0, 1.0 ) );
        float onOver = overOn * step( 0.0, overUv.x ) * step( overUv.x, 1.0 ) * step( 0.0, overUv.y ) * step( overUv.y, 1.0 );
        diffuseColor *= mix( baseColor, overColor, onOver );`);
    };
    const chart = new THREE.Mesh(ground, material);
    chart.renderOrder = -1;
    world.add(chart);
    // The IFR charts load when first picked. The chart on screen stays until the new one is ready, and the latest pick wins.
    let chartTicket = 0;
    const showChart = async (name) => {
        const mine = ++chartTicket;
        const over = name === "tac" ? tac : name === "area" ? area : undefined;
        let base, overTex;
        try {
            [base, overTex] = await Promise.all([texture((name === "area" || name === "low") && low ? low : data.charts.sectional), over && texture(over.url)]);
        }
        catch (e) {
            // shortcut: the button then names a chart that is not showing, until the next pick tries again. Upgrade if it shows up in use.
            return console.warn(`skycake: ${e}`);
        }
        if (mine !== chartTicket)
            return;
        const before = [material.map, chartUniforms.overMap.value];
        material.map = base;
        chartUniforms.overOn.value = over ? 1 : 0;
        if (over && overTex) {
            chartUniforms.overMap.value = overTex;
            chartUniforms.overRect.value = rectOf(over.bounds);
        }
        // Only two charts on the GPU at a time, as phones have little room; the images stay loaded, so going back is quick.
        for (const t of before)
            if (t && t !== base && t !== chartUniforms.overMap.value)
                t.dispose();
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
        list.push({ el: node, at, pri, live, w: 0, h: 0, ...more });
        return list[list.length - 1];
    };
    const v = new THREE.Vector3();
    const place = () => {
        const { clientWidth: w, clientHeight: h } = host;
        const taken = [];
        for (const t of [...placeOrder(approachTags), ...airportTags, ...airwayTags, ...shelfTags]) {
            // The airplane's altitude stays with tags off: an airplane question is asked about it. Fix symbols are part of the path.
            let show = (tagsOn || t.el.classList.contains("plane") || t.el.classList.contains("sym")) && t.live();
            if (show) {
                if (!t.w)
                    [t.w, t.h] = [t.el.offsetWidth, t.el.offsetHeight];
                v.set(t.at.x, t.at.y * world.scale.y, t.at.z).project(camera);
                const x = (v.x * 0.5 + 0.5) * w - t.w / 2, y = (-v.y * 0.5 + 0.5) * h - (t.centered ? t.h / 2 : t.h + (t.over ? liftOver(t.over.h || 16) : 6));
                const box = [x - 2, y - 2, x + t.w + 2, y + t.h + 2];
                show = v.z < 1 && x > 0 && x + t.w < w && y > 0 && y + t.h < h && !taken.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]);
                if (show) {
                    taken.push(box);
                    t.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
                }
            }
            t.el.style.visibility = show ? "visible" : "hidden";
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
    const onEdge = (p, n) => [[0, width / 2], [1, depth / 2]].some(([i, h]) => Math.abs(Math.abs(p[i]) - h) < 1e-3 && Math.abs(n[i] - p[i]) < 1e-3);
    for (const area of data.areas) {
        const s = STYLE[area.kind];
        const group = new THREE.Group();
        group.visible = false;
        world.add(group);
        const rings = area.rings.map((ring) => ring.map(([lat, lon]) => toMap(lat, lon)));
        const holes = area.rings.map((_, idx) => (area.holes?.[idx] ?? []).map((hole) => hole.map(([lat, lon]) => toMap(lat, lon))));
        const live = { area, group, rings, holes, picks: [], t: 0, goal: 0, size: Infinity };
        // Tapping the chart picks the smallest area there.
        const xs = rings.flat().map((p) => p[0]), zs = rings.flat().map((p) => p[1]);
        live.size = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs));
        lives.push(live);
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
                const line = new LineSegments2(new LineSegmentsGeometry().setPositions(pts), fat(s.color, 1, false, 0.6));
                group.add(line);
                if (by)
                    inside.push({ line, by });
            }
            continue;
        }
        if (area.kind === "ADIZ" || area.kind === "DC60") {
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
                continue;
            const line = new LineSegments2(new LineSegmentsGeometry().setPositions(pts), wide(fat(s.color, 1.8, true)));
            line.computeLineDistances();
            group.add(line);
            continue;
        }
        // SFC runs down into the terrain, which hides it: well below sea level, as a floor cap at 0 shares the chart's plane
        // over the sea and flickers there (W-291 off San Diego). Uses explicit floorRef so low MSL/AGL floors are never clamped.
        const surface = isSurface(area, data.ground);
        const floor = surface ? -1000 : area.floor;
        // Stacked sections (R-2310A to 10,000, R-2310B from 10,000, including 1 ft TNI ceilings like 4,499 under 4,500)
        // would put two tints in one plane: leave out the upper one's floor cap where an overlapping see-through area meets it.
        const box = (a) => {
            const ps = a.rings.flat();
            return [Math.min(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[1]))];
        };
        const [s0, n0, w0, e0] = box(area);
        const stacked = !!s.over && floor > 0 && data.areas.some((o) => {
            if (o === area || !STYLE[o.kind].over || Math.abs(o.ceiling - area.floor) > 1)
                return false;
            const [s1, n1, w1, e1] = box(o);
            return s1 < n0 && s0 < n1 && w1 < e0 && w0 < e1;
        });
        const aglDrapeFloor = area.floorRef === "AGL" && area.floorAgl !== undefined && area.groundRange && area.groundRange[1] - area.groundRange[0] > 300;
        for (let ringIdx = 0; ringIdx < rings.length; ringIdx++) {
            const r = rings[ringIdx];
            const rHoles = holes[ringIdx];
            const shape = new THREE.Shape(r.map((p) => new THREE.Vector2(p[0], -p[1])));
            for (const h of rHoles)
                shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], -p[1]))));
            if (area.kind === "EFLOOR") {
                // Flat at MSL floor (9,500 MSL, 2,000 MSL offshore) or terrain-draped if AGL, with rim and any cutout holes.
                const isAglEfloor = area.floorRef === "AGL" && area.floorAgl !== undefined;
                const sheet = isAglEfloor ? drape(r, rHoles, nm(area.floorAgl)) : new THREE.ShapeGeometry(shape);
                if (!isAglEfloor) {
                    sheet.rotateX(-Math.PI / 2);
                    sheet.translate(0, nm(area.floor), 0);
                }
                const mesh = new THREE.Mesh(sheet, new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: s.roof, depthWrite: false, ...BOTH_SIDES, ...oneLayer }));
                mesh.renderOrder = 2;
                group.add(mesh);
                const rim = [r, ...rHoles].flatMap((contour) => contour.flatMap((p, i) => {
                    const n = contour[(i + 1) % contour.length];
                    if (onEdge(p, n))
                        return [];
                    const yA = isAglEfloor ? groundAt(p[0], p[1]) + nm(area.floorAgl) : nm(area.floor);
                    const yB = isAglEfloor ? groundAt(n[0], n[1]) + nm(area.floorAgl) : nm(area.floor);
                    return [p[0], yA, p[1], n[0], yB, n[1]];
                }));
                if (rim.length)
                    group.add(new LineSegments2(new LineSegmentsGeometry().setPositions(rim), wide(fat(s.color, 1, false, 0.7))));
                continue;
            }
            if (!s.walls) {
                const sheet = drape(r, rHoles, nm(area.floorAgl ?? (area.floor - data.ground)));
                // One layer, as the fills: overlapping 700 ft areas at one height tint once and don't fight.
                const mesh = new THREE.Mesh(sheet, new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: s.roof, depthWrite: false, ...BOTH_SIDES, ...oneLayer }));
                mesh.renderOrder = 2;
                live.picks.push(mesh);
                group.add(mesh);
                continue;
            }
            const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(nm(area.ceiling - floor), 0.01), bevelEnabled: false });
            // Group 0 holds the caps, the floor's first and the roof's second, the same size.
            // Drop the flat floor cap when stacked or when replaced by a terrain-draped AGL floor sheet.
            if (stacked || aglDrapeFloor)
                geo.groups[0] = { ...geo.groups[0], start: geo.groups[0].start + geo.groups[0].count / 2, count: geo.groups[0].count / 2 };
            geo.rotateX(-Math.PI / 2);
            geo.translate(0, nm(floor), 0);
            const layer = s.over ? {} : oneLayer;
            if (!s.over) {
                const pre = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, ...BOTH_SIDES, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
                pre.renderOrder = 1;
                group.add(pre);
            }
            const roof = new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: s.roof, depthWrite: false, ...BOTH_SIDES, ...layer });
            const wall = new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: s.wall, depthWrite: false, ...BOTH_SIDES, ...layer, ...(s.line === "hatch" ? { map: hatch } : {}) });
            const fill = new THREE.Mesh(geo, [roof, wall]);
            fill.renderOrder = s.over ? 3 : 2;
            live.picks.push(fill);
            group.add(fill);
            if (aglDrapeFloor) {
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
                    const botA = aglDrapeFloor ? groundAt(p[0], p[1]) + nm(area.floorAgl) : surface ? groundAt(p[0], p[1]) + nm(15) : nm(area.floor);
                    const botB = aglDrapeFloor ? groundAt(n[0], n[1]) + nm(area.floorAgl) : surface ? groundAt(n[0], n[1]) + nm(15) : nm(area.floor);
                    rims.push(p[0], botA, p[1], n[0], botB, n[1], p[0], nm(area.ceiling), p[1], n[0], nm(area.ceiling), n[1]);
                    const turn = Math.abs(Math.atan2(n[1] - p[1], n[0] - p[0]) - Math.atan2(p[1] - o[1], p[0] - o[0]));
                    run += Math.hypot(n[0] - p[0], n[1] - p[1]);
                    if (Math.min(turn, 2 * Math.PI - turn) > 0.5 || run > 2.5) {
                        ribs.push(p[0], aglDrapeFloor ? botA : nm(floor), p[1], p[0], nm(area.ceiling), p[1]);
                        run = 0;
                    }
                });
            }
            const rim = new LineSegments2(new LineSegmentsGeometry().setPositions(rims), wide(fat(s.color, 1.6, s.line === "dashed")));
            if (s.line === "dashed")
                rim.computeLineDistances();
            group.add(rim);
            if (ribs.length)
                group.add(new LineSegments2(new LineSegmentsGeometry().setPositions(ribs), wide(fat(s.color, 1, false, 0.45))));
        }
        if (s.walls) {
            // The chart's own form: ceiling over floor, on the widest ring (clear of any holes).
            let widestIdx = 0;
            for (let i = 1; i < rings.length; i++)
                if (rings[i].length > rings[widestIdx].length)
                    widestIdx = i;
            const [x, z] = deepest(rings[widestIdx], holes[widestIdx]);
            const node = fraction(area, data.ground);
            node.classList.add("tag");
            tagged.set(node, live);
            addTag(node, new THREE.Vector3(x, nm(area.ceiling), z), 5 - Math.min(4, Math.log10(live.size + 1)), () => live.t === 1 && inMode(live), shelfTags);
        }
    }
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
    for (const a of data.airports) {
        if (!a.procedures.length)
            continue;
        const node = el("button", "tag apt", a.id);
        node.setAttribute("type", "button");
        // In accessibility mode the search box's airport list and In view reach them; the map is not dozens of tab stops.
        if (loose)
            node.tabIndex = -1;
        node.addEventListener("click", () => tapAirport(a.id));
        addTag(node, toLocal([a.lat, a.lon, a.elev]), 0, () => true, airportTags);
    }
    const tappable = lives.filter((l) => canTap(l.area.kind)).sort((a, c) => a.size - c.size);
    // Optional surveyed FAA runway polygons (public domain FAA ADDS Runways), built on demand in 2 draw calls total
    // (1 merged fill geometry + 1 merged crisp edge outline), draped onto representative ground; OFF by default.
    const runwayGroup = new THREE.Group();
    runwayGroup.visible = false;
    world.add(runwayGroup);
    let runwaysBuilt = false;
    const ensureRunways = () => {
        if (runwaysBuilt)
            return;
        runwaysBuilt = true;
        const list = data.runways;
        if (!list?.length)
            return;
        const fillVerts = [];
        const edgeVerts = [];
        for (const rwy of list) {
            if (rwy.ring.length < 3)
                continue;
            const pts = rwy.ring.map(([lat, lon]) => toMap(lat, lon));
            const v2 = pts.map(([x, z]) => new THREE.Vector2(x, z));
            const tris = THREE.ShapeUtils.triangulateShape(v2, []);
            for (const [ia, ib, ic] of tris) {
                const [a, b, c] = [pts[ia], pts[ib], pts[ic]];
                if (!a || !b || !c)
                    continue;
                fillVerts.push(a[0], groundAt(a[0], a[1]) + nm(14), a[1], b[0], groundAt(b[0], b[1]) + nm(14), b[1], c[0], groundAt(c[0], c[1]) + nm(14), c[1]);
            }
            for (let i = 0; i < pts.length; i++) {
                const p = pts[i], n = pts[(i + 1) % pts.length];
                edgeVerts.push(p[0], groundAt(p[0], p[1]) + nm(16), p[1], n[0], groundAt(n[0], n[1]) + nm(16), n[1]);
            }
        }
        if (fillVerts.length) {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.Float32BufferAttribute(fillVerts, 3));
            const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x1c222b, transparent: true, opacity: 0.88, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
            mesh.renderOrder = 0.08;
            runwayGroup.add(mesh);
        }
        if (edgeVerts.length) {
            const line = new LineSegments2(new LineSegmentsGeometry().setPositions(edgeVerts), wide(fat(0xe2e8f0, 1.2, false, 0.85)));
            line.renderOrder = 0.09;
            runwayGroup.add(line);
        }
    };
    // Optional FAA Digital Obstacle File (DOF >= 500 ft AGL) visualization layer: lazy-loaded on demand and rendered in
    // 2 InstancedMesh draw calls total (slender hazard masts + pinnacle beacons); OFF by default.
    // Visualization only: the 500 ft AGL threshold does NOT establish obstacle clearance or terrain safety.
    const obstacleGroup = new THREE.Group();
    obstacleGroup.visible = false;
    world.add(obstacleGroup);
    let obstacleMesh = null;
    let obstacleItems = [];
    let obstacleLoad = null;
    const ensureObstacles = () => {
        if (obstacleLoad)
            return obstacleLoad;
        obstacleLoad = (async () => {
            if (!data.obstacles?.url)
                return;
            const res = await fetch(data.obstacles.url).catch(() => null);
            if (!res?.ok)
                return;
            const { items } = decodeObstacles(await res.arrayBuffer());
            obstacleItems = items;
            if (!items.length)
                return;
            const cone = new THREE.ConeGeometry(0.09, 1, 6);
            cone.translate(0, 0.5, 0);
            const masts = new THREE.InstancedMesh(cone, new THREE.MeshBasicMaterial({ color: 0xff5a26, transparent: true, opacity: 0.9 }), items.length);
            masts.renderOrder = 1.5;
            const tipGeo = new THREE.OctahedronGeometry(0.11, 0);
            const tips = new THREE.InstancedMesh(tipGeo, new THREE.MeshBasicMaterial({ color: 0xffd166 }), items.length);
            tips.renderOrder = 1.6;
            const m = new THREE.Matrix4(), q = new THREE.Quaternion(), posV = new THREE.Vector3(), sclV = new THREE.Vector3();
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                const [x, z] = toMap(it.lat, it.lon);
                const baseY = groundAt(x, z);
                const topY = Math.max(baseY + nm(it.agl), nm(it.amsl));
                const h = Math.max(nm(100), topY - baseY);
                posV.set(x, baseY, z);
                sclV.set(1, h, 1);
                m.compose(posV, q, sclV);
                masts.setMatrixAt(i, m);
                posV.set(x, baseY + h, z);
                sclV.set(1, 0.25, 1);
                m.compose(posV, q, sclV);
                tips.setMatrixAt(i, m);
            }
            masts.instanceMatrix.needsUpdate = true;
            tips.instanceMatrix.needsUpdate = true;
            masts.computeBoundingSphere();
            tips.computeBoundingSphere();
            obstacleMesh = masts;
            obstacleGroup.add(masts, tips);
            dirty = true;
        })();
        return obstacleLoad;
    };
    // Airways stand at their minimum enroute altitude; a leg with none lies on the chart. A stem from the ground up to each
    // fix shows its height and joins legs at different heights. Built once: only the mode shows or hides them.
    const airways = new THREE.Group();
    airways.visible = false;
    world.add(airways);
    const legs = [], stems = [];
    const isIfr = () => mode === "ifr";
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
                addTag(el("div", "tag awy", a.name), new THREE.Vector3(x, up(x, z), z), 0, isIfr, airwayTags);
            }
        }
    }
    for (const w of data.waypoints) {
        const [x, z] = toMap(w.lat, w.lon);
        if (w.ft !== null)
            stems.push(x, groundAt(x, z), z, x, nm(w.ft), z);
        addTag(el("div", "tag wp", w.name), new THREE.Vector3(x, w.ft === null ? groundAt(x, z) + nm(100) : nm(w.ft), z), 1, isIfr, airwayTags);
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
    const setKind = (kind) => raised(kind, lives.some((l) => l.area.kind === kind && l.goal === 1));
    const set = (l, on) => {
        l.goal = on ? 1 : 0;
        if (still)
            l.t = l.goal;
        setKind(l.area.kind);
        dirty = true;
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
        host.dispatchEvent(new CustomEvent("skycake-moved", { bubbles: true }));
    };
    controls.addEventListener("start", takeOver);
    const keepOnChart = () => {
        const { target } = controls;
        // A little past the edge, more from far out, so a drag at the opening view isn't stopped short.
        const past = 0.15 * camera.position.distanceTo(target), [hw, hd] = [width / 2 + past, depth / 2 + past];
        const dx = THREE.MathUtils.clamp(target.x, -hw, hw) - target.x, dz = THREE.MathUtils.clamp(target.z, -hd, hd) - target.z;
        if (!dx && !dz)
            return;
        target.x += dx;
        target.z += dz;
        camera.position.x += dx;
        camera.position.z += dz;
        dirty = true;
    };
    const whole = () => [new THREE.Vector3(-width / 2, 0, -depth / 2), new THREE.Vector3(width / 2, 0, depth / 2)];
    const ringSpots = (l) => l.rings.flat().map(([x, z]) => new THREE.Vector3(x, nm(l.area.ceiling), z));
    // Procedures: each path outlined in black at a constant width on screen, the missed approach dashed yellow and black.
    // A curtain drops from the path to the ground so its height reads from any angle.
    const route = new THREE.Group();
    world.add(route);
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
    let flight = null, planeTag = null;
    const planeAt = new THREE.Vector3(), planeTagAt = new THREE.Vector3();
    let perNm = 1; // the model's scale for a 1 NM span
    const loadCraft = () => (craftLoad ??= new GLTFLoader()
        .parseAsync(Uint8Array.from(atob(PLANE_GLB), (c) => c.charCodeAt(0)).buffer, "")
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
        if (planeTag) {
            const text = Math.round(p[2]).toLocaleString("en-US");
            if (planeTag.el.textContent !== text) {
                planeTag.el.textContent = text;
                planeTag.w = 0;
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
        const { clientWidth: w, clientHeight: h } = host;
        for (const b of badges) {
            v.set(b.at.x, b.at.y * world.scale.y, b.at.z).project(camera);
            const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
            const show = v.z < 1 && x >= 0 && x <= w && y >= 0 && y <= h;
            b.el.style.visibility = show ? "visible" : "hidden";
            if (show)
                b.el.style.transform = `translate(${Math.round(x - 12)}px, ${Math.round(y - 12)}px)`;
        }
    };
    // Where a candidate's badge goes: an area where its chart tag goes (raised: at its ceiling), a fix at its altitude, an airport on the ground.
    const badgeAt = (c) => {
        if ("area" in c) {
            const l = lives.find((x) => x.area.id === c.area);
            if (!l)
                return null;
            let widestIdx = 0;
            for (let i = 1; i < l.rings.length; i++)
                if (l.rings[i].length > l.rings[widestIdx].length)
                    widestIdx = i;
            const [x, z] = deepest(l.rings[widestIdx], l.holes[widestIdx]);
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
            plate.material.map?.dispose();
            plate.material.dispose();
            plate = null;
            dirty = true;
        }
        if (!d)
            return;
        const map = await new THREE.TextureLoader().loadAsync(d.url).catch(() => null);
        if (!map || ticket !== plateTicket)
            return map?.dispose();
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = renderer.capabilities.getMaxAnisotropy();
        const [[x0, z0], [x1, z1]] = [toMap(d.bounds.n, d.bounds.w), toMap(d.bounds.s, d.bounds.e)];
        // The image's top is north.
        const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 24, 24);
        geo.rotateX(-Math.PI / 2);
        geo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
        const at = geo.attributes.position;
        for (let i = 0; i < at.count; i++)
            at.setY(i, groundAt(at.getX(i), at.getZ(i)) + nm(40));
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
        if ("area" in t)
            return lives.filter((l) => l.area.id === t.area).flatMap(ringSpots);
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
        for (let s = 0, p = origin.clone(), steps = Math.ceil((controls.maxDistance + Math.max(width, depth)) / 0.5); s < steps; s++) {
            p.addScaledVector(d, 0.5);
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
    const pick = (e) => {
        for (const t of shelfTags) {
            if (t.el.style.visibility !== "visible")
                continue;
            const b = t.el.getBoundingClientRect();
            if (e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom)
                return tagged.get(t.el) ?? null;
        }
        const r = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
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
        const flat = p && tappable.find((l) => l.goal === 0 && (!sfra || l.size < sfra.size) && inMode(l) && l.rings.some((ring, idx) => inPoly([p.x, p.z], ring, l.holes[idx])));
        return flat ?? sfra ?? null;
    };
    const tell = (l, e) => {
        const r = renderer.domElement.getBoundingClientRect();
        label(l && l.area, e.clientX - r.left, e.clientY - r.top);
    };
    const el3d = renderer.domElement;
    const usePointer = (e) => {
        const pen = e.pointerType === "pen";
        if (pen === host.hasAttribute("data-pen"))
            return;
        host.toggleAttribute("data-pen", pen);
        controls.enableZoom = !pen;
        label(null, 0, 0);
    };
    el3d.addEventListener("pointerover", usePointer);
    el3d.addEventListener("pointerdown", usePointer, { capture: true });
    el3d.addEventListener("wheel", (e) => {
        glide = null;
        if (host.hasAttribute("data-pen"))
            e.preventDefault();
    }, { passive: false });
    el3d.addEventListener("pointermove", (e) => {
        usePointer(e);
        if (e.pointerType === "mouse" && !e.buttons) {
            if (obstacleMesh && obstacleGroup.visible && obstacleTip) {
                const r = el3d.getBoundingClientRect();
                ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
                const hit = ray.intersectObject(obstacleMesh, false)[0];
                if (hit?.instanceId !== undefined && obstacleItems[hit.instanceId]) {
                    obstacleTip(obstacleItems[hit.instanceId], e.clientX - r.left, e.clientY - r.top);
                    return;
                }
            }
            tell(pick(e), e);
            const f = fixUnder(e);
            if (f !== pointedFix)
                [pointedFix, dirty] = [f, true];
        }
    });
    el3d.addEventListener("pointerleave", () => {
        label(null, 0, 0);
        if (pointedFix)
            [pointedFix, dirty] = [null, true];
    });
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
            most = 0;
        }
        if (e.pointerType !== "touch") {
            most = 1;
            return;
        }
        fingers.set(e.pointerId, at(e));
        most = Math.max(most, fingers.size);
        regrip();
        // Every finger's lift must reach the view, even over the tab bar, or it stays counted as down.
        el3d.setPointerCapture(e.pointerId);
    });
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
            const p = groundUnder(step.mid) ?? controls.target.clone();
            const off = camera.position.distanceTo(controls.target);
            const scale = THREE.MathUtils.clamp(off / step.zoom, controls.minDistance, controls.maxDistance) / off;
            for (const q of [camera.position, controls.target])
                q.sub(p).multiplyScalar(scale).applyAxisAngle(UP, step.twist).add(p);
        }
        touchMoved();
    };
    el3d.addEventListener("pointermove", (e) => {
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
    });
    el3d.addEventListener("pointercancel", (e) => {
        drag.clear();
        fingers.delete(e.pointerId);
        regrip();
    });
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
        const l = pick(e);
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
    el3d.addEventListener("pointerup", (e) => {
        const touch = fingers.delete(e.pointerId);
        regrip();
        const speed = touch && !fingers.size && !still ? drag.lift(e.timeStamp) : null;
        if (speed)
            glide = new THREE.Vector3(speed[0], 0, speed[1]);
        drag.clear();
        if (!fingers.size && e.pointerType !== "mouse" && (touch || e.button === 0))
            pickAt(e, touch);
    });
    el3d.addEventListener("click", (e) => {
        if (downType === "mouse")
            pickAt(e, false);
    });
    let sized = [0, 0];
    let looping = false;
    const size = () => {
        const { clientWidth: w, clientHeight: h } = host;
        const changed = sized[0] > 0 && (w !== sized[0] || h !== sized[1]);
        sized = [w, h];
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        // A new shape (full screen, a turned phone) would clip what was in view.
        if (changed && framed)
            frame(framed.spots, framed.tilt, true);
        // Drawn now: setSize clears the canvas, and waiting for the next frame shows it blank (a flash while dragging the
        // plate's divider). Not before the loop starts, when the scene is still being built.
        if (looping)
            draw();
        else
            dirty = true;
    };
    new ResizeObserver(size).observe(host);
    size();
    const view = {
        dem: () => dem,
        maxDem: () => maxDem,
        runways: (on) => {
            if (on)
                ensureRunways();
            runwayGroup.visible = on;
            dirty = true;
        },
        obstacles: async (on) => {
            if (on)
                await ensureObstacles();
            obstacleGroup.visible = on;
            if (!on)
                label(null, 0, 0);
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
            for (const t of [...approachTags, ...airportTags, ...airwayTags, ...shelfTags])
                t.w = 0;
            dirty = true;
        },
        raise: (kind, on) => {
            for (const l of lives)
                if (l.area.kind === kind)
                    set(l, on);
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
            const l = lives.find((x) => x.area.id === id);
            if (l)
                set(l, on);
        },
        raisedAreas: () => lives.filter((l) => l.goal === 1).map((l) => l.area.id),
        apply: async (sc, procs, now = false, framing = [], time = 1) => {
            glide = null;
            mode = modeOf(sc.chart);
            keepRaised = sc.keepRaised;
            airways.visible = mode === "ifr";
            for (const l of lives)
                set(l, sc.raised.has(l.area.id));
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
                fade(l.group, dim(on));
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
                        const color = isCond ? PATH_CONDITIONAL[piece.seg] : PATH[piece.seg];
                        const curtainOpacity = isCond ? o * 0.06 : isNominal ? o * 0.12 : o * (main ? 0.28 : 0.14);
                        const lineOpacity = isCond ? o * 0.78 : o;
                        const dashed = isCond || isNominal || piece.seg === "missed";
                        const style = isCond
                            ? { linewidth: 3.0, outlineWidth: 5.0, dashSize: 0.25, gapSize: 0.45 }
                            : isNominal
                                ? { linewidth: 4.0, outlineWidth: 6.8, dashSize: 0.55, gapSize: 0.35 }
                                : {};
                        const c = curtain(pts, color, curtainOpacity);
                        const lines = path(pts, color, dashed, lineOpacity, style);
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
                    mark.innerHTML = FIX_SVG[f.kind];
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
            flight = !plane ? null : "at" in plane ? [plane.at] : file ? flightLine(file) : null;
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
            const areas = tappable.filter((l) => inMode(l) && (l.rings.some((r, idx) => inPoly([cx, cz], r, l.holes[idx])) || l.rings.some((r) => r.some(([x, z]) => seen(x, l.goal ? nm(l.area.ceiling) : groundAt(x, z), z)))));
            const at = (lat, lon) => [lat, lon];
            return [
                ...areas.map((l) => ({ area: l.area.id, name: l.area.name, floor: areaFloorText(l.area, data.ground), ceiling: areaCeilingText(l.area, data.ground) })),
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
                const l = lives.find((x) => x.area.id === c.area);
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
                badgeBox.append(b);
                return [{ el: b, at }];
            });
            placeBadges();
        },
        preload: (name) => {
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
    };
    frame(whole(), 32, true);
    // The first frame's work, the chart uploads and every shader (hidden things too, for the first raise), done now,
    // under the page's loading screen, not as a stall once the map is up.
    await step("prepare");
    for (const t of [sectional, tacTex])
        renderer.initTexture(t);
    const hidden = [];
    scene.traverse((o) => {
        if (o.visible)
            return;
        hidden.push(o);
        o.visible = true;
    });
    await renderer.compileAsync(scene, camera);
    for (const o of hidden)
        o.visible = false;
    const draw = () => {
        dirty = false;
        renderer.render(scene, camera);
        place();
        placeBadges();
    };
    draw();
    looping = true;
    let last = performance.now();
    renderer.setAnimationLoop((now) => {
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        for (const l of lives) {
            if (l.t !== l.goal) {
                l.t = l.goal > l.t ? Math.min(1, l.t + dt / RAISE_SECONDS) : Math.max(0, l.t - dt / RAISE_SECONDS);
                dirty = true;
            }
            const ease = l.t * (2 - l.t);
            l.group.visible = l.t > 0 && inMode(l);
            l.group.scale.y = Math.max(ease, 0.001);
        }
        for (const v of inside)
            v.line.visible = !lives.find((l) => l.area === v.by).group.visible;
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
        if (free)
            keepOnChart();
        controls.update();
        if (dirty)
            draw();
    });
    return view;
}
