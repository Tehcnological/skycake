// Terrain for the USA and Alaska maps (src/terrain.ts), from USGS GMTED2010, 30 arc-second public domain grids.
// Builds two strictly separated products:
//   1. Representative mean elevation: far.bin + terrain/<s_w>.bin (from gmted_mea300)
//   2. Conservative cell-maximum elevation: max-far.bin + terrain-max/<s_w>.bin (from gmted_max300, when --with-max is passed)
// Maximum elevation is never silently substituted for representative terrain, and 30 arc-second GMTED2010 is never
// represented as sufficient for operational obstacle clearance.
// All output grids are encoded with lossless SCD1 compression (2D planar predictor + ZigZag + gzip).
//
//   npm run terrain               # representative terrain (lossless SCD1)
//   npm run terrain -- --with-max # representative + separate conservative max terrain
//   npm run terrain -- --world    # only world.webp: the coastlines of the dark world round each map
//
// After npm run charts: blocks where the map has faded out are left out, and the fade picture says where.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fromArrayBuffer } from "geotiff";
import sharp from "sharp";
import { encodeDem } from "../src/dem.js";
import { COAST, WORLD, strengthAt, type Streamed } from "../src/fade.js";
import { latAt } from "../src/tiles.js";
import { distance } from "./charts.js";
import { BLOCK, FAR, FAR_PER_DEGREE, blockName, blockShape } from "../src/terrain.js";

const ROOT = join(import.meta.dirname, ".."), CACHE = join(ROOT, ".cache", "gmted");
const USGS = "https://edcintl.cr.usgs.gov/downloads/sciweb1/shared/topo/downloads/GMTED/Global_tiles_GMTED/300darcsec";
const PER = 120, FT = 3.28084; // points to a degree
const WITH_MAX = process.argv.includes("--with-max");

type Stat = "mea" | "max";

// A file is 30 degrees by 20, named by its south west corner; its points are the centers of 30 second squares.
const files = new Map<string, Promise<{ px: Int16Array; w: number; n: number; cols: number }>>();
const open = (s: number, w: number, stat: Stat) => {
  const west = w < -180 ? w + 360 : w;
  const lon = `${west < 0 ? "W" : "E"}${String(Math.abs(west)).padStart(3, "0")}`;
  const name = `${s}N${String(Math.abs(west)).padStart(3, "0")}${west < 0 ? "W" : "E"}_20101117_gmted_${stat}300.tif`;
  if (!files.has(name)) files.set(name, (async () => {
    const at = join(CACHE, name);
    if (!existsSync(at)) {
      console.log(`downloading ${name}`);
      const res = await fetch(`${USGS}/${stat}/${lon}/${name}`);
      if (!res.ok) throw new Error(`${res.status} for ${name}`);
      await mkdir(CACHE, { recursive: true });
      await writeFile(at, new Uint8Array(await res.arrayBuffer()));
    }
    const buf = await readFile(at), img = await (await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)).getImage();
    const [ox, oy] = img.getOrigin();
    if (Math.abs(ox - west) > 0.01 || Math.abs(oy - (s + 20)) > 0.01) throw new Error(`${name} starts at ${ox} ${oy}`);
    return { px: (await img.readRasters({ interleave: true })) as unknown as Int16Array, w: ox + (w - west), n: oy, cols: img.getWidth() };
  })());
  return files.get(name)!;
};

/** How far each spot lies from a coast, land lighter than half: drawn sharp at any zoom, it stays a smooth line. */
async function coasts(map: Streamed) {
  const { x0, x1, y0, y1 } = WORLD[map], w = (x1 - x0) * COAST.px, h = (y1 - y0) * COAST.px, land = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const lat = latAt(y0 + (y + 0.5) / COAST.px, 7), lon = ((x0 + (x + 0.5) / COAST.px) / 128) * 360 - 180, s = Math.floor((lat - 10) / 20) * 20 + 10, f = await open(s, Math.floor(lon / 30) * 30, "mea");
    // The share of the squares round it that is land: no data and 0 are sea.
    const cx = Math.floor((lon - f.w) * PER), cy = Math.floor((f.n - lat) * PER), rows = f.px.length / f.cols;
    let on = 0;
    for (let j = -3; j <= 3; j++) for (let i = -4; i <= 4; i++) {
      const v = f.px[Math.min(rows - 1, Math.max(0, cy + j)) * f.cols + Math.min(f.cols - 1, Math.max(0, cx + i))];
      if (v > -500 && v !== 0) on++;
    }
    land[y * w + x] = +(on > 31);
  }
  // Sea only where it reaches the picture's edge: a block of Lake Superior has no height either.
  const sea = new Uint8Array(w * h), todo: number[] = [];
  const visit = (k: number) => void (!land[k] && !sea[k] && ((sea[k] = 1), todo.push(k)));
  for (let x = 0; x < w; x++) visit(x), visit((h - 1) * w + x);
  for (let y = 0; y < h; y++) visit(y * w), visit(y * w + w - 1);
  for (let k = todo.pop(); k !== undefined; k = todo.pop()) {
    if (k % w) visit(k - 1);
    if (k % w < w - 1) visit(k + 1);
    if (k >= w) visit(k - w);
    if (k < w * (h - 1)) visit(k + w);
  }
  for (let k = 0; k < w * h; k++) land[k] = +!sea[k];
  const one = new Float32Array(h).fill(1), out = distance(land, w, h, one), into = distance(land.map((v) => +!v), w, h, one);
  const px = Uint8Array.from(land, (_, k) => Math.min(255, Math.max(0, Math.round(128 + (into[k] - out[k]) * COAST.step))));
  const info = await sharp(px, { raw: { width: w, height: h, channels: 1 } }).blur(0.8).webp({ lossless: true, effort: 6 }).toFile(join(ROOT, "maps", map, "world.webp"));
  console.log(`${map}: world.webp ${w}x${h}, ${Math.round(info.size / 1000)} KB`);
}

