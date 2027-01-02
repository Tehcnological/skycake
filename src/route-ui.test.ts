import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { AirspaceFile } from "./airspace.js";
import { freeRoam, type Context } from "./freeroam.js";
import type { Procedure } from "./procedure.js";
import {
  DEFAULT_ROUTE_PERFORMANCE,
  ILLUSTRATIVE_CLIMB_LABEL,
  buildRouteProfileGeometry,
  decodeRouteParam,
  encodeRouteParam,
  sampleRouteCrossings,
  type RoutePlan,
} from "./route.js";
import { listSavedRoutes, type StorageLike } from "./route-store.js";
import type { RouteSceneInput } from "./route-scene.js";
import { buildProfileSvg, createRoutePlanner, facilityBadgesOf, routePlaceholderExample, snapMapPoint } from "./route-ui.js";
import { LABELS } from "./ui.js";
import type { View } from "./viewer.js";

type ListenerEntry = {
  type: string;
  fn: EventListenerOrEventListenerObject;
  signal?: AbortSignal;
};

class FakeClassList {
  private set = new Set<string>();
  add(...names: string[]) {
    for (const n of names) this.set.add(n);
  }
  remove(...names: string[]) {
    for (const n of names) this.set.delete(n);
  }
  toggle(name: string, force?: boolean): boolean {
    const on = force === undefined ? !this.set.has(name) : !!force;
    if (on) this.set.add(name);
    else this.set.delete(name);
    return on;
  }
  contains(name: string): boolean {
    return this.set.has(name);
  }
}

class FakeEventTarget {
  listeners: ListenerEntry[] = [];
  addEventListener(
    type: string,
    fn: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) {
    const sig = typeof options === "object" ? options?.signal : undefined;
    if (sig?.aborted) return;
    const entry: ListenerEntry = { type, fn, signal: sig };
    this.listeners.push(entry);
    if (sig) {
      sig.addEventListener(
        "abort",
        () => {
          const idx = this.listeners.indexOf(entry);
          if (idx >= 0) this.listeners.splice(idx, 1);
        },
        { once: true },
      );
    }
  }
  removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
    const idx = this.listeners.findIndex((l) => l.type === type && l.fn === fn);
    if (idx >= 0) this.listeners.splice(idx, 1);
  }
  dispatchEvent(e: Event | { type: string; bubbles?: boolean; preventDefault?: () => void; stopPropagation?: () => void }): boolean {
    const ev = e as Event & { _scStopped?: boolean };
    const origStop = ev.stopPropagation?.bind(ev);
    ev.stopPropagation = () => {
      ev._scStopped = true;
      origStop?.();
    };
    for (const l of [...this.listeners]) {
      if (l.type !== ev.type) continue;
      if (typeof l.fn === "function") l.fn(ev);
      else l.fn.handleEvent(ev);
    }
    return true;
  }
}

class FakeElement extends FakeEventTarget {
  tagName: string;
  attrs = new Map<string, string>();
  classList = new FakeClassList();
  children: (FakeElement | string)[] = [];
  parent: FakeElement | null = null;
  hidden = false;
  disabled = false;
  checked = false;
  value = "";
  title = "";
  style: Record<string, string> & { setProperty: (k: string, v: string) => void; removeProperty: (k: string) => void } = Object.assign(
    {} as Record<string, string>,
    {
      setProperty: (k: string, v: string) => {
        this.style[k] = v;
      },
      removeProperty: (k: string) => {
        delete this.style[k];
      },
    },
  );
  offsetParent: FakeElement | null = null;

