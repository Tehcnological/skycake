import { type FacilityFilter } from "./airport.js";
import type { AirspaceFile } from "./airspace.js";
import { type RoutePlan, type RoutePoint, type RouteProfileGeometry, type RouteProfileSample } from "./route.js";
import { type StorageLike } from "./route-store.js";
import type { Context } from "./freeroam.js";
/**
 * Build a concise, region-valid typed-route placeholder from the loaded area's public-use airports
 * (e.g. "e.g. KPHX KTUS" in Phoenix, "e.g. KDEN KAPA" in Denver, "e.g. PANC PAFA" in Alaska).
 */
export declare function routePlaceholderExample(data: Pick<AirspaceFile, "airports">): string;
/** Human-readable restriction badges for non-standard facilities (D-3 Modified B). */
export declare function facilityBadgesOf(pt: Pick<RoutePoint, "facility" | "use" | "ppr">): string[];
/**
 * Snap a map tap coordinate to the nearest matching landing facility (respecting D-3 FacilityFilter)
 * or enroute waypoint within `maxSnapNm` NM, or create a clean custom lat/lon RoutePoint.
 */
export declare function snapMapPoint(lat: number, lon: number, data: Pick<AirspaceFile, "airports" | "waypoints">, filter?: FacilityFilter, maxSnapNm?: number): RoutePoint;
export type ProfileSvgHandlers = {
    onHover?: (sample: RouteProfileSample | null) => void;
    onSelect?: (sample: RouteProfileSample) => void;
};
/**
 * Pure DOM SVG vertical profile renderer built strictly with createElementNS (zero innerHTML).
 * Renders terrain (dem + conservative maxDem), airspace slabs, airway MEAs, planned vertical path,
 * TOC/TOD markers, low-clearance warning bands, and conditional D-6 illustrative SID climb curves.
 */
export declare function buildProfileSvg(geom: RouteProfileGeometry, samples: readonly RouteProfileSample[], handlers?: ProfileSvgHandlers): SVGSVGElement;
export type RoutePlannerCallbacks = {
    /** Called whenever the Route panel opens or closes. */
    onOpenChange?: (open: boolean) => void;
    /** Called when the Route walkthrough starts or exits. */
    onWalkthroughChange?: (active: boolean) => void;
    /** Optional custom storage backend (defaults to browser localStorage). */
    storage?: StorageLike | null;
    /** Optional area id for offline saved routes and share links. */
    areaId?: string;
    /** Optional pre-populated RoutePlan (e.g. decoded from ?route=). */
    initialRoute?: RoutePlan | null;
};
export type RoutePlannerHandle = {
    readonly panel: HTMLElement;
    readonly pickBanner: HTMLElement;
    readonly walkthroughBar: HTMLElement;
    isOpen(): boolean;
    setOpen(open: boolean): void;
    isAddPointMode(): boolean;
    setAddPointMode(on: boolean): void;
    isWalkthroughActive(): boolean;
    getPlan(): RoutePlan;
    setPlan(next: RoutePlan): void;
    clearRoute(): void;
    startWalkthrough(): void;
    stopWalkthrough(opts?: {
        reopenRoute?: boolean;
    }): void;
    destroy(): void;
};
/**
 * Mounts the Route Planner 1.5.0 panel, D-2 map-picking banner, and 3D route walkthrough bar.
 * Coordinates cleanly with View (3D overlay, D-5 airspace emphasis, camera focus, airplane flight).
 */
export declare function createRoutePlanner(c: Context, callbacks?: RoutePlannerCallbacks): RoutePlannerHandle;
