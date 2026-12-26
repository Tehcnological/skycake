// Free-roam state: which procedures are shown (any number, from any airport), the current airport (the last one
// searched or picked from), and whether its diagram is on. sceneOf() turns it into the scene the viewer shows.
import type { Fix, FixKind, Procedure, ProcType, Segment } from "./procedure.js";
import type { Kind } from "./airspace.js";
import type { AreaRef, Camera, ProcedureRef, Scene } from "./scene.js";

/**
 * camera: the camera to use next. undefined: frame what is shown (the procedures, else the diagram); null: leave it
 * where it is.
 */
export type Roam = { first: Scene; procedures: ProcedureRef[]; airport: string | null; diagram: boolean; camera: Camera | null | undefined };

const same = (a: ProcedureRef, b: ProcedureRef) => a.airport === b.airport && a.name === b.name;

/** Starts from the first scene: its procedures and diagram are shown and removable, its camera used until a change. */
export function start(first: Scene, airport?: string): Roam {
  const procedures = (first.procedures ?? []).map((p) => ({ airport: p.airport, name: p.name }));
  return { first, procedures, airport: first.diagram ?? airport ?? procedures[0]?.airport ?? null, diagram: !!first.diagram, camera: first.camera ?? "fit" };
}

// A departure and an approach are never flown together, so showing one takes the other kind away. Arrivals go with either.
const APART: Partial<Record<ProcType, ProcType>> = { SID: "IAP", IAP: "SID" };

/**
 * Adds a procedure once and frames what is shown; its airport becomes the current one, its diagram on only if it has
 * one. With typeOf, adding a departure removes the approaches shown and adding an approach removes the departures.
 */
export function add(r: Roam, p: ProcedureRef, hasDiagram: (airport: string) => boolean = () => true, typeOf?: (p: ProcedureRef) => ProcType | undefined): Roam {
  const apart = typeOf && APART[typeOf(p)!];
  const kept = apart ? r.procedures.filter((q) => typeOf(q) !== apart) : r.procedures;
  const procedures = kept.some((q) => same(q, p)) ? kept : [...kept, { airport: p.airport, name: p.name }];
  return { ...r, procedures, airport: p.airport, diagram: r.diagram && hasDiagram(p.airport), camera: undefined };
}

/** Removing one leaves the camera where it is. */
export function remove(r: Roam, p: ProcedureRef): Roam {
  return { ...r, procedures: r.procedures.filter((q) => !same(q, p)), camera: null };
}

/** Makes an airport current; its diagram stays on only if it has one. */
export function pickAirport(r: Roam, airport: string, hasDiagram: (airport: string) => boolean): Roam {
  return { ...r, airport, diagram: r.diagram && hasDiagram(airport), camera: null };
}

/** Turning it on or off leaves the camera where it is. */
export function toggleDiagram(r: Roam, hasDiagram: (airport: string) => boolean): Roam {
  const diagram = !r.diagram && r.airport !== null && hasDiagram(r.airport);
  return { ...r, diagram, camera: null };
}

/**
 * The raise to show: the first scene's until the viewer has shown it, then exactly what is raised on screen (raised:
 * area ids), so areas raised or lowered by tapping the chart stay that way through later changes.
 */
export function raiseNow(first: Scene, raised: string[] | null): (Kind | AreaRef)[] {
  return raised === null ? (first.raise ?? []) : raised.map((area) => ({ area }));
}

/** What the viewer shows now: the first scene, plus the diagram while on, plus the shown procedures framed. */
export function sceneOf(r: Roam): Scene {
  const scene: Scene = { ...r.first };
  delete scene.procedures;
  delete scene.diagram;
  const diagram = r.diagram && r.airport ? r.airport : null;
  if (diagram) scene.diagram = diagram;
  if (r.procedures.length) scene.procedures = r.procedures.map((p) => ({ ...p }));
  scene.camera =
    r.camera !== undefined ? r.camera
    : r.procedures.length ? { frame: r.procedures.map((p) => ({ procedure: { ...p } })) }
    : diagram ? { frame: [{ diagram }] }
    : null;
  return scene;
}