  constructor(tag: string) {
    super();
    this.tagName = tag.toUpperCase();
  }
  get textContent(): string {
    return this.children
      .map((c) => (typeof c === "string" ? c : c.textContent))
      .join("");
  }
  set textContent(v: string) {
    this.children = v ? [v] : [];
  }
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
    this.classList = new FakeClassList();
    for (const c of v.split(/\s+/).filter(Boolean)) this.classList.add(c);
  }
  get id(): string {
    return this.attrs.get("id") ?? "";
  }
  set id(v: string) {
    this.attrs.set("id", v);
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
    if (k === "class") this.className = v;
    if (k === "disabled") this.disabled = true;
    if (k === "hidden") this.hidden = true;
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
    if (k === "disabled") this.disabled = false;
    if (k === "hidden") this.hidden = false;
  }
  toggleAttribute(k: string, force?: boolean): boolean {
    const on = force === undefined ? !this.attrs.has(k) : !!force;
    if (on) this.attrs.set(k, "");
    else this.attrs.delete(k);
    return on;
  }
  append(...kids: (FakeElement | string)[]) {
    for (const k of kids) {
      if (k instanceof FakeElement) k.parent = this;
      this.children.push(k);
    }
  }
  prepend(...kids: (FakeElement | string)[]) {
    for (const k of kids) if (k instanceof FakeElement) k.parent = this;
    this.children.unshift(...kids);
  }
  after(...kids: (FakeElement | string)[]) {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    for (const k of kids) if (k instanceof FakeElement) k.parent = this.parent;
    this.parent.children.splice(idx + 1, 0, ...kids);
  }
  replaceChildren(...kids: (FakeElement | string)[]) {
    this.children = [];
    this.append(...kids);
  }
  remove() {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }
  querySelectorAll(sel: string): FakeElement[] {
    const out: FakeElement[] = [];
    const match = (e: FakeElement): boolean => {
      if (sel.startsWith(".")) return e.classList.contains(sel.slice(1));
      return e.tagName.toLowerCase() === sel.toLowerCase();
    };
    const walk = (node: FakeElement) => {
      for (const c of node.children) {
        if (!(c instanceof FakeElement)) continue;
        if (match(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): FakeElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  contains(node: unknown): boolean {
    if (node === this) return true;
    for (const c of this.children) if (c instanceof FakeElement && c.contains(node)) return true;
    return false;
  }
  focus() {
    const doc = (globalThis as Record<string, unknown>).document as FakeDocument | undefined;
    if (doc) doc.activeElement = this;
  }
  override dispatchEvent(
    e: Event | { type: string; bubbles?: boolean; preventDefault?: () => void; stopPropagation?: () => void },
  ): boolean {
    super.dispatchEvent(e);
    const ev = e as Event & { bubbles?: boolean; _scStopped?: boolean };
    if (ev.bubbles && !ev._scStopped) {
      if (this.parent) {
        this.parent.dispatchEvent(ev);
      } else {
        const doc = (globalThis as Record<string, unknown>).document as FakeDocument | undefined;
        if (doc && this === doc.documentElement) {
          doc.dispatchEvent(ev);
        }
      }
    }
    return true;
  }
  click() {
    this.dispatchEvent({ type: "click", preventDefault() {} });
  }
  getBoundingClientRect() {
    return { top: 0, bottom: 500, left: 0, right: 500, width: 500, height: 500 };
  }
}

class FakeWindow extends FakeEventTarget {}

class FakeDocument extends FakeEventTarget {
  documentElement = new FakeElement("html");
  body = new FakeElement("body");
  activeElement: FakeElement | null = null;
  fullscreenElement: FakeElement | null = null;
  constructor() {
    super();
    this.documentElement.append(this.body);
  }
  override dispatchEvent(
    e: Event | { type: string; bubbles?: boolean; preventDefault?: () => void; stopPropagation?: () => void },
  ): boolean {
    super.dispatchEvent(e);
    const ev = e as Event & { bubbles?: boolean; _scStopped?: boolean };
    if (ev.bubbles && !ev._scStopped) {
      const win = (globalThis as Record<string, unknown>).window as FakeWindow | undefined;
      if (win) win.dispatchEvent(ev);
    }
    return true;
  }
  createElement(tag: string) {
    return new FakeElement(tag);
  }
  createElementNS(_ns: string, tag: string) {
    return new FakeElement(tag);
  }
}

class FakeKeyboardEvent extends Event {
  readonly key: string;
  constructor(type: string, init: { key?: string; bubbles?: boolean; cancelable?: boolean } = {}) {
    super(type, { bubbles: init.bubbles ?? false, cancelable: init.cancelable ?? true });
    this.key = init.key ?? "";
  }
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function sampleAreaData(): AirspaceFile {
  return {
    edition: "2026-12-24",
    bounds: { s: 33, n: 35, w: -113, e: -111 },
    ground: 1135,
    charts: { sectional: "sectional.webp" },
    dem: { url: "dem.bin", nx: 2, ny: 2 },
    plates: true,
    airports: [
      {
        id: "KPHX",
        faaId: "PHX",
        name: "Phoenix Sky Harbor Intl",
        lat: 33.434,
        lon: -112.012,
        elev: 1135,
        variation: 10,
        procedures: [{ type: "SID", name: "EAGUL6" }],
        diagram: { url: "diagram.webp", bounds: { s: 33.42, n: 33.45, w: -112.03, e: -111.99 } },
      },
      {
        id: "KPRC",
        faaId: "PRC",
        name: "Prescott Regional",
        lat: 34.654,
        lon: -112.419,
        elev: 5045,
        variation: 10.5,
        procedures: [{ type: "IAP", name: "ILS RWY 21L" }],
      },
      {
        id: "0AZ0",
        faaId: "0AZ0",
        name: "Desert Ranch Private",
        lat: 33.85,
        lon: -112.15,
        elev: 2100,
        use: "private",
        ppr: true,
        procedures: [],
      },
      {
        id: "AZ11",
        faaId: "AZ11",
        name: "Banner Medical Heliport",
        lat: 33.7,
        lon: -112.3,
        elev: 1150,
        facility: "heliport",
        use: "private",
        procedures: [],
      },
      {
        id: "KLUF",
        faaId: "LUF",
        name: "Luke AFB",
        lat: 33.535,
        lon: -112.383,
        elev: 1085,
        use: "military",
        procedures: [],
      },
    ],
    airways: [],
    waypoints: [{ name: "HOMRR", lat: 34.1, lon: -112.2, ft: 7000 }],
    areas: [
      {
        id: "phx-class-b",
        kind: "B",
        name: "PHOENIX CLASS B",
        floor: 0,
        ceiling: 10000,
        floorRef: "SFC",
        ceilRef: "MSL",
        rings: [
          [
            [33.3, -112.2],
            [33.3, -111.8],
            [33.6, -111.8],
            [33.6, -112.2],
          ],
        ],
      },
    ],
  };
}

function makeMockView() {
  const overlays: (RouteSceneInput | null)[] = [];
  const emphases: (readonly string[] | null)[] = [];
  let tapHandler: Parameters<View["tap"]>[0] = null;
  let tapCalls = 0;
  let focusCalls = 0;
  let frameCalls = 0;
  let flyLines: (unknown[] | null)[] = [];

  const view: View = {
    dem: () => null,
    maxDem: () => null,
    obstacles: async () => {},
    setA11y: () => {},
    raise: () => {},
    exaggerate: () => {},
    tags: () => {},
    orbit: () => {},
    zoom: () => {},
    pan: () => {},
    raiseArea: () => {},
    raisedAreas: () => ["phx-class-b"],
    apply: async () => {},
    timeline: () => {},
    camera: () => ({ azimuth: 0, tilt: 35, distance: 30, target: [33.4, -112.0] }),
    tap: (fn) => {
      tapCalls++;
      tapHandler = fn;
    },
    onScreen: () => [],
    focus: () => {},
    numbers: () => {},
    preload: () => {},
    hints: () => {},
    setRouteOverlay: (input) => overlays.push(input),
    setRouteEmphasis: (ids) => emphases.push(ids),
    focusPoint: () => {
      focusCalls++;
    },
    frameRoute: () => {
      frameCalls++;
    },
    flyLine: (line) => {
      flyLines.push(line);
    },
    dispose: () => {},
  };

  return {
    view,
    overlays,
    emphases,
    getTapHandler: () => tapHandler,
    getTapCalls: () => tapCalls,
    getFocusCalls: () => focusCalls,
    getFrameCalls: () => frameCalls,
    flyLines,
  };
}

async function withFakeDomAsync<T>(fn: (doc: FakeDocument, win: FakeWindow) => Promise<T>): Promise<T> {
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevKeyboardEvent = (globalThis as Record<string, unknown>).KeyboardEvent;
  const prevMatchMedia = (globalThis as Record<string, unknown>).matchMedia;
  const prevLocation = (globalThis as Record<string, unknown>).location;
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  const doc = new FakeDocument();
  const win = new FakeWindow();
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).window = win;
  if (typeof prevKeyboardEvent === "undefined") {
    (globalThis as Record<string, unknown>).KeyboardEvent = FakeKeyboardEvent;
  }
  (globalThis as Record<string, unknown>).matchMedia = () => Object.assign(new FakeEventTarget(), { matches: false });
  (globalThis as Record<string, unknown>).location = { href: "https://skycake.app/viewer/?area=phoenix" };
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  try {
    return await fn(doc, win);
  } finally {
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).matchMedia = prevMatchMedia;
    (globalThis as Record<string, unknown>).location = prevLocation;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
  }
}

function withFakeDom<T>(fn: (doc: FakeDocument, win: FakeWindow) => T): T {
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevKeyboardEvent = (globalThis as Record<string, unknown>).KeyboardEvent;
  const prevMatchMedia = (globalThis as Record<string, unknown>).matchMedia;
  const prevLocation = (globalThis as Record<string, unknown>).location;
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  const doc = new FakeDocument();
  const win = new FakeWindow();
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).window = win;
  if (typeof prevKeyboardEvent === "undefined") {
    (globalThis as Record<string, unknown>).KeyboardEvent = FakeKeyboardEvent;
  }
  (globalThis as Record<string, unknown>).matchMedia = () => Object.assign(new FakeEventTarget(), { matches: false });
  (globalThis as Record<string, unknown>).location = { href: "https://skycake.app/viewer/?area=phoenix" };
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  try {
    return fn(doc, win);
  } finally {
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).matchMedia = prevMatchMedia;
    (globalThis as Record<string, unknown>).location = prevLocation;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
  }
}

