import * as THREE from "three";
import { type Streamed } from "./fade.js";
import type { Projection } from "./projection.js";
import type { Terrain } from "./terrain.js";
/** The charts a map can wear, and the FAA service and its finest zoom that each comes from close up. */
declare const SERVICE: {
    sectional: {
        name: string;
        zoom: number;
    };
    low: {
        name: string;
        zoom: number;
    };
};
/** tac: the TACs where there are any, each already laid on the sectional, and the sectional elsewhere. */
export type Worn = keyof typeof SERVICE | "tac";
export type Ground = {
    /** Once a frame, before drawing. moving: how far the view slid since the last, NM. True while anything loads or fades in. */
    update(camera: THREE.PerspectiveCamera, moving: [x: number, z: number]): boolean;
    /** Changes the chart. What is drawn stays until its replacement arrives. */
    setChart(name: Worn): void;
    /** How strongly the map shows at a place, 0 to 1. */
    strength(lat: number, lon: number): number;
    /** The tiles drawn last frame and their opacity, for checks. */
    levels(): Map<string, number>;
    dispose(): void;
};
/** charts: the addresses of the map's own tiles, ending in a slash; the sectional shows first. changed: called when something arrived and a frame is due. */
export declare function streamGround(o: {
    renderer: THREE.WebGLRenderer;
    world: THREE.Group;
    projection: Projection;
    charts: {
        sectional: string;
        low?: string;
        tac?: string;
    };
    map: Streamed;
    terrain: Terrain;
    fade: Uint8Array;
    changed: () => void;
}): Promise<Ground>;
export {};
