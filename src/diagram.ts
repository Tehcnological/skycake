// FAA airport diagrams (d-TPP, chart code APD) on the 3D view. The PDFs carry no georeference, but every diagram is
// drawn to true north and prints latitude and longitude ticks along its frame with labels such as 33°26.5'N. Each
// label sits by its tick, so a straight fit of tick position against value places the page on the map.
// Built by scripts/build-area.ts; the browser only reads the result.
import type { Bounds } from "./airspace.js";

/** A tick label's center on the page, in points from the top left. */
export type Label = { x: number; y: number; text: string };
type Axis = { along: "x" | "y"; a: number; b: number };
export type Fit = { lat: Axis; lon: Axis; /** Worst label miss, feet. */ error: number };

/** 33°26.5'N, 112°02.0'W, 33°26'N, 38°42'30"N: degrees north or east, negative south or west. */
export function labelValue(text: string): { kind: "lat" | "lon"; value: number } | null {
  // Some print the degree sign as a drawing, so the text has only a space there: 38 15' N.
  const m = text.trim().match(/^(\d{1,3})(?:\s*°\s*|\s+)(\d{1,2}(?:\.\d+)?)\s*['’]\s*(?:(\d{1,2})"\s*)?([NSEW])$/);
  // Radio frequencies in the military font can read as labels: 753°40'W.
  if (!m || Number(m[1]) > 180 || Number(m[2]) >= 60) return null;
  const v = Number(m[1]) + Number(m[2]) / 60 + Number(m[3] ?? 0) / 3600;
  return { kind: m[4] === "N" || m[4] === "S" ? "lat" : "lon", value: m[4] === "S" || m[4] === "W" ? -v : v };
}

/** A filled outline on the page: how many segments and contours it has, its box, and the center of its smallest contour. */
export type Glyph = { segs: number; subs: number; x0: number; y0: number; x1: number; y1: number; hole?: [x: number, y: number] };

// Many diagrams turn their text into outlines, one to a character. Same font every time, so each character has one
// shape. A misread can't place a diagram: its label would miss the fit in fitLabels.
const OUTLINES: Record<string, string> = {
  "96/2": "0", "46/1": "2", "97/1": "3", "13/2": "4", "66/1": "5", "68/2": "6", "124/3": "8",
  "32/2": "°", "4/1": "'", "16/1": ".", "8/1": "N", "10/1": "W",
};
// Military diagrams use another font, its curves coarser. Its W has a 2's shape, and its degree sign is a stroked circle.
const MILITARY: Record<string, string> = {
  "16/2": "0", "9/1": "2", "14/1": "3", "13/2": "4", "16/1": "5", "19/2": "6", "25/3": "8", "3/1": "'", "7/1": "N",
};
const char = (g: Glyph, font: Record<string, string>) => {
  const w = g.x1 - g.x0, h = g.y1 - g.y0;
  // 1 and 7 have the same segments; a 1 is much the narrower.
  if (g.segs === (font === MILITARY ? 5 : 6) && g.subs === 1) return Math.min(w, h) / Math.max(w, h) < 0.5 ? "1" : "7";
  return font[`${g.segs}/${g.subs}`] ?? "?";
};

/** Tick labels among outlines in drawing order, on a page with y running down: runs of touching characters that read as 33°26.5'N. */
export function readOutlines(glyphs: Glyph[]): Label[] {
  // A degree sign stroked as a circle is no filled outline, so 4236'N reads too. Minutes and seconds always have two digits.
  const civil = read(glyphs, OUTLINES, 2, /\d{1,3}°\d{1,2}(?:\.\d+)?'[NW]|\d{4,5}(?:\.\d+)?'[NW]/g);
  return civil.length ? civil : read(glyphs, MILITARY, 3, /\d{4,5}'(?:\d\d'')?[N2]/g);
}

// reach: the widest step between two characters of a label, in character sizes.
function read(glyphs: Glyph[], font: Record<string, string>, reach: number, label: RegExp): Label[] {
  const size = (g: Glyph) => Math.max(g.x1 - g.x0, g.y1 - g.y0);
  const center = (g: Glyph) => [(g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2];
  const labels: Label[] = [];
  let start = 0;
  for (let i = 1; i <= glyphs.length; i++) {
    if (i < glyphs.length) {
      const [ax, ay] = center(glyphs[i - 1]), [bx, by] = center(glyphs[i]);
      if (Math.hypot(ax - bx, ay - by) <= reach * Math.max(size(glyphs[i - 1]), size(glyphs[i]))) continue;
    }
    const run = glyphs.slice(start, i);
    for (const m of run.map((g) => char(g, font)).join("").matchAll(label)) {
      const box = run.slice(m.index, m.index + m[0].length);
      // A 9 is a 6 turned over: the same outline with its hole at the top. Up is a quarter turn left of the reading direction.
      const [fx, fy] = center(box[0]), [lx, ly] = center(box[box.length - 1]);
      const text = [...m[0]].map((c, k) => {
        const g = box[k];
        if (c !== "6" || !g.hole) return c;
        const [cx, cy] = center(g);
        return (g.hole[0] - cx) * (ly - fy) - (g.hole[1] - cy) * (lx - fx) > 0 ? "9" : "6";
      }).join("").replace(/^(\d{2,3})(\d\d[.'])/, "$1°$2").replace("''", '"').replace(/2$/, "W");
      const round = (v: number) => Math.round(v * 1e3) / 1e3;
      labels.push({
        x: round((Math.min(...box.map((g) => g.x0)) + Math.max(...box.map((g) => g.x1))) / 2),
        y: round((Math.min(...box.map((g) => g.y0)) + Math.max(...box.map((g) => g.y1))) / 2),
        text,
      });
    }
    start = i;
  }
  return labels;
}

/** A straight stroke on the page, in points from the top left. */
export type Stroke = { x0: number; y0: number; x1: number; y1: number };

/**
 * Labels moved onto their ticks. A label is centered on its tick except near a corner, where it is pushed up to 17
 * points clear of the frame, so take the nearest line that ends on the frame. A label with no tick near stays put.
 * A page printed at an angle and turned square has no square frame: there the ticks are the grid's own lines.
 */
export function snapLabels(labels: Label[], strokes: Stroke[], width: number, height: number): Label[] {
  // Some lines stop up to 2 points short of the frame, or lean by 1.
  const near = (a: number, b: number) => Math.abs(a - b) < 2;
  const down = strokes.filter((s) => near(s.x0, s.x1)), across = strokes.filter((s) => near(s.y0, s.y1));
  // The frame is where the longest lines end; its own left side may not be drawn, only closed.
  const sides = down.filter((s) => Math.abs(s.y1 - s.y0) > height * 0.6), rows = across.filter((s) => Math.abs(s.x1 - s.x0) > width * 0.6), framed = sides.length > 0 && rows.length > 0;
  const ends = (v: number[]) => [Math.min(...v), Math.max(...v)];
  const fx = ends([...sides, ...rows].flatMap((s) => [s.x0, s.x1])), fy = ends([...sides, ...rows].flatMap((s) => [s.y0, s.y1]));
  const long = (s: Stroke) => Math.hypot(s.x1 - s.x0, s.y1 - s.y0) > 15;
  const xs = down.filter((s) => framed ? !fx.some((x) => near(x, s.x0)) && fy.some((y) => near(y, s.y0) || near(y, s.y1)) : long(s)).map((s) => s.x0);
  const ys = across.filter((s) => framed ? !fy.some((y) => near(y, s.y0)) && fx.some((x) => near(x, s.x0) || near(x, s.x1)) : long(s)).map((s) => s.y0);
  const snap = (v: number, ticks: number[]) => ticks.filter((t) => Math.abs(t - v) <= 18).sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0] ?? v;
  return labels.map((l) => ({ ...l, x: snap(l.x, xs), y: snap(l.y, ys) }));
}

/** A page point turned clockwise about the page's top left. */
export function turn(x: number, y: number, degrees: number): [number, number] {
  if (!degrees) return [x, y];
  const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180);
  return [x * c - y * s, x * s + y * c];
}

/** Clockwise turn, in degrees, that squares a page printed at an angle: the least that brings its grid, the slant with the most line, upright or level. 0: none. */
export function squareUp(strokes: Stroke[]): number {
  const slants = strokes.map((s) => {
    const a = (Math.atan2(s.y1 - s.y0, s.x1 - s.x0) * 180) / Math.PI;
    return { a: a - 90 * Math.round(a / 90), length: Math.hypot(s.x1 - s.x0, s.y1 - s.y0) };
  }).filter((s) => Math.abs(s.a) > 1 && s.length > 60);
  let turn = 0, most = 0;
  for (const s of slants) {
    const same = slants.filter((t) => Math.abs(t.a - s.a) < 0.5), length = same.reduce((n, t) => n + t.length, 0);
    if (length > most) [most, turn] = [length, -same.reduce((n, t) => n + t.a * t.length, 0) / length];
  }
  return turn;
}

function line(pts: { x: number; y: number; value: number }[], along: "x" | "y"): Axis {
  const n = pts.length, sx = pts.reduce((s, p) => s + p[along], 0), sv = pts.reduce((s, p) => s + p.value, 0);
  const sxx = pts.reduce((s, p) => s + p[along] ** 2, 0), sxv = pts.reduce((s, p) => s + p[along] * p.value, 0);
  const b = (n * sxv - sx * sv) / (n * sxx - sx * sx);
  return { along, a: (sv - b * sx) / n, b };
}

/**
 * Page position to latitude and longitude from the tick labels, or null when the labels don't make a trustworthy
 * north-aligned, true-scale map: too few, on the same axis, a label more than 100 ft off the fit, or the two scales
 * more than 3% apart.
 */
export function fitLabels(labels: Label[]): Fit | null {
  const pts = labels.flatMap((l) => {
    const v = labelValue(l.text);
    return v ? [{ ...v, x: l.x, y: l.y }] : [];
  });
  const lats = pts.filter((p) => p.kind === "lat"), lons = pts.filter((p) => p.kind === "lon");
  if (new Set(lats.map((p) => p.value)).size < 2 || new Set(lons.map((p) => p.value)).size < 2) return null;
  const midLat = (Math.max(...lats.map((p) => p.value)) + Math.min(...lats.map((p) => p.value))) / 2;
  const k = Math.cos((midLat * Math.PI) / 180);
  // The page is north up or turned a quarter, so latitude runs down it or across it. With two labels of a kind either
  // way fits them exactly, so keep the way that fits best, then the one whose two scales agree best.
  const fits = (["y", "x"] as const).map((along) => {
    const lat = line(lats, along), lon = line(lons, along === "y" ? "x" : "y");
    const at = (ax: Axis, p: { x: number; y: number }) => ax.a + ax.b * p[ax.along];
    const error = Math.max(...pts.map((p) => Math.abs(at(p.kind === "lat" ? lat : lon, p) - p.value) * (p.kind === "lat" ? 1 : k) * 60 * 6076));
    const skew = Math.abs(Math.abs(lon.b * k) / Math.abs(lat.b) - 1);
    return { lat, lon, error: Number.isFinite(error) ? error : Infinity, skew: Number.isFinite(skew) ? skew : Infinity };
  });
  const best = fits.filter((f) => f.error <= 100 && f.skew <= 0.03).sort((f, g) => Math.round(f.error) - Math.round(g.error) || f.skew - g.skew)[0];
  return best ? { lat: best.lat, lon: best.lon, error: Math.round(best.error) } : null;
}

export const latLon = (f: Fit, x: number, y: number): [number, number] => [f.lat.a + f.lat.b * (f.lat.along === "x" ? x : y), f.lon.a + f.lon.b * (f.lon.along === "x" ? x : y)];

/** Clockwise turn, in degrees, that puts north at the top of the page image. */
export function northUp(f: Fit): 0 | 90 | 180 | 270 {
  // Page y runs down. North is the way latitude grows.
  if (f.lat.along === "y") return f.lat.b < 0 ? 0 : 180;
  return f.lat.b < 0 ? 90 : 270;
}

/** The map area covered by a rectangle of the page. */
export function boundsOf(f: Fit, x0: number, y0: number, x1: number, y1: number): Bounds {
  const c = [latLon(f, x0, y0), latLon(f, x1, y1)];
  return { s: Math.min(c[0][0], c[1][0]), n: Math.max(c[0][0], c[1][0]), w: Math.min(c[0][1], c[1][1]), e: Math.max(c[0][1], c[1][1]) };
}

/**
 * The diagram's frame in a rendered page (RGBA): the outermost rows and columns with a dark line across most of the
 * page. Inside it are the airport and its notes; outside are the title, dates and margins.
 */
export function frame(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): [x0: number, y0: number, x1: number, y1: number] {
  const dark = (i: number) => rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2] < 240;
  const longest = (n: number, at: (i: number) => number) => {
    let best = 0, run = 0;
    for (let i = 0; i < n; i++) {
      run = dark(at(i)) ? run + 1 : 0;
      best = Math.max(best, run);
    }
    return best;
  };
  const rows = [...Array(h).keys()].filter((y) => longest(w, (x) => y * w + x) > w * 0.6);
  const cols = [...Array(w).keys()].filter((x) => longest(h, (y) => y * w + x) > h * 0.6);
  if (rows.length < 2 || cols.length < 2) return [0, 0, w, h];
  // Just inside the lines.
  return [cols[0] + 3, rows[0] + 3, cols[cols.length - 1] - 3, rows[rows.length - 1] - 3];
}