test("D-1 A: phone tab bar has 5 standard tabs (Route replaces Diagram) and Diagram moves cleanly into View sheet while desktop rail keeps both", async () => {
  await withFakeDomAsync(async () => {
    const fig = new FakeElement("figure");
    const viewEl = new FakeElement("div");
    viewEl.className = "view";
    fig.append(viewEl);

    const mock = makeMockView();
    const ac = new AbortController();
    const ctx: Context = {
      fig: fig as unknown as HTMLElement,
      view: mock.view,
      data: sampleAreaData(),
      first: {},
      airport: "KPHX",
      labels: LABELS,
      url: (p) => `https://example.test/${p}`,
      procedures: async () => [],
      startScale: 1,
      close: () => {},
      a11y: false,
      signal: ac.signal,
    };

    await freeRoam(ctx);

    const nav = fig.querySelector(".sc-tabs")!;
    assert.ok(nav, "phone tab bar must exist");
    const standardTabs = nav
      .querySelectorAll(".sc-tab")
      .filter((t) => !t.classList.contains("sc-inview-tab"));
    assert.equal(standardTabs.length, 5, "phone tab bar must stay strictly at 5 standard tabs");
    const tabLabels = standardTabs.map((t) => t.textContent.trim());
    assert.deepEqual(tabLabels, ["airspace", "route", "procedure", "view", "plate"]);

    // Diagram lives inside the phone View sheet with full a11y label & state parity.
    const viewSheet = fig.querySelector(".sc-vs")!;
    const viewDiagram = viewSheet.querySelector(".sc-vs-diagram")!;
    assert.ok(viewDiagram, "Diagram toggle must live inside the phone View sheet");
    assert.equal(viewDiagram.getAttribute("aria-disabled"), "false");
    assert.equal(viewDiagram.getAttribute("aria-pressed"), "false");
    assert.match(viewDiagram.getAttribute("aria-label") ?? "", /^diagram:/);

    // Desktop tool rail keeps both Route and Diagram buttons.
    const rail = fig.querySelector(".sc-rail")!;
    const railTools = rail.querySelectorAll(".sc-tool").map((b) => b.textContent);
    assert.ok(railTools.some((t) => t.includes("route")), "desktop rail must have Route button");
    assert.ok(railTools.some((t) => t.includes("diagram")), "desktop rail must keep Diagram button");

    ac.abort();
  });
});

test("D-2 B & D-5 B: Add Point defaults OFF, inserts snapped/custom points when ON, and closing/clearing restores normal airspace & inspection", () => {
  withFakeDom(() => {
    const fig = new FakeElement("figure");
    const mock = makeMockView();
    const data = sampleAreaData();
    const store = memoryStorage();

    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data,
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
      },
      { storage: store, areaId: "phoenix" },
    );

    // Default state: Add Point is OFF, view.tap() was NOT hijacked.
    assert.equal(planner.isAddPointMode(), false);
    assert.equal(mock.getTapHandler(), null);

    // Open Route Planner and turn ON Add Point.
    planner.setOpen(true);
    planner.setAddPointMode(true);
    assert.equal(planner.isAddPointMode(), true);
    assert.equal(planner.pickBanner.hidden, false);
    assert.ok(mock.getTapHandler(), "enabling Add Point must register map tap handler");

    // Tap near KPHX -> snaps to KPHX.
    mock.getTapHandler()!({ area: "phx-class-b", at: [33.435, -112.011] });
    // Tap far from any facility -> creates custom point.
    mock.getTapHandler()!({ area: null, at: [34.2, -111.5] });

    assert.equal(planner.getPlan().points.length, 2);
    assert.equal(planner.getPlan().points[0].id, "KPHX");
    assert.equal(planner.getPlan().points[1].kind, "custom");

    // D-5: Active route in open Route Planner emphasizes airspace.
    const lastOverlay = mock.overlays[mock.overlays.length - 1];
    assert.ok(lastOverlay);
    assert.equal(lastOverlay.emphasizeAirspace, true);

    // Closing Route Planner turns OFF Add Point, restores view.tap(null), and restores D-5 airspace emphasis!
    planner.setOpen(false);
    assert.equal(planner.isAddPointMode(), false);
    assert.equal(mock.getTapHandler(), null);
    assert.equal(mock.emphases[mock.emphases.length - 1], null, "closing Route Planner must restore normal airspace");

    // Reopen and Clear -> calls setRouteOverlay(null).
    planner.setOpen(true);
    planner.clearRoute();
    assert.equal(planner.getPlan().points.length, 0);
    assert.equal(mock.overlays[mock.overlays.length - 1], null, "clearing route must clear 3D overlay and restore airspace");

    planner.destroy();
  });
});

