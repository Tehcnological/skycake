/**
 * Builds each area's data for skycake from public domain FAA and USGS sources, into data/<area>/:
 *   sectional.webp     the area's sectional, cropped to BOUNDS and reprojected to plain lat/lon
 *   tac.webp           its TAC over the TAC's own map area (TAC_AREA), the same way
 *   low.webp           the FAA IFR low enroute sheet covering the area, the same way
 *   area.webp          the FAA IFR area chart over its own map, the same way
 *   dem.bin            USGS 3DEP terrain at the view's grid points over BOUNDS, 16-bit feet
 *   area.json          US class airspace, Mode C veils, special use and other airspace inside BOUNDS, and the airports
 *   procedures/*.json  approaches, departures and arrivals of each airport inside BOUNDS, from the CIFP
 *   diagrams/*.webp    FAA airport diagrams (d-TPP), north up, placed by their own ticks
 *   charts/*.png       FAA approach, departure and arrival charts (d-TPP), one greyscale page per PDF, turned to read left to right
 *   charts/*.json      each airport's charts and the procedures they draw (src/tpp.ts)
 * and into maps/<map>/ for the USA and Alaska: area.json, procedures/*.json and charts/*.json, whose charts are the regions' own
 * pictures where a region holds the airport and links to the FAA's PDFs elsewhere
 *
 *   npm run data                     # every area, current chart edition
 *   npm run data -- miami            # one area
 *   npm run data -- 2026-10-29       # a given edition (effective date)
 *   npm run data -- --terrain-only
 *   npm run data -- --cycle          # print the 28-day cycle in effect, build nothing
 *
 * Downloads go to .cache/ (git-ignored) and are reused. Airspace comes from the FAA's ADDS open data service
 * (same NASR data, already in lat/lon). Charts change every 56 days and procedures every 28; rerun this then.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { unzipSync } from "fflate";
import { createCanvas } from "@napi-rs/canvas";
import { fromUrl } from "geotiff";
import polygonClipping, { type MultiPolygon as PcMultiPoly, type Polygon as PcPoly, type Ring as PcRing } from "polygon-clipping";
import sharp from "sharp";
import simplify from "simplify-js";
import { filterNasrFacilitiesInBounds, mergeNasrFacilities, parseNasrAptBaseCsv, parseNasrAptTxt, type Airport } from "../src/airport.js";
import { TOP, areaIds, boundaryKind, circle, classKind, feet, inArea, suaKind, type AirspaceFile, type AltRef, type Area, type Bounds, type Kind, type Obstacles, type Ring } from "../src/airspace.js";
import { decodeDem, encodeDem } from "../src/dem.js";
import { encodeObstacles, type Obstacle } from "../src/obstacles.js";
import { parseAirways } from "../src/airway.js";
import { cifpPositions } from "../src/cifp.js";
import { boundsOf, fitLabels, frame, labelValue, northUp, readOutlines, snapLabels, squareUp, turn, type Glyph, type Label, type Stroke } from "../src/diagram.js";
import type { Streamed } from "../src/fade.js";
import { airportsOffMap, parseProcedures } from "../src/procedure.js";
import { BLOCK, FAR, FAR_PER_DEGREE, blockShape } from "../src/terrain.js";
import { airportBlock, chartGroups, chartPages, chartRecords, diagramLink, noChart, pageFile, pageTurn, proceduresOn, type ChartEntry } from "../src/tpp.js";
import { safeAirportJsonPath, writeAirportProcedures } from "./procedure-files.js";

const ROOT = join(import.meta.dirname, "..");
const DAY = 86_400_000;
const KNOWN_EDITION = Date.UTC(2026, 9, 29); // VFR charts repeat every 56 days.
// Each area: bounds holding every approach at its airports, clear of the chart's fade (viewer.ts); the field elevation where
// heights written above the ground start; terrain cells about 0.25 NM square; its sectionals; its TAC (FAA file name) with
// the map inside the neatline so no collar shows, where there is one; its IFR area chart, the map inside its neatline as
// for the TAC, where there is one; its IFR low sheets, each with its map panels in pixels (the sheets are tilted and also
// hold tables, insets and a second side). Each point of a chart image comes from the first source that holds it: a
// sectional past its box is a neighbour's (a sectional's picture runs on past its edge, so the seam is the edge itself),
// a point on no low sheet's map is white. TAC and area chart bounds are cut to the area's. lake: a lake's surface, feet;
// 3DEP carries the Great Lakes' beds, drawn at the surface instead.
// The panels and boxes were read off the charts of the 2026-10-29 edition; the FAA keeps sheet layouts between editions.
// frame: a chart printed at a slant, its map's four corners in pixels, clockwise; what lies outside is legend.
type Source = [name: string, box?: Partial<Bounds>, frame?: Corner[]];
type Sheet = [name: string, ...panels: Panel[]];
type AreaSetup = { bounds: Bounds; ground: number; dem: { nx: number; ny: number }; sea?: boolean; lake?: number; sectional: Source[]; sectionalBlank?: Rgb; tac?: [name: string, bounds: Bounds, inset?: { zip: string; tif: string }]; ifrArea?: { zip: string; tif: string; bounds: Bounds }; low: Sheet[] };
type Rgb = [number, number, number];
// Low sheet map panels, between the sheet's neatlines. L-34's top right corner is its Boston inset, not drawn where Boston is.
const L: Record<string, Sheet> = {
  L01: ["L01", [2205, 265, 21791, 7733]], L02: ["L02", [2205, 267, 19795, 7735]], L03: ["L03", [2205, 265, 21795, 7735]], L04: ["L04", [4204, 265, 21795, 7735]],
  L05: ["L05", [6205, 265, 21795, 7735]], L07: ["L07", [2204, 265, 21794, 7735]], L08: ["L08", [2205, 265, 19795, 7735]], L09: ["L09", [2204, 265, 21793, 7735]],
  L10: ["L10", [4205, 265, 21795, 7735]], L12: ["L12", [4206, 265, 21795, 7735]], L13: ["L13", [2204, 265, 21794, 7735]], L14: ["L14", [4205, 265, 21794, 7735]],
  L17: ["L17", [4205, 265, 21795, 7735]], L18: ["L18", [4205, 265, 23795, 7735]], L19: ["L19", [2205, 265, 21795, 7735]], L20: ["L20", [2205, 265, 19795, 7735]],
  L23: ["L23", [5185, 265, 21795, 7735]], L25: ["L25", [2205, 265, 19795, 7735]], L26: ["L26", [204, 262, 19794, 7735]], L27: ["L27", [2205, 264, 21795, 7734]],
  L28: ["L28", [2205, 265, 19795, 7735]], L29: ["L29", [2205, 264, 21795, 7734]], L32: ["L32", [4205, 265, 23795, 7735]], L33: ["L33", [2206, 265, 17794, 7731]],
  L34: ["L34", [205, 260, 21950, 7731], [21950, 4750, 23797, 7731]], L36: ["L36", [205, 265, 21794, 7731]],
  P02: ["P02", [205, 265, 17795, 7735]],
};
const AREAS: Record<string, AreaSetup> = {
  // Phoenix to Tucson. The TAC's neatline is 34°05' N, 32°47' N; its east and west edges lean slightly.
  phoenix: { bounds: { s: 31.8, w: -113, n: 34.25, e: -110.27 }, ground: 1135, dem: { nx: 548, ny: 587 }, sectional: [["Phoenix"]], tac: ["Phoenix", { s: 32.795, w: -112.845, n: 34.07, e: -111.195 }], ifrArea: { zip: "enr_a02", tif: "ENR_A02_PHX.tif", bounds: { s: 32.794, w: -112.834, n: 34.093, e: -111.259 } }, low: [L.L05] },
  // Key West to Palm Beach; Lantana's RNAV (GPS)-B sets the north edge and Opa-locka's transitions the east. The TAC stops
  // at 25.49 N, above its Florida Keys inset, which is not drawn where the Keys are; the sectional shows them. L-23 ends just
  // south of Key West, short of the area's south edge, and the sheet that holds that water (L-21) stops at Key West: white there.
  miami: { bounds: { s: 24.4, w: -82.03, n: 27.32, e: -79.55 }, ground: 9, dem: { nx: 537, ny: 702 }, sea: true, sectional: [["Miami"]], tac: ["Miami", { s: 25.49, w: -81.16, n: 26.76, e: -79.55 }], ifrArea: { zip: "enr_a01", tif: "ENR_A01_MIA.tif", bounds: { s: 25.408, w: -80.828, n: 26.308, e: -79.816 } }, low: [L.L23] },
  // Washington, Baltimore and the Flight Restricted Zone, Dulles to the Eastern Shore.
  washington: { bounds: { s: 37.9, w: -78.6, n: 40, e: -75.9 }, ground: 14, dem: { nx: 504, ny: 504 }, sea: true, sectional: [["Washington", { n: 40 }], ["New_York"]], tac: ["Baltimore-Washington", { s: 38.2, w: -78.303, n: 39.786, e: -75.795 }], ifrArea: { zip: "enr_a01", tif: "ENR_A01_DCA.tif", bounds: { s: 38.221, w: -78.355, n: 40.395, e: -74.729 } }, low: [L.L34, L.L29, L.L36, L.L26] },
  // New York: Kennedy, LaGuardia, Newark, Teterboro and White Plains, Trenton to Long Island. No IFR area chart; the sea past the lows is white.
  "new-york": { bounds: { s: 39.7, w: -75.3, n: 41.9, e: -72.3 }, ground: 13, dem: { nx: 545, ny: 528 }, sea: true, sectional: [["New_York", { s: 40 }], ["Washington"]], tac: ["New_York", { s: 40.231, w: -74.879, n: 41.249, e: -72.673 }], low: [L.L34, L.L33] },
  // Boston, Cape Cod and the islands.
  boston: { bounds: { s: 41.2, w: -72.6, n: 43.4, e: -69.9 }, ground: 19, dem: { nx: 479, ny: 528 }, sea: true, sectional: [["New_York"]], tac: ["Boston", { s: 41.267, w: -71.847, n: 42.855, e: -69.606 }], low: [L.L33, L.L32, L.L34] },
  "los-angeles": { bounds: { s: 33.2, w: -119.4, n: 35.1, e: -116.6 }, ground: 128, dem: { nx: 556, ny: 456 }, sea: true, sectional: [["Los_Angeles"]], tac: ["Los_Angeles", { s: 33.427, w: -119.124, n: 34.506, e: -116.82 }], ifrArea: { zip: "enr_a02", tif: "ENR_A02_LAX.tif", bounds: { s: 33.809, w: -118.992, n: 34.324, e: -117.205 } }, low: [L.L04, L.L07, L.L03, L.L05] },
  // San Diego to Oceanside and the border; Mexico is off the lows, white there.
  "san-diego": { bounds: { s: 32.3, w: -118, n: 33.6, e: -116.2 }, ground: 17, dem: { nx: 363, ny: 312 }, sea: true, sectional: [["Los_Angeles"]], tac: ["San_Diego", { s: 32.514, w: -117.959, n: 33.6, e: -116.31 }], low: [L.L04, L.L05] },
  // Seattle-Tacoma, Puget Sound to Mount Rainier.
  seattle: { bounds: { s: 46.6, w: -123.6, n: 48.6, e: -121 }, ground: 432, dem: { nx: 421, ny: 480 }, sea: true, sectional: [["Seattle"]], tac: ["Seattle", { s: 46.761, w: -123.172, n: 48.051, e: -121.559 }], low: [L.L01, L.L13] },
  // Grand Forks, its Air Force Base and Fargo. No TAC or IFR area chart.
  "grand-forks": { bounds: { s: 46.3, w: -98.6, n: 48.9, e: -95.9 }, ground: 845, dem: { nx: 437, ny: 624 }, sectional: [["Twin_Cities"]], low: [L.L14] },
  // Lake Michigan stands at 577 ft.
  chicago: { bounds: { s: 41, w: -89.3, n: 43, e: -86.9 }, ground: 680, dem: { nx: 428, ny: 480 }, lake: 577, sectional: [["Chicago"]], tac: ["Chicago", { s: 41.469, w: -88.755, n: 42.478, e: -87.273 }], ifrArea: { zip: "enr_a02", tif: "ENR_A02_ORD.tif", bounds: { s: 41.372, w: -88.585, n: 43.275, e: -87.335 } }, low: [L.L28, L.L27] },
  atlanta: { bounds: { s: 32.6, w: -85.6, n: 34.7, e: -83.2 }, ground: 1026, dem: { nx: 479, ny: 504 }, sectional: [["Atlanta"]], tac: ["Atlanta", { s: 32.992, w: -85.278, n: 34.298, e: -83.618 }], ifrArea: { zip: "enr_a01", tif: "ENR_A01_ATL.tif", bounds: { s: 33.18, w: -84.956, n: 34.095, e: -83.839 } }, low: [L.L18, L.L25] },
  // The sectional's south edge is 32 N.
  "dallas-fort-worth": { bounds: { s: 32.01, w: -98.3, n: 33.9, e: -95.8 }, ground: 606, dem: { nx: 503, ny: 454 }, sectional: [["Dallas-Ft_Worth"]], tac: ["Dallas-Ft_Worth", { s: 32.067, w: -98.19, n: 33.656, e: -95.911 }], ifrArea: { zip: "enr_a02", tif: "ENR_A02_DFW.tif", bounds: { s: 31.505, w: -98.092, n: 33.712, e: -96.136 } }, low: [L.L17, L.L19] },
  // Colorado Springs to Fort Collins: three sectionals meet at 40 N, 104 W.
  denver: { bounds: { s: 38.3, w: -106, n: 40.9, e: -103.6 }, ground: 5434, dem: { nx: 444, ny: 624 }, sectional: [["Denver", { n: 40, e: -104 }], ["Cheyenne", { s: 40 }], ["Wichita"]], tac: ["Denver", { s: 39.259, w: -105.562, n: 40.556, e: -103.755 }], ifrArea: { zip: "enr_a02", tif: "ENR_A02_DEN.tif", bounds: { s: 39.301, w: -105.371, n: 40.373, e: -103.956 } }, low: [L.L10, L.L09, L.L12] },
  houston: { bounds: { s: 28.8, w: -96.4, n: 30.9, e: -94 }, ground: 96, dem: { nx: 500, ny: 504 }, sea: true, sectional: [["Houston"]], tac: ["Houston", { s: 29.104, w: -96.123, n: 30.496, e: -94.539 }], low: [L.L19, L.L20] },
  "san-francisco": { bounds: { s: 36.7, w: -123.4, n: 38.9, e: -120.9 }, ground: 13, dem: { nx: 474, ny: 528 }, sea: true, sectional: [["San_Francisco"]], tac: ["San_Francisco", { s: 37.021, w: -123.138, n: 38.178, e: -121.396 }], ifrArea: { zip: "enr_a02", tif: "ENR_A02_SFO.tif", bounds: { s: 37.349, w: -122.886, n: 38.27, e: -121.705 } }, low: [L.L03, L.L02] },
  // Las Vegas sits on its sectional's south edge, about 35.66 N here: below it the Los Angeles sectional west of 115 W and Phoenix's east.
  "las-vegas": { bounds: { s: 35.2, w: -116.4, n: 37.2, e: -114 }, ground: 2183, dem: { nx: 465, ny: 480 }, sectional: [["Las_Vegas", { s: 35.66 }], ["Los_Angeles", { e: -115 }], ["Phoenix"]], tac: ["Las_Vegas", { s: 35.713, w: -115.603, n: 36.718, e: -113.891 }], low: [L.L07, L.L09, L.L08] },
  // Hawaii, Niihau to Hilo, twice as wide as any other area, so its terrain cells are 0.4 NM. The sectional is printed at a
  // slant; past its frame is open sea, drawn in its sea color. No TAC: the sectional's Honolulu inset, at a TAC's scale,
  // stands in, cut short of the inset's slanted corner.
  hawaii: { bounds: { s: 18.75, w: -160.45, n: 22.45, e: -154.3 }, ground: 14, dem: { nx: 862, ny: 555 }, sea: true, sectional: [["Hawaiian_Islands", {}, [[4866, 1014], [18599, 10227], [15585, 14721], [1852, 5505]]]], sectionalBlank: [216, 232, 246], tac: ["Honolulu", { s: 20.92, w: -158.48, n: 21.6, e: -157.52 }, { zip: "sectional-files/Hawaiian_Islands", tif: "Honolulu Inset SEC.tif" }], low: [L.P02] },
};
import { sheet, type Corner, type Panel } from "./sheet.js";

// The longer side of each chart image; 4096 is the largest texture every phone takes.
const SIDE = 4096;

// The whole lower 48 and Alaska: airspace, airways and procedures as a region has, into maps/. Their ground is streamed
// (npm run charts, npm run terrain, once before this).
const MAPS: Streamed[] = ["usa", "alaska"];
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const date = args.find((a) => !(a in AREAS) && !MAPS.includes(a as Streamed));
const now = date ? Date.parse(date) : Date.now();
// The edition in effect on that date.
const edition = new Date(KNOWN_EDITION + Math.floor((now - KNOWN_EDITION) / (56 * DAY)) * 56 * DAY);
const [y, m, d] = edition.toISOString().slice(0, 10).split("-");
const ADDS = "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services";
const cache = join(ROOT, ".cache", "charts", `${y}-${m}-${d}`);
// The area being built.
let BOUNDS: Bounds, GROUND: number, DEM: { nx: number; ny: number }, SEA: boolean, LAKE: number, OUT: string;
/** On a map no one height is the ground: each area keeps the lowest ground under it. */
let MAP = false;

