// Terrain for the USA and Alaska maps (src/terrain.ts), from USGS GMTED2010, 30 arc-second means, public domain. Once, not every
// cycle: the ground doesn't change.
//
//   npm run terrain
//
// After npm run charts: blocks where the map has faded out are left out, and the fade picture says where.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fromArrayBuffer } from "geotiff";
import { strengthAt, type Streamed } from "../src/fade.js";
import { BLOCK, FAR, FAR_PER_DEGREE, blockName, blockShape } from "../src/terrain.js";

const ROOT = join(import.meta.dirname, ".."), CACHE = join(ROOT, ".cache", "gmted");
const USGS = "https://edcintl.cr.usgs.gov/downloads/sciweb1/shared/topo/downloads/GMTED/Global_tiles_GMTED/300darcsec/mea";
const PER = 120, FT = 3.28084; // points to a degree

// A file is 30 degrees by 20, named by its south west corner; its points are the centers of 30 second squares.
const files = new Map<string, Promise<{ px: Int16Array; w: number; n: number; cols: number }>>();
const open = (s: number, w: number) => {
  const west = w < -180 ? w + 360 : w, lon = `${west < 0 ? "W" : "E"}${String(Math.abs(west)).padStart(3, "0")}`, name = `${s}N${String(Math.abs(west)).padStart(3, "0")}${west < 0 ? "W" : "E"}_20101117_gmted_mea300.tif`;
  if (!files.has(name)) files.set(name, (async () => {
    const at = join(CACHE, name);
    if (!existsSync(at)) {
      console.log(`downloading ${name}`);
      const res = await fetch(`${USGS}/${lon}/${name}`);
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

for (const map of ["usa", "alaska"] as Streamed[]) {
  const b = FAR[map], OUT = join(ROOT, "maps", map);
  const fade = new Uint8Array(await readFile(join(OUT, "fade.bin")));
  // Everything needed as one grid of squares, a degree wider each way.
  const s0 = b.s - 1, w0 = b.w - 1, W = (b.e - b.w + 2) * PER, H = (b.n - b.s + 2) * PER, all = new Int16Array(W * H);
  for (let s = Math.floor((s0 - 10) / 20) * 20 + 10; s < b.n + 1; s += 20) for (let w = Math.floor(w0 / 30) * 30; w < b.e + 1; w += 30) {
    const f = await open(s, w), dx = Math.round((f.w - w0) * PER), dy = Math.round((b.n + 1 - f.n) * PER), rows = f.px.length / f.cols;
    for (let y = Math.max(0, dy); y < Math.min(H, dy + rows); y++) for (let x = Math.max(0, dx); x < Math.min(W, dx + f.cols); x++) {
      const v = f.px[(y - dy) * f.cols + x - dx];
      all[y * W + x] = v < -500 ? 0 : v; // no data: sea
    }
  }
  files.clear();
  /** Feet: the mean of the squares around a point, half squares wide each way. */
  const mean = (lat: number, lon: number, halfY: number, halfX: number) => {
    const cx = Math.round((lon - w0) * PER), cy = Math.round((b.n + 1 - lat) * PER);
    let sum = 0;
    for (let y = cy - halfY; y < cy + halfY; y++) for (let x = cx - halfX; x < cx + halfX; x++) sum += all[y * W + x];
    return Math.round((sum / (4 * halfX * halfY)) * FT);
  };
  await rm(join(OUT, "terrain"), { recursive: true, force: true });
  await mkdir(join(OUT, "terrain"), { recursive: true });
  const half = PER / FAR_PER_DEGREE / 2, fc = (b.e - b.w) * FAR_PER_DEGREE + 1, fr = (b.n - b.s) * FAR_PER_DEGREE + 1;
  await writeFile(join(OUT, "far.bin"), Int16Array.from({ length: fc * fr }, (_, k) => mean(b.n - Math.floor(k / fc) / FAR_PER_DEGREE, b.w + (k % fc) / FAR_PER_DEGREE, half, half)));
  const { cols, rows } = blockShape(map), wide = (BLOCK * PER) / (cols - 1);
  let n = 0;
  for (let s = b.s; s < b.n; s += BLOCK) for (let w = b.w; w < b.e; w += BLOCK) {
    const g = Int16Array.from({ length: cols * rows }, (_, k) => mean(s + BLOCK - Math.floor(k / cols) / PER, w + ((k % cols) * wide) / PER, 1, wide));
    const shows = Array.from({ length: 21 * 21 }, (_, k) => strengthAt(fade, map, s + (k % 21) / 10, w + Math.floor(k / 21) / 10)).some((v) => v > 0);
    if (!shows || !g.some((v) => v)) continue;
    await writeFile(join(OUT, "terrain", `${blockName(s, w)}.bin`), g);
    n++;
  }
  console.log(`${map}: far grid ${fc}x${fr}, ${n} blocks, ${((n * cols * rows * 2 + fc * fr * 2) / 1e6).toFixed(1)} MB`);
}