test("D-3 Modified B: facility search & snapMapPoint default to public airports only and emit unmistakable access badges", () => {
  const data = sampleAreaData();

  // Private strip at (33.85, -112.15) must NOT snap under default public-only filter.
  const defaultSnap = snapMapPoint(33.85, -112.15, data);
  assert.equal(defaultSnap.kind, "custom");

  // With includePrivate: true, snaps to 0AZ0 with Private (PPR) badge and warning.
  const privateSnap = snapMapPoint(33.85, -112.15, data, { includePrivate: true });
  assert.equal(privateSnap.id, "0AZ0");
  assert.deepEqual(facilityBadgesOf(privateSnap), ["Private (PPR)"]);
  assert.ok(privateSnap.accessWarning?.includes("private-use"));

  // Private heliport requires BOTH includePrivate and includeHeliports.
  const heliOnly = snapMapPoint(33.7, -112.3, data, { includeHeliports: true });
  assert.equal(heliOnly.kind, "custom");
  const heliBoth = snapMapPoint(33.7, -112.3, data, { includePrivate: true, includeHeliports: true });
  assert.equal(heliBoth.id, "AZ11");
  assert.deepEqual(facilityBadgesOf(heliBoth), ["Private", "Heliport"]);
});

test("D-4 B & D-6 B: Navlog renders climb/cruise/descent + no-solution banner; SVG profile renders pure DOM illustrative climb & conflicts with zero innerHTML", () => {
  withFakeDom(() => {
    const fig = new FakeElement("figure");
    const mock = makeMockView();
    const data = sampleAreaData();
    const store = memoryStorage();

    // Unsolvable headwind plan (windKt 140 >= climb/cruise TAS).
    const noSolPlan: RoutePlan = {
      points: [
        { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
        { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
      ],
      rules: "vfr",
      cruiseFt: 7500,
      tasKt: 115,
      windDirDeg: 345,
      windKt: 140,
      gph: 8.5,
      performance: { ...DEFAULT_ROUTE_PERFORMANCE },
    };

    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data,
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
      },
      { storage: store, initialRoute: noSolPlan },
    );

    planner.setOpen(true);
    const panelEl = planner.panel as unknown as FakeElement;
    assert.match(panelEl.textContent, /No solution \(headwind >= TAS\)/, "must honestly surface noSolution banner");
    assert.match(panelEl.textContent, /Not for navigation\. Terrain profile is not an obstacle check\./);

    // Pure DOM SVG vertical profile with D-6 illustrative climb & terrain conflict.
    const normalPlan: RoutePlan = { ...noSolPlan, windKt: 10 };
    const { crossings, profile } = sampleRouteCrossings(normalPlan, data, null);
    const geom = buildRouteProfileGeometry(
      profile,
      crossings,
      { width: 380, height: 196, padLeft: 52, padRight: 12, padTop: 14, padBottom: 24 },
      {
        illustrativeClimb: {
          label: ILLUSTRATIVE_CLIMB_LABEL,
          illustrative: true,
          climbRateFpm: 700,
          climbGsKt: 80,
          gradientFtPerNm: 525,
          noSolution: false,
          points: [
            { nm: 0, lat: 33.434, lon: -112.012, altFt: 1135, terrainFt: 1135, clearanceFt: 0, conflict: false },
            { nm: 5, lat: 33.52, lon: -112.05, altFt: 3500, terrainFt: 3200, clearanceFt: 300, conflict: true },
          ],
          hasTerrainConflict: true,
          unknownConstraintFixes: ["FIX1"],
        },
      },
    );

    let selected = false;
    const svg = buildProfileSvg(geom, profile.samples, {
      onSelect: () => {
        selected = true;
      },
    }) as unknown as FakeElement;
    assert.ok(svg.querySelector(".sc-rp-planned"), "SVG must render planned vertical path");
    assert.ok(svg.querySelector(".sc-rp-terrain"), "SVG must render terrain fill");
    assert.ok(svg.querySelector(".sc-rp-illustrative"), "SVG must render separate D-6 illustrative climb polyline");
    assert.ok(svg.querySelector(".sc-rp-conflict-dot"), "SVG must render terrain conflict marker on illustrative climb");
    svg.dispatchEvent({ type: "click", clientX: 200 } as unknown as Event);
    assert.equal(selected, true, "clicking profile SVG must trigger camera focus callback");

    planner.destroy();
  });
});