async function download(url: string, dir = cache): Promise<Uint8Array> {
  // The file's own name only: a name from a remote listing must not reach outside the cache.
  const name = basename(new URL(url).pathname);
  if (!/^[\w.-]+$/.test(name) || name.startsWith(".")) throw new Error(`refusing to save ${url}: odd file name`);
  const file = join(dir, name);
  if (!existsSync(file)) {
    console.log(`downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
    await mkdir(dir, { recursive: true });
    await writeFile(file, new Uint8Array(await res.arrayBuffer()));
  }
  return new Uint8Array(await readFile(file));
}

// ---- Charts: Lambert conformal conic images (palette or RGB, north up or tilted) to one equirectangular RGB texture over an
// area. Each point comes from the first source whose box (lat/lon) and panels (pixels), where given, hold it; blank (white) if none.
type ChartSource = { url: string; tif: string; box?: Partial<Bounds>; panels?: Panel[]; frame?: Corner[] };
async function chart(sources: ChartSource[], area: Bounds, name: string, blank: Rgb = [255, 255, 255]) {
  // Pixels square on the ground, the longer side SIDE.
  const aspect = (area.n - area.s) / ((area.e - area.w) * Math.cos((((area.s + area.n) / 2) * Math.PI) / 180));
  const WIDTH = aspect > 1 ? Math.round(SIDE / aspect) : SIDE;
  const height = aspect > 1 ? SIDE : Math.round(SIDE * aspect);
  const out = new Uint8Array(WIDTH * height * 3);
  // Per source: its color at a point, or nothing where it doesn't hold the point.
  const charts: ((lon: number, lat: number) => number[] | undefined)[] = [];
  for (const { url, tif: tifName, box = {}, panels, frame } of sources) {
    // The part of the area this source can give.
    const part = { s: Math.max(area.s, box.s ?? -90), w: Math.max(area.w, box.w ?? -180), n: Math.min(area.n, box.n ?? 90), e: Math.min(area.e, box.e ?? 180) };
    if (part.s >= part.n || part.w >= part.e) continue;
    const zip = unzipSync(await download(url), { filter: (f) => f.name.endsWith(tifName) && (tifName !== "SEC.tif" || !f.name.includes("Inset")) });
    const tif = Object.values(zip)[0];
    if (!tif) throw new Error(`no ${tifName} in ${url}`);
    const at = await sheet(tif, part, panels, frame);
    if (at) charts.push(at);
  }
  if (!charts.length) throw new Error(`${name}: no source covers the area`);

  // An output position's color, from the first source that holds it; the projection is smooth, so a 2x2 supersample is plenty.
  const color = (lon: number, lat: number): number[] => {
    for (const at of charts) {
      const rgb = at(lon, lat);
      if (rgb) return rgb;
    }
    return blank;
  };
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < WIDTH; u++) {
      let r = 0, g = 0, b = 0;
      for (const [du, dv] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const [cr, cg, cb] = color(area.w + ((u + du) / WIDTH) * (area.e - area.w), area.n - ((v + dv) / height) * (area.n - area.s));
        r += cr;
        g += cg;
        b += cb;
      }
      const o = (v * WIDTH + u) * 3;
      out[o] = r >> 2;
      out[o + 1] = g >> 2;
      out[o + 2] = b >> 2;
    }
  }
  const file = join(OUT, name);
  await mkdir(OUT, { recursive: true });
  await sharp(out, { raw: { width: WIDTH, height, channels: 3 } }).webp({ quality: 78 }).toFile(file);
  console.log(`${name} ${WIDTH}x${height}`);
}

// ---- Airspace from ADDS, as GeoJSON in lat/lon.
type Feature = { properties: Record<string, string | number | null>; geometry: { type: "Polygon" | "MultiPolygon"; coordinates: number[][][] | number[][][][] } | null };
async function query(layer: string, url = `${ADDS}/${layer}/FeatureServer/0`, where = "1=1"): Promise<Feature[]> {
  // Past the date line, the rest of the bounds is a second box.
  if (BOUNDS.w < -180) {
    const boxes = [[-180, BOUNDS.e], [BOUNDS.w + 360, 180]], got = new Map<unknown, Feature>();
    for (const [w, e] of boxes) for (const f of await box(layer, url, where, w, e)) got.set(f.properties.OBJECTID ?? f.properties.GLOBAL_ID ?? f, f);
    return [...got.values()];
  }
  return box(layer, url, where, BOUNDS.w, BOUNDS.e);
}
async function box(layer: string, url: string, where: string, w: number, e: number): Promise<Feature[]> {
  const q = new URLSearchParams({
    where,
    geometry: `${w},${BOUNDS.s},${e},${BOUNDS.n}`,
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    outSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "*",
    geometryPrecision: "5",
    f: "geojson",
    // A map's thousands come in pages, which need an order, without the detail shapes() drops anyway.
    ...(MAP && { orderByFields: "OBJECTID", resultRecordCount: "250", maxAllowableOffset: "0.0001" }),
  });
  const all: Feature[] = [];
  for (;;) {
    // Asked for even at 0, it changes the order areas come in, and with it which of two twins gives its name (Tucson's Class C).
    if (MAP || all.length) q.set("resultOffset", String(all.length));
    const body = await page(layer, `${url}/query?${q}`);
    all.push(...body.features!);
    if (!body.exceededTransferLimit && !body.properties?.exceededTransferLimit) return all;
  }
}
type Page = { features?: Feature[]; exceededTransferLimit?: boolean; properties?: { exceededTransferLimit?: boolean }; error?: { code?: number } };
// ArcGIS answers a busy moment with an error body and status 200; three tries, then stop. Its limit is by the minute (429),
// and a map's pages, kept until the next cycle, are asked for once.
async function page(layer: string, url: string): Promise<Page> {
  const kept = join(ROOT, ".cache", "adds", cycleDate.toISOString().slice(0, 10), `${createHash("sha256").update(url).digest("hex").slice(0, 24)}.json`);
  if (MAP && existsSync(kept)) return JSON.parse(await readFile(kept, "utf8"));
  for (let attempt = 1, waits = 0; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch((e) => new Response(String(e), { status: 599 }));
    const text = await res.text();
    let body: Page = {};
    try {
      if (res.ok) body = JSON.parse(text);
    } catch { /* cut short: tried again */ }
    if (body.features) {
      if (MAP) {
        await mkdir(dirname(kept), { recursive: true });
        await writeFile(kept, text);
      }
      return body;
    }
    if ((body.error?.code === 429 || res.status === 429) && ++waits <= 10) {
      await new Promise((done) => setTimeout(done, 60_000));
      attempt = 0;
      continue;
    }
    if (attempt === 3) throw new Error(`${layer}: ${res.status} ${text.slice(0, 200)}`);
    await new Promise((done) => setTimeout(done, 5000 * attempt));
  }
}

// All of the US lies west of Greenwich; what is past the date line runs on below -180.
const polygons = (g: NonNullable<Feature["geometry"]>): PcMultiPoly =>
  (g.type === "Polygon" ? [g.coordinates as PcPoly] : (g.coordinates as PcMultiPoly)).map((poly) => poly.map((ring) => ring.map(([x, y]) => [x > 0 ? x - 360 : x, y] as [number, number])));

/** Signed shoelace area in deg^2 (absolute value). */
function ringAreaDeg2(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][1] + ring[i][1]) * (ring[j][0] - ring[i][0]);
  return Math.abs(a) * 0.5;
}

const ccw2 = (a: [number, number], b: [number, number], c: [number, number]) =>
  (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
const onSeg2 = (a: [number, number], b: [number, number], p: [number, number]) =>
  Math.min(a[0], b[0]) - 1e-12 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-12 &&
  Math.min(a[1], b[1]) - 1e-12 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-12;
const samePt = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];

/** True when two segments intersect (proper crossing, collinear overlap, or vertex-on-segment touch). */
function segsIntersect(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const d1 = ccw2(a, b, c), d2 = ccw2(a, b, d), d3 = ccw2(c, d, a), d4 = ccw2(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (Math.abs(d1) < 1e-12 && onSeg2(a, b, c)) return true;
  if (Math.abs(d2) < 1e-12 && onSeg2(a, b, d)) return true;
  if (Math.abs(d3) < 1e-12 && onSeg2(c, d, a)) return true;
  if (Math.abs(d4) < 1e-12 && onSeg2(c, d, b)) return true;
  return false;
}

/** True when a closed ring has any self-intersection, repeated vertex, collinear bridge, or vertex-on-edge T-junction. */
function ringSelfIntersects(ring: Ring): boolean {
  const n = ring.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j], d = ring[(j + 1) % n];
      if (samePt(a, c) || samePt(a, d) || samePt(b, c) || samePt(b, d)) return true;
      if (segsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

/** True when two distinct rings share an intersection or touching point. */
function ringsIntersect(r1: Ring, r2: Ring): boolean {
  for (let i = 0; i < r1.length; i++) {
    const a = r1[i], b = r1[(i + 1) % r1.length];
    for (let j = 0; j < r2.length; j++) {
      if (segsIntersect(a, b, r2[j], r2[(j + 1) % r2.length])) return true;
    }
  }
  return false;
}

/** Deduplicate consecutive identical points and strip closing point if it repeats ring[0]. */
function cleanRing(pts: Ring): Ring {
  const out: Ring = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) out.push(p);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out;
}

/** Metric Douglas-Peucker simplification of one ring at an explicit meter tolerance (0 = exact). */
function simplifyAt(pcRing: PcRing, lat0: number, lon0: number, tolMeters: number): Ring {
  const mLat = 111132.92 - 559.82 * Math.cos(2 * (lat0 * Math.PI) / 180);
  const mLon = 111412.84 * Math.cos((lat0 * Math.PI) / 180);
  const round = (v: number) => Math.round(v * 1e5) / 1e5;
  if (tolMeters === 0) return cleanRing(pcRing.map(([lon, lat]) => [round(lat), round(lon)] as [number, number]));
  return cleanRing(
    simplify(
      pcRing.map(([lon, lat]) => ({ x: (lon - lon0) * mLon, y: (lat - lat0) * mLat })),
      tolMeters,
      true,
    ).map((p) => [round(lat0 + p.y / mLat), round(lon0 + p.x / mLon)] as [number, number]),
  );
}

/** Validate a simplified polygon (outer + holes) for OGC ring simplicity, hole containment, and hole disjointness. */
function validPolygon(outer: Ring, holes: Ring[]): boolean {
  if (outer.length < 3 || ringAreaDeg2(outer) < 1e-9 || ringSelfIntersects(outer)) return false;
  for (let i = 0; i < holes.length; i++) {
    const h = holes[i];
    if (h.length < 3 || ringAreaDeg2(h) < 1e-9 || ringSelfIntersects(h)) return false;
    if (ringsIntersect(outer, h)) return false;
    if (!h.every((p) => inArea({ rings: [outer] }, p[0], p[1]))) return false;
    for (let j = i + 1; j < holes.length; j++) {
      if (ringsIntersect(h, holes[j])) return false;
      if (inArea({ rings: [h] }, holes[j][0][0], holes[j][0][1]) || inArea({ rings: [holes[j]] }, h[0][0], h[0][1])) return false;
    }
  }
  return true;
}

/** Exact boolean repair + bbox clip preserving exterior rings and interior holes, with polygon-level simplification fallback. */
function clipMultiPoly(mp: PcMultiPoly): { rings: Ring[]; holes?: Ring[][] } {
  const bbox: PcPoly = [[[BOUNDS.w, BOUNDS.s], [BOUNDS.e, BOUNDS.s], [BOUNDS.e, BOUNDS.n], [BOUNDS.w, BOUNDS.n], [BOUNDS.w, BOUNDS.s]]];
  let clipped: PcMultiPoly;
  try {
    clipped = polygonClipping.intersection(mp, bbox);
  } catch (err) {
    console.warn(`skycake: polygonClipping failed: ${String(err)}`);
    return { rings: [] };
  }
  const lat0 = (BOUNDS.s + BOUNDS.n) / 2, lon0 = (BOUNDS.w + BOUNDS.e) / 2;
  const outRings: Ring[] = [];
  const outHoles: Ring[][] = [];
  let anyHole = false;
  for (const poly of clipped) {
    if (!poly.length) continue;
    const rawOuter = simplifyAt(poly[0], lat0, lon0, 0);
    if (rawOuter.length < 3 || ringAreaDeg2(rawOuter) < 1e-9) continue;
    const rawHoles = poly.slice(1).filter((r) => {
      const h = simplifyAt(r, lat0, lon0, 0);
      return h.length >= 3 && ringAreaDeg2(h) >= 1e-9;
    });
    let chosen: { outer: Ring; holes: Ring[] } | null = null;
    for (const tol of MAP ? [33, 12, 4, 0] : [12, 4, 0]) { // meters; a map's thousands of areas are drawn from farther
      const outer = simplifyAt(poly[0], lat0, lon0, tol);
      const holes = rawHoles.map((r) => simplifyAt(r, lat0, lon0, tol));
      if (validPolygon(outer, holes)) {
        chosen = { outer, holes };
        break;
      }
    }
    if (!chosen) {
      console.warn(`skycake: dropped degenerate/invalid clipped polygon (${rawOuter.length} verts, ${rawHoles.length} holes)`);
      continue;
    }
    outRings.push(chosen.outer);
    outHoles.push(chosen.holes);
    if (chosen.holes.length) anyHole = true;
  }
  return anyHole ? { rings: outRings, holes: outHoles } : { rings: outRings };
}

function shapes(g: Feature["geometry"]): { rings: Ring[]; holes?: Ring[][] } {
  if (!g) return { rings: [] };
  return clipMultiPoly(polygons(g));
}

function clipSingleRing(ring: Ring): { rings: Ring[]; holes?: Ring[][] } {
  const pc: PcRing = [...ring.map(([lat, lon]) => [lon, lat] as [number, number]), [ring[0][1], ring[0][0]]];
  return clipMultiPoly([[pc]]);
}

// The lowest and highest representative ground under an area (respecting holes!), from the terrain grid.
type Shape = { rings: Ring[]; holes?: Ring[][] };
const ranges = new WeakMap<Shape, [low: number, high: number]>(); // asked for up to three times an area
function groundRange(ft: Int16Array, shape: Shape): [low: number, high: number] {
  if (!ranges.has(shape)) ranges.set(shape, rangeOf(ft, shape));
  return ranges.get(shape)!;
}
function rangeOf(ft: Int16Array, shape: Shape): [low: number, high: number] {
  let top = -Infinity, low = Infinity;
  for (const [idx, ring] of shape.rings.entries()) {
    const lats = ring.map((p) => p[0]), lons = ring.map((p) => p[1]);
    const j0 = Math.max(0, Math.floor(((BOUNDS.n - Math.max(...lats)) / (BOUNDS.n - BOUNDS.s)) * (DEM.ny - 1)));
    const j1 = Math.min(DEM.ny - 1, Math.ceil(((BOUNDS.n - Math.min(...lats)) / (BOUNDS.n - BOUNDS.s)) * (DEM.ny - 1)));
    const i0 = Math.max(0, Math.floor(((Math.min(...lons) - BOUNDS.w) / (BOUNDS.e - BOUNDS.w)) * (DEM.nx - 1)));
    const i1 = Math.min(DEM.nx - 1, Math.ceil(((Math.max(...lons) - BOUNDS.w) / (BOUNDS.e - BOUNDS.w)) * (DEM.nx - 1)));
    for (let j = j0; j <= j1; j++) {
      const lat = BOUNDS.n - (j / (DEM.ny - 1)) * (BOUNDS.n - BOUNDS.s);
      // Where the ring and its cutouts cross this row; a point with an odd number of crossings east of it is inside.
      const cross: number[] = [];
      for (const edge of [ring, ...(shape.holes?.[idx] ?? [])]) for (let k = 0, m = edge.length - 1; k < edge.length; m = k++) {
        const [ya, xa] = edge[k], [yb, xb] = edge[m];
        if (ya > lat !== yb > lat) cross.push(((xb - xa) * (lat - ya)) / (yb - ya) + xa);
      }
      cross.sort((a, b) => a - b);
      for (let i = i0, past = 0; i <= i1; i++) {
        const lon = BOUNDS.w + (i / (DEM.nx - 1)) * (BOUNDS.e - BOUNDS.w);
        while (past < cross.length && cross[past] <= lon) past++;
        if ((cross.length - past) % 2) [low, top] = [Math.min(low, ft[j * DEM.nx + i]), Math.max(top, ft[j * DEM.nx + i])];
      }
    }
  }
  return Number.isFinite(top) ? [low, top] : [GROUND, GROUND];
}

function classifyVertical(
  val: number,
  uom: string | null,
  code: string | null,
  gRange: [number, number],
  end: 0 | 1,
  surface: number,
): { ft: number; ref: AltRef; agl?: number } {
  if (code === "UNLTD") return { ft: TOP, ref: "UNLTD" };
  if (val === -9998) return end === 0 ? { ft: surface, ref: "SFC" } : { ft: TOP, ref: "MSL" };
  if (code === "SFC") {
    if (val <= 0) return { ft: surface, ref: "SFC" };
    return { ft: gRange[end] + val, ref: "AGL", agl: val };
  }
  return { ft: Math.min(TOP, feet(val, uom, code, surface)), ref: "MSL" };
}

/** Apply FAA TNI ("up to but not including") -1 ft adjustment only when not already encoded as *99 (e.g. 1299). */
const applyTni = (ft: number, isTni: boolean) => (isTni && ft % 100 !== 99 ? ft - 1 : ft);

async function airspace(ground: Int16Array): Promise<Area[]> {
  const areas: Omit<Area, "id">[] = [];
  const base = (s: Shape) => (MAP ? groundRange(ground, s)[0] : GROUND), own = (g: number) => (MAP ? { ground: g } : {});
  // US records only: Mexico's and Canada's come as TMA, CTR and the like (Tijuana's TCA, as Class D).
  for (const f of await query("Class_Airspace", undefined, "TYPE_CODE IN ('CLASS','MODE-C')")) {
    const p = f.properties;
    let kind = classKind(p.CLASS as string, p.LOCAL_TYPE as string, Number(p.LOWER_VAL), p.LOWER_CODE as string);
    if (!kind) continue;
    const shape = shapes(f.geometry);
    if (!shape.rings.length) continue;
    const gRange = groundRange(ground, shape), surface = base(shape);
    const lowerVal = Number(p.LOWER_VAL), upperVal = Number(p.UPPER_VAL);
    const lowerCode = p.LOWER_CODE as string | null, upperCode = p.UPPER_CODE as string | null;
    const lo =
      lowerCode === "SFC" && lowerVal === 0
        ? { ft: surface, ref: "SFC" as AltRef }
        : lowerCode === "SFC" && lowerVal > 0
          ? { ft: surface + lowerVal, ref: "AGL" as AltRef, agl: lowerVal }
          : { ft: feet(lowerVal, p.LOWER_UOM as string, lowerCode, surface), ref: "MSL" as AltRef };
    // TNI: up to but not including, charted with a minus (-30, under a Class B floor at 3,000): the ceiling is 2,999.
    // One standing in for a part-time Class D keeps the ceiling it publishes, its extension from a set height too (Honolulu's,
    // 1,800 to 3,300). One with no ceiling (Aurora's, from 1,500 MSL) is Class E from another floor.
    if (kind === "EFLOOR" && /^CLASS_E[234]$/.test(String(p.LOCAL_TYPE)) && upperVal !== -9998) kind = "E";
    const isTni = p.UPPER_DESC === "TNI" && ["B", "C", "D", "E"].includes(kind);
    let hi: { ft: number; ref: AltRef; agl?: number };
    if (kind === "E" && upperVal === -9998) {
      // Surface Class E extends upward into overlying controlled airspace (never reverting to Class G at +700 AGL);
      // visual wall stops cleanly at representative high ground + 700 ft while ceilRef="UNLTD" preserves 14 CFR 71.71 semantics.
      hi = { ft: gRange[1] + 700, ref: "UNLTD" };
    } else if (kind === "E700") {
      hi = { ft: lo.ft, ref: "AGL", agl: 700 };
    } else if (kind === "EFLOOR") {
      hi = { ft: TOP, ref: "MSL" };
    } else {
      const c = classifyVertical(upperVal, p.UPPER_UOM as string, upperCode, gRange, 1, surface);
      hi = { ...c, ft: c.ref === "UNLTD" ? TOP : applyTni(c.ft, isTni) };
    }
    areas.push({
      kind,
      name: String(p.NAME),
      floor: lo.ft,
      ceiling: hi.ft,
      floorRef: lo.ref,
      ceilRef: hi.ref,
      ...(lo.agl !== undefined && { floorAgl: lo.agl }),
      ...(hi.agl !== undefined && { ceilAgl: hi.agl }),
      ...own(surface),
      ...(lo.ref === "SFC" || lo.ref === "AGL" || hi.ref === "AGL" ? { groundRange: gRange } : {}),
      ...shape,
    });
  }
  const special = async (layer: string, where: string, kindOf: (p: Feature["properties"]) => Kind | null, named: (p: Feature["properties"]) => string) => {
    for (const f of await query(layer, undefined, where)) {
      const p = f.properties;
      const kind = kindOf(p);
      if (!kind) continue;
      const shape = shapes(f.geometry);
      if (!shape.rings.length) continue;
      const gRange = groundRange(ground, shape);
      const lo = classifyVertical(Number(p.LOWER_VAL), p.LOWER_UOM as string, p.LOWER_CODE as string, gRange, 0, base(shape));
      const isTni = p.UPPER_DESC === "TNI";
      const hiRaw = classifyVertical(Number(p.UPPER_VAL), p.UPPER_UOM as string, p.UPPER_CODE as string, gRange, 1, base(shape));
      const hi = kind === "E700"
        ? { ft: lo.ft, ref: lo.ref, ...(lo.agl !== undefined ? { agl: lo.agl } : {}) }
        : { ...hiRaw, ft: hiRaw.ref === "UNLTD" ? TOP : applyTni(Math.min(TOP, hiRaw.ft), isTni) };
      // Some records carry a placeholder SFC-to-SFC shape; nothing to draw (except E700 sheets where ceiling === floor).
      if (kind !== "E700" && hi.ft <= lo.ft) continue;
      areas.push({
        kind,
        name: named(p),
        floor: lo.ft,
        ceiling: hi.ft,
        floorRef: lo.ref,
        ceilRef: hi.ref,
        ...(lo.agl !== undefined && { floorAgl: lo.agl }),
        ...(hi.agl !== undefined && { ceilAgl: hi.agl }),
        ...own(base(shape)),
        ...(lo.ref === "SFC" || lo.ref === "AGL" || hi.ref === "AGL" ? { groundRange: gRange } : {}),
        ...shape,
      });
    }
  };
  await special("Special_Use_Airspace", "COUNTRY = 'UNITED STATES'", (p) => suaKind(p.TYPE_CODE as string), (p) => String(p.NAME));
  // TRSAs, SFRAs (DC's, with its flight restricted zone) and special air traffic rule areas (Luke's sectors, DCA's).
  // Offshore Class E, permanent national defense TFRs, national security areas are there too (the ADIZ as well, which is not drawn).
  await special("Boundary_Airspace", "COUNTRY IS NULL OR COUNTRY IN ('', 'United States')", (p) => boundaryKind(p.TYPE_CODE as string, p.LOCAL_TYPE as string, Number(p.LOWER_VAL), p.LOWER_CODE as string), (p) => (p.TYPE_CODE === "SATA" && p.SECTOR ? `${p.NAME} (${p.SECTOR})` : String(p.NAME)));
  // VFR pilots within 60 NM of the DCA VOR/DME need the FAA's special awareness training (14 CFR 91.161). The sectional
  // prints the ring; it is in no airspace layer, so it comes from the VOR's position in the CIFP.
  const dca = cifpPositions((await cifp()).split("\n")).get("D |DCA|K6");
  if (dca) {
    const shape = clipSingleRing(circle(dca[0], dca[1], 60));
    if (shape.rings.length) areas.push({ kind: "DC60", name: "DCA VOR/DME 60 NM", floor: base(shape), ceiling: base(shape), ...own(base(shape)), floorRef: "SFC", ceilRef: "SFC", ...shape });
  }
  // Disneyland's permanent TFR (14 CFR 99.7) is a NOTAM, not in any airspace layer: FDC 6/6925 (tfr.faa.gov, November 2026),
  // 3 NM around 33°48'05"N 117°55'17"W, the surface to 3,000 ft AGL. The FAA reissues it now and then under a new number.
  const disney = clipSingleRing(circle(33 + 48 / 60 + 5 / 3600, -(117 + 55 / 60 + 17 / 3600), 3));
  if (disney.rings.length) {
    const dRange = groundRange(ground, disney);
    areas.push({ kind: "TFR", name: "DISNEYLAND THEME PARK TFR", floor: base(disney), ...own(base(disney)), ceiling: dRange[1] + 3000, floorRef: "SFC", ceilRef: "AGL", ceilAgl: 3000, groundRange: dRange, ...disney });
  }
  // A shelf two airports share can come twice, once under each name (Tucson International and Davis-Monthan's
  // Class C); the first one is kept.
  const seen = new Set<string>();
  const kept = areas.filter((a) => {
    const key = `${a.kind}|${a.floor}|${a.ceiling}|${a.floorRef ?? ""}|${JSON.stringify(a.rings)}|${JSON.stringify(a.holes ?? [])}`;
    if (a.rings.length === 0 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const ids = areaIds(kept, GROUND);
  return kept.map((a, i) => ({ id: ids[i], ...a }));
}

// ---- Optional FAA Digital Obstacle File (DAILY_DOF_CSV.ZIP, public domain, >= 500 ft AGL for visualization only).
// Parsed once per build run and filtered into each region's and map's compact binary obstacles.bin (12 bytes/record).
let dofMemo: Promise<{ date: string; items: Obstacle[] }> | null = null;
function loadDof(): Promise<{ date: string; items: Obstacle[] }> {
  if (dofMemo) return dofMemo;
  dofMemo = (async () => {
    const dir = join(ROOT, ".cache", "dof");
    const zipPath = join(dir, "DAILY_DOF_CSV.ZIP");
    if (!existsSync(zipPath)) {
      console.log("downloading DAILY_DOF_CSV.ZIP");
      const res = await fetch("https://aeronav.faa.gov/Obst_Data/DAILY_DOF_CSV.ZIP");
      if (!res.ok) throw new Error(`${res.status} for DAILY_DOF_CSV.ZIP`);
      await mkdir(dir, { recursive: true });
      await writeFile(zipPath, new Uint8Array(await res.arrayBuffer()));
    }
    const files = unzipSync(new Uint8Array(await readFile(zipPath)));
    const csvKey = Object.keys(files).find((k) => k.toLowerCase().endsWith(".csv"));
    if (!csvKey) throw new Error("DAILY_DOF_CSV.ZIP: no CSV entry found");
    const text = new TextDecoder().decode(files[csvKey]);
    const lines = text.split(/\r?\n/);
    const items: Obstacle[] = [];
    let maxJdate = 0;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const cols = line.split(",");
      if (cols.length < 19) continue;
      if (cols[2].trim() !== "US") continue;
      if (cols[17].trim() === "D") continue; // dismantled
      const agl = Number(cols[11]);
      if (!Number.isFinite(agl) || agl < 500) continue;
      const amsl = Number(cols[12]);
      const lat = Number(cols[5]), rawLon = Number(cols[6]);
      if (!Number.isFinite(lat) || !Number.isFinite(rawLon) || !Number.isFinite(amsl)) continue;
      const lon = rawLon > 0 ? rawLon - 360 : rawLon;
      items.push({ lat, lon, agl: Math.round(agl), amsl: Math.round(amsl) });
      const jd = Number(cols[18].trim());
      if (Number.isFinite(jd) && jd > maxJdate) maxJdate = jd;
    }
    // Convert YYYYDDD Julian date to ISO YYYY-MM-DD
    let date = new Date().toISOString().slice(0, 10);
    if (maxJdate > 2000000) {
      const yr = Math.floor(maxJdate / 1000);
      const doy = maxJdate % 1000;
      date = new Date(Date.UTC(yr, 0, doy)).toISOString().slice(0, 10);
    }
    return { date, items };
  })();
  return dofMemo;
}

async function obstacles(): Promise<Obstacles | undefined> {
  const dof = await loadDof();
  const inside = dof.items.filter((o) => o.lat >= BOUNDS.s && o.lat <= BOUNDS.n && o.lon >= BOUNDS.w && o.lon <= BOUNDS.e);
  if (!inside.length) return undefined;
  const bin = encodeObstacles(inside, 500);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "obstacles.bin"), bin);
  return { url: "obstacles.bin", count: inside.length, minAgl: 500, date: dof.date };
}

// ---- Terrain: USGS 3DEP 1 arc-second tiles (public domain) sampled into two strictly separated lossless SCD1 products:
//   1. dem.bin: representative point-bilinear elevation (feet NAVD88) for visual terrain & groundFt().
//   2. max.bin: conservative cell-maximum elevation (feet NAVD88) across each ~0.25 NM grid cell, kept separate from
//      representative terrain (used for AGL sheet anti-poke-through and conservative clearance checks; not for operational obstacle clearance).
async function terrain(): Promise<{ ground: Int16Array; maxGround: Int16Array }> {
  type Tile = { data: Float32Array; w: number; h: number; ox: number; oy: number; rx: number; ry: number };
  const tiles: Tile[] = [];
  // A tile n34w113 covers 33 to 34 N, 113 to 112 W. Its first overview level under 4 arc-seconds (~120 m) gives ~16
  // samples per 0.25 NM cell, capturing both representative point elevation and cell maximum cleanly.
  for (let n = Math.floor(BOUNDS.s) + 1; n <= Math.ceil(BOUNDS.n); n++) {
    for (let w = Math.ceil(-BOUNDS.e); w <= Math.ceil(-BOUNDS.w); w++) {
      const name = `n${n}w${String(w).padStart(3, "0")}`;
      const url = `https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1/TIFF/current/${name}/USGS_1_${name}.tif`;
      // 3DEP has no tile for open sea.
      if (SEA && (await fetch(url, { method: "HEAD" })).status === 404) continue;
      const tif = await fromUrl(url);
      const full = await tif.getImage(0);
      const [ox, oy] = full.getOrigin(), [rx, ry] = full.getResolution();
      let img = full;
      for (let i = 1; i < (await tif.getImageCount()); i++) {
        const o = await tif.getImage(i);
        if ((full.getWidth() / o.getWidth()) * rx > 4 / 3600) break;
        img = o;
      }
      const f = full.getWidth() / img.getWidth();
      const [data] = (await img.readRasters()) as unknown as [Float32Array];
      tiles.push({ data, w: img.getWidth(), h: img.getHeight(), ox, oy, rx: rx * f, ry: ry * f });
    }
  }
  const cleanVal = (v: number) => (SEA ? Math.max(0, v) : v < -1000 ? 0 : v);
  // Bilinear, between pixel centers (representative point elevation).
  const meters = (lat: number, lon: number) => {
    for (const t of tiles) {
      const c = (lon - t.ox) / t.rx - 0.5, r = (lat - t.oy) / t.ry - 0.5;
      if (c < 0 || r < 0 || c > t.w - 1 || r > t.h - 1) continue;
      const [c0, r0] = [Math.min(Math.floor(c), t.w - 2), Math.min(Math.floor(r), t.h - 2)];
      const [fc, fr] = [c - c0, r - r0];
      const p = (dc: number, dr: number) => cleanVal(t.data[(r0 + dr) * t.w + c0 + dc]);
      return (p(0, 0) * (1 - fc) + p(1, 0) * fc) * (1 - fr) + (p(0, 1) * (1 - fc) + p(1, 1) * fc) * fr;
    }
    if (SEA) return 0;
    throw new Error(`no 3DEP tile covers ${lat}, ${lon}`);
  };
  // Conservative cell maximum over the half-cell window centered at (lat, lon).
  const halfLon = 0.5 * (BOUNDS.e - BOUNDS.w) / (DEM.nx - 1);
  const halfLat = 0.5 * (BOUNDS.n - BOUNDS.s) / (DEM.ny - 1);
  const maxMeters = (lat: number, lon: number, repM: number) => {
    let best = repM;
    const s = lat - halfLat, n = lat + halfLat, w = lon - halfLon, e = lon + halfLon;
    for (const t of tiles) {
      const tW = t.ox, tE = t.ox + t.w * t.rx;
      const tN = t.oy, tS = t.oy + t.h * t.ry;
      if (e < tW || w > tE || n < tS || s > tN) continue;
      const c0 = Math.max(0, Math.floor((w - t.ox) / t.rx));
      const c1 = Math.min(t.w - 1, Math.ceil((e - t.ox) / t.rx));
      const r0 = Math.max(0, Math.floor((n - t.oy) / t.ry));
      const r1 = Math.min(t.h - 1, Math.ceil((s - t.oy) / t.ry));
      for (let r = r0; r <= r1; r++) {
        const row = r * t.w;
        for (let c = c0; c <= c1; c++) {
          const v = cleanVal(t.data[row + c]);
          if (v > best) best = v;
        }
      }
    }
    return best;
  };
  const ft = new Int16Array(DEM.nx * DEM.ny);
  const maxFt = new Int16Array(DEM.nx * DEM.ny);
  for (let j = 0; j < DEM.ny; j++) {
    const lat = BOUNDS.n - (j / (DEM.ny - 1)) * (BOUNDS.n - BOUNDS.s);
    for (let i = 0; i < DEM.nx; i++) {
      const lon = BOUNDS.w + (i / (DEM.nx - 1)) * (BOUNDS.e - BOUNDS.w);
      const repM = meters(lat, lon);
      const repFt = Math.round(Math.max(LAKE, repM * 3.28084));
      const hiFt = Math.round(Math.max(repFt, LAKE, maxMeters(lat, lon, repM) * 3.28084));
      ft[j * DEM.nx + i] = repFt;
      maxFt[j * DEM.nx + i] = hiFt;
    }
  }
  await mkdir(OUT, { recursive: true });
  const [demEnc, maxEnc] = await Promise.all([encodeDem(ft, DEM.nx, DEM.ny), encodeDem(maxFt, DEM.nx, DEM.ny)]);
  await writeFile(join(OUT, "dem.bin"), demEnc);
  await writeFile(join(OUT, "max.bin"), maxEnc);
  console.log(`terrain ${DEM.nx}x${DEM.ny}, rep ${ft.reduce((a, b) => Math.min(a, b))}..${ft.reduce((a, b) => Math.max(a, b))} ft (${(demEnc.byteLength / 1024).toFixed(1)} KB SCD1), max peak ${maxFt.reduce((a, b) => Math.max(a, b))} ft (${(maxEnc.byteLength / 1024).toFixed(1)} KB SCD1)`);
  return { ground: ft, maxGround: maxFt };
}

// ---- Procedures from the current CIFP cycle (every 28 days, on the same dates as the charts): approaches, departures
// and arrivals for every airport on the chart, one file per airport so the page loads only the one picked.
const cycleDate = new Date(KNOWN_EDITION + Math.floor((now - KNOWN_EDITION) / (28 * DAY)) * 28 * DAY);
// --cycle: print the cycle in effect and stop. The data workflow uses it to see whether a rebuild is due.
if (process.argv.includes("--cycle")) {
  console.log(cycleDate.toISOString().slice(0, 10));
  process.exit(0);
}
async function cifp(): Promise<string> {
  const c = cycleDate.toISOString().slice(0, 10).split("-");
  const zip = unzipSync(await download(`https://aeronav.faa.gov/Upload_313-d/cifp/CIFP_${c[0].slice(2)}${c[1]}${c[2]}.zip`), { filter: (f) => f.name === "FAACIFP18" });
  return Buffer.from(zip.FAACIFP18).toString("latin1");
}
let nasrMemo: Promise<Airport[]> | null = null;
/**
 * Load all FAA NASR 28-day landing facilities (airports, heliports, seaplane bases, gliderports,
 * ultralight parks, balloonports; public, private, military) from cached or downloaded NASR
 * APT_BASE.csv (preferred) or legacy APT.txt. Default facility="airport" and use="public" are
 * omitted on disk to keep area.json compact and 100% backward-compatible.
 */
function loadNasrFacilities(): Promise<Airport[]> {
  if (nasrMemo) return nasrMemo;
  nasrMemo = (async () => {
    const cycleIso = cycleDate.toISOString().slice(0, 10);
    const dir = join(ROOT, ".cache", "nasr", cycleIso);
    const csvFile = join(dir, "APT_BASE.csv");
    if (existsSync(csvFile)) {
      return parseNasrAptBaseCsv(await readFile(csvFile, "utf8"));
    }
    const txtFile = join(dir, "APT.txt");
    if (existsSync(txtFile)) {
      return parseNasrAptTxt(await readFile(txtFile, "utf8"));
    }
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const ddMonYyyy = `${String(cycleDate.getUTCDate()).padStart(2, "0")}_${MONTHS[cycleDate.getUTCMonth()]}_${cycleDate.getUTCFullYear()}`;
    const csvZipUrl = `https://nfdc.faa.gov/webContent/28DaySub/extra/${ddMonYyyy}_APT_CSV.zip`;
    try {
      const zip = unzipSync(await download(csvZipUrl, dir), {
        filter: (f) => /(?:^|\/)APT_BASE\.csv$/i.test(f.name),
      });
      const entry = Object.values(zip)[0];
      if (entry) return parseNasrAptBaseCsv(Buffer.from(entry).toString("utf8"));
    } catch (err) {
      console.warn(`skycake: NASR APT_BASE.csv unavailable (${String(err)}), trying legacy APT.txt`);
    }
    const txtZipUrl = `https://nfdc.faa.gov/webContent/28DaySub/28DaySubscription_Effective_${cycleIso}.zip`;
    try {
      const zip = unzipSync(await download(txtZipUrl, dir), {
        filter: (f) => /(?:^|\/)APT\.txt$/i.test(f.name),
      });
      const entry = Object.values(zip)[0];
      if (entry) return parseNasrAptTxt(Buffer.from(entry).toString("latin1"));
    } catch (err) {
      console.warn(`skycake: NASR APT.txt unavailable (${String(err)}), using CIFP procedure airports only`);
    }
    return [];
  })();
  return nasrMemo;
}

async function procedures() {
  const text = await cifp();
  const off = airportsOffMap(text, BOUNDS);
  if (off.size) console.log(`left out, an approach runs off the map: ${[...off].join(" ")}`);
  const { airports, procedures } = parseProcedures(text, BOUNDS);
  const kept = airports.filter((a) => !off.has(a.id));
  // Ids become file names (procedures/<id>.json, charts/<id>.json); validate and enforce containment BEFORE writing.
  const { valid, rejected: odd } = await writeAirportProcedures(join(OUT, "procedures"), kept, procedures);
  if (odd.length) console.log(`left out, an id that cannot be a file name: ${odd.map((a) => JSON.stringify(a.id)).join(" ")}`);
  const nasrAll = await loadNasrFacilities();
  const nasrInBounds = filterNasrFacilitiesInBounds(nasrAll, BOUNDS);
  const mergedAirports = nasrInBounds.length ? mergeNasrFacilities(valid, nasrInBounds) : valid;
  return { airports: mergedAirports, ...parseAirways(text, BOUNDS) };
}

type Dtpp = { base: string; dir: string; meta: string };
// The d-TPP of the same cycle: where its PDFs are, the folder they are cached in, and its metafile.
async function dtpp(): Promise<Dtpp> {
  // The d-TPP numbers its cycles YYNN, NN counting from the year's first cycle.
  let first = cycleDate.getTime();
  while (new Date(first - 28 * DAY).getUTCFullYear() === cycleDate.getUTCFullYear()) first -= 28 * DAY;
  const code = `${String(cycleDate.getUTCFullYear()).slice(2)}${String((cycleDate.getTime() - first) / (28 * DAY) + 1).padStart(2, "0")}`;
  const base = `https://aeronav.faa.gov/d-tpp/${code}`;
  const dir = join(ROOT, ".cache", "dtpp", code);
  return { base, dir, meta: Buffer.from(await download(`${base}/xml_data/d-tpp_Metafile.xml`, dir)).toString("utf8") };
}

// ---- Airport diagrams from the d-TPP of the same cycle, placed by their own latitude and longitude ticks, turned
// north up, white made clear. A diagram whose ticks don't fit (src/diagram.ts) is left out and named in the log.
async function diagrams(airports: Airport[], { base, dir, meta }: Dtpp) {
  const out = join(OUT, "diagrams");
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  for (const a of airports) {
    const block = airportBlock(meta, a.id);
    const pdf = block && chartRecords(block).find((r) => r.code === "APD")?.pdf;
    if (!pdf) continue;
    const doc = await getDocument({ data: await download(`${base}/${pdf}`, dir), standardFontDataUrl: join(ROOT, "node_modules", "pdfjs-dist", "standard_fonts") + "/", verbosity: 0 }).promise;
    const page = await doc.getPage(1);
    const one = page.getViewport({ scale: 1 });
    // Label centers on the page: half the run along the text, a third of the size up from the baseline.
    const labels = ((await page.getTextContent()).items as { str: string; transform: number[]; width: number; height: number }[]).flatMap((it) => {
      if (!labelValue(it.str)) return [];
      const [ta, tb, tc, td, te, tf] = it.transform;
      const run = Math.hypot(ta, tb), up = Math.hypot(tc, td);
      const [x, y] = one.convertToViewportPoint(te + (ta / run) * (it.width / 2) + (tc / up) * it.height * 0.36, tf + (tb / run) * (it.width / 2) + (td / up) * it.height * 0.36);
      return [{ x, y, text: it.str }];
    });
    const ops = await page.getOperatorList();
    // The page as drawn, or turned clockwise by tilt degrees.
    const trace = (tilt: number) => {
      const at = (x: number, y: number) => turn(...(one.convertToViewportPoint(x, y) as [number, number]), tilt);
      // Filled paths in drawing order, in page points, for labels drawn as outlines instead of text; and straight strokes, for the ticks.
      const glyphs: Glyph[] = [], strokes: Stroke[] = [];
      let m = [1, 0, 0, 1, 0, 0];
      const saved: number[][] = [];
      const concat = (t: number[]) => { m = [m[0] * t[0] + m[2] * t[1], m[1] * t[0] + m[3] * t[1], m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3], m[0] * t[4] + m[2] * t[5] + m[4], m[1] * t[4] + m[3] * t[5] + m[5]]; };
      ops.fnArray.forEach((fn, i) => {
        const args = ops.argsArray[i];
        if (fn === OPS.save) saved.push(m);
        else if (fn === OPS.restore) m = saved.pop() ?? m;
        else if (fn === OPS.transform) concat(args);
        else if (fn === OPS.constructPath && (args[0] === OPS.fill || args[0] === OPS.eoFill || args[0] === OPS.stroke) && args[1][0]) {
          // pdf.js path: 0 move, 1 line, 2 curve, 3 quadratic, 4 close, each followed by its numbers. End points only.
          const d: ArrayLike<number> = args[1][0], contours: number[][][] = [];
          let segs = 0;
          for (let k = 0; k < d.length; ) {
            const c = d[k++], n = [2, 2, 6, 4, 0][c];
            if (c === 0) contours.push([]); else if (c !== 4) segs++;
            if (n) contours[contours.length - 1].push(at(m[0] * d[k + n - 2] + m[2] * d[k + n - 1] + m[4], m[1] * d[k + n - 2] + m[3] * d[k + n - 1] + m[5]));
            if (c === 1 && args[0] === OPS.stroke) {
              const [[x0, y0], [x1, y1]] = contours[contours.length - 1].slice(-2);
              strokes.push({ x0, y0, x1, y1 });
            }
            k += n;
          }
          if (!contours.length || args[0] === OPS.stroke) return;
          const box = (pts: number[][]) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }; };
          const area = (b: ReturnType<typeof box>) => (b.x1 - b.x0) * (b.y1 - b.y0);
          const inner = contours.map(box).sort((p, q) => area(p) - area(q))[0];
          glyphs.push({ segs, subs: contours.length, ...box(contours.flat()), hole: [(inner.x0 + inner.x1) / 2, (inner.y0 + inner.y1) / 2] });
        }
      });
      return { glyphs, strokes };
    };
    let { glyphs, strokes } = trace(0), outlined = readOutlines(glyphs), tilt = 0;
    const ticked = (l: Label[]) => fitLabels(snapLabels(l, strokes, one.width, one.height));
    let fit = ticked(labels) ?? ticked(outlined);
    if (!fit && !labels.length && (tilt = squareUp(strokes))) {
      // Printed at an angle (KLUF, KNFG): read again with the page turned square.
      ({ glyphs, strokes } = trace(tilt));
      outlined = readOutlines(glyphs);
      fit = ticked(outlined);
    }
    if (!fit) {
      console.log(`diagram ${a.id}: its ticks don't fit (${[...labels, ...outlined].map((l) => l.text).join(" ") || "no labels read"}), left out`);
      continue;
    }
    const scale = 3.4;
    const vp = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = canvas.getContext("2d");
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
    const w = canvas.width, h = canvas.height;
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const [x0, y0, x1, y1] = frame(rgba, w, h);
    // Ink stays and the paper turns to a 60% white veil, so the diagram reads over the busy chart.
    const cw = x1 - x0, ch = y1 - y0;
    const px = new Uint8Array(cw * ch * 4);
    for (let yy = 0; yy < ch; yy++) {
      for (let xx = 0; xx < cw; xx++) {
        const i = ((y0 + yy) * w + x0 + xx) * 4, o = (yy * cw + xx) * 4;
        const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
        // Paper over the chart, in straight alpha: white at 60%, ink at full.
        const ink = 1 - Math.min(r, g, b) / 255, a = 0.6 + 0.4 * ink;
        const k = (v: number) => Math.round(255 - (255 - v) / a);
        px.set([k(r), k(g), k(b), Math.round(a * 255)], o);
      }
    }
    const file = `${a.id}.webp`;
    await sharp(px, { raw: { width: cw, height: ch, channels: 4 } }).rotate(tilt + northUp(fit), { background: { r: 255, g: 255, b: 255, alpha: 0 } }).webp({ quality: 80, alphaQuality: 80 }).toFile(join(out, file));
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => turn(x / scale, y / scale, tilt)), cx = corners.map((p) => p[0]), cy = corners.map((p) => p[1]);
    a.diagram = { url: `diagrams/${file}`, bounds: boundsOf(fit, Math.min(...cx), Math.min(...cy), Math.max(...cx), Math.max(...cy)) };
    console.log(`diagram ${a.id}: ticks fit within ${fit.error} ft`);
  }
}

