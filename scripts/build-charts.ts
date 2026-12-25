// Chart tiles for the USA and Alaska maps, and the picture of how each map ends (src/fade.ts).
//
//   npm run charts -- usa alaska   sectionals
//   npm run charts -- usa:low      IFR low and area charts, after usa: they end where the sectionals do
//   npm run charts -- usa:tac      TACs laid on the sectional, after usa, into charts-tac/: only tiles that have some TAC
//
// Tiles go to charts/<map>/<zoom>/<x>/<y>.webp (IFR: charts-low/), 512 pixels, never committed: the chart site serves them. The fade goes to
// maps/<map>/fade.bin. The FAA's tile service joins the sectionals; only its zoom 12 is clean (the coarser ones are shrunk
// by dropping pixels), so every tile here is averaged down from it. A run that stops picks up where it was; a new 56-day
// edition starts over. Zoom 11 is not built: the viewer makes it from four zoom 12 tiles.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
import { CELLS, WINDOW, cellAt, fadeSize, onMap, roots, type Streamed } from "../src/fade.js";
import { key, kids, latAt, type Tile } from "../src/tiles.js";
import { chartMask, fadeOf } from "./charts.js";

const ROOT = join(import.meta.dirname, "..");
const FAA = (low: boolean) => `https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services/${low ? "IFR_AreaLow" : "VFR_Sectional"}/MapServer/tile`;
const STATES = `https://carto.nationalmap.gov/arcgis/rest/services/govunits/MapServer/21/query?${new URLSearchParams({ where: "1=1", outFields: "", returnGeometry: "true", outSR: "4326", maxAllowableOffset: "0.03", geometryPrecision: "3", f: "json" })}`;
const DAY = 86_400_000;
const edition = new Date(Date.UTC(2026, 9, 29) + Math.floor((Date.now() - Date.UTC(2026, 9, 29)) / (56 * DAY)) * 56 * DAY).toISOString().slice(0, 10);
const SIZE = 512;
/** The zoom the tiles are averaged from. The IFR low charts end at 11; at 12 there are only area charts, on white. */
const source = (low: boolean) => (low ? 11 : 12);
// The FAA changes its tiles a day or more off the edition's date, so what a run keeps goes by when they changed.
const changed = async (low: boolean) => {
  const at = (await fetch(`${FAA(low)}/12/1650/772`, { signal: AbortSignal.timeout(30_000) })).headers.get("last-modified");
  if (!at) throw new Error("the FAA's tiles carry no date");
  return at;
};


/** At most n of these at once, in the order asked. */
function limit(n: number) {
  let free = n;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (free) free--;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
const net = limit(48), cpu = limit(8), leaf = limit(6);

// Null where the FAA has no chart. Anything else that goes wrong is tried again, then stops the build.
const get = (url: string) => net(async () => {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (tries === 5) throw e;
      await new Promise((go) => setTimeout(go, 1000 * 2 ** tries));
    }
  }
});
const faa = ({ z, x, y }: Tile, low: boolean) => get(`${FAA(low)}/${z}/${y}/${((x % 2 ** z) + 2 ** z) % 2 ** z}`);

type Pixels = Buffer; // SIZE x SIZE, RGBA
const raw = { width: SIZE, height: SIZE, channels: 4 as const };
/** Tiles side by side in a square, across of them along each side, shrunk to one. */
async function shrink(parts: { input: Buffer; raw?: typeof raw; i: number; j: number }[], across: number, size: number): Promise<Pixels> {
  const side = across * size;
  const whole = await sharp({ create: { width: side, height: side, channels: 4, background: "#0000" } }).composite(parts.map(({ i, j, ...p }) => ({ input: p.input, ...(p.raw && { raw: p.raw }), left: i * size, top: j * size }))).raw().toBuffer();
  return sharp(whole, { raw: { width: side, height: side, channels: 4 } }).resize(SIZE, SIZE, { kernel: "lanczos3" }).raw().toBuffer();
}