test("Offline save/load, ?route= URL boot (valid & malformed), and zero innerHTML CSP invariant", async () => {
  const uiSrc = readFileSync(new URL("./route-ui.ts", import.meta.url), "utf8");
  const sceneSrc = readFileSync(new URL("./route-scene.ts", import.meta.url), "utf8");
  assert.doesNotMatch(uiSrc, /\.innerHTML\s*=/, "route-ui.ts must never assign innerHTML");
  assert.doesNotMatch(sceneSrc, /\.innerHTML\s*=/, "route-scene.ts must never assign innerHTML");

  // ?route= URL round-trip & malformed rejection.
  const plan: RoutePlan = {
    points: [
      { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
      { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
    ],
    rules: "ifr",
    cruiseFt: 8000,
    tasKt: 155,
    windDirDeg: 270,
    windKt: 15,
    gph: 13.5,
    performance: { ...DEFAULT_ROUTE_PERFORMANCE, cruiseTasKt: 155, cruiseGph: 13.5 },
  };
  const encoded = encodeRouteParam(plan);
  const decoded = decodeRouteParam(encoded);
  assert.ok(decoded);
  assert.equal(decoded.points.length, 2);
  assert.equal(decoded.cruiseFt, 8000);
  assert.equal(decodeRouteParam("%%%not-valid-base64%%%"), null);

  await withFakeDomAsync(async () => {
    const fig = new FakeElement("figure");
    const viewEl = new FakeElement("div");
    viewEl.className = "view";
    fig.append(viewEl);
    const mock = makeMockView();
    const ac = new AbortController();

    // Boot freeRoam with decoded ?route= initialRoute -> opens Route Planner automatically and frames route!
    await freeRoam({
      fig: fig as unknown as HTMLElement,
      view: mock.view,
      data: sampleAreaData(),
      first: {},
      airport: null,
      labels: LABELS,
      url: (p) => `https://example.test/${p}`,
      procedures: async () => [],
      startScale: 1,
      close: () => {},
      a11y: false,
      signal: ac.signal,
      initialRoute: decoded,
      areaId: "phoenix",
    });

    assert.equal(fig.classList.contains("sc-open-route"), true, "initialRoute (?route=) must open Route Planner on boot");
    assert.ok(mock.getFrameCalls() >= 1, "initialRoute boot must frame the route in 3D");
    ac.abort();
  });

  // Offline save/load inside createRoutePlanner with custom StorageLike.
  withFakeDom(() => {
    const fig = new FakeElement("figure");
    const mock = makeMockView();
    const store = memoryStorage();
    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: sampleAreaData(),
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
      },
      { storage: store, areaId: "phoenix", initialRoute: plan },
    );

    planner.setOpen(true);
    const panelEl = planner.panel as unknown as FakeElement;
    const savedTabBtn = panelEl.querySelectorAll(".sc-rp-tab")[3];
    savedTabBtn.click();
    const form = panelEl.querySelectorAll("form").find((f) => f.textContent.includes("Save offline"));
    assert.ok(form, "Saved tab must render offline save form");
    form.dispatchEvent({ type: "submit", preventDefault() {} });

    const saved = listSavedRoutes(store);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].areaId, "phoenix");
    assert.equal(saved[0].plan.points.length, 2);

    // Clear and reload from saved list.
    planner.clearRoute();
    assert.equal(planner.getPlan().points.length, 0);
    const loadBtn = panelEl.querySelector(".sc-rp-saved-load")!;
    loadBtn.click();
    assert.equal(planner.getPlan().points.length, 2);

    // Route walkthrough starts and exits cleanly, restoring Route panel.
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    try {
      planner.startWalkthrough();
      assert.equal(fig.classList.contains("sc-route-wt"), true);
      assert.ok(mock.flyLines.length >= 1 && Array.isArray(mock.flyLines[mock.flyLines.length - 1]));
      planner.stopWalkthrough();
      assert.equal(fig.classList.contains("sc-route-wt"), false);
      assert.equal(mock.flyLines[mock.flyLines.length - 1], null);
      assert.equal(planner.isOpen(), true, "exiting walkthrough must restore Route panel");
    } finally {
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
    }

    planner.destroy();
  });
});

test("D-6 B: Procedure join in Route Planner surfaces unconstrained SID illustrative climb warning cleanly", async () => {
  const sid: Procedure = {
    airport: "KPHX",
    type: "SID",
    name: "EAGUL6",
    course: null,
    glidepath: null,
    fafToMap: null,
    paths: [
      {
        seg: "common",
        pts: [
          [33.434, -112.012, 1135],
          [33.6, -112.08, 1135],
        ],
      },
    ],
    fixes: [{ name: "EAGUL", lat: 33.6, lon: -112.08, ft: 1135, alt: null, role: null, seg: "common" }],
  };

  await withFakeDomAsync(async () => {
    const fig = new FakeElement("figure");
    const mock = makeMockView();
    const store = memoryStorage();
    const plan: RoutePlan = {
      points: [
        { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
        { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
      ],
      rules: "ifr",
      cruiseFt: 9000,
      tasKt: 115,
      windDirDeg: 0,
      windKt: 0,
      gph: 8.5,
    };

    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: sampleAreaData(),
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async (apt) => (apt === "KPHX" ? [sid] : []),
        startScale: 1,
        a11y: false,
      },
      { storage: store, initialRoute: plan },
    );

    planner.setOpen(true);
    const panelEl = planner.panel as unknown as FakeElement;
    const selects = panelEl.querySelectorAll("select");
    const sidSelect = selects.find((s) => s.getAttribute("aria-label") === "Departure procedure (SID)")!;
    assert.ok(sidSelect);
    sidSelect.value = "EAGUL6";
    sidSelect.dispatchEvent({ type: "change" });
    await new Promise((r) => setTimeout(r, 10));

    assert.match(panelEl.textContent, /Illustrative climb profile \(not a published constraint\)/);
    assert.match(panelEl.textContent, /EAGUL/);
    planner.destroy();
  });
});