// ---- Approach, departure and arrival charts from the same d-TPP, each page rendered once (an arrival several airports
// share is one file) at 200 dpi in 8 shades of grey, turned to read left to right, and matched to the airport's procedures (src/tpp.ts). Returns whether
// any chart was written.
async function plates(airports: Airport[], { base, dir, meta }: Dtpp): Promise<boolean> {
  const out = join(OUT, "charts");
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Each PDF written so far, with its page's text.
  const texts = new Map<string, string>();
  let bytes = 0;
  const page = async (pdf: string) => {
    if (texts.has(pdf)) return texts.get(pdf)!;
    const task = getDocument({ data: await download(`${base}/${pdf}`, dir), standardFontDataUrl: join(ROOT, "node_modules", "pdfjs-dist", "standard_fonts") + "/", verbosity: 0 });
    const p = await (await task.promise).getPage(1);
    const items = ((await p.getTextContent()).items as { str?: string; transform?: number[] }[]).flatMap((it) => (it.transform ? [{ str: it.str ?? "", transform: it.transform }] : []));
    const text = items.map((it) => it.str).join(" ");
    const vp = p.getViewport({ scale: 200 / 72 });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = canvas.getContext("2d");
    await p.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const info = await sharp(rgba, { raw: { width: canvas.width, height: canvas.height, channels: 4 } }).removeAlpha().rotate(pageTurn(items)).greyscale().png({ palette: true, colours: 8, effort: 10 }).toFile(join(out, pageFile(pdf)));
    await task.destroy();
    bytes += info.size;
    texts.set(pdf, text);
    return text;
  };
  for (const a of airports) {
    const block = airportBlock(meta, a.id);
    const entries: ChartEntry[] = [];
    for (const g of block ? chartGroups(chartRecords(block)) : []) {
      const text = await page(g.pdfs[0]);
      for (const pdf of g.pdfs.slice(1)) await page(pdf);
      entries.push({ name: g.name, kind: g.kind, pages: g.pdfs.map(pageFile), procedures: proceduresOn(g.kind, g.name, text, a.procedures) });
    }
    if (entries.length) await writeFile(safeAirportJsonPath(out, a.id), JSON.stringify(entries));
    const none = entries.filter((e) => !e.procedures.length).map((e) => e.name), missing = noChart(entries, a.procedures);
    if (none.length) console.log(`charts with no procedure: ${a.id} ${none.join(", ")}`);
    if (missing.length) console.log(`procedures with no chart: ${a.id} ${missing.join(", ")}`);
  }
  console.log(`charts: ${texts.size} pages, ${(bytes / 1e6).toFixed(1)} MB`);
  return texts.size > 0;
}

