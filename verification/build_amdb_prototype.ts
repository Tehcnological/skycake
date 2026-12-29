// Isolated WP-6 Priority 3 Prototype Builder: FAA ADDS Airport Mapping Database (AMDB)
// Fetches public-domain FAA ADDS AM_Runway, AM_Taxiway, AM_Apron, AM_Hotspot, AM_Building for KPHX
// into demo/amdb-kphx.json, and audits exact AMDB hub coverage across all 17 SkyCake regions.
// Deferred from production app/ until airport-level UX is evaluated.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { AirspaceFile } from "../src/airspace.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ADDS = "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services";
const ICAO = process.argv[2] ?? "KPHX";

type GeoFeature = {
  properties: Record<string, string | number | null>;
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: number[][][] | number[][][][] } | null;
};

async function queryLayer(layer: string, where: string, outFields: string, precision = "6"): Promise<GeoFeature[]> {
  const all: GeoFeature[] = [];
  for (let offset = 0; ; ) {
    const q = new URLSearchParams({
      where,
      outSR: "4326",
      outFields,
      geometryPrecision: precision,
      resultOffset: String(offset),
      f: "geojson",
    });
    const res = await fetch(`${ADDS}/${layer}/FeatureServer/0/query?${q}`);
    const body = (await res.json()) as { features?: GeoFeature[]; exceededTransferLimit?: boolean };
    if (!body.features) throw new Error(`${layer}: unexpected response`);
    all.push(...body.features);
    if (!body.exceededTransferLimit || !body.features.length) return all;
    offset += body.features.length;
  }
}

function toRings(g: GeoFeature["geometry"]): number[][][] {
  if (!g) return [];
  const polys = g.type === "Polygon" ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]);
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  return polys.map((poly) => poly[0].map(([lon, lat]) => [r6(lat), r6(lon)]));
}

// 1. Build standalone KPHX prototype JSON
const [rwys, twys, aprons, hotspots, bldgs] = await Promise.all([
  queryLayer("AM_Runway", `ICAO_ID='${ICAO}'`, "RWY_ID,SURFACE"),
  queryLayer("AM_Taxiway", `ICAO_ID='${ICAO}'`, "DESIGNATOR,SURFACE"),
  queryLayer("AM_Apron", `ICAO_ID='${ICAO}'`, "DESIGNATOR,SURFACE"),
  queryLayer("AM_Hotspot", `ICAO_ID='${ICAO}'`, "HOT_ID,CS_TEXT"),
  queryLayer("AM_Building", `ICAO_ID='${ICAO}'`, "DESIGNATOR"),
]);

const proto = {
  airport: ICAO,
  source: "FAA ADDS Airport Mapping Database (public domain, 17 U.S.C. 105)",
  built: new Date().toISOString().slice(0, 10),
  note: "Isolated airport-surface prototype; deferred from production SkyCake UX. Not for navigation.",
  runways: rwys.flatMap((f) => toRings(f.geometry).map((ring) => ({ id: String(f.properties.RWY_ID ?? ""), ring }))),
  taxiways: twys.flatMap((f) => toRings(f.geometry).map((ring) => ({ id: String(f.properties.DESIGNATOR ?? ""), ring }))),
  aprons: aprons.flatMap((f) => toRings(f.geometry).map((ring) => ({ id: String(f.properties.DESIGNATOR ?? ""), ring }))),
  hotspots: hotspots.flatMap((f) => toRings(f.geometry).map((ring) => ({
    id: `HS ${f.properties.HOT_ID ?? ""}`,
    text: String(f.properties.CS_TEXT ?? ""),
    ring,
  }))),
  buildings: bldgs.flatMap((f) => toRings(f.geometry).map((ring) => ({ ring }))),
};

const outPath = join(ROOT, "demo", `amdb-${ICAO.toLowerCase()}.json`);
const jsonStr = JSON.stringify(proto);
writeFileSync(outPath, jsonStr);
const gzBytes = gzipSync(Buffer.from(jsonStr)).byteLength;

// 2. Audit exact AMDB coverage across all 17 SkyCake regions
const covRes = await fetch(`${ADDS}/AM_Runway/FeatureServer/0/query?where=1%3D1&outFields=ICAO_ID&returnDistinctValues=true&returnGeometry=false&f=json`);
const covJson = (await covRes.json()) as { features?: { attributes: { ICAO_ID: string | null } }[] };
const amdbIcaos = new Set((covJson.features ?? []).map((f) => (f.attributes.ICAO_ID ?? "").trim().toUpperCase()).filter(Boolean));

const coverage: Record<string, { covered: number; total: number; airports: string[] }> = {};
for (const name of readdirSync(join(ROOT, "data")).sort()) {
  const fpath = join(ROOT, "data", name, "area.json");
  if (!existsSync(fpath)) continue;
  const ad = JSON.parse(readFileSync(fpath, "utf8")) as AirspaceFile;
  const matched = ad.airports.map((a) => a.id).filter((id) => amdbIcaos.has(id.toUpperCase()));
  coverage[name] = { covered: matched.length, total: ad.airports.length, airports: matched };
}

console.log(JSON.stringify({
  prototypeFile: `demo/amdb-${ICAO.toLowerCase()}.json`,
  rawKB: Number((jsonStr.length / 1024).toFixed(1)),
  gzipKB: Number((gzBytes / 1024).toFixed(1)),
  counts: {
    runways: proto.runways.length,
    taxiways: proto.taxiways.length,
    aprons: proto.aprons.length,
    hotspots: proto.hotspots.length,
    buildings: proto.buildings.length,
  },
  nationalAmdbAirports: amdbIcaos.size,
  regionCoverage: coverage,
}, null, 2));
