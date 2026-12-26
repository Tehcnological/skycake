// Chart tiles for the USA and Alaska maps, and the picture of how each map ends (src/fade.ts).
//
//   npm run charts -- usa alaska   sectionals
//   npm run charts -- usa:low      IFR low and area charts, after usa: they end where the sectionals do
//   npm run charts -- usa:tac      TACs laid on the sectional, after usa, into charts-tac/: only tiles that have some TAC
//
// Tiles go to charts/<map>/<zoom>/<x>/<y>.webp (IFR: charts-low/), 512 pixels, never committed: the chart site serves them. The fade goes to
// maps/<map>/fade.bin. The FAA's tile service joins the sectionals; only its zoom 12 is clean (the coarser ones are shrunk
// by dropping pixels), so every tile here is averaged down from it. A run that stops picks up where it was; a new 56-day
// edition starts over. Finer ones are built only where STRIPS mends the FAA's: the viewer makes the rest from its zoom 12 tiles.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
import { CELLS, WINDOW, cellAt, fadeSize, onMap, roots, type Streamed } from "../src/fade.js";
import { box, key, kids, latAt, type Tile } from "../src/tiles.js";
import { unzipSync } from "fflate";
import { chartMask, fadeOf } from "./charts.js";
import { editionAt } from "./check-charts.js";
import { states } from "./states.js";
import { sheet, toPixels } from "./sheet.js";

const ROOT = join(import.meta.dirname, "..");
const FAA = (low: boolean) => `https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services/${low ? "IFR_AreaLow" : "VFR_Sectional"}/MapServer/tile`;
const DAY = 86_400_000;
const edition = editionAt(Date.now());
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
const raw12 = ({ z, x, y }: Tile, low: boolean) => get(`${FAA(low)}/${z}/${y}/${((x % 2 ** z) + 2 ** z) % 2 ** z}`);