test("M-1: Route walkthrough synchronizes open/sc-open-route/aria-pressed, prevents overlapping sheets, and exits cleanly on Escape", async () => {
  await withFakeDomAsync(async () => {
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    const fig = new FakeElement("figure");
    const viewEl = new FakeElement("div");
    viewEl.className = "view";
    fig.append(viewEl);
    const mock = makeMockView();
    const ac = new AbortController();

    const plan: RoutePlan = {
      points: [
        { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
        { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
      ],
      rules: "vfr",
      cruiseFt: 7500,
      tasKt: 115,
      windDirDeg: 0,
      windKt: 0,
      gph: 8.5,
    };

    try {
      await freeRoam({
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: sampleAreaData(),
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
        signal: ac.signal,
        initialRoute: plan,
      });

      const routeTab = fig.querySelectorAll(".sc-tab").find((b) => b.textContent.includes(LABELS.routeTab))!;
      const airspaceTab = fig.querySelectorAll(".sc-tab").find((b) => b.textContent.includes(LABELS.airspace))!;
      const routeRail = fig.querySelectorAll(".sc-tool").find((b) => b.textContent.includes(LABELS.routeTab))!;
      const flyBtn = fig.querySelectorAll(".sc-rp-btn").find((b) => b.textContent === "Fly route")!;
      assert.equal(fig.classList.contains("sc-open-route"), true);
      assert.equal(routeTab.getAttribute("aria-pressed"), "true");
      assert.equal(routeRail.getAttribute("aria-pressed"), "true");

      // Enter walkthrough: Route panel hides AND sc-open-route + aria-pressed synchronize to false.
      flyBtn.click();
      assert.equal(fig.classList.contains("sc-route-wt"), true);
      assert.equal(fig.classList.contains("sc-open-route"), false);
      assert.equal(routeTab.getAttribute("aria-pressed"), "false");
      assert.equal(routeRail.getAttribute("aria-pressed"), "false");

      // Pressing Escape during walkthrough exits cleanly and restores Route panel state.
      fig.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} } as unknown as Event);
      assert.equal(fig.classList.contains("sc-route-wt"), false);
      assert.equal(fig.classList.contains("sc-open-route"), true);
      assert.equal(routeTab.getAttribute("aria-pressed"), "true");
      assert.equal(routeRail.getAttribute("aria-pressed"), "true");

      // Re-enter walkthrough, then open Airspace sheet: walkthrough stops cleanly with zero overlap!
      flyBtn.click();
      assert.equal(fig.classList.contains("sc-route-wt"), true);
      airspaceTab.click();
      assert.equal(fig.classList.contains("sc-route-wt"), false, "opening Airspace sheet must stop active route walkthrough");
      assert.equal(fig.querySelector(".sc-rp-walkthrough")!.hidden, true, "walkthrough bar must hide when Airspace sheet opens");
      assert.equal(fig.classList.contains("sc-open-kinds"), true);
      assert.equal(fig.classList.contains("sc-open-route"), false);
      assert.equal(airspaceTab.getAttribute("aria-pressed"), "true");
      assert.equal(routeTab.getAttribute("aria-pressed"), "false");

      // Escape closes the Airspace sheet cleanly.
      fig.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} } as unknown as Event);
      assert.equal(fig.classList.contains("sc-open-kinds"), false);
      assert.equal(airspaceTab.getAttribute("aria-pressed"), "false");
    } finally {
      ac.abort();
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
    }
  });
});

test("M-2: Stale async refreshProcedureJoins cannot resurrect a cleared, replaced, or destroyed route", async () => {
  const sid: Procedure = {
    airport: "KPHX",
    type: "SID",
    name: "EAGUL6",
    course: null,
    glidepath: null,
    fafToMap: null,
    paths: [{ seg: "common", pts: [[33.434, -112.012, 1135], [33.6, -112.08, 1135]] }],
    fixes: [{ name: "EAGUL", lat: 33.6, lon: -112.08, ft: 1135, alt: null, role: null, seg: "common" }],
  };

  await withFakeDomAsync(async () => {
    const resolvers: ((procs: Procedure[]) => void)[] = [];
    const fig = new FakeElement("figure");
    const mock = makeMockView();
    const store = memoryStorage();
    const plan: RoutePlan = {
      points: [
        { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
        { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
      ],
      rules: "ifr",
      cruiseFt: 9000,
      tasKt: 115,
      windDirDeg: 0,
      windKt: 0,
      gph: 8.5,
    };

    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: sampleAreaData(),
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: () => new Promise<Procedure[]>((resolve) => resolvers.push(resolve)),
        startScale: 1,
        a11y: false,
      },
      { storage: store, initialRoute: plan },
    );

    planner.setOpen(true);
    const panelEl = planner.panel as unknown as FakeElement;
    const sidSelect = panelEl.querySelectorAll("select").find((s) => s.getAttribute("aria-label") === "Departure procedure (SID)")!;
    sidSelect.value = "EAGUL6";
    sidSelect.dispatchEvent({ type: "change" });
    assert.equal(resolvers.length, 1);

    // Clear route while SID fetch is still in flight.
    planner.clearRoute();
    const overlaysAfterClear = mock.overlays.length;
    assert.equal(mock.overlays[mock.overlays.length - 1], null);

    // Late resolution must be ignored (no route resurrection).
    resolvers.shift()!([sid]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(mock.overlays.length, overlaysAfterClear, "stale SID load after clearRoute must not update 3D overlay");
    assert.equal(planner.getPlan().points.length, 0);

    // Start another SID load, then destroy() (e.g. Back to quiz) before it resolves.
    planner.setPlan(plan);
    sidSelect.value = "EAGUL6";
    sidSelect.dispatchEvent({ type: "change" });
    assert.equal(resolvers.length, 1);
    planner.destroy();
    const overlaysAfterDestroy = mock.overlays.length;
    assert.equal(mock.overlays[mock.overlays.length - 1], null);

    resolvers.shift()!([sid]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(mock.overlays.length, overlaysAfterDestroy, "stale SID load after destroy() must never resurrect route");
  });
});

test("L-3: Route subTabBar sets aria-controls, roving tabindex, and supports Left/Right/Home/End keyboard navigation", async () => {
  await withFakeDomAsync(async () => {
    const fig = new FakeElement("figure");
    const mock = makeMockView();
    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: sampleAreaData(),
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
      },
      { storage: memoryStorage() },
    );

    const panelEl = planner.panel as unknown as FakeElement;
    const tabBar = panelEl.querySelector(".sc-rp-tabs")!;
    const tabs = panelEl.querySelectorAll(".sc-rp-tab");
    const panels = panelEl.querySelectorAll(".sc-rp-body");
    assert.equal(tabs.length, 4);
    assert.equal(panels.length, 4);

    for (let i = 0; i < 4; i++) {
      assert.equal(tabs[i].getAttribute("aria-controls"), panels[i].id, `tab ${i} aria-controls must match panel id`);
      assert.equal(panels[i].getAttribute("aria-labelledby"), tabs[i].id);
      assert.equal(tabs[i].getAttribute("tabindex"), i === 0 ? "0" : "-1");
    }

    let focused: FakeElement | null = null;
    for (const t of tabs) t.focus = () => { focused = t; };

    tabBar.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} } as unknown as Event);
    assert.equal(tabs[1].getAttribute("aria-selected"), "true");
    assert.equal(tabs[1].getAttribute("tabindex"), "0");
    assert.equal(tabs[0].getAttribute("tabindex"), "-1");
    assert.equal(panels[1].hidden, false);
    assert.equal(focused, tabs[1]);

    tabBar.dispatchEvent({ type: "keydown", key: "ArrowLeft", preventDefault() {} } as unknown as Event);
    assert.equal(tabs[0].getAttribute("aria-selected"), "true");
    assert.equal(focused, tabs[0]);

    tabBar.dispatchEvent({ type: "keydown", key: "ArrowLeft", preventDefault() {} } as unknown as Event);
    assert.equal(tabs[3].getAttribute("aria-selected"), "true", "ArrowLeft wraps from first tab to last");
    assert.equal(focused, tabs[3]);

    tabBar.dispatchEvent({ type: "keydown", key: "Home", preventDefault() {} } as unknown as Event);
    assert.equal(tabs[0].getAttribute("aria-selected"), "true");
    assert.equal(focused, tabs[0]);

    tabBar.dispatchEvent({ type: "keydown", key: "End", preventDefault() {} } as unknown as Event);
    assert.equal(tabs[3].getAttribute("aria-selected"), "true");
    assert.equal(focused, tabs[3]);

    planner.destroy();
  });
});

