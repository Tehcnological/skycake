import type { Fix, FixKind, Procedure, ProcType } from "./procedure.js";
import type { Kind } from "./airspace.js";
import type { AreaRef, Camera, ProcedureRef, Scene } from "./scene.js";
/**
 * camera: the camera to use next. undefined: frame what is shown (the procedures, else the diagram); null: leave it
 * where it is.
 */
export type Roam = {
    first: Scene;
    procedures: ProcedureRef[];
    airport: string | null;
    diagram: boolean;
    camera: Camera | null | undefined;
};
/** Starts from the first scene: its procedures and diagram are shown and removable, its camera used until a change. */
export declare function start(first: Scene, airport?: string): Roam;
/**
 * Adds a procedure once and frames what is shown; its airport becomes the current one, its diagram on only if it has
 * one. With typeOf, adding a departure removes the approaches shown and adding an approach removes the departures.
 */
export declare function add(r: Roam, p: ProcedureRef, hasDiagram?: (airport: string) => boolean, typeOf?: (p: ProcedureRef) => ProcType | undefined): Roam;
/** Removing one leaves the camera where it is. */
export declare function remove(r: Roam, p: ProcedureRef): Roam;
/** Makes an airport current; its diagram stays on only if it has one. */
export declare function pickAirport(r: Roam, airport: string, hasDiagram: (airport: string) => boolean): Roam;
/** Turning it on or off leaves the camera where it is. */
export declare function toggleDiagram(r: Roam, hasDiagram: (airport: string) => boolean): Roam;
/**
 * The raise to show: the first scene's until the viewer has shown it, then exactly what is raised on screen (raised:
 * area ids), so areas raised or lowered by tapping the chart stay that way through later changes.
 */
export declare function raiseNow(first: Scene, raised: string[] | null): (Kind | AreaRef)[];
/** What the viewer shows now: the first scene, plus the diagram while on, plus the shown procedures framed. */
export declare function sceneOf(r: Roam): Scene;
/** How far above its point a fix's tag sits, px, to clear a symbol h px tall with 2 px to spare between their boxes. */
export declare const liftOver: (h: number) => number;
/** The order tags claim space in: by pri (the airplane -2, symbols -1), except a tag that must show (first) goes right
 * after the airplane. Stable, so equal ranks keep their order. */
export declare function placeOrder<T extends {
    pri: number;
    first?: () => boolean;
}>(tags: T[]): T[];
/** Closer than this (camera to the point it looks at, NM), every shown fix's tag opens. */
export declare const TAGS_OPEN_NM = 25;
/**
 * Whether a fix's text tag opens: far out a fix shows only its symbol. Zoomed in, pointed at or tapped, highlighted by a
 * lesson, or with a question open (its names are the answers), the tag opens. A fix with no symbol always shows its tag.
 */
export declare function tagOpen(o: {
    kind: FixKind | null | undefined;
    highlighted: boolean;
    pointed: boolean;
    question: boolean;
    cameraNm: number;
}): boolean;
/**
 * Which fix a tap or pointer at p is on (an index, -1 for none): a shown tag's box (screen px, left top right bottom,
 * padded 6 px) picks its fix; else the fix whose point is nearest, within 24 px. A symbol sits on its point, so this
 * covers it, without a neighbour's symbol box claiming a tap on a nearer fix.
 */
export declare function fixHit(p: [x: number, y: number], fixes: {
    at: [x: number, y: number];
    tag?: [number, number, number, number];
}[]): number;
/**
 * One tag per fix across all shown procedures: the final's role and altitude win, as within one procedure. A fix is
 * its name at its place, since runway fixes (RW03) share names across airports.
 */
export declare function fixTags(procedures: Procedure[]): Fix[];
/**
 * Where a label of a size goes by the pointer: above and right of it, or the first other side where it covers none of the
 * boxes in taken ([left, top, right, bottom]), or the side where it covers least. Kept inside the view.
 */
export declare function tipSpot([x, y]: number[], [w, h]: number[], [vw, vh]: number[], taken: number[][]): [left: number, top: number];
