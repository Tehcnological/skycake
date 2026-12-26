// One FAA chart picture (GeoTIFF: Lambert conformal conic, palette or RGB, north up or tilted), read as colors at places.
import { fromArrayBuffer, type GeoTIFFImage } from "geotiff";
import proj4 from "proj4";
import type { Bounds } from "../src/airspace.js";

export type Corner = [c: number, r: number];
export type Panel = [c0: number, r0: number, c1: number, r1: number];

/** Where a place lies on the picture, in pixels. */
export async function toPixels(tif: Uint8Array): Promise<(lon: number, lat: number) => number[]> {
  return placed(await (await fromArrayBuffer(tif.buffer.slice(tif.byteOffset, tif.byteOffset + tif.byteLength) as ArrayBuffer)).getImage());
}
function placed(img: GeoTIFFImage): (lon: number, lat: number) => number[] {
  const k = img.getGeoKeys();
  if (k.ProjCoordTransGeoKey !== 8) throw new Error("expected a Lambert conformal conic chart");
  const lcc = `+proj=lcc +lat_1=${k.ProjStdParallel1GeoKey} +lat_2=${k.ProjStdParallel2GeoKey} +lat_0=${k.ProjFalseOriginLatGeoKey} +lon_0=${k.ProjFalseOriginLongGeoKey} +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs`;
  const toChart = proj4("EPSG:4326", lcc);
  const [ox, oy] = img.getOrigin();
  const [rx, ry] = img.getResolution();
  // World from pixel: x = t0 c + t1 r + t3, y = t4 c + t5 r + t7. The VFR charts are north up; the IFR sheets carry a tilt.
  const tf: number[] = img.fileDirectory.ModelTransformation ?? [rx, 0, 0, ox, 0, ry, 0, oy];
  const det = tf[0] * tf[5] - tf[1] * tf[4];
  const toPixel = ([x, y]: number[]) => [(tf[5] * (x - tf[3]) - tf[1] * (y - tf[7])) / det, (tf[0] * (y - tf[7]) - tf[4] * (x - tf[3])) / det];
  return (lon, lat) => toPixel(toChart.forward([lon, lat]));
}

/** Its color at a point in part, or nothing where it doesn't hold the point; null when it holds none of it. panels, frame: see AreaSetup in build-area.ts. */
export async function sheet(tif: Uint8Array, part: Bounds, panels?: Panel[], frame?: Corner[]): Promise<((lon: number, lat: number) => number[] | undefined) | null> {
  const img = await (await fromArrayBuffer(tif.buffer.slice(tif.byteOffset, tif.byteOffset + tif.byteLength) as ArrayBuffer)).getImage();
  const toPixel = placed(img);
  // Only the window the part needs: a sectional is 18,000 pixels across.
  const edge: [number, number][] = [];
  for (let t = 0; t <= 1; t += 0.125) edge.push([part.w + t * (part.e - part.w), part.s], [part.w + t * (part.e - part.w), part.n], [part.w, part.s + t * (part.n - part.s)], [part.e, part.s + t * (part.n - part.s)]);
  const at = edge.map((p) => toPixel(...p));
  const c0 = Math.max(0, Math.floor(Math.min(...at.map((p) => p[0]))) - 2), r0 = Math.max(0, Math.floor(Math.min(...at.map((p) => p[1]))) - 2);
  const c1 = Math.min(img.getWidth(), Math.ceil(Math.max(...at.map((p) => p[0]))) + 2), r1 = Math.min(img.getHeight(), Math.ceil(Math.max(...at.map((p) => p[1]))) + 2);
  if (c1 <= c0 || r1 <= r0) return null;
  const src = (await img.readRasters({ interleave: true, window: [c0, r0, c1, r1] })) as Uint8Array;
  const cmap = img.fileDirectory.ColorMap as Uint16Array | undefined; // R, G, B planes of 256, 16-bit; the IFR sheets are RGB
  const n = cmap ? cmap.length / 3 : 0, sw = c1 - c0, sh = r1 - r0;
  const inside = panels ?? [[0, 0, img.getWidth(), img.getHeight()]];
  return (lon: number, lat: number): number[] | undefined => {
    if (lat < part.s || lat > part.n || lon < part.w || lon > part.e) return;
    const [c, row] = toPixel(lon, lat);
    if (!inside.some((p) => c >= p[0] && row >= p[1] && c <= p[2] && row <= p[3])) return;
    if (frame?.some(([c0, r0], k) => ((c1, r1) => (c1 - c0) * (row - r0) - (r1 - r0) * (c - c0) < 0)(...frame[(k + 1) % frame.length]))) return;
    const i = Math.min(sh - 1, Math.max(0, Math.floor(row - r0))) * sw + Math.min(sw - 1, Math.max(0, Math.floor(c - c0)));
    if (!cmap) return [src[i * 3], src[i * 3 + 1], src[i * 3 + 2]];
    return [cmap[src[i]] >> 8, cmap[src[i] + n] >> 8, cmap[src[i] + 2 * n] >> 8];
  };
}