test("RP3a-01 & RP3a-04: SVG X-axis edge anchors prevent right-edge clipping and route placeholder adapts to loaded region", async () => {
  await withFakeDomAsync(async () => {
    // RP3a-04: Region-valid placeholders for Denver, Alaska, and Phoenix
    const denverData: Pick<AirspaceFile, "airports"> = {
      airports: [
        { id: "KDEN", name: "Denver Intl", lat: 39.8617, lon: -104.6732, elev: 5434, procedures: [{ type: "IAP", name: "ILS 16R" }, { type: "SID", name: "DEN1" }] },
        { id: "KAPA", name: "Centennial", lat: 39.5701, lon: -104.8493, elev: 5885, procedures: [{ type: "IAP", name: "ILS 35R" }] },
        { id: "KBKF", name: "Buckley SFB", lat: 39.7017, lon: -104.7517, elev: 5663, use: "military", procedures: [{ type: "IAP", name: "ILS 32" }] },
      ],
    };
    assert.equal(routePlaceholderExample(denverData), "e.g. KDEN KAPA");

    const alaskaData: Pick<AirspaceFile, "airports"> = {
      airports: [
        { id: "PANC", name: "Ted Stevens Anchorage", lat: 61.1743, lon: -149.9964, elev: 152, procedures: [{ type: "IAP", name: "ILS 7R" }, { type: "SID", name: "ANC1" }] },
        { id: "PAFA", name: "Fairbanks Intl", lat: 64.8151, lon: -147.8563, elev: 439, procedures: [{ type: "IAP", name: "ILS 2L" }] },
      ],
    };
    assert.equal(routePlaceholderExample(alaskaData), "e.g. PANC PAFA");
    assert.equal(routePlaceholderExample({ airports: [] }), "e.g. DEP DEST");

    // Verify mounted Route Planner in Denver uses Denver placeholder (never hardcoded KPHX).
    const fig = new FakeElement("figure");
    const mock = makeMockView();
    const denverArea: AirspaceFile = {
      ...sampleAreaData(),
      airports: denverData.airports,
    };
    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: denverArea,
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
      },
      { storage: memoryStorage() },
    );
    const panelEl = planner.panel as unknown as FakeElement;
    const typedInput = panelEl.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === "Typed route string")!;
    assert.equal(typedInput.getAttribute("placeholder"), "e.g. KDEN KAPA");
    assert.doesNotMatch(panelEl.textContent, /KPHX/, "Denver panel must not hardcode KPHX in placeholder or empty hint");
    planner.destroy();

    // RP3a-01: SVG X-axis first tick uses start anchor and final tick uses end anchor.
    const data = sampleAreaData();
    const plan: RoutePlan = {
      points: [
        { id: "KPHX", name: "KPHX", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
        { id: "KPRC", name: "KPRC", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
      ],
      rules: "vfr",
      cruiseFt: 7500,
      tasKt: 115,
      windDirDeg: 0,
      windKt: 0,
      gph: 8.5,
    };
    const { crossings, profile } = sampleRouteCrossings(plan, data, null);
    const geom = buildRouteProfileGeometry(profile, crossings, {
      width: 380,
      height: 196,
      padLeft: 52,
      padRight: 20,
      padTop: 14,
      padBottom: 24,
    });
    const svg = buildProfileSvg(geom, profile.samples) as unknown as FakeElement;
    const xLabels = svg.querySelectorAll(".sc-rp-axis-x");
    assert.ok(xLabels.length >= 2);
    assert.equal(xLabels[0].getAttribute("text-anchor"), "start");
    assert.equal(xLabels[xLabels.length - 1].getAttribute("text-anchor"), "end");
  });
});

