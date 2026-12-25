import * as THREE from "three";
import { type Streamed } from "./fade.js";
import type { Projection } from "./projection.js";
import type { Terrain } from "./terrain.js";
export type Ground = {
    /** Once a frame, before drawing. moving: how far the view slid since the last, NM. True while anything loads or fades in. */
    update(camera: THREE.PerspectiveCamera, moving: [x: number, z: number]): boolean;
    /** How strongly the map shows at a place, 0 to 1. */
    strength(lat: number, lon: number): number;
    /** The tiles drawn last frame and their opacity, for checks. */
    levels(): Map<string, number>;
    dispose(): void;
};
/** charts: the address of the map's own tiles, ending in a slash. changed: called when something arrived and a frame is due. */
export declare function streamGround(o: {
    renderer: THREE.WebGLRenderer;
    world: THREE.Group;
    projection: Projection;
    charts: string;
    map: Streamed;
    terrain: Terrain;
    fade: Uint8Array;
    changed: () => void;
}): Promise<Ground>;
