import type { Bounds } from "./airspace.js";
/** A tick label's center on the page, in points from the top left. */
export type Label = {
    x: number;
    y: number;
    text: string;
};
type Axis = {
    along: "x" | "y";
    a: number;
    b: number;
};
export type Fit = {
    lat: Axis;
    lon: Axis; /** Worst label miss, feet. */
    error: number;
};
/** 33°26.5'N, 112°02.0'W, 33°26'N, 38°42'30"N: degrees north or east, negative south or west. */
export declare function labelValue(text: string): {
    kind: "lat" | "lon";
    value: number;
} | null;
/** A filled outline on the page: how many segments and contours it has, its box, and the center of its smallest contour. */
export type Glyph = {
    segs: number;
    subs: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    hole?: [x: number, y: number];
};
/** Tick labels among outlines in drawing order, on a page with y running down: runs of touching characters that read as 33°26.5'N. */
export declare function readOutlines(glyphs: Glyph[]): Label[];
/** A straight stroke on the page, in points from the top left. */
export type Stroke = {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
};
/**
 * Labels moved onto their ticks. A label is centered on its tick except near a corner, where it is pushed up to 17
 * points clear of the frame, so take the nearest line that ends on the frame. A label with no tick near stays put.
 * A page printed at an angle and turned square has no square frame: there the ticks are the grid's own lines.
 */
export declare function snapLabels(labels: Label[], strokes: Stroke[], width: number, height: number): Label[];
/** A page point turned clockwise about the page's top left. */
export declare function turn(x: number, y: number, degrees: number): [number, number];
/** Clockwise turn, in degrees, that squares a page printed at an angle: the least that brings its grid, the slant with the most line, upright or level. 0: none. */
export declare function squareUp(strokes: Stroke[]): number;
/**
 * Page position to latitude and longitude from the tick labels, or null when the labels don't make a trustworthy
 * north-aligned, true-scale map: too few, on the same axis, a label more than 100 ft off the fit, or the two scales
 * more than 3% apart.
 */
export declare function fitLabels(labels: Label[]): Fit | null;
export declare const latLon: (f: Fit, x: number, y: number) => [number, number];
/** Clockwise turn, in degrees, that puts north at the top of the page image. */
export declare function northUp(f: Fit): 0 | 90 | 180 | 270;
/** The map area covered by a rectangle of the page. */
export declare function boundsOf(f: Fit, x0: number, y0: number, x1: number, y1: number): Bounds;
/**
 * The diagram's frame in a rendered page (RGBA): the outermost rows and columns with a dark line across most of the
 * page. Inside it are the airport and its notes; outside are the title, dates and margins.
 */
export declare function frame(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): [x0: number, y0: number, x1: number, y1: number];
export {};