test("RP4b-02: Clicking Fly route focuses walkthrough bar and Escape on document.body/window exits cleanly with zero leaked listeners", async () => {
  await withFakeDomAsync(async (doc, win) => {
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    const fig = new FakeElement("figure");
    doc.body.append(fig);
    const mock = makeMockView();
    const plan: RoutePlan = {
      points: [
        { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
        { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
      ],
      rules: "vfr",
      cruiseFt: 7500,
      tasKt: 115,
      windDirDeg: 0,
      windKt: 0,
      gph: 8.5,
    };

    const planner = createRoutePlanner(
      {
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: sampleAreaData(),
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
      },
      { storage: memoryStorage(), initialRoute: plan },
    );

    try {
      fig.append(
        planner.panel as unknown as FakeElement,
        planner.pickBanner as unknown as FakeElement,
        planner.walkthroughBar as unknown as FakeElement,
      );
      planner.setOpen(true);
      const panelEl = planner.panel as unknown as FakeElement;
      const wtBar = planner.walkthroughBar as unknown as FakeElement;
      const flyBtn = panelEl.querySelectorAll(".sc-rp-btn").find((b) => b.textContent === "Fly route")!;
      assert.ok(flyBtn);
      assert.equal(win.listeners.length, 0);

      // Click "Fly route" -> hides Route panel, unhides walkthrough bar, moves focus into walkthrough bar, attaches scoped window listener.
      flyBtn.click();
      assert.equal(planner.isWalkthroughActive(), true);
      assert.equal(planner.isOpen(), false);
      assert.equal(wtBar.hidden, false);
      assert.ok(doc.activeElement && wtBar.contains(doc.activeElement), "focus must move into visible walkthrough bar");
      assert.equal(win.listeners.filter((l) => l.type === "keydown").length, 1, "scoped window keydown listener must be attached");

      // Simulate focus dropping to document.body and pressing Escape -> bubbles to window and exits walkthrough cleanly!
      doc.body.focus();
      const escEv = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
      doc.body.dispatchEvent(escEv);

      assert.equal(planner.isWalkthroughActive(), false, "Escape on document.body must exit walkthrough");
      assert.equal(wtBar.hidden, true);
      assert.equal(planner.isOpen(), true, "exiting walkthrough via Escape must restore Route panel");
      assert.equal(mock.flyLines[mock.flyLines.length - 1], null);
      assert.equal(win.listeners.filter((l) => l.type === "keydown").length, 0, "scoped window keydown listener must be cleaned up on exit");

      // Start walkthrough again and destroy() -> zero leaked window listeners.
      flyBtn.click();
      assert.equal(win.listeners.filter((l) => l.type === "keydown").length, 1);
      planner.destroy();
      assert.equal(win.listeners.filter((l) => l.type === "keydown").length, 0, "destroy() must abort scoped window keydown listener");
    } finally {
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
    }
  });
});

test("RP4b-03: Opening View or Procedures phone sheet while route walkthrough is active stops walkthrough cleanly with zero overlap", async () => {
  await withFakeDomAsync(async (doc, win) => {
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    const fig = new FakeElement("figure");
    const viewEl = new FakeElement("div");
    viewEl.className = "view";
    fig.append(viewEl);
    doc.body.append(fig);
    const mock = makeMockView();
    const ac = new AbortController();

    const plan: RoutePlan = {
      points: [
        { id: "KPHX", name: "Phoenix Sky Harbor", lat: 33.434, lon: -112.012, kind: "airport", elevFt: 1135 },
        { id: "KPRC", name: "Prescott Regional", lat: 34.654, lon: -112.419, kind: "airport", elevFt: 5045 },
      ],
      rules: "vfr",
      cruiseFt: 7500,
      tasKt: 115,
      windDirDeg: 0,
      windKt: 0,
      gph: 8.5,
    };

    try {
      await freeRoam({
        fig: fig as unknown as HTMLElement,
        view: mock.view,
        data: sampleAreaData(),
        first: {},
        airport: null,
        labels: LABELS,
        url: (p) => p,
        procedures: async () => [],
        startScale: 1,
        a11y: false,
        signal: ac.signal,
        initialRoute: plan,
      });

      const viewTab = fig.querySelectorAll(".sc-tab").find((b) => b.textContent.trim() === LABELS.viewTab)!;
      const procTab = fig.querySelectorAll(".sc-tab").find((b) => b.textContent.trim() === LABELS.procedureTab)!;
      const routeTab = fig.querySelectorAll(".sc-tab").find((b) => b.textContent.trim() === LABELS.routeTab)!;
      const wtBar = fig.querySelector(".sc-rp-walkthrough")!;
      const flyBtn = fig.querySelectorAll(".sc-rp-btn").find((b) => b.textContent === "Fly route")!;

      // Start walkthrough, then tap View tab -> stops walkthrough, hides .sc-rp-walkthrough, opens .sc-vs with zero overlap.
      flyBtn.click();
      assert.equal(fig.classList.contains("sc-route-wt"), true);
      assert.equal(wtBar.hidden, false);

      viewTab.click();
      assert.equal(fig.classList.contains("sc-open-view"), true, "View sheet must open");
      assert.equal(fig.classList.contains("sc-route-wt"), false, "opening View sheet must exit active route walkthrough");
      assert.equal(fig.classList.contains("sc-open-route"), false, "Route panel must not reopen over View sheet");
      assert.equal(wtBar.hidden, true, ".sc-rp-walkthrough must be hidden so it never overlaps .sc-vs");
      assert.equal(mock.flyLines[mock.flyLines.length - 1], null);
      assert.equal(win.listeners.filter((l) => l.type === "keydown").length, 0);

      // Re-open Route, start walkthrough again, then tap Procedures tab -> stops walkthrough cleanly as well.
      routeTab.click();
      assert.equal(fig.classList.contains("sc-open-route"), true);
      flyBtn.click();
      assert.equal(fig.classList.contains("sc-route-wt"), true);
      assert.equal(wtBar.hidden, false);

      procTab.click();
      assert.equal(fig.classList.contains("sc-open-find"), true, "Procedures search sheet must open");
      assert.equal(fig.classList.contains("sc-route-wt"), false, "opening Procedures must exit active route walkthrough");
      assert.equal(wtBar.hidden, true, ".sc-rp-walkthrough must hide when Procedures opens");
      assert.equal(win.listeners.filter((l) => l.type === "keydown").length, 0);
    } finally {
      ac.abort();
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
    }
  });
});
