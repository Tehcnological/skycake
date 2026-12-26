// Guards the chart sites (.github/workflows/charts.yml): what needs building, and whether what was built may replace what is up.
//
//   tsx scripts/check-charts.ts due                # "due=1" when a site lacks the edition in effect and the FAA's tiles are out
//   tsx scripts/check-charts.ts built usa alaska   # stops when a set in charts*/ looks wrong; all six without names
import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const ROOT = join(import.meta.dirname, ".."), DAY = 86_400_000;
export const editionAt = (now: number) => new Date(Date.UTC(2026, 9, 29) + Math.floor((now - Date.UTC(2026, 9, 29)) / (56 * DAY)) * 56 * DAY).toISOString().slice(0, 10);
/** Whether the FAA's joined tiles are this edition's: it posts them up to a few days before the edition takes effect. */
export const tilesOut = (edition: string, changed: string) => Date.parse(changed) >= Date.parse(edition) - 7 * DAY;

/** Each set: its folder, its site, and the most thin white lines (thinLines) it may hold: the 2026-12-24 edition's and a fifth more. */
const SETS: Record<string, { dir: string; site: string; lines?: { z: number; least: number; most: number } }> = {
  usa: { dir: "charts/usa", site: "https://skycake-charts.pages.dev/usa", lines: { z: 10, least: 90, most: 400 } },
  alaska: { dir: "charts/alaska", site: "https://skycake-alaska.pages.dev/alaska", lines: { z: 9, least: 50, most: 350 } },
  "usa:tac": { dir: "charts-tac/usa", site: "https://skycake-tac.pages.dev/usa" },
  "alaska:tac": { dir: "charts-tac/alaska", site: "https://skycake-tac.pages.dev/alaska" },
  "usa:low": { dir: "charts-low/usa", site: "https://skycake-ifr.pages.dev/usa" },
  "alaska:low": { dir: "charts-low/alaska", site: "https://skycake-ifr.pages.dev/alaska" },
};
type Index = { edition: string; tiles: string[] };
// A new address each time: the sites let their lists be kept for a day.
const live = async (site: string): Promise<Index> => {
  const res = await fetch(`${site}/index.json?at=${Date.now()}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} for ${site}/index.json`);
  return res.json() as Promise<Index>;
};

const N = 512;
/** The longest unbroken white line, 2 to 20 pixels thick, along a tile's rows: a joint between two charts that nothing covered. */
export function thinLine(white: Uint8Array): number {
  let best = 0;
  for (let a = 2; a < N - 2; a++) for (let b = 0, n = 0, o = a * N; b < N; b++) {
    if (!white[o + b] || !(white[o + b - N] || white[o + b + N])) {
      n = 0;
      continue;
    }
    if (++n <= best) continue;
    let thin = 0, seen = 0;
    for (let k = b - n + 1; k <= b; k += 8, seen++) {
      let c = 1;
      for (let q = a - 1; q >= 0 && c <= 20 && white[q * N + k]; q--) c++;
      for (let q = a + 1; q < N && c <= 20 && white[q * N + k]; q++) c++;
      if (c <= 20) thin++;
    }
    if (thin >= seen * 0.8) best = n;
  }
  return best;
}
async function thinLines(dir: string, z: number, least: number): Promise<number> {
  const root = join(ROOT, dir, String(z)), files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith(".webp"));
  let lines = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let f = files.pop(); f; f = files.pop()) {
      const px = await sharp(join(root, f)).ensureAlpha().raw().toBuffer(), white = new Uint8Array(N * N), turned = new Uint8Array(N * N);
      let count = 0;
      for (let i = 0; i < N * N; i++) count += white[i] = +(px[i * 4 + 3] > 200 && Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) >= 243);
      if (count < 200 || count > (N * N) / 2) continue; // nothing, or a glacier
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) turned[b * N + a] = white[a * N + b];
      for (const w of [white, turned]) if (thinLine(w) >= least) lines++;
    }
  }));
  return lines;
}

async function due() {
  const edition = editionAt(Date.now()), at = await Promise.all(["VFR_Sectional", "VFR_Terminal", "IFR_AreaLow"].map(async (s) => {
    const tile = { VFR_Sectional: "12/1650/772", VFR_Terminal: "10/412/193", IFR_AreaLow: "11/825/386" }[s];
    const changed = (await fetch(`https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services/${s}/MapServer/tile/${tile}`, { signal: AbortSignal.timeout(30_000) })).headers.get("last-modified");
    if (!changed) throw new Error(`the FAA's ${s} tiles carry no date`);
    return { s, changed, out: tilesOut(edition, changed) };
  }));
  const behind = (await Promise.all(Object.entries(SETS).map(async ([name, { site }]) => ((await live(site)).edition === edition ? [] : [name])))).flat();
  const waiting = at.filter((a) => !a.out);
  console.error(`edition ${edition}; behind: ${behind.join(", ") || "none"}; FAA tiles ${at.map((a) => `${a.s} ${a.changed}`).join(", ")}`);
  if (behind.length && waiting.length) {
    console.error(`the FAA has not posted ${waiting.map((a) => a.s).join(", ")} yet: tried again tomorrow`);
    // Two days in, somebody should look.
    if (Date.now() > Date.parse(edition) + 3 * DAY) throw new Error("the FAA's tiles are still the last edition's");
  }
  console.log(`due=${behind.length && !waiting.length ? 1 : ""}\nedition=${edition}`);
}

async function built(names: string[]) {
  const wrong: string[] = [], edition = editionAt(Date.now());
  for (const name of names) {
    const set = SETS[name];
    if (!set) throw new Error(`no set ${name}: ${Object.keys(SETS).join(", ")}`);
    if (!existsSync(join(ROOT, set.dir, "index.json"))) {
      wrong.push(`${name}: not built`);
      continue;
    }
    const here = JSON.parse(await readFile(join(ROOT, set.dir, "index.json"), "utf8")) as Index, was = (await live(set.site)).tiles.length, is = here.tiles.length;
    const lost = here.tiles.filter((t) => !existsSync(join(ROOT, set.dir, `${t}.webp`))).length;
    if (here.edition !== edition) wrong.push(`${name}: edition ${here.edition}, not ${edition}`);
    if (lost) wrong.push(`${name}: ${lost} listed tiles are missing`);
    if (Math.abs(is / was - 1) > 0.1) wrong.push(`${name}: ${is} tiles where the site has ${was}`);
    let lines = "";
    if (set.lines) {
      const n = await thinLines(set.dir, set.lines.z, set.lines.least);
      lines = `, ${n} thin white lines`;
      if (n > set.lines.most) wrong.push(`${name}: ${n} thin white lines, over ${set.lines.most}: joints between charts may have moved (STRIPS in scripts/build-charts.ts)`);
    }
    console.log(`${name}: ${is} tiles, the site has ${was}${lines}`);
  }
  if (wrong.length) throw new Error(wrong.join("\n"));
}

if (process.argv[1]?.endsWith("check-charts.ts")) {
  const [what, ...names] = process.argv.slice(2);
  if (what === "due") await due();
  else if (what === "built") await built(names.length ? names : Object.keys(SETS));
  else throw new Error("due or built");
}