const PLATES_SITE = "https://skycake-plates.pages.dev";

/** A map's charts and diagrams: a region's own pictures where one holds the airport, else hosted PNGs on skycake-plates.pages.dev. */
async function mapPlates(airports: Airport[], { base, meta }: Dtpp) {
  const out = join(OUT, "charts"), cycle = cycleDate.toISOString().slice(0, 10), region = new Map<string, { name: string; airport: Airport }>();
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const name of Object.keys(AREAS)) {
    const f = join(ROOT, "data", name, "area.json"), of: AirspaceFile | null = existsSync(f) ? JSON.parse(await readFile(f, "utf8")) : null;
    if (of?.cycle === cycle) for (const airport of of.airports) if (!region.has(airport.id)) region.set(airport.id, { name, airport });
  }
  const blocks = new Map<string, string>();
  for (const b of meta.split("<airport_name").slice(1)) for (const [, id] of b.slice(0, b.indexOf(">")).matchAll(/(?:icao_ident|apt_ident)="([^"]+)"/g)) if (!blocks.has(id)) blocks.set(id, b);
  let own = 0, hosted = 0, pdfs = 0;
  const lost: string[] = [];
  for (const a of airports) {
    const r = region.get(a.id), block = blocks.get(a.id), from = r && join(ROOT, "data", r.name, "charts", `${a.id}.json`);
    let entries: ChartEntry[] = [];
    if (r && existsSync(from!)) {
      entries = (JSON.parse(await readFile(from!, "utf8")) as ChartEntry[]).map((e) => ({ ...e, pages: e.pages.map((p) => `../../../data/${r.name}/charts/${p}`) }));
      own++;
    } else if (block) {
      entries = chartPages(block, `${PLATES_SITE}/${cycle}`, a.procedures);
      hosted++;
    }
    if (entries.length) await writeFile(safeAirportJsonPath(out, a.id), JSON.stringify(entries));
    lost.push(...noChart(entries, a.procedures).map((p) => `${a.id} ${p}`));
    const pdf = block && diagramLink(block, base);
    if (r?.airport.diagram) a.diagram = { ...r.airport.diagram, url: `../../data/${r.name}/${r.airport.diagram.url}` };
    else if (pdf) a.diagramPdf = pdf, pdfs++;
  }
  console.log(`charts: ${own} airports from the regions, ${hosted} hosted on skycake-plates; diagrams: ${airports.filter((a) => a.diagram).length} from the regions, ${pdfs} linked; procedures with no chart: ${lost.length}${lost.length ? ` (${lost.slice(0, 40).join(", ")})` : ""}`);
}