/** TACs over the sectional, zoom 7 to 11. Past those the difference can't be seen; at 11 a TAC's print is at full size. */
async function tacs(map: Streamed) {
  const TAC = FAA(false).replace("VFR_Sectional", "VFR_Terminal"), started = Date.now(), PAPER = 251, SIDE = 256;
  const { finest } = WINDOW[map], fade = new Uint8Array(await readFile(join(ROOT, "maps", map, "fade.bin"))), OUT = join(ROOT, "charts-tac", map), under = join(ROOT, "charts", map);
  const wrap = (x: number, z: number) => ((x % 2 ** z) + 2 ** z) % 2 ** z, tac = ({ z, x, y }: Tile) => get(`${TAC}/${z}/${y}/${wrap(x, z)}`);
  let level = roots(map);
  while (level[0].z < 10) level = level.flatMap(kids).filter((t) => onMap(fade, map, t, true));
  // Which zoom 10 tiles hold any TAC, and where on them paper shows.
  const white = new Map<string, Uint8Array>();
  await Promise.all(level.map(async (t) => {
    const b = await tac(t);
    if (!b) return;
    const px = await cpu(() => sharp(b).removeAlpha().raw().toBuffer()), w = new Uint8Array(SIDE * SIDE);
    for (let i = 0; i < w.length; i++) w[i] = +(Math.min(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]) >= PAPER);
    if (w.some((v) => !v)) white.set(`${t.x}/${t.y}`, w);
  }));
  const mask = chartMask(white, SIDE);
  for (const [k, m] of mask) if (!m.some((v) => v)) mask.delete(k);
  console.log(`${map}: ${mask.size} zoom 10 tiles hold TAC, ${Math.round((Date.now() - started) / 1000)} s`);
  await rm(OUT, { recursive: true, force: true });
  const made: string[] = [];
  const save = async (t: Tile, px: Pixels) => {
    const file = join(OUT, `${key(t)}.webp`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await cpu(() => sharp(px, { raw }).webp({ quality: 82, smartSubsample: true }).toBuffer()));
    made.push(key(t));
  };
  // A tile from the FAA's zoom 12 ones; at zoom 11 those are four, at full size.
  const made12 = async (t: Tile, from: (t: Tile) => Promise<Buffer | null>): Promise<Pixels> => {
    const n = 2 ** (12 - t.z), parts = await Promise.all(Array.from({ length: n * n }, async (_, k) => ({ input: await from({ z: 12, x: t.x * n + (k % n), y: t.y * n + Math.floor(k / n) }), i: k % n, j: Math.floor(k / n) })));
    return shrink(parts.flatMap((p) => (p.input ? [{ ...p, input: p.input }] : [])), n, SIDE);
  };
  const make = async (t: Tile): Promise<Pixels | null> => {
    const up = 2 ** Math.max(0, t.z - 10), m = t.z >= 10 ? mask.get(`${Math.floor(t.x / up)}/${Math.floor(t.y / up)}`) : null;
    if (t.z >= 10 && !m) return null;
    if (t.z === 11) return leaf(async () => {
      // Its quarter of the zoom 10 mask, twice as big a pixel for each half.
      const [qx, qy] = [(((t.x % 2) + 2) % 2) * 128, (t.y % 2) * 128], cut = Buffer.alloc(128 * 128);
      for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) cut[y * 128 + x] = m![(qy + y) * SIDE + qx + x] * 255;
      if (!cut.some((v) => v)) return null;
      const [base, over, alpha] = await Promise.all([made12(t, (k) => faa(k, false)), made12(t, tac), cpu(() => sharp(cut, { raw: { width: 128, height: 128, channels: 1 } }).resize(SIZE, SIZE, { kernel: "linear" }).extractChannel(0).raw().toBuffer())]);
      for (let i = 0; i < SIZE * SIZE; i++) {
        const a = alpha[i] / 255;
        for (let c = 0; c < 3; c++) base[i * 4 + c] = Math.round(base[i * 4 + c] * (1 - a) + over[i * 4 + c] * a);
        base[i * 4 + 3] = Math.max(base[i * 4 + 3], alpha[i]);
      }
      await save(t, base);
      return base;
    });
    const parts = await Promise.all(kids(t).map(async (k, n) => ({ got: await make(k), k, i: n % 2, j: n >> 1 })));
    if (!parts.some((p) => p.got)) return null;
    // A quarter with no TAC is the sectional's: its own tile, or past those the FAA's.
    const whole = await Promise.all(parts.map(async ({ got, k, i, j }) => {
      const file = join(under, `${key(k)}.webp`);
      const input = got ?? (k.z > finest ? await made12(k, (q) => faa(q, false)) : existsSync(file) ? await cpu(() => sharp(file).ensureAlpha().raw().toBuffer()) : null);
      return input ? [{ input, raw, i, j }] : [];
    }));
    const px = await cpu(() => shrink(whole.flat(), 2, SIZE));
    await save(t, px);
    return px;
  };
  let top = roots(map);
  while (top[0].z < 7) top = top.flatMap(kids);
  for (const t of top) await make(t);
  await writeFile(join(OUT, "index.json"), JSON.stringify({ edition, tiles: made.sort() }));
  console.log(`${map}: ${made.length} TAC tiles, ${Math.round((Date.now() - started) / 1000)} s`);
}

