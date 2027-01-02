import { type AirspaceFile, type Area, type ChartName, type Kind } from "./airspace.js";
import { type Obstacle } from "./obstacles.js";
import { type Point, type Procedure } from "./procedure.js";
import type { Camera, Resolved } from "./scene.js";
import { type RouteSceneInput } from "./route-scene.js";
/** over: drawn over the rest, without hiding what is behind it. */
type Style = {
    color: number;
    wall: number;
    roof: number;
    line: "solid" | "dashed" | "hatch" | "none";
    walls: boolean;
    over?: true;
};
export declare const STYLE: Record<Kind, Style>;
export declare const START_SCALE = 1;
/** Ceiling over floor, as the chart prints them. Surface Class E mostly publishes no ceiling: its floor alone. */
export declare const fraction: (a: Area, ground: number) => HTMLElement;
export type View = {
    /** Raises or lowers every area of a type. */
    raise(kind: Kind, on: boolean): void;
    exaggerate(n: number): void;
    tags(on: boolean): void;
    /** Raises or lowers one area, by id. */
    raiseArea(id: string, on: boolean): void;
    /** The ids of the areas raised now, by any means: a scene, the type list or a tap on the chart. */
    raisedAreas(): string[];
    /** Loads a chart's images ahead of showing it (not onto the GPU), so picking it later is quick. */
    preload(chart: ChartName): void;
    /**
     * Shows a scene. procedures: the procedure files' objects for scene.procedures, same order. now: no animation.
     * framing: files for procedures the camera frames but the scene does not show (framedOnly()); not drawn.
     * t: the step timeline, 0 to 1 (see timeline).
     */
    apply(scene: Resolved, procedures: Procedure[], now?: boolean, framing?: Procedure[], t?: number): Promise<void>;
    /** Moves the step timeline (0 to 1) without reapplying the scene: procedures with draw grow, the airplane flies. */
    timeline(t: number): void;
    /** The camera now, in the units apply takes. */
    camera(): Camera;
    /** While set, a tap calls fn with the area under it (as the tip picks) and the ground point, and raises nothing. */
    tap(fn: ((hit: {
        area: string | null;
        at: [lat: number, lon: number];
    }) => void) | null): void;
    /** What can be tapped and is at least partly in view: areas (smallest first), then shown fixes, then airports. */
    onScreen(): Candidate[];
    /** Outlines the area, or rings the fix or airport, as focused. */
    focus(c: Candidate | null): void;
    /** Off, while a question is open: no hover tip (read the chart), and fix tags keep their names but not their altitudes or roles. */
    hints(on: boolean): void;
    /** Accessibility mode: a numbered badge (1 to n, in list order) on each candidate, over every tag; null clears them. */
    numbers(list: Candidate[] | null): void;
    /** Keyboard: turns the camera around the target (radians), within the same limits as the mouse. */
    orbit(azimuth: number, polar: number): void;
    /** Keyboard: moves the camera closer (factor < 1) or farther (factor > 1). */
    zoom(factor: number): void;
    /** Keyboard and the camera pad: moves the map under the camera, right and forward on the ground, by these fractions of the camera's distance. */
    pan(right: number, forward: number): void;
    /** The representative elevation grid the view loaded (area.json's dem), or null when it failed to load. */
    dem(): Int16Array | null;
    /** The separate conservative cell-maximum elevation grid (area.json's maxDem), or null when unavailable. Not for operational obstacle clearance. */
    maxDem(): Int16Array | null;
    /** Shows or hides optional FAA DOF obstacles >= 500 ft AGL (lazy-loaded, OFF by default; visualization only). */
    obstacles(on: boolean): Promise<void>;
    /** Accessibility mode: no motion, forgiving taps, wider area rims and walls, airport tags out of the tab order. */
    setA11y(on: boolean): void;
    /** Renders or clears the 3D route overlay (path, pins, TOC/TOD, D-6 illustrative SID climb, D-5 airspace emphasis). */
    setRouteOverlay(input: RouteSceneInput | null): void;
    /** Applies or restores D-5 route airspace emphasis (dims non-intersecting airspace, highlights entered areas). */
    setRouteEmphasis(areaIds: readonly string[] | null): void;
    /** Smoothly pans the camera to focus a geographic coordinate (used by vertical profile clicks and route waypoints). */
    focusPoint(lat: number, lon: number, altFt?: number, distanceNm?: number): void;
    /** Frames a set of geographic points (e.g. an entire route or walkthrough leg). */
    frameRoute(points: readonly [lat: number, lon: number, altFt?: number][], tiltDeg?: number): void;
    /** Drives the 3D airplane along an arbitrary geodesic flight line (used by Route Walkthrough); null clears it. */
    flyLine(line: Point[] | null, t?: number): void;
    /** Stops the animation loop, disconnects observers and listeners, and releases GPU and DOM resources. */
    dispose(): void;
};
/** floor, ceiling: as the answer card says them (SFC, 5,000), so a list of same-named pieces can be told apart. */
export type Candidate = {
    area: string;
    name: string;
    floor: string;
    ceiling: string;
} | {
    fix: string;
    name: string;
    at: [lat: number, lon: number];
} | {
    airport: string;
    name: string;
    at: [lat: number, lon: number];
};
export declare function build(host: HTMLElement, data: AirspaceFile, label: (a: Area | null, x: number, y: number) => void, raised: (kind: Kind, on: boolean) => void, 
/** A tap on an airport's tag on the chart. */
airport?: (id: string) => void, 
/** Accessibility mode at first; View.setA11y changes it. */
a11y?: boolean, 
/** Optional hover tooltip callback for FAA DOF obstacles when the optional obstacle layer is enabled. */
obstacleTip?: (o: Obstacle | null, x: number, y: number) => void): Promise<View>;
export {};