const RANK: Record<Segment, number> = { final: 0, common: 1, transition: 2, missed: 3, vectors: 4 };

/** How far above its point a fix's tag sits, px, to clear a symbol h px tall with 2 px to spare between their boxes. */
export const liftOver = (h: number) => h / 2 + 7;

/** The order tags claim space in: by pri (the airplane -2, symbols -1), except a tag that must show (first) goes right
 * after the airplane. Stable, so equal ranks keep their order. */
export function placeOrder<T extends { pri: number; first?: () => boolean }>(tags: T[]): T[] {
  const rank = (t: T) => (t.pri > -2 && t.first?.() ? -1.5 : t.pri);
  return tags.map((t) => [rank(t), t] as const).sort((a, b) => a[0] - b[0]).map(([, t]) => t);
}

/** Closer than this (camera to the point it looks at, NM), every shown fix's tag opens. */
export const TAGS_OPEN_NM = 25;

/**
 * Whether a fix's text tag opens: far out a fix shows only its symbol. Zoomed in, pointed at or tapped, highlighted by a
 * lesson, or with a question open (its names are the answers), the tag opens. A fix with no symbol always shows its tag.
 */
export function tagOpen(o: { kind: FixKind | null | undefined; highlighted: boolean; pointed: boolean; question: boolean; cameraNm: number }): boolean {
  return !o.kind || o.highlighted || o.pointed || o.question || o.cameraNm < TAGS_OPEN_NM;
}

/**
 * Which fix a tap or pointer at p is on (an index, -1 for none): a shown tag's box (screen px, left top right bottom,
 * padded 6 px) picks its fix; else the fix whose point is nearest, within 24 px. A symbol sits on its point, so this
 * covers it, without a neighbour's symbol box claiming a tap on a nearer fix.
 */
export function fixHit(p: [x: number, y: number], fixes: { at: [x: number, y: number]; tag?: [number, number, number, number] }[]): number {
  const onTag = fixes.findIndex(({ tag: b }) => b && p[0] > b[0] - 6 && p[0] < b[2] + 6 && p[1] > b[1] - 6 && p[1] < b[3] + 6);
  if (onTag >= 0) return onTag;
  let best = -1, bestD = 24;
  fixes.forEach(({ at }, i) => {
    const d = Math.hypot(at[0] - p[0], at[1] - p[1]);
    if (d < bestD) [best, bestD] = [i, d];
  });
  return best;
}

/**
 * One tag per fix across all shown procedures: the final's role and altitude win, as within one procedure. A fix is
 * its name at its place, since runway fixes (RW03) share names across airports.
 */
export function fixTags(procedures: Procedure[]): Fix[] {
  const tags = new Map<string, Fix>();
  for (const p of procedures) {
    for (const f of p.fixes) {
      const key = `${f.name}|${f.lat.toFixed(3)}|${f.lon.toFixed(3)}`;
      const old = tags.get(key);
      if (old && RANK[old.seg] <= RANK[f.seg] && !(old.alt === null && f.alt)) continue;
      tags.set(key, f);
    }
  }
  return [...tags.values()];
}

/**
 * Where a label of a size goes by the pointer: above and right of it, or the first other side where it covers none of the
 * boxes in taken ([left, top, right, bottom]), or the side where it covers least. Kept inside the view.
 */
export function tipSpot([x, y]: number[], [w, h]: number[], [vw, vh]: number[], taken: number[][]): [left: number, top: number] {
  const sides = [[x + 12, y - h - 8], [x - w - 12, y - h - 8], [x + 12, y + 16], [x - w - 12, y + 16]].map(([l, t]): [number, number] => [Math.max(8, Math.min(l, vw - w - 8)), Math.max(8, Math.min(t, vh - h - 8))]);
  const covers = ([l, t]: number[]) => taken.reduce((sum, b) => sum + Math.max(0, Math.min(l + w, b[2]) - Math.max(l, b[0])) * Math.max(0, Math.min(t + h, b[3]) - Math.max(t, b[1])), 0);
  return sides.reduce((best, s) => (covers(s) < covers(best) ? s : best));
}