const outlines = (await (await fetch(STATES)).json()) as { features: { geometry?: { rings: number[][][] } }[]; exceededTransferLimit?: boolean };
if (outlines.features.length < 56 || outlines.exceededTransferLimit) throw new Error("the USGS state outlines came back short"); // states, DC and territories
const states = outlines.features.flatMap((f) => f.geometry?.rings ?? []);

for (const arg of process.argv.slice(2)) {
  const [map, chartName] = arg.split(":") as [Streamed, string?], low = chartName === "low";
  if (chartName === "tac") {
    await tacs(map);
    continue;
  }
  if (!(map in WINDOW)) throw new Error(`no map ${map}: usa or alaska`);
  const { x0, x1, y0, y1, finest } = WINDOW[map], { w, h } = fadeSize(map), OUT = join(ROOT, low ? "charts-low" : "charts", map), stamp = await changed(low);
  const started = Date.now();
  if (existsSync(join(OUT, "edition")) && (await readFile(join(OUT, "edition"), "utf8")) !== stamp) await rm(OUT, { recursive: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "edition"), stamp);

  // Land, from the state outlines. Those past the date line are drawn again a turn to the west.
  const canvas = createCanvas(w, h), g = canvas.getContext("2d");
  g.beginPath();
  for (const turn of [0, -360]) for (const ring of states) {
    ring.forEach(([lon, lat], i) => g[i ? "lineTo" : "moveTo"](...cellAt(map, lat, lon + turn)));
    g.closePath();
  }
  g.fill("nonzero");
  const ink = g.getImageData(0, 0, w, h).data, land = Uint8Array.from({ length: w * h }, (_, k) => +(ink[k * 4 + 3] > 127));

  // Chart, from the FAA's zoom 8, its coarsest: enough to tell paper from print.
  const chart = new Uint8Array(w * h), held = new Set<string>();
  const wide: Tile[] = [];
  for (let x = x0 * 2; x < x1 * 2; x++) for (let y = y0 * 2; y < y1 * 2; y++) wide.push({ z: 8, x, y });
  await Promise.all(wide.map(async (t) => {
    // The IFR charts are white paper: where they have none can't be told from it, nor need it be.
    if (low) return void held.add(key(t));
    const tile = await faa(t, low);
    if (!tile) return;
    held.add(key(t));
    const n = CELLS / 2, px = await cpu(() => sharp(tile).flatten({ background: "#fff" }).resize(n, n, { kernel: "cubic" }).removeAlpha().raw().toBuffer());
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 3;
      chart[((t.y - y0 * 2) * n + j) * w + (t.x - x0 * 2) * n + i] = +(Math.min(px[k], px[k + 1], px[k + 2]) < 247);
    }
  }));
  const lats = Array.from({ length: h }, (_, y) => latAt(y0 + (y + 0.5) / CELLS, 7));
  const gulf = Uint8Array.from({ length: w * h }, (_, k) => {
    const lat = lats[Math.floor(k / w)], lon = ((x0 + ((k % w) + 0.5) / CELLS) / 128) * 360 - 180;
    return +(lon > -98 && lon < -81.2 && lat > 23.5 && lat < 30.8);
  });
  const fade = low ? new Uint8Array(await readFile(join(ROOT, "maps", map, "fade.bin"))) : fadeOf(land, chart, gulf, w, h, Float32Array.from(lats, (lat) => (21600 / 128 / CELLS) * Math.cos((lat * Math.PI) / 180)));
  await mkdir(join(ROOT, "maps", map), { recursive: true });
  if (!low) await writeFile(join(ROOT, "maps", map, "fade.bin"), fade);

  let made = 0, kept = 0;
  const wanted = new Set<string>();
  const charted = (t: Tile): boolean => (t.z >= 8 ? held.has(key({ z: 8, x: t.x >> (t.z - 8), y: t.y >> (t.z - 8) })) : kids(t).some(charted));
  // fresh: written in this run, so the coarser tile over it must be too.
  const make = async (t: Tile): Promise<{ px: Pixels; fresh: boolean } | null> => {
    if (!onMap(fade, map, t, true) || !charted(t)) return null;
    const file = join(OUT, `${key(t)}.webp`);
    let px: Pixels, fresh = !existsSync(file);
    if (t.z === finest) {
      const got = await leaf(async () => {
        if (existsSync(file)) return kept++, sharp(file).ensureAlpha().raw().toBuffer();
        const n = 2 ** (source(low) - t.z), parts = await Promise.all(Array.from({ length: n * n }, async (_, k) => ({ input: await faa({ z: source(low), x: t.x * n + (k % n), y: t.y * n + Math.floor(k / n) }, low), i: k % n, j: Math.floor(k / n) })));
        const there = parts.filter((p): p is typeof p & { input: Buffer } => !!p.input);
        return there.length ? cpu(() => shrink(there, n, 256)) : null;
      });
      if (!got) return null;
      px = got;
    } else {
      const parts = await Promise.all(kids(t).map(async (k, n) => ({ got: await make(k), raw, i: n % 2, j: n >> 1 })));
      const there = parts.flatMap(({ got, ...p }) => (got ? [{ ...p, input: got.px, fresh: got.fresh }] : []));
      if (!there.length) return null;
      fresh ||= there.some((p) => p.fresh);
      px = await cpu(() => shrink(there, 2, SIZE));
    }
    wanted.add(key(t));
    if (fresh) {
      await mkdir(dirname(file), { recursive: true });
      // Whole or not at all: a run stopped here would leave half a picture for the next to keep.
      await writeFile(`${file}.part`, await cpu(() => sharp(px, { raw }).webp({ quality: 82, smartSubsample: true }).toBuffer()));
      await rename(`${file}.part`, file);
      if (++made % 500 === 0) console.log(`${map}: ${made} tiles, ${Math.round((Date.now() - started) / 1000)} s`);
    }
    return { px, fresh };
  };
  for (const t of roots(map)) await make(t);

  if ((await changed(low)) !== stamp) throw new Error("the FAA's tiles changed during the build: run it again");
  // Left from a run before the fade changed.
  for (const f of await readdir(OUT, { recursive: true })) if (f.endsWith(".part") || (f.endsWith(".webp") && !wanted.has(f.replaceAll("\\", "/").slice(0, -5)))) await rm(join(OUT, f));
  const tiles = [...wanted].sort();
  await writeFile(join(OUT, "index.json"), JSON.stringify({ edition, tiles }));
  console.log(`${map}: ${tiles.length} tiles, ${made} made, ${kept} kept, ${Math.round((Date.now() - started) / 1000)} s`);
}

// Each folder is one Cloudflare Pages site, which takes 20,000 files.
for (const dir of ["charts", "charts-low", "charts-tac"]) {
  const files = existsSync(join(ROOT, dir)) ? (await readdir(join(ROOT, dir), { recursive: true })).filter((f) => f.endsWith(".webp")).length : 0;
  if (files > 19_500) throw new Error(`${dir}: ${files} tiles, too many for one site`);
}
