import * as THREE from "three";
import type { AirspaceCrossing, IllustrativeClimbProfile, RoutePlan, RouteProfileResult } from "./route.js";
/** Default opacity multiplier for non-intersecting airspace when route emphasis (D-5) is active. */
export declare const ROUTE_DIM_OPACITY = 0.24;
/** Opacity multiplier when a route is active with zero airspace crossings. */
export declare const ROUTE_DIM_NO_CROSSINGS_OPACITY = 0.38;
export type RouteEmphasisSnapshot = {
    raised: Set<string>;
    emphasized: Set<string>;
    dimFactor: number;
};
/**
 * Pure D-5 airspace emphasis state machine.
 * Snapshots the user's pre-route raised airspace set on activation, raises and highlights
 * route-intersecting airspace while dimming non-intersecting areas, and restores exact
 * original raised areas and opacities when exiting route mode or clearing the route.
 */
export declare class RouteEmphasisController {
    private active;
    private preRaised;
    private emphasized;
    private dimFactor;
    isActive(): boolean;
    emphasizedIds(): ReadonlySet<string>;
    preRouteRaised(): ReadonlySet<string> | null;
    activate(currentRaised: Iterable<string>, enteredIds: Iterable<string>, dimOpacity?: number): RouteEmphasisSnapshot;
    restore(): {
        restored: boolean;
        raised: Set<string> | null;
    };
    currentDimFactor(): number;
    dimFor(areaId: string, baseDim?: number): number;
}
export type RouteSceneInput = {
    plan: RoutePlan;
    profile: RouteProfileResult;
    crossings: readonly AirspaceCrossing[];
    illustrativeClimb?: IllustrativeClimbProfile | null;
    /** Whether D-5 airspace dimming and emphasis should be active (default true). */
    emphasizeAirspace?: boolean;
};
export type RouteSceneWaypointPin = {
    index: number;
    lat: number;
    lon: number;
    altFt: number;
    label: string;
    role: "dep" | "wpt" | "dest";
    badge: string | null;
};
export type RouteScenePhaseMarker = {
    kind: "TOC" | "TOD";
    lat: number;
    lon: number;
    altFt: number;
    nm: number;
    label: string;
};
export type RouteSceneConflictTick = {
    lat: number;
    lon: number;
    altFt: number;
    terrainFt: number;
    clearanceFt: number;
};
export type RouteSceneIllustrativeModel = {
    label: "Illustrative climb";
    points: [lat: number, lon: number, altFt: number][];
    badgePoint: [lat: number, lon: number, altFt: number];
    conflicts: RouteSceneConflictTick[];
    hasTerrainConflict: boolean;
};
export type RouteSceneModel = {
    pathPoints: [lat: number, lon: number, altFt: number][];
    waypointPins: RouteSceneWaypointPin[];
    phaseMarkers: RouteScenePhaseMarker[];
    illustrative: RouteSceneIllustrativeModel | null;
    enteredAreaIds: string[];
};
/**
 * Pure, DOM-free builder converting a computed route plan, profile, crossings, and optional D-6
 * illustrative SID climb into unwrapped 3D scene primitives and D-5 emphasized area IDs.
 */
export declare function buildRouteSceneModel(input: RouteSceneInput): RouteSceneModel;
/** Disposes every geometry and material inside a Three.js subtree; returns counts for leak checks. */
export declare function disposeRouteObject(root: THREE.Object3D): {
    geometries: number;
    materials: number;
};
export type RouteSceneTag = {
    el: HTMLElement;
    at: THREE.Vector3;
    pri: number;
    live: () => boolean;
    w: number;
    h: number;
    shown: boolean;
    tx: string;
    centered?: boolean;
};
export type RouteSceneLayerDeps = {
    world: THREE.Group;
    tagBox: HTMLElement;
    toMap: (lat: number, lon: number) => [x: number, z: number];
    groundAt: (x: number, z: number) => number;
    nm: (ft: number) => number;
    onDirty: () => void;
};
export type RouteSceneLayer = {
    readonly group: THREE.Group;
    readonly tags: RouteSceneTag[];
    update(input: RouteSceneInput | null): RouteSceneModel | null;
    clear(): {
        geometries: number;
        materials: number;
    };
    dispose(): {
        geometries: number;
        materials: number;
    };
};
/**
 * Manages the 3D route path, translucent altitude curtain, waypoint stems/pins, TOC/TOD markers,
 * D-6 illustrative SID climb dashed ribbon + conflict ticks, and floating route tags.
 */
export declare function createRouteSceneLayer(deps: RouteSceneLayerDeps): RouteSceneLayer;
