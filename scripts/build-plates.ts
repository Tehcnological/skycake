/**
 * Renders the FAA procedure charts (d-TPP) referenced by maps/{usa,alaska}/charts/*.json into plates/<cycle>/ for
 * https://skycake-plates.pages.dev (git-ignored, built and uploaded by .github/workflows/plates.yml).
 *
 *   npm run plates                              # every hosted plate for the committed maps/ cycle
 *   npm run plates -- --shard 0/4               # one of 4 shards, for parallel CI jobs
 *   npm run plates -- --airports KAUS,KSAT      # a subset of airports, for local checks
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
import { pageFile, pageTurn, type ChartEntry } from "../src/tpp.js";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "plates");
const PLATES_PREFIX = "https://skycake-plates.pages.dev/";
const DAY = 86_400_000;

export function dtppCode(cycle: string): string {
  const at = Date.parse(cycle);
  if (Number.isNaN(at)) throw new Error(`invalid cycle date: ${cycle}`);
  let first = at;
  const year = new Date(at).getUTCFullYear();
  while (new Date(first - 28 * DAY).getUTCFullYear() === year) first -= 28 * DAY;
  return `${String(year).slice(2)}${String(Math.round((at - first) / (28 * DAY)) + 1).padStart(2, "0")}`;
}

async function fetchWithRetry(url: string, attempts = 3): Promise<Uint8Array> {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      if (i === attempts || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        throw new Error(`${res.status} ${res.statusText} for ${url}`);
      }
    } catch (e) {
      if (i === attempts) throw e;
    }
    await new Promise((r) => setTimeout(r, 2000 * i));
  }
}

async function download(url: string, dir: string, name: string): Promise<Uint8Array> {
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || name.startsWith(".")) throw new Error(`odd file name: ${name}`);
  const file = join(dir, name);
  if (!existsSync(file)) {
    const data = await fetchWithRetry(url);
    await mkdir(dir, { recursive: true });
    await writeFile(file, data);
    return data;
  }
  return new Uint8Array(await readFile(file));
}

/** Every hosted plate file name referenced by maps/{usa,alaska}/charts/*.json for `cycle`, sorted. */
export async function referencedPlates(cycle: string, airports?: Set<string>): Promise<string[]> {
  const prefix = `${PLATES_PREFIX}${cycle}/`;
  const wanted = new Set<string>();
  const wrongCycle: string[] = [];
  for (const map of ["usa", "alaska"]) {
    const dir = join(ROOT, "maps", map, "charts");
    if (!existsSync(dir)) continue;
    for (const f of await readdir(dir)) {
      if (!f.endsWith(".json")) continue;
      if (airports && !airports.has(f.slice(0, -5))) continue;
      const entries = JSON.parse(await readFile(join(dir, f), "utf8")) as ChartEntry[];
      for (const e of entries) {
        for (const p of e.pages) {
          if (p.startsWith(prefix)) wanted.add(p.slice(prefix.length));
          else if (p.startsWith(PLATES_PREFIX)) wrongCycle.push(p);
        }
      }
    }
  }
  if (wrongCycle.length) {
    throw new Error(`${wrongCycle.length} plate URLs do not match cycle ${cycle} (e.g. ${wrongCycle.slice(0, 3).join(", ")})`);
  }
  return [...wanted].sort();
}