// Where the FAA's joined sectionals show the margin of one chart over the next chart south or east, a mileage scale or a white line:
// that chart's own picture goes there instead. Read off the 2026-12-24 edition.
const STRIPS = [
  { name: "Cheyenne", s: 44.34, w: -108.75, n: 44.5, e: -101 },
  { name: "Omaha", s: 44.34, w: -101, n: 44.5, e: -92.8 },
  { name: "Klamath_Falls", s: 44.4, w: -125, n: 44.5, e: -117 },
  { name: "Salt_Lake_City", s: 44.4, w: -117, n: 44.5, e: -108.75 },
  { name: "Phoenix", s: 35.59, w: -115, n: 35.64, e: -109 },
  { name: "Albuquerque", s: 35.59, w: -109, n: 35.65, e: -104 },
  { name: "Los_Angeles", s: 35.55, w: -118.1, n: 35.645, e: -115 },
  { name: "Miami", s: 27.95, w: -83.2, n: 28.002, e: -78.3 },
  { name: "El_Paso", s: 31.94, w: -109, n: 32.002, e: -103 },
  { name: "Albuquerque", s: 32, w: -109, n: 36, e: -108.7 },
  { name: "El_Paso", s: 31.2, w: -109, n: 32, e: -108.7 },
  { name: "San_Antonio", s: 28, w: -102.7, n: 32, e: -102.35 },
  { name: "Wichita", s: 36, w: -104, n: 40, e: -103.4 },
  { name: "Kansas_City", s: 36, w: -97, n: 40, e: -96.65 },
  { name: "Detroit", s: 40, w: -85, n: 44, e: -84.6 },
  { name: "Charlotte", s: 32, w: -81, n: 36, e: -80.7 },
  { name: "Washington", s: 36, w: -78, n: 40, e: -77.65 },
  { name: "Chicago", s: 43.94, w: -93, n: 44.002, e: -85 },
  { name: "Phoenix", s: 32, w: -114.75, n: 35.6, e: -114.5 },
  { name: "Albuquerque", s: 35.2, w: -104, n: 36, e: -103.85 },
  { name: "San_Antonio", s: 31.95, w: -103, n: 32.002, e: -97 },
  { name: "Houston", s: 31.95, w: -97, n: 32.002, e: -91 },
  { name: "New_Orleans", s: 31.95, w: -91, n: 32.002, e: -85 },
  { name: "Jacksonville", s: 31.95, w: -85, n: 32.002, e: -79 },
  { name: "Dallas-Ft_Worth", s: 35.95, w: -102, n: 36.002, e: -95 },
  { name: "Memphis", s: 35.95, w: -95, n: 36.002, e: -88 },
  { name: "Atlanta", s: 35.95, w: -88, n: 36.002, e: -81 },
  { name: "Charlotte", s: 35.95, w: -81, n: 36.002, e: -75 },
  { name: "San_Francisco", s: 39.95, w: -125, n: 40.002, e: -118 },
  { name: "Las_Vegas", s: 39.95, w: -118, n: 40.002, e: -111 },
  { name: "Denver", s: 39.95, w: -111, n: 40.002, e: -104 },
  { name: "Wichita", s: 39.95, w: -104, n: 40.002, e: -97 },
  { name: "Kansas_City", s: 39.95, w: -97, n: 40.002, e: -91 },
  { name: "St_Louis", s: 39.95, w: -91, n: 40.002, e: -85 },
  { name: "Cincinnati", s: 39.95, w: -85, n: 40.002, e: -78 },
  { name: "Washington", s: 39.95, w: -78, n: 40.002, e: -72 },
  { name: "Detroit", s: 43.95, w: -85, n: 44.002, e: -77 },
  { name: "New_York", s: 43.95, w: -77, n: 44.002, e: -69 },
  { name: "Kodiak", s: 59.94, w: -160.4, n: 60.002, e: -152 },
  { name: "Seward", s: 59.94, w: -152, n: 60.002, e: -141 },
  { name: "Nome", s: 67.95, w: -170, n: 68.002, e: -158 },
  { name: "Fairbanks", s: 67.95, w: -158, n: 68.002, e: -141 },
  { name: "Dawson", s: 64, w: -144.97, n: 68.002, e: -143.7 },
  { name: "Fairbanks", s: 64, w: -158, n: 68.002, e: -156.6 },
  { name: "Point_Barrow", s: 68, w: -157, n: 72, e: -154.9 },
  { name: "McGrath", s: 63.95, w: -162, n: 64.002, e: -151 },
  { name: "Anchorage", s: 63.95, w: -151, n: 64.002, e: -141 },
  { name: "Cold_Bay", s: 55.95, w: -164, n: 56.002, e: -155 },
  { name: "Ketchikan", s: 55.95, w: -139, n: 56.002, e: -130 },
];
const strips = new Map<string, ReturnType<typeof sheet>>();
/** A file of the edition's, downloaded once: whoever asks while it comes waits for the same one. */
const files = new Map<string, Promise<Buffer>>();
const cached = (name: string, url: string): Promise<Buffer> => {
  if (!files.has(name)) files.set(name, (async () => {
    const file = join(ROOT, ".cache", "charts", edition, name);
    if (existsSync(file)) return readFile(file);
    const got = await get(url);
    if (!got) throw new Error(`no ${url}`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.part`, got);
    await rename(`${file}.part`, file);
    return got;
  })().finally(() => files.delete(name)));
  return files.get(name)!;
};
const stripAt = (s: (typeof STRIPS)[number]) => {
  const id = `${s.name} ${s.s} ${s.w}`;
  if (!strips.has(id)) strips.set(id, (async () => {
    const [y, m, d] = edition.split("-"), zip = await cached(`${s.name}.zip`, `https://aeronav.faa.gov/visual/${m}-${d}-${y}/sectional-files/${s.name}.zip`);
    return sheet(Object.values(unzipSync(zip, { filter: (f) => f.name.endsWith("SEC.tif") }))[0], s);
  })());
  return strips.get(id)!;
};
const inStrip = (t: Tile) => {
  const b = box(t);
  return STRIPS.filter((s) => b.s < s.n && b.n > s.s && b.w < s.e && b.e > s.w);
};
/** The FAA's tile, with its strips mended. */
const faa = async (t: Tile, low: boolean) => {
  const got = await raw12(t, low), over = low || t.z !== 12 || !got ? [] : inStrip(t);
  if (!over.length) return got;
  const side = 256, px = await sharp(got!).ensureAlpha().raw().toBuffer(), n = 2 ** t.z;
  for (const s of over) {
    const at = (await stripAt(s))!;
    for (let j = 0; j < side; j++) for (let i = 0, lat = latAt(t.y + (j + 0.5) / side, t.z); i < side; i++) {
      const color = at(((t.x + (i + 0.5) / side) / n) * 360 - 180, lat);
      // Never its paper over the other's chart.
      const k = (j * side + i) * 4;
      if (color && (Math.min(...color) < 250 || Math.min(px[k], px[k + 1], px[k + 2]) >= 250)) px.set([...color, 255], k);
    }
  }
  return sharp(px, { raw: { width: side, height: side, channels: 4 } }).png().toBuffer();
};

type Pixels = Buffer; // SIZE x SIZE, RGBA

// The FAA joins its IFR low charts into tiles for the lower 48 only: Alaska's come from its own sheets, the first that holds a place.
// Each sheet's map inside its frame, less the area charts printed in its corners, in pixels. Read off the 2026-12-24 edition.
type Ring = [x: number, y: number][];
// name: the sheet's own name, printed at sea, whose black goes.
const LOW_SHEETS: { zip: string; tif: string; map: Ring; name?: [x0: number, y0: number, x1: number, y1: number] }[] = [
  { zip: "enr_akl03", tif: "ENR_AKL03.tif", map: [[7494, 274], [21786, 274], [21786, 7726], [6094, 7726], [6094, 4094], [7494, 4094]] },
  { zip: "enr_akl04", tif: "ENR_AKL04.tif", map: [[10114, 274], [21782, 274], [21782, 7722], [6530, 7722], [6530, 7270], [8960, 3820], [10114, 3820]] },
  { zip: "enr_akl01", tif: "ENR_AKL01.tif", map: [[2214, 282], [21780, 282], [21780, 4206], [15176, 4206], [15176, 7726], [12270, 7726], [12270, 4010], [7734, 4010], [7734, 7726], [2214, 7726]] },
  { zip: "enr_akl02", tif: "ENR_AKL02E.tif", map: [[91, 107], [4536, 107], [4536, 7573], [91, 7573]], name: [4330, 6720, 4470, 7370] },
  { zip: "enr_akl02", tif: "ENR_AKL02C.tif", map: [[91, 108], [4534, 108], [4534, 7573], [91, 7573]], name: [4360, 6460, 4490, 7390] },
  { zip: "enr_akl02", tif: "ENR_AKL02W.tif", map: [[1412, 120], [4552, 120], [4552, 7566], [106, 7566], [106, 4028], [1412, 4028]], name: [3870, 6700, 4020, 7390] },
];
const FRAME = 0.9; // of a side
const inside = (ring: Ring, x: number, y: number) => {
  let is = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) is = !is;
  }
  return is;
};
const lowSheets = () => Promise.all(LOW_SHEETS.map(async ({ zip, tif, map, name }) => {
  const [y, m, d] = edition.split("-"), file = Object.values(unzipSync(await cached(`${zip}.zip`, `https://aeronav.faa.gov/enroute/${m}-${d}-${y}/${zip}.zip`), { filter: (f) => f.name === tif }))[0];
  if (!file) throw new Error(`no ${tif}`);
  const { data, info } = await sharp(file, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // A sheet laid out anew has its frame elsewhere: along each straight side there is a black line just outside, or nothing is built.
  map.forEach(([ax, ay], i) => {
    const [bx, by] = map[(i + 1) % map.length], length = Math.hypot(bx - ax, by - ay), [nx, ny] = [(by - ay) / length, -(bx - ax) / length];
    if (ax !== bx && ay !== by) return;
    let on = 0;
    for (let k = 1; k < 200; k++) {
      const x = ax + ((bx - ax) * k) / 200, y = ay + ((by - ay) * k) / 200;
      for (let d = 0; d < 40; d++) if (Math.max(...data.subarray((Math.round(y + ny * d) * info.width + Math.round(x + nx * d)) * 3).subarray(0, 3)) < 90) {
        on++;
        break;
      }
    }
    if (process.env.FRAMES) console.log(tif, i, (on / 199).toFixed(2));
    if (on < 199 * FRAME) throw new Error(`${tif}: no frame along side ${i} of its map: LOW_SHEETS needs measuring again`);
  });
  if (name) for (let y = name[1]; y < name[3]; y++) for (let x = name[0]; x < name[2]; x++) {
    const k = (y * info.width + x) * 3, [r, g, b] = data.subarray(k, k + 3);
    if (Math.max(r, g, b) - Math.min(r, g, b) < 24) data.fill(255, k, k + 3);
  }
  return { at: await toPixels(file), map, data, w: info.width };
}));
/** One of Alaska's finest IFR low tiles: clear where no sheet shows. */
function lowTile(t: Tile, sheets: Awaited<ReturnType<typeof lowSheets>>): Pixels | null {
  const px = Buffer.alloc(SIZE * SIZE * 4), n = 2 ** t.z, STEP = 32, across = SIZE / STEP + 1;
  let any = false;
  for (const s of sheets) {
    // Where the sheet has it, worked out every 32 pixels and evenly between.
    const spots = Array.from({ length: across * across }, (_, k) => s.at(((t.x + (k % across) * (STEP / SIZE)) / n) * 360 - 180, latAt(t.y + Math.floor(k / across) * (STEP / SIZE), t.z)));
    const xs = spots.map((p) => p[0]), ys = spots.map((p) => p[1]);
    if (Math.min(...xs) > Math.max(...s.map.map((p) => p[0])) || Math.max(...xs) < Math.min(...s.map.map((p) => p[0])) || Math.min(...ys) > Math.max(...s.map.map((p) => p[1])) || Math.max(...ys) < Math.min(...s.map.map((p) => p[1]))) continue;
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      const o = (j * SIZE + i) * 4;
      if (px[o + 3]) continue;
      const u = (i + 0.5) / STEP, v = (j + 0.5) / STEP, a = Math.floor(u), b = Math.floor(v), k = b * across + a, fu = u - a, fv = v - b;
      const mix = (of: number[]) => (of[k] * (1 - fu) + of[k + 1] * fu) * (1 - fv) + (of[k + across] * (1 - fu) + of[k + across + 1] * fu) * fv;
      const x = mix(xs) - 0.5, y = mix(ys) - 0.5;
      if (!inside(s.map, x, y)) continue;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, q = (y0 * s.w + x0) * 3, r = q + s.w * 3;
      for (let c = 0; c < 3; c++) px[o + c] = Math.round((s.data[q + c] * (1 - fx) + s.data[q + 3 + c] * fx) * (1 - fy) + (s.data[r + c] * (1 - fx) + s.data[r + 3 + c] * fx) * fy);
      px[o + 3] = 255;
      any = true;
    }
  }
  return any ? px : null;
}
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
  const mask = chartMask(white, SIDE, 300_000); // the smallest TAC is 700,000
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