/** A map's ground as one grid, for the heights under its airspace: every 30 seconds, as its blocks have it. */
async function mapGround(map: Streamed): Promise<Int16Array> {
  const { cols, rows } = blockShape(map), dir = join(OUT, "terrain"), nx = ((BOUNDS.e - BOUNDS.w) / BLOCK) * (cols - 1) + 1, ny = ((BOUNDS.n - BOUNDS.s) / BLOCK) * (rows - 1) + 1;
  DEM = { nx, ny };
  const all = new Int16Array(nx * ny);
  for (const f of await readdir(dir)) {
    const [s, w] = f.replace(".bin", "").split("_").map(Number), g = await decodeDem(await readFile(join(dir, f)));
    const x = ((w - BOUNDS.w) / BLOCK) * (cols - 1), y = ((BOUNDS.n - s - BLOCK) / BLOCK) * (rows - 1);
    for (let j = 0; j < rows; j++) all.set(g.subarray(j * cols, (j + 1) * cols), (y + j) * nx + x);
  }
  return all;
}
async function buildMap(map: Streamed) {
  console.log(map);
  [BOUNDS, GROUND, SEA, LAKE, OUT, MAP] = [FAR[map], 0, true, -Infinity, join(ROOT, "maps", map), true];
  const areas = await airspace(await mapGround(map)), { airports, airways, waypoints } = await procedures();
  await mapPlates(airports, await dtpp());
  MAP = false;
  const obsMeta = await obstacles();
  const dem = { url: "far.bin", nx: (BOUNDS.e - BOUNDS.w) * FAR_PER_DEGREE + 1, ny: (BOUNDS.n - BOUNDS.s) * FAR_PER_DEGREE + 1 };
  const maxDem = existsSync(join(OUT, "max-far.bin")) ? { url: "max-far.bin", nx: dem.nx, ny: dem.ny } : undefined;
  const file: AirspaceFile = { edition: `${y}-${m}-${d}`, cycle: cycleDate.toISOString().slice(0, 10), bounds: BOUNDS, projection: map, ground: 0, charts: { sectional: `https://skycake-${map === "alaska" ? "alaska" : "charts"}.pages.dev/${map}/`, tac: { url: `https://skycake-tac.pages.dev/${map}/`, bounds: BOUNDS }, low: `https://skycake-ifr.pages.dev/${map}/` }, dem, ...(maxDem ? { maxDem } : {}), areas, airports, airways, waypoints, ...(obsMeta ? { obstacles: obsMeta } : {}), plates: true };
  await writeFile(join(OUT, "area.json"), JSON.stringify(file));
  console.log([...new Set(areas.map((a) => a.kind))].map((k) => `${k} ${areas.filter((a) => a.kind === k).length}`).join(", "));
  console.log(`${airports.length} airports, ${airports.reduce((n, a) => n + a.procedures.length, 0)} procedures, ${airways.length} airways, ${waypoints.length} waypoints, ${obsMeta?.count ?? 0} obstacles`);
}