/** Map from lowercase PNG file name ("00556il18l.png") to the FAA metafile's PDF name ("00556IL18L.PDF"). */
function pdfNameMap(meta: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of meta.matchAll(/<pdf_name>([^<]+)<\/pdf_name>/g)) {
    const pdf = m[1].trim();
    if (/^[A-Z0-9_-]+\.PDF$/i.test(pdf)) map.set(pageFile(pdf), pdf);
  }
  return map;
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const shardArg = flag("--shard");
  let shardIndex = 0, shardCount = 1;
  if (shardArg) {
    const m = shardArg.match(/^(\d+)\/(\d+)$/);
    if (!m) throw new Error(`bad --shard ${shardArg}, expected i/n`);
    shardIndex = Number(m[1]);
    shardCount = Number(m[2]);
    if (shardCount < 1 || shardIndex < 0 || shardIndex >= shardCount) throw new Error(`bad --shard ${shardArg}`);
  }
  const airportsArg = flag("--airports");
  const airports = airportsArg ? new Set(airportsArg.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)) : undefined;
  const concurrency = Math.max(1, Number(flag("--concurrency") ?? 4));

  const usaArea = JSON.parse(await readFile(join(ROOT, "maps", "usa", "area.json"), "utf8")) as { cycle: string };
  const alaskaArea = JSON.parse(await readFile(join(ROOT, "maps", "alaska", "area.json"), "utf8")) as { cycle: string };
  if (usaArea.cycle !== alaskaArea.cycle) throw new Error(`cycle mismatch: usa=${usaArea.cycle}, alaska=${alaskaArea.cycle}`);
  const cycle = usaArea.cycle;
  const code = dtppCode(cycle);
  const base = `https://aeronav.faa.gov/d-tpp/${code}`;
  const cacheDir = join(ROOT, ".cache", "dtpp", code);
  const cycleOut = join(OUT, cycle);

  // Drop rendered output from any older cycle so stale PNGs are never reused or uploaded.
  if (existsSync(OUT)) {
    for (const entry of await readdir(OUT)) {
      if (entry !== cycle && entry !== "index.json") {
        await rm(join(OUT, entry), { recursive: true, force: true });
      }
    }
  }

  console.log(`plates: cycle ${cycle} (d-TPP ${code}), shard ${shardIndex}/${shardCount}`);
  const meta = Buffer.from(await download(`${base}/xml_data/d-tpp_Metafile.xml`, cacheDir, "d-tpp_Metafile.xml")).toString("utf8");
  const pdfByPng = pdfNameMap(meta);
  const all = await referencedPlates(cycle, airports);
  const missingMeta = all.filter((f) => !pdfByPng.has(f));
  if (missingMeta.length) throw new Error(`${missingMeta.length} referenced plates missing from d-TPP ${code} metafile (e.g. ${missingMeta.slice(0, 5).join(", ")})`);

  const mine = all.filter((_, i) => i % shardCount === shardIndex);
  await mkdir(cycleOut, { recursive: true });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const standardFontDataUrl = join(ROOT, "node_modules", "pdfjs-dist", "standard_fonts") + "/";

  let done = 0, skipped = 0, bytes = 0;
  const queue = [...mine];
  const worker = async () => {
    for (let png = queue.shift(); png !== undefined; png = queue.shift()) {
      const dest = join(cycleOut, png);
      if (existsSync(dest)) {
        skipped++;
        done++;
        continue;
      }
      const pdf = pdfByPng.get(png)!;
      const data = await download(`${base}/${pdf}`, cacheDir, pdf);
      const task = getDocument({ data, standardFontDataUrl, verbosity: 0 });
      try {
        const p = await (await task.promise).getPage(1);
        const items = ((await p.getTextContent()).items as { str?: string; transform?: number[] }[])
          .flatMap((it) => (it.transform ? [{ str: it.str ?? "", transform: it.transform }] : []));
        const vp = p.getViewport({ scale: 200 / 72 });
        const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
        const ctx = canvas.getContext("2d");
        await p.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
        const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const info = await sharp(rgba, { raw: { width: canvas.width, height: canvas.height, channels: 4 } })
          .removeAlpha()
          .rotate(pageTurn(items))
          .greyscale()
          .png({ palette: true, colours: 8, effort: 10 })
          .toFile(dest);
        bytes += info.size;
      } finally {
        await task.destroy();
      }
      done++;
      if (done % 200 === 0 || done === mine.length) {
        console.log(`plates [${shardIndex}/${shardCount}]: ${done}/${mine.length} (${(bytes / 1e6).toFixed(1)} MB rendered, ${skipped} cached)`);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  if (!airports) {
    await writeFile(join(OUT, "index.json"), JSON.stringify({ cycle, files: all }));
  }
  console.log(`plates [${shardIndex}/${shardCount}]: finished ${mine.length} pages (${(bytes / 1e6).toFixed(1)} MB)`);
}

if (process.argv[1]?.endsWith("build-plates.ts")) {
  await main();
}