async function buildProduct(map: Streamed, stat: Stat) {
  const b = FAR[map], OUT = join(ROOT, "maps", map);
  const fade = new Uint8Array(await readFile(join(OUT, "fade.bin")));
  // Everything needed as one grid of squares, a degree wider each way.
  const s0 = b.s - 1, w0 = b.w - 1, W = (b.e - b.w + 2) * PER, H = (b.n - b.s + 2) * PER, all = new Int16Array(W * H);
  for (let s = Math.floor((s0 - 10) / 20) * 20 + 10; s < b.n + 1; s += 20) for (let w = Math.floor(w0 / 30) * 30; w < b.e + 1; w += 30) {
    const f = await open(s, w, stat), dx = Math.round((f.w - w0) * PER), dy = Math.round((b.n + 1 - f.n) * PER), rows = f.px.length / f.cols;
    for (let y = Math.max(0, dy); y < Math.min(H, dy + rows); y++) for (let x = Math.max(0, dx); x < Math.min(W, dx + f.cols); x++) {
      const v = f.px[(y - dy) * f.cols + x - dx];
      all[y * W + x] = v < -500 ? 0 : v; // no data: sea
    }
  }
  files.clear();
  /** Feet: either cell mean (representative) or cell maximum (conservative) over squares around a point. */
  const agg = (lat: number, lon: number, halfY: number, halfX: number) => {
    const cx = Math.round((lon - w0) * PER), cy = Math.round((b.n + 1 - lat) * PER);
    if (stat === "max") {
      let top = -32768;
      for (let y = cy - halfY; y < cy + halfY; y++) for (let x = cx - halfX; x < cx + halfX; x++) {
        const v = all[y * W + x];
        if (v > top) top = v;
      }
      return Math.round(top * FT);
    }
    let sum = 0;
    for (let y = cy - halfY; y < cy + halfY; y++) for (let x = cx - halfX; x < cx + halfX; x++) sum += all[y * W + x];
    return Math.round((sum / (4 * halfX * halfY)) * FT);
  };
  const dirName = stat === "max" ? "terrain-max" : "terrain";
  const farName = stat === "max" ? "max-far.bin" : "far.bin";
  await rm(join(OUT, dirName), { recursive: true, force: true });
  await mkdir(join(OUT, dirName), { recursive: true });
  const half = PER / FAR_PER_DEGREE / 2, fc = (b.e - b.w) * FAR_PER_DEGREE + 1, fr = (b.n - b.s) * FAR_PER_DEGREE + 1;
  const farGrid = Int16Array.from({ length: fc * fr }, (_, k) => agg(b.n - Math.floor(k / fc) / FAR_PER_DEGREE, b.w + (k % fc) / FAR_PER_DEGREE, half, half));
  const farEnc = await encodeDem(farGrid, fc, fr);
  await writeFile(join(OUT, farName), farEnc);
  const { cols, rows } = blockShape(map), wide = (BLOCK * PER) / (cols - 1);
  let n = 0, bytes = farEnc.byteLength;
  for (let s = b.s; s < b.n; s += BLOCK) for (let w = b.w; w < b.e; w += BLOCK) {
    const g = Int16Array.from({ length: cols * rows }, (_, k) => agg(s + BLOCK - Math.floor(k / cols) / PER, w + ((k % cols) * wide) / PER, 1, wide));
    const shows = Array.from({ length: 21 * 21 }, (_, k) => strengthAt(fade, map, s + (k % 21) / 10, w + Math.floor(k / 21) / 10)).some((v) => v > 0);
    if (!shows || !g.some((v) => v)) continue;
    const enc = await encodeDem(g, cols, rows);
    await writeFile(join(OUT, dirName, `${blockName(s, w)}.bin`), enc);
    bytes += enc.byteLength;
    n++;
  }
  console.log(`${map} (${stat}): far grid ${fc}x${fr}, ${n} blocks, ${(bytes / 1e6).toFixed(2)} MB (SCD1 lossless)`);
}

for (const map of ["usa", "alaska"] as Streamed[]) {
  await coasts(map);
  if (process.argv.includes("--world")) continue;
  await buildProduct(map, "mea");
  if (WITH_MAX) await buildProduct(map, "max");
}
