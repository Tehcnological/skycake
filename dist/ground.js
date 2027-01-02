// The ground of the USA and Alaska maps: chart tiles streamed over terrain, sharper as the view nears. src/tiles.ts chooses
// the tiles; this loads and draws them. Past the coast and border the ground darkens to the page's color and stays solid:
// see-through ground shows every overlap, so tiles being swapped would flash.
import * as THREE from "three";
import { CELLS, WINDOW, WORLD, onMap, fadeSize, roots } from "./fade.js";
import { FT_PER_NM } from "./geodesic.js";
import { insetsIn } from "./insets.js";
import { closeImageSource, isValidImageSource, uploadTextureSafe } from "./texture.js";
import { box, choose, key, latAt, tileSize } from "./tiles.js";
const FAA = "https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services";
/** The charts a map can wear, and the FAA service and its finest zoom that each comes from close up. */
const SERVICE = { sectional: { name: "VFR_Sectional", zoom: 12 }, low: { name: "IFR_AreaLow", zoom: 11 } };
/** The finest zoom drawn. Past our own tiles it comes from the FAA's finest, the only one it doesn't shrink by dropping pixels. */
const MAX = 11;
const SIZE = 512;
const FADE_IN = 0.22; // seconds
const DOWNLOADS = 10; // at once
const UPLOADS = 3, UPLOAD_MS = 3; // tiles built in a frame, and the time after which no more are started
const RETRY = 2000, STALLED = 20_000; // ms
const HELD = 110, IDLE_LOAD = 20, IDLE_HELD = 60; // tiles; frames
const AHEAD = 28; // frames a drag or glide is followed on, to load where it is going
const TILE_PROGRAM_KEY = "skycake-ground-tile-v1";
const tileProgramCacheKey = () => TILE_PROGRAM_KEY;
// Packed SMI integer key for z <= 11 (x, y in 0..2047) to avoid per-frame template string allocations.
const tileId = ({ z, x, y }) => z * 4194304 + y * 2048 + x;
/** The dark world round the map. A place: in zoom 7 tiles. */
const AROUND = `uniform sampler2D uCoast;
uniform vec4 uRound;
float landAt(vec2 at) {
  float v = texture2D(uCoast, (at - uRound.xy) * uRound.zw).r, soft = clamp(fwidth(v), 0.004, 0.25);
  return smoothstep(0.5 - soft, 0.5 + soft, v);
}
vec3 around(vec2 at, float land) {
  vec2 q = (at - uRound.xy) * uRound.zw, e = min(q, 1.0 - q);
  return mix(vec3(0.047), mix(vec3(0.05, 0.066, 0.088), vec3(0.13, 0.135, 0.145), land), smoothstep(0.0, 0.3, min(e.x, e.y)));
}
`;
/** charts: the addresses of the map's own tiles, ending in a slash; the sectional shows first. changed: called when something arrived and a frame is due. */
export async function streamGround(o) {
    const { renderer, world, projection, map, terrain, fade } = o;
    const { x0, y0, finest } = WINDOW[map];
    // The names of the map's own tiles, asked for again with the next tile if they don't come.
    let worn = "sectional";
    // Alaska's IFR low tiles are clear where no sheet shows, over white as their paper, and end elsewhere than the sectionals
    // the fade picture knows.
    const whole = { value: 0 };
    const own = new Map();
    const names = (of) => {
        if (!own.has(of))
            own.set(of, listed(of));
        return own.get(of);
    };
    const listed = (of) => fetch(`${o.charts[of]}index.json`, { signal: AbortSignal.timeout(STALLED) }).then(async (r) => {
        if (!r.ok)
            throw new Error(`${r.status} for the chart index`);
        return new Set((await r.json()).tiles);
    }).catch((e) => {
        own.delete(of);
        throw e;
    });
    const { w, h } = fadeSize(map);
    const fadeMap = new THREE.DataTexture(fade, w, h, THREE.RGFormat);
    fadeMap.unpackAlignment = 1;
    fadeMap.minFilter = fadeMap.magFilter = THREE.LinearFilter;
    fadeMap.needsUpdate = true;
    // The world round the map: other countries and the oceans, dark. One sheet under the tiles, and what the tiles fade into.
    const round = WORLD[map], coast = new THREE.Texture(o.coast);
    coast.flipY = false;
    coast.minFilter = THREE.LinearFilter;
    coast.generateMipmaps = false;
    coast.needsUpdate = true;
    const around = { uCoast: { value: coast }, uRound: { value: new THREE.Vector4(round.x0, round.y0, 1 / (round.x1 - round.x0), 1 / (round.y1 - round.y0)) } };
    const acrossSheet = 96, sheet = new THREE.PlaneGeometry(1, 1, acrossSheet, acrossSheet), spots = sheet.attributes.position, zoom7 = new Float32Array(spots.count * 2);
    for (let i = 0; i < spots.count; i++) {
        const x = round.x0 + ((i % (acrossSheet + 1)) / acrossSheet) * (round.x1 - round.x0), y = round.y0 + (Math.floor(i / (acrossSheet + 1)) / acrossSheet) * (round.y1 - round.y0);
        const [mx, mz] = projection.toMap(latAt(y, 7), (x / 128) * 360 - 180);
        spots.setXYZ(i, mx, 0, mz);
        zoom7.set([x, y], i * 2);
    }
    sheet.setAttribute("zoom7", new THREE.BufferAttribute(zoom7, 2));
    const beneath = new THREE.Mesh(sheet, new THREE.ShaderMaterial({
        uniforms: around, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: "attribute vec2 zoom7;\nvarying vec2 vAt;\nvoid main() {\nvAt = zoom7;\ngl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}",
        fragmentShader: `${AROUND}varying vec2 vAt;\nvoid main() {\ngl_FragColor = vec4(around(vAt, landAt(vAt)), 1.0);\n}`,
    }));
    beneath.renderOrder = -40; // before every tile
    beneath.frustumCulled = false;
    world.add(beneath);
    const none = new THREE.DataTexture(new Uint8Array(4), 1, 1); // no chart: clear
    none.needsUpdate = true;
    const tiles = new Map(), top = roots(map);
    let frame = 0, last = performance.now(), downloads = 0, gone = false;
    let retryTimer;
    const arrived = [];
    const sharedTileUniforms = {
        uFade: { value: fadeMap },
        uWindow: { value: new THREE.Vector4(w / CELLS, h / CELLS, x0, y0) },
        uWhole: whole,
        ...around,
    };
    const on = new Set();
    const toDrop = [];
    const toDelete = [];
    const held = (tile) => {
        const id = tileId(tile);
        let t = tiles.get(id);
        if (!t) {
            const n = 2 ** tile.z, lat = latAt(tile.y + 0.5, tile.z), lon = ((tile.x + 0.5) / n) * 360 - 180;
            // Shares of the picture nothing shows on are known at once.
            const blank = !onMap(fade, map, tile);
            tiles.set(id, (t = { tile, center: projection.toMap(lat, lon), size: tileSize(tile), ready: blank, blank, shown: 0, seen: false, sunk: { value: new THREE.Vector4() }, fadingMask: -1, paper: false, wait: 0, used: frame }));
        }
        t.used = frame;
        return t;
    };
    // ---- Meshes: a grid bent to the map and the terrain, with a skirt that hides the joint to a coarser neighbor.
    // Triangles lie by quarter, in kids' order, so each quarter can draw on its own.
    const index = new Map();
    const indexOf = (cells) => {
        let at = index.get(cells);
        if (!at) {
            const side = cells + 3, half = (side - 1) / 2, idx = [];
            for (let q = 0; q < 4; q++)
                for (let v = 0; v < half; v++)
                    for (let u = 0; u < half; u++) {
                        const a = (v + (q >> 1) * half) * side + u + (q % 2) * half;
                        idx.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
                    }
            index.set(cells, (at = new THREE.BufferAttribute(new Uint16Array(idx), 1)));
        }
        return at;
    };
    const skirt = (z) => (21600 / 2 ** z) * 0.012;
    const shape = ({ tile: { z, x, y }, center: [cx, cz] }) => {
        const cells = z < 6 ? 48 : z < 8 ? 24 : 20, side = cells + 3, n = 2 ** z;
        const position = new Float32Array(side * side * 3), uv = new Float32Array(side * side * 2);
        const lats = Array.from({ length: cells + 1 }, (_, j) => latAt(y + j / cells, z));
        let k = 0;
        for (let j = -1; j <= cells + 1; j++)
            for (let i = -1; i <= cells + 1; i++, k++) {
                const ci = Math.min(Math.max(i, 0), cells), cj = Math.min(Math.max(j, 0), cells);
                const lat = lats[cj], lon = ((x + ci / cells) / n) * 360 - 180, ft = terrain.at(lat, lon), [mx, mz] = projection.toMap(lat, lon);
                position.set([mx - cx, ft / FT_PER_NM - (ci !== i || cj !== j ? skirt(z) : 0), mz - cz], k * 3);
                uv.set([ci / cells, 1 - cj / cells], k * 2);
            }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(position, 3));
        g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        g.setIndex(indexOf(cells));
        return g;
    };
    const material = (t) => {
        const m = new THREE.MeshBasicMaterial({ map: none, transparent: true });
        const across = 128 / 2 ** t.tile.z; // the tile's width in the fade picture's zoom 7 tiles
        const at = new THREE.Vector4(((t.tile.x * across - x0) * 32) / w, ((t.tile.y * across - y0) * 32) / h, (across * 32) / w, (across * 32) / h);
        const uSink = { value: skirt(t.tile.z) };
        const uFadeAt = { value: at };
        m.customProgramCacheKey = tileProgramCacheKey;
        m.onBeforeCompile = (s) => {
            Object.assign(s.uniforms, sharedTileUniforms, { uSunk: t.sunk, uSink, uFadeAt });
            // Quarters covered in full by finer tiles sink below them, their edges staying put, so no hole opens.
            s.vertexShader = s.vertexShader
                .replace("#include <common>", "#include <common>\nuniform vec4 uSunk;\nuniform float uSink;\nuniform vec4 uFadeAt;\nvarying vec2 vFade;")
                .replace("#include <begin_vertex>", `#include <begin_vertex>
          vec2 q = vec2(uv.x, 1.0 - uv.y), e = fract(q * 2.0), half2 = step(0.5, q);
          vFade = uFadeAt.xy + q * uFadeAt.zw;
          e = min(e, 1.0 - e);
          if (min(e.x, e.y) > 0.01) transformed.y -= uSink * (half2.y < 0.5 ? (half2.x < 0.5 ? uSunk.x : uSunk.y) : (half2.x < 0.5 ? uSunk.z : uSunk.w));`);
            // The chart, or plain land and water where the FAA has none, dimmed a little past our border, over the dark world.
            s.fragmentShader = s.fragmentShader
                .replace("#include <common>", `#include <common>\n${AROUND}uniform sampler2D uFade;\nuniform vec4 uWindow;\nuniform float uWhole;\nvarying vec2 vFade;`)
                .replace("#include <map_fragment>", `vec4 chart = texture2D(map, vMapUv);
          vec2 ends = texture2D(uFade, vFade).rg, spot = vFade * uWindow.xy + uWindow.zw;
          ends.g = max(ends.g, uWhole);
          float land = landAt(spot);`)
                .replace("#include <color_fragment>", "diffuseColor.rgb = mix(mix(mix(vec3(0.672, 0.799, 0.930), vec3(0.75), land), vec3(1.0), uWhole), chart.rgb, chart.a * ends.g);")
                .replace("#include <colorspace_fragment>", `#include <colorspace_fragment>
          gl_FragColor.rgb = mix(around(spot, land), gl_FragColor.rgb * mix(1.0, 0.66, land * max(smoothstep(0.0, 0.1, 1.0 - ends.r), 1.0 - ends.g)), ends.r);`);
        };
        return m;
    };
    // ---- Loading. Null: no chart there.
    const picture = async (url, signal, turned) => {
        const r = await fetch(url, { signal });
        if (r.status === 404)
            return null;
        if (!r.ok)
            throw new Error(`${r.status} for ${url}`);
        const bmp = await createImageBitmap(await r.blob(), turned ? { imageOrientation: "flipY" } : undefined);
        if (!isValidImageSource(bmp)) {
            closeImageSource(bmp);
            throw new Error(`Invalid tile image dimensions for ${url}`);
        }
        return bmp;
    };
    // Without the pictures printed out at sea: clear, so water shows.
    const plain = (image, t) => {
        const over = worn === "low" ? [] : insetsIn(map, box(t));
        if (!over.length)
            return image;
        const canvas = new OffscreenCanvas(SIZE, SIZE), g = canvas.getContext("2d"), n = 2 ** t.z;
        g.drawImage(image, 0, 0, SIZE, SIZE);
        image.close();
        g.globalCompositeOperation = "destination-out";
        for (const ring of over) {
            g.beginPath();
            for (const [lat, lon] of ring) {
                const s = Math.sin((lat * Math.PI) / 180), y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - t.y;
                g.lineTo((((lon + 180) / 360) * n - t.x) * SIZE, (1 - y) * SIZE); // upside down, as the picture
            }
            g.fill();
        }
        return canvas.transferToImageBitmap();
    };
    const chart = async ({ z, x, y }, signal) => {
        const at = (of) => picture(`${o.charts[of]}${z}/${x}/${y}.webp`, signal, true);
        const from = worn === "tac" ? "sectional" : worn;
        if (worn === "tac" && (await names("tac")).has(key({ z, x, y })))
            return at("tac");
        // Past the finest, our own only where the FAA's needed mending (scripts/build-charts.ts).
        if ((await names(from)).has(key({ z, x, y })))
            return at(from);
        if (z <= finest)
            return null;
        if (from === "low" && map === "alaska") {
            // The FAA has no tiles of these, and the sheets show no more than our finest does: a part of that, larger.
            const up = 2 ** (z - finest), over = { z: finest, x: Math.floor(x / up), y: Math.floor(y / up) };
            const sheet = (await names(from)).has(key(over)) && (await picture(`${o.charts.low}${key(over)}.webp`, signal, true));
            if (!sheet)
                return null;
            const side = SIZE / up, part = await createImageBitmap(sheet, (x - over.x * up) * side, (up - 1 - (y - over.y * up)) * side, side, side, { resizeWidth: SIZE, resizeHeight: SIZE, resizeQuality: "high" });
            sheet.close();
            return part;
        }
        if (!onMap(fade, map, { z, x, y }, true))
            return null;
        const { name, zoom } = SERVICE[from], n = 2 ** (zoom - z), side = SIZE / n, world2 = 2 ** zoom;
        const canvas = new OffscreenCanvas(SIZE, SIZE), g = canvas.getContext("2d");
        g.imageSmoothingQuality = "high";
        g.setTransform(1, 0, 0, -1, 0, SIZE); // upside down, as WebGL reads it
        const got = await Promise.all(Array.from({ length: n * n }, async (_, k) => {
            const i = k % n, j = Math.floor(k / n), part = await picture(`${FAA}/${name}/MapServer/tile/${zoom}/${y * n + j}/${(((x * n + i) % world2) + world2) % world2}`, signal, false);
            if (!part)
                return false;
            g.drawImage(part, i * side, j * side, side, side);
            part.close();
            return true;
        }));
        return got.some(Boolean) ? canvas.transferToImageBitmap() : null;
    };
    const load = async (t) => {
        const stop = (t.loading = new AbortController());
        // A dead connection may neither answer nor fail; its place goes to another tile.
        let late = false;
        const timer = setTimeout(() => {
            late = true;
            stop.abort();
        }, STALLED);
        downloads++;
        const asked = worn;
        try {
            const ground = t.tile.z >= 8 ? terrain.near(box(t.tile)) : true, got = await chart(t.tile, stop.signal), image = got && plain(got, t.tile);
            if (gone || !(await ground) || asked !== worn) {
                image?.close();
                throw new Error("no ground heights");
            }
            arrived.push({ t, image, worn: asked });
        }
        catch {
            t.loading = undefined;
            if (late || !stop.signal.aborted)
                t.wait = performance.now() + RETRY;
            // The whole map's own tiles: with nothing coarser to show, plain land and water stand in.
            if (!gone && t.tile.z === top[0].z && !t.mesh) {
                t.paper = true;
                arrived.push({ t, image: null, worn });
            }
        }
        clearTimeout(timer);
        downloads--;
        if (!gone)
            o.changed();
    };
    const finish = ({ t, image, worn: was }) => {
        t.loading = undefined;
        const gl = renderer.getContext();
        if (was !== worn || t.used < frame - IDLE_LOAD || gl.isContextLost() || (image && !isValidImageSource(image))) {
            closeImageSource(image);
            if (gl.isContextLost() || (image && !isValidImageSource(image)))
                t.wait = performance.now() + RETRY;
            return;
        }
        const m = (t.face ??= material(t));
        // Its chart from before, if it had one.
        if (t.mesh && m.map !== none) {
            m.map?.dispose();
            closeImageSource(t.image);
            t.image = undefined;
            m.map = none;
        }
        if (image) {
            const texture = new THREE.Texture(image);
            texture.flipY = false;
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = 4;
            // Drain preexisting gl.getError() (bounded 16-iteration loop in uploadTextureSafe) before
            // uploading and checking GL errors so unrelated prior errors cannot spuriously trigger retries.
            const uploaded = uploadTextureSafe(renderer, texture);
            closeImageSource(image);
            if (!uploaded.ok) {
                if (uploaded.reason === "gl-error") {
                    console.warn(`skycake: tile texture upload GL error ${uploaded.glError} for ${key(t.tile)}, scheduling retry`);
                }
                texture.dispose();
                m.map = none;
                t.paper = true;
                t.wait = performance.now() + RETRY;
                o.changed();
                return;
            }
            m.map = texture;
        }
        if (t.mesh) {
            t.paper = false;
            return;
        }
        t.mesh = new THREE.Mesh(shape(t), m);
        t.mesh.position.set(t.center[0], 0, t.center[1]);
        t.mesh.renderOrder = t.tile.z - 30; // coarse first, all of it before anything else
        t.mesh.visible = false;
        world.add(t.mesh);
        t.ready = true;
    };
    /** Still wears the chart from before a change. */
    const stale = (t) => t.paper && !!t.face && t.face.map !== none;
    const drop = (t) => {
        if (t.mesh) {
            world.remove(t.mesh);
            t.mesh.geometry.dispose();
            if (t.face.map !== none)
                t.face.map?.dispose();
            t.face.dispose();
            t.bare?.dispose();
            t.image?.close();
        }
        tiles.delete(tileId(t.tile));
    };
    // A phone may take the graphics card back while another app is in front. The pictures went with it: load them again.
    const restored = () => {
        fadeMap.needsUpdate = true;
        coast.needsUpdate = true;
        none.needsUpdate = true;
        toDrop.length = 0;
        for (const t of tiles.values())
            if (t.mesh)
                toDrop.push(t);
        for (let i = 0; i < toDrop.length; i++)
            drop(toDrop[i]);
        o.changed();
    };
    renderer.domElement.addEventListener("webglcontextrestored", restored);
    // ---- Choosing.
    const frustum = new THREE.Frustum(), matrix = new THREE.Matrix4(), ball = new THREE.Sphere(), eye = new THREE.Vector3(), size = new THREE.Vector2();
    const slotOf = (t) => tiles.get(tileId(t));
    let pickX = 0, pickZ = 0, pickPerNm = 0, pickHills = 0;
    const farOf = (t) => Math.max(Math.hypot(t.center[0] - pickX - eye.x, eye.y, t.center[1] - pickZ - eye.z) - t.size / 2, 0.1);
    const pickView = {
        sees: (tile) => {
            const t = held(tile);
            ball.center.set(t.center[0] - pickX, 0, t.center[1] - pickZ);
            ball.radius = t.size * 0.8 + pickHills;
            return frustum.intersectsSphere(ball);
        },
        pixels: (tile) => {
            const t = held(tile);
            return (t.size / farOf(t)) * pickPerNm;
        },
        far: (tile) => farOf(held(tile)),
    };
    const pickOpts = { max: MAX };
    /** What a camera sees, moved by x and z. */
    const pick = (camera, x, z) => {
        frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        camera.getWorldPosition(eye);
        renderer.getDrawingBufferSize(size);
        pickX = x;
        pickZ = z;
        pickPerNm = size.y / 2 / Math.tan((camera.fov * Math.PI) / 360);
        pickHills = 3 * world.scale.y;
        return choose(top, pickView, slotOf, pickOpts);
    };
    return {
        update(camera, moving) {
            frame++;
            const begun = performance.now();
            // What changed in this frame must be drawn in it: the last tile to arrive, the last step of one fading in.
            let changed = arrived.length > 0;
            for (let i = 0; i < UPLOADS && arrived.length && performance.now() - begun < UPLOAD_MS; i++)
                finish(arrived.shift());
            const { draw, load: wanted } = pick(camera, 0, 0), now = performance.now(), step = Math.min(0.1, (now - last) / 1000) / FADE_IN;
            last = now;
            let fading = false;
            on.clear();
            for (let i = 0; i < draw.length; i++) {
                const d = draw[i];
                const t = held(d.tile);
                on.add(t);
                const was = t.shown;
                t.shown = d.over ? Math.min(1, t.shown + step) : 1;
                if (t.shown !== was)
                    changed = true;
                if (t.shown < 1)
                    fading = true;
                t.sunk.value.set(+d.sunk[0], +d.sunk[1], +d.sunk[2], +d.sunk[3]);
                const mesh = t.mesh, face = t.face;
                face.opacity = t.shown;
                const mask = (+d.fading[0]) | (+d.fading[1] << 1) | (+d.fading[2] << 2) | (+d.fading[3] << 3);
                if (mask) {
                    if (!t.bare)
                        (t.bare = material(t)).depthWrite = false;
                    t.bare.map = face.map;
                    t.bare.opacity = t.shown;
                    if (t.fadingMask !== mask) {
                        t.fadingMask = mask;
                        const part = mesh.geometry.index.count / 4;
                        mesh.geometry.clearGroups();
                        for (let q = 0; q < 4; q++)
                            mesh.geometry.addGroup(q * part, part, +d.fading[q]);
                    }
                    if (!Array.isArray(mesh.material))
                        mesh.material = [face, t.bare];
                }
                else {
                    if (t.fadingMask !== 0)
                        t.fadingMask = 0;
                    if (mesh.material !== face)
                        mesh.material = face;
                }
                if (t.paper)
                    wanted.push({ tile: d.tile, pri: 0 });
            }
            toDrop.length = 0;
            for (const t of tiles.values()) {
                t.seen = on.has(t);
                if (t.mesh)
                    t.mesh.visible = t.seen;
                // Off screen in the chart from before, it would flash that chart when next in view. The whole map's own stay, as
                // the old chart beats a hole; they load first.
                if (stale(t) && !t.seen && !t.loading && t.tile.z !== top[0].z)
                    toDrop.push(t);
            }
            for (let i = 0; i < toDrop.length; i++)
                drop(toDrop[i]);
            for (let i = 0; i < top.length; i++)
                if (stale(held(top[i])))
                    wanted.push({ tile: top[i], pri: -10 });
            // Where a drag or glide is heading, after what is on screen.
            if (frame % 5 === 0 && Math.hypot(moving[0], moving[1]) > eye.y * 1e-3) {
                const ahead = pick(camera, moving[0] * AHEAD, moving[1] * AHEAD).load;
                for (let i = 0; i < ahead.length; i++)
                    wanted.push({ tile: ahead[i].tile, pri: ahead[i].pri + 50 });
            }
            if (wanted.length > 1)
                wanted.sort((a, b) => a.pri - b.pri);
            let waiting = false;
            let nextRetry = Infinity;
            for (let i = 0; i < wanted.length; i++) {
                const t = held(wanted[i].tile);
                if ((t.ready && !t.paper) || t.loading)
                    continue;
                if (t.wait > now) {
                    if (t.wait < nextRetry)
                        nextRetry = t.wait;
                    continue;
                }
                waiting = true;
                if (downloads >= DOWNLOADS)
                    break;
                void load(t);
            }
            if (nextRetry < Infinity && !retryTimer) {
                retryTimer = setTimeout(() => {
                    retryTimer = undefined;
                    if (!gone)
                        o.changed();
                }, Math.max(50, nextRetry - now));
            }
            // Downloads nobody wants stop; past the limit, tiles longest unseen go.
            if (frame % 15 === 0) {
                const idle = [];
                toDelete.length = 0;
                let n = 0;
                for (const t of tiles.values()) {
                    const unused = frame - t.used;
                    if (t.loading) {
                        if (unused > IDLE_LOAD)
                            t.loading.abort();
                    }
                    else if (t.mesh) {
                        n++;
                        if (unused > IDLE_HELD)
                            idle.push(t);
                    }
                    else if (unused > 600)
                        toDelete.push(tileId(t.tile));
                }
                for (let i = 0; i < toDelete.length; i++)
                    tiles.delete(toDelete[i]);
                if (n > HELD) {
                    idle.sort((a, b) => a.used - b.used);
                    const excess = Math.min(idle.length, n - HELD);
                    for (let i = 0; i < excess; i++)
                        drop(idle[i]);
                }
            }
            return changed || fading || waiting || downloads > 0 || arrived.length > 0;
        },
        setChart(name) {
            if (name === worn || !o.charts[name])
                return;
            worn = name;
            whole.value = +(name === "low" && map === "alaska");
            for (const t of tiles.values()) {
                t.loading?.abort();
                // Asked for again as if its chart had never come.
                if (t.mesh)
                    t.paper = true;
            }
            o.changed();
        },
        levels: () => {
            const out = new Map();
            for (const t of tiles.values())
                if (t.seen)
                    out.set(key(t.tile), t.shown);
            return out;
        },
        dispose() {
            gone = true;
            if (retryTimer)
                clearTimeout(retryTimer);
            retryTimer = undefined;
            renderer.domElement.removeEventListener("webglcontextrestored", restored);
            toDrop.length = 0;
            for (const t of tiles.values()) {
                t.loading?.abort();
                toDrop.push(t);
            }
            for (let i = 0; i < toDrop.length; i++)
                drop(toDrop[i]);
            for (const a of arrived)
                a.image?.close();
            fadeMap.dispose();
            coast.dispose();
            if (typeof ImageBitmap !== "undefined" && coast.image instanceof ImageBitmap)
                coast.image.close();
            sheet.dispose();
            beneath.material.dispose();
            world.remove(beneath);
            none.dispose();
        },
    };
}
