// Flying a procedure: its route as one line, and points along it, for the walkthrough's airplane.
import { nm } from "./cifp.js";
import type { Point, Procedure } from "./procedure.js";

const same = (a: Point, b: Point) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

type Path = Procedure["paths"][number];
const legsOf = (pts: Point[]) => pts.slice(1).map((q, i) => nm(pts[i][0], pts[i][1], q[0], q[1]));

/**
 * The connected route as published, without the missed approach: from the first path no other path leads into, each
 * next path the one that starts where the route ends. A SID's runway leg, common route and transition; a STAR's or
 * approach's transition, common route and final.
 */
export function flightPaths(p: Procedure): Path[] {
  const paths = p.paths.filter((x) => x.seg !== "missed" && x.pts.length);
  if (!paths.length) return [];
  const first = paths.find((a) => !paths.some((b) => b !== a && same(b.pts[b.pts.length - 1], a.pts[0]))) ?? paths[0];
  const out = [first];
  for (let next; (next = paths.find((x) => !out.includes(x) && same(x.pts[0], out[out.length - 1].pts[out[out.length - 1].pts.length - 1]))); ) out.push(next);
  return out;
}

/** flightPaths as one line. With only a missed approach, its first point; empty when a procedure has no paths. */
export function flightLine(p: Procedure): Point[] {
  const paths = flightPaths(p);
  if (!paths.length) return p.paths[0]?.pts.length ? [p.paths[0].pts[0]] : [];
  const line = paths.flatMap((x) => x.pts);
  return line.filter((q, i) => i === 0 || !same(q, line[i - 1]));
}

/** When each flown path draws over a flight's timeline (0 to 1): its share of the ground distance, so the line grows
 * under the airplane. Paths off the route are left out. */
export function flightShares(p: Procedure): Map<Path, [from: number, to: number]> {
  const paths = flightPaths(p);
  const lengths = paths.map((x) => legsOf(x.pts).reduce((a, b) => a + b, 0));
  const total = lengths.reduce((a, b) => a + b, 0) || 1;
  let at = 0;
  return new Map(paths.map((x, i) => [x, [at / total, (at += lengths[i]) / total] as [number, number]]));
}

/** The point a fraction f (clamped to 0..1) of the way along the line, by ground distance. */
export function along(line: Point[], f: number): Point {
  if (f >= 1) return line[line.length - 1]; // exactly, not off by rounding
  const legs = legsOf(line);
  let left = Math.max(0, f) * legs.reduce((a, b) => a + b, 0);
  for (let i = 0; i < legs.length; i++) {
    if (left < legs[i]) {
      const s = left / legs[i], [a, b] = [line[i], line[i + 1]];
      return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
    }
    left -= legs[i];
  }
  return line[line.length - 1];
}