const named = args.filter((a) => a in AREAS), maps = MAPS.filter((a) => args.includes(a));
for (const name of named.length || maps.length ? named : Object.keys(AREAS)) {
  const area = AREAS[name];
  console.log(name);
  [BOUNDS, GROUND, DEM, SEA, LAKE, OUT] = [area.bounds, area.ground, area.dem, !!area.sea, area.lake ?? -Infinity, join(ROOT, "data", name)];
  const cut = (b: Bounds): Bounds => ({ s: Math.max(b.s, BOUNDS.s), w: Math.max(b.w, BOUNDS.w), n: Math.min(b.n, BOUNDS.n), e: Math.min(b.e, BOUNDS.e) });
  const tac = area.tac && { bounds: cut(area.tac[1]), ...(area.tac[2] ?? { zip: `tac-files/${area.tac[0]}_TAC`, tif: "TAC.tif" }) };
  const ifrArea = area.ifrArea && { ...area.ifrArea, bounds: cut(area.ifrArea.bounds) };
  const airspaceOnly = process.argv.includes("--airspace-only");
  const skipTerrain = process.argv.includes("--no-terrain");
  if (!process.argv.includes("--no-chart") && !process.argv.includes("--terrain-only") && !airspaceOnly) {
    const VFR = `https://aeronav.faa.gov/visual/${m}-${d}-${y}`, ENR = `https://aeronav.faa.gov/enroute/${m}-${d}-${y}`;
    await chart(area.sectional.map(([n, box, frame]) => ({ url: `${VFR}/sectional-files/${n}.zip`, tif: "SEC.tif", box, frame })), BOUNDS, "sectional.webp", area.sectionalBlank);
    if (tac) await chart([{ url: `${VFR}/${tac.zip}.zip`, tif: tac.tif }], tac.bounds, "tac.webp");
    await chart(area.low.map(([n, ...panels]) => ({ url: `${ENR}/enr_${n.toLowerCase()}.zip`, tif: `ENR_${n}.tif`, panels })), BOUNDS, "low.webp");
    if (ifrArea) await chart([{ url: `${ENR}/${ifrArea.zip}.zip`, tif: ifrArea.tif }], ifrArea.bounds, "area.webp");
  }
  const { ground } = skipTerrain
    ? { ground: await decodeDem(await readFile(join(OUT, "dem.bin"))) }
    : await terrain();
  if (process.argv.includes("--terrain-only")) continue;
  const hasMaxDem = existsSync(join(OUT, "max.bin"));
  const areas = await airspace(ground);
  const obsMeta = await obstacles();
  if (airspaceOnly) {
    const prev = JSON.parse(await readFile(join(OUT, "area.json"), "utf8")) as AirspaceFile;
    const { maxDem: _oldMax, obstacles: _oldObs, ...rest } = prev;
    const updated: AirspaceFile = {
      ...rest,
      dem: { url: "dem.bin", ...DEM },
      ...(hasMaxDem ? { maxDem: { url: "max.bin", ...DEM } } : {}),
      areas,
      ...(obsMeta ? { obstacles: obsMeta } : {}),
    };
    await writeFile(join(OUT, "area.json"), JSON.stringify(updated));
    console.log(`${name}: updated ${areas.length} areas (${areas.filter((a) => a.holes?.length).length} with holes), ${obsMeta?.count ?? 0} obstacles (>=500 ft AGL)`);
    continue;
  }
  const { airports, airways, waypoints } = await procedures();
  const t = await dtpp();
  await diagrams(airports, t);
  const hasPlates = await plates(airports, t);
  const charts = { sectional: "sectional.webp", ...(tac && { tac: { url: "tac.webp", bounds: tac.bounds } }), low: "low.webp", ...(ifrArea && { area: { url: "area.webp", bounds: ifrArea.bounds } }) };
  const file: AirspaceFile = {
    edition: `${y}-${m}-${d}`,
    cycle: cycleDate.toISOString().slice(0, 10),
    bounds: BOUNDS,
    ground: GROUND,
    charts,
    dem: { url: "dem.bin", ...DEM },
    ...(hasMaxDem ? { maxDem: { url: "max.bin", ...DEM } } : {}),
    areas,
    airports,
    airways,
    waypoints,
    ...(obsMeta ? { obstacles: obsMeta } : {}),
    ...(hasPlates && { plates: true as const }),
  };
  await writeFile(join(OUT, "area.json"), JSON.stringify(file));
  console.log([...new Set(areas.map((a) => a.kind))].map((k) => `${k} ${areas.filter((a) => a.kind === k).length}`).join(", "));
  console.log(`airways ${airways.length}, legs ${airways.reduce((n, a) => n + a.legs.length, 0)}, no MEA ${airways.flatMap((a) => a.legs).filter((l) => l.ft === null).length}, waypoints ${waypoints.length}`);
  for (const t of ["IAP", "SID", "STAR"]) console.log(`${t} ${airports.reduce((n, a) => n + a.procedures.filter((p) => p.type === t).length, 0)}`);
  console.log(`${airports.length} airports, ${airports.filter((a) => a.diagram).length} diagrams`);
}
// After the regions, whose charts they point at. A map's terrain has its own build (npm run terrain).
if (!process.argv.includes("--terrain-only")) for (const map of named.length || maps.length ? maps : MAPS) await buildMap(map);
