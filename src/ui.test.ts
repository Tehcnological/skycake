import assert from "node:assert/strict";
import { test } from "node:test";
import type { AirspaceFile } from "./airspace.js";
import { freeRoam, type Context } from "./freeroam.js";
import { LABELS, mount } from "./ui.js";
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
  dispatchEvent(_e: Event): boolean {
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
  checked = false;
  value = "";
  title = "";
  textContent = "";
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
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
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
  querySelector(sel: string): FakeElement | null {
    const cls = sel.startsWith(".") ? sel.slice(1) : null;
    for (const c of this.children) {
      if (!(c instanceof FakeElement)) continue;
      if (cls && c.classList.contains(cls)) return c;
      const found = c.querySelector(sel);
      if (found) return found;
    }
    return null;
  }
  contains(node: unknown): boolean {
    if (node === this) return true;
    for (const c of this.children) if (c instanceof FakeElement && c.contains(node)) return true;
    return false;
  }
  focus() {}
  getBoundingClientRect() {
    return { top: 0, bottom: 500, left: 0, right: 500, width: 500, height: 500 };
  }
}

class FakeDocument extends FakeEventTarget {
  documentElement = new FakeElement("html");
  activeElement: FakeElement | null = null;
  fullscreenElement: FakeElement | null = null;
  createElement(tag: string) {
    return new FakeElement(tag);
  }
  createElementNS(_ns: string, tag: string) {
    return new FakeElement(tag);
  }
}

function stubView(): View {
  return {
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
    raisedAreas: () => [],
    apply: async () => {},
    timeline: () => {},
    camera: () => ({ azimuth: 0, tilt: 35, distance: 30, target: [33.4, -112.0] }),
    tap: () => {},
    onScreen: () => [],
    focus: () => {},
    numbers: () => {},
    preload: () => {},
    hints: () => {},
    setRouteOverlay: () => {},
    setRouteEmphasis: () => {},
    focusPoint: () => {},
    frameRoute: () => {},
    flyLine: () => {},
    dispose: () => {},
  };
}

function sampleAreaData(): AirspaceFile {
  return {
    edition: "test",
    bounds: { s: 33, n: 34, w: -113, e: -111 },
    ground: 1100,
    charts: { sectional: "sectional.webp" },
    dem: { url: "dem.bin", nx: 2, ny: 2 },
    airports: [],
    airways: [],
    waypoints: [],
    areas: [],
  };
}

test("M4: freeRoam tears down document fullscreenchange and media-query change listeners when mount signal aborts", async () => {
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevMatchMedia = (globalThis as Record<string, unknown>).matchMedia;
  const doc = new FakeDocument();
  const mediaQueries: FakeEventTarget[] = [];

  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).matchMedia = () => {
    const mq = Object.assign(new FakeEventTarget(), { matches: false });
    mediaQueries.push(mq);
    return mq;
  };

  try {
    const fig = new FakeElement("figure");
    const viewEl = new FakeElement("div");
    viewEl.className = "view";
    fig.append(viewEl);

    const ac = new AbortController();
    const ctx: Context = {
      fig: fig as unknown as HTMLElement,
      view: stubView(),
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
    };

    await freeRoam(ctx);

    assert.ok(
      doc.listeners.some((l) => l.type === "fullscreenchange"),
      "freeRoam must register fullscreenchange on document",
    );
    assert.ok(
      mediaQueries.some((mq) => mq.listeners.some((l) => l.type === "change")),
      "freeRoam must register media-query change listener",
    );
    assert.equal(doc.documentElement.classList.contains("skycake-full"), true);

    // Remount/unmount aborts the mount controller: every external listener and root class must be torn down.
    ac.abort();

    assert.equal(
      doc.listeners.filter((l) => l.type === "fullscreenchange").length,
      0,
      "document fullscreenchange listener must be removed on unmount abort",
    );
    assert.equal(
      mediaQueries.reduce((n, mq) => n + mq.listeners.length, 0),
      0,
      "media-query change listener must be removed on unmount abort",
    );
    assert.equal(doc.documentElement.classList.contains("skycake-full"), false);
  } finally {
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).matchMedia = prevMatchMedia;
  }
});

test("M4: overlapping mount() calls abort the earlier mount before its first await and exit cleanly", async () => {
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevLocation = (globalThis as Record<string, unknown>).location;
  const prevMatchMedia = (globalThis as Record<string, unknown>).matchMedia;
  const prevFetch = globalThis.fetch;

  const doc = new FakeDocument();
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).location = { href: "https://example.test/" };
  (globalThis as Record<string, unknown>).matchMedia = () => Object.assign(new FakeEventTarget(), { matches: false });

  const signals: (AbortSignal | undefined)[] = [];
  const resolvers: (() => void)[] = [];
  globalThis.fetch = ((_input: unknown, init?: RequestInit) => {
    signals.push(init?.signal ?? undefined);
    return new Promise((_resolve, reject) => {
      const done = () => reject(new DOMException("aborted", "AbortError"));
      resolvers.push(done);
      init?.signal?.addEventListener("abort", done, { once: true });
    });
  }) as typeof fetch;

  try {
    const host = new FakeElement("div") as unknown as HTMLElement;
    // Start first mount, do not await yet.
    const firstMount = mount(host, { base: "data/phoenix/", close: () => {} });
    assert.equal(signals.length, 1);
    assert.equal(signals[0]?.aborted, false);

    // Overlapping second mount on the same host must abort the first mount immediately.
    const secondMount = mount(host, { base: "data/denver/", close: () => {} });
    assert.equal(signals.length, 2);
    assert.equal(signals[0]?.aborted, true, "first mount signal must be aborted before its first await completes");
    assert.equal(signals[1]?.aborted, false);

    // The superseded first mount must settle cleanly (not reject).
    await firstMount;

    // Clean up second mount by triggering a third abort or rejecting cleanly.
    const thirdMount = mount(host, { base: "data/boston/", close: () => {} });
    assert.equal(signals[1]?.aborted, true);
    await secondMount;

    // Abort the final pending mount cleanly via rejecting with AbortError on its own abort? Leave nothing dangling:
    resolvers[2]();
    await assert.rejects(thirdMount, /AbortError/);
  } finally {
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).location = prevLocation;
    (globalThis as Record<string, unknown>).matchMedia = prevMatchMedia;
    globalThis.fetch = prevFetch;
  }
});