const outlines = await states(0.03);

for (const arg of process.argv.slice(2)) {
  const [map, chartName] = arg.split(":") as [Streamed, string?], low = chartName === "low";
  if (chartName === "tac") {
    await tacs(map);
    continue;
  }
  if (!(map in WINDOW)) throw new Error(`no map ${map}: usa or alaska`);
  const { x0, x1, y0, y1, finest } = WINDOW[map], { w, h } = fadeSize(map), OUT = join(ROOT, low ? "charts-low" : "charts", map), joined = !low || map === "usa", stamp = joined ? await changed(low) : edition, sheets = joined ? [] : await lowSheets();
  const started = Date.now();
  if (existsSync(join(OUT, "edition")) && (await readFile(join(OUT, "edition"), "utf8")) !== stamp) await rm(OUT, { recursive: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "edition"), stamp);

  // Land, from the state outlines. Those past the date line are drawn again a turn to the west.
  const canvas = createCanvas(w, h), g = canvas.getContext("2d");
  g.beginPath();
  for (const turn of [0, -360]) for (const ring of outlines) {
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
    // Off Texas only down to the border: the chart runs on far south of it.
    return +(lon > -98 && lon < -81.2 && lat > (lon < -90 ? 25.9 : 23.5) && lat < 30.8);
  });
  const fade = low ? new Uint8Array(await readFile(join(ROOT, "maps", map, "fade.bin"))) : fadeOf(land, chart, gulf, w, h, Float32Array.from(lats, (lat) => (21600 / 128 / CELLS) * Math.cos((lat * Math.PI) / 180)));
  await mkdir(join(ROOT, "maps", map), { recursive: true });
  if (!low) await writeFile(join(ROOT, "maps", map, "fade.bin"), fade);

  let made = 0, kept = 0;
  const wanted = new Set<string>();
  const charted = (t: Tile): boolean => (t.z >= 8 ? held.has(key({ z: 8, x: t.x >> (t.z - 8), y: t.y >> (t.z - 8) })) : kids(t).some(charted));
  // fresh: written in this run, so the coarser tile over it must be too.
  const make = async (t: Tile): Promise<{ px: Pixels; fresh: boolean } | null> => {
    if (!onMap(fade, map, t, joined) || !charted(t)) return null;
    const file = join(OUT, `${key(t)}.webp`);
    let px: Pixels, fresh = !existsSync(file);
    if (t.z === finest) {
      const got = await leaf(async () => {
        if (existsSync(file)) return kept++, sharp(file).ensureAlpha().raw().toBuffer();
        if (!joined) return cpu(async () => lowTile(t, sheets));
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

  // Past the finest the viewer makes its tiles from the FAA's own, so where strips are mended it takes these.
  if (!low) for (let deep = finest; deep < 11; deep++) await Promise.all([...wanted].filter((k) => k.startsWith(`${deep}/`)).flatMap((k) => {
    const [z, x, y] = k.split("/").map(Number);
    return kids({ z, x, y }).filter((t) => inStrip(t).length);
  }).map((t) => leaf(async () => {
    const file = join(OUT, `${key(t)}.webp`);
    wanted.add(key(t));
    if (existsSync(file)) return;
    const across = 2 ** (12 - t.z), parts = await Promise.all(Array.from({ length: across * across }, async (_, n) => ({ input: await faa({ z: 12, x: t.x * across + (n % across), y: t.y * across + Math.floor(n / across) }, false), i: n % across, j: Math.floor(n / across) })));
    const px = await shrink(parts.flatMap((p) => (p.input ? [{ ...p, input: p.input }] : [])), across, 256);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.part`, await sharp(px, { raw }).webp({ quality: 82, smartSubsample: true }).toBuffer());
    await rename(`${file}.part`, file);
    made++;
  })));

  if (joined && (await changed(low)) !== stamp) throw new Error("the FAA's tiles changed during the build: run it again");
  // Left from a run before the fade changed.
  for (const f of await readdir(OUT, { recursive: true })) if (f.endsWith(".part") || (f.endsWith(".webp") && !wanted.has(f.replaceAll("\\", "/").slice(0, -5)))) await rm(join(OUT, f));
  const tiles = [...wanted].sort();
  await writeFile(join(OUT, "index.json"), JSON.stringify({ edition, tiles }));
  console.log(`${map}: ${tiles.length} tiles, ${made} made, ${kept} kept, ${Math.round((Date.now() - started) / 1000)} s`);
}

// Each folder is one Cloudflare Pages site, which takes 20,000 files; Alaska's sectionals have their own.
for (const dir of ["charts/usa", "charts/alaska", "charts-low", "charts-tac"]) {
  const files = existsSync(join(ROOT, dir)) ? (await readdir(join(ROOT, dir), { recursive: true })).filter((f) => f.endsWith(".webp")).length : 0;
  if (files > 19_500) throw new Error(`${dir}: ${files} tiles, too many for one site`);
}
