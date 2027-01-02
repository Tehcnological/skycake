// What a site embeds: mount() builds the view inside any element. The area's data loads at once; three.js and the
// chart only when the element comes into sight. Styles are in style.css, which the site loads.
import { KINDS, chartsOf, groundOf, type AirspaceFile, type Area, type ChartName, type Kind, type Mode } from "./airspace.js";
import type { Obstacle } from "./obstacles.js";
import type { ProcType, Procedure } from "./procedure.js";
import { tipSpot } from "./roam.js";
import { firstScene, type Scene } from "./scene.js";
import type { QuestionType } from "./generate.js";
import type { Quiz, QuizResult } from "./quiz.js";
import type { Walkthrough } from "./walkthrough.js";
import { STEPS, browserStorage, initial, store } from "./a11y.js";
import type { Context } from "./freeroam.js";
import type { RoutePlan } from "./route.js";

/** On-screen words. Each site can supply its own; these are placeholders. */
export type Labels = {
  kinds: Record<Kind, string>;
  groups: Record<ProcType, string>;
  airspace: string;
  search: string;
  airports: string;
  noMatches: string;
  remove: (name: string) => string;
  procedureTab: string;
  routeTab: string;
  viewTab: string;
  controls: string;
  diagram: string;
  obstacles: string;
  /** An obstacle's top and height, feet, pointed at. */
  obstacle: (msl: string, agl: string) => string;
  /** The legend for legs whose path depends on the airplane or on ATC. */
  conditional: string;
  tags: string;
  heightScale: (n: number) => string;
  /** The height button's name in words, on hover and on phones. */
  height: string;
  fullScreen: string;
  /** On phones: the map in the page opens full screen, and the tab bar closes it. */
  open: string;
  /** Walkthroughs and quizzes on a phone: the view in the page takes touches only after this is tapped. */
  wake: string;
  close: string;
  finalCourse: string;
  glidepath: string;
  fafToMap: string;
  floor700: string;
  view: string;
  /** Under the view: the charts shown and their edition. */
  caption: (edition: string, chart: ChartName) => string;
  /** The VFR/IFR button's name in words, and its text in each mode. */
  mode: string;
  modes: Record<Mode, string>;
  /** The chart button's name in words, and its text for each chart. */
  chart: string;
  charts: Record<ChartName, string>;
  /** The question card: the result words, the number question's button, the next button, and a revealed area's name and altitudes. */
  right: string;
  wrong: string;
  /** A first wrong answer: the card asks again (with the question's hint under it); the second answer reveals. */
  tryAgain: string;
  /** Right on the second try, which the score counts as wrong. */
  rightSecondTry: string;
  submit: string;
  continue: string;
  facts: (name: string, floor: string, ceiling: string) => string;
  /** After a wrong answer: the right one. */
  answerWas: (answer: string) => string;
  /** The walkthrough player: its buttons, the button that leaves into free roam, and the step count ("4/8"). */
  play: string;
  pause: string;
  back: string;
  next: string;
  explore: string;
  /** Free roam entered from a quiz: the button back to the question it left. */
  backToQuiz: string;
  stepOf: (n: number, total: number) => string;
  /** The quiz: the count (question n of total, right so far; practice: right of answered), the card's next button,
   * the end's score and its button for a new attempt, and what practice says when its filters leave nothing to ask. */
  count: (n: number, total: number, right: number) => string;
  practiceCount: (right: number, answered: number) => string;
  nextQuestion: string;
  again: string;
  result: (right: number, total: number) => string;
  nothing: string;
  /** Accessibility mode's own switch, when the site does not drive it. */
  a11y: string;
  /** A switch's value in words (the Tags button's). */
  on: string;
  off: string;
  /** The procedure plate panel: its title until a chart shows, its open button, the button that puts it beside the map
   * again from full screen, and its divider's name. */
  plate: string;
  plateOpen: string;
  split: string;
  resize: string;
  /** The panel's chart picker, the page arrows' names (the page each goes to), its Map / Plate / Split switch, the
   * chart's zoom buttons (accessibility mode), and what shows when a chart image fails to load. */
  plateChart: string;
  platePage: (n: number, of: number) => string;
  plateMap: string;
  platePlate: string;
  plateSplit: string;
  zoomIn: string;
  zoomOut: string;
  zoomFit: string;
  plateMissing: string;
  plateEmpty: string;
  /** Opens a chart that is the FAA's own PDF, in a new tab. */
  plateLink: string;
  /** The diagram control: its value with no airport, or one without a diagram; its hints and their notice. */
  diagramPick: string;
  diagramNone: string;
  diagramPickHint: string;
  diagramNoneHint: (airport: string) => string;
  /** Its value and hint where the diagram is the FAA's own PDF, opened in a new tab. */
  diagramPdf: string;
  diagramPdfHint: (airport: string) => string;
  diagramShow: (airport: string) => string;
  diagramHide: (airport: string) => string;
  /** An embedded view's loading screen: its words while loading, each step, and on failure. */
  loading: string;
  loadStep: (step: "terrain" | "chart" | "airspace" | "prepare") => string;
  powered: string;
  unavailable: string;
  retry: string;
  /** Accessibility mode: free roam's list of what is on the map, and the map in words (areas as `facts` gives them). */
  inView: string;
  /** Accessibility mode's find questions: the number field's name, and Skip (moves on without scoring). */
  number: string;
  skip: string;
  summary: (chart: string, areas: string[], procedures: string[]) => string;
  /** Accessibility mode's camera pad: each button's name; with Pan pressed the arrows move the map instead. */
  camera: { group: string; left: string; right: string; up: string; down: string; zoomIn: string; zoomOut: string; pan: string; panLeft: string; panRight: string; panUp: string; panDown: string };
  /** The generated questions' prompts and their Yes/No answers. */
  ask: {
    findArea: (name: string) => string;
    /** One piece of an area in many pieces, by the altitudes the chart prints (SFC, 5,000). */
    findPiece: (name: string, floor: string, ceiling: string) => string;
    findFix: (fix: string) => string;
    /** Tap a procedure's final approach fix, or its missed approach point, by role: the tags name the fixes only. */
    findFaf: (procedure: string) => string;
    findMap: (procedure: string) => string;
    floor: string;
    ceiling: string;
    cls: string;
    airplaneClass: string;
    clearance: string;
    radio: string;
    transponder: string;
    yes: string;
    no: string;
    altAt: (fix: string) => string;
    after: (fix: string) => string;
    faf: string;
    missed: string;
  };
};

export const LABELS: Labels = {
  kinds: { B: "Class B", C: "Class C", D: "Class D", E: "Class E", E700: "E 700 ft", EFLOOR: "E other floors", MODEC: "Mode C", TRSA: "TRSA", SFRA: "SFRA", SATR: "SATR", R: "Restricted", P: "Prohibited", W: "Warning", MOA: "MOA", A: "Alert", TFR: "TFR", NSA: "NSA", DC60: "91.161 area" },
  groups: { IAP: "approaches", STAR: "arrivals", SID: "departures" },
  airspace: "airspace",
  search: "airport or procedure",
  airports: "airports",
  noMatches: "no matches",
  remove: (name) => `remove ${name}`,
  procedureTab: "procedure",
  routeTab: "route",
  viewTab: "view",
  controls: "controls",
  diagram: "diagram",
  obstacles: "Obstacles 500+ ft",
  obstacle: (msl, agl) => `Obstacle ${msl} MSL, ${agl} AGL`,
  conditional: "conditional",
  tags: "tags",
  heightScale: (n) => `height scale ${n}×`,
  height: "height",
  fullScreen: "full screen",
  open: "open 3D view",
  wake: "tap to move the map",
  close: "close",
  finalCourse: "final course",
  glidepath: "glidepath",
  fafToMap: "FAF to MAP",
  floor700: "floor 700 AGL",
  view: "3D airspace. Arrow keys turn the view, plus and minus zoom.",
  caption: (edition, chart) => `FAA ${{ tac: "TAC and sectional", sectional: "sectional", area: "IFR area and low", low: "IFR low" }[chart]} ${edition} · not for navigation`,
  mode: "rules",
  modes: { vfr: "VFR", ifr: "IFR" },
  chart: "chart",
  charts: { tac: "TAC", sectional: "SEC", area: "AREA", low: "LOW" },
  // Walkthrough and quiz words are the site's to write (instrumentready.com supplies them through `labels`); their
  // defaults say Placeholder so any the site leaves out stand out on screen. Words free roam shows too are real.
  right: "Placeholder: Right",
  wrong: "Placeholder: Wrong",
  tryAgain: "Placeholder: Not quite. Try again.",
  rightSecondTry: "Placeholder: Right on the second try",
  submit: "Placeholder: Check",
  continue: "Placeholder: Continue",
  facts: (name, floor, ceiling) => `${name} · ${floor} to ${ceiling}`,
  answerWas: (answer) => `Placeholder: Answer: ${answer}`,
  play: "Placeholder: Play",
  pause: "Placeholder: Pause",
  back: "Placeholder: Back",
  next: "Placeholder: Next",
  explore: "Placeholder: Explore",
  backToQuiz: "Placeholder: Back to quiz",
  stepOf: (n, total) => `Placeholder: ${n}/${total}`,
  count: (n, total, right) => `Placeholder: ${n}/${total} · ${right}`,
  practiceCount: (right, answered) => `Placeholder: ${right}/${answered}`,
  nextQuestion: "Placeholder: Next",
  again: "Placeholder: Again",
  result: (right, total) => `Placeholder: ${right} of ${total}`,
  nothing: "Placeholder: Nothing to ask here",
  a11y: "accessibility mode",
  on: "on",
  off: "off",
  plate: "procedure plate",
  plateOpen: "plate",
  split: "split view",
  resize: "resize",
  plateChart: "chart",
  platePage: (n, of) => `page ${n} of ${of}`,
  plateMap: "map",
  platePlate: "plate",
  plateSplit: "split",
  zoomIn: "zoom in",
  zoomOut: "zoom out",
  zoomFit: "fit",
  plateMissing: "This chart did not load.",
  plateEmpty: "pick an airport or procedure to view its chart",
  plateLink: "open FAA chart",
  diagramPick: "pick",
  diagramNone: "none",
  diagramPickHint: "pick an airport to view its diagram",
  diagramNoneHint: (airport) => `${airport} has no FAA airport diagram`,
  diagramPdf: "PDF",
  diagramPdfHint: (airport) => `open ${airport} airport diagram, FAA PDF`,
  diagramShow: (airport) => `show ${airport} airport diagram`,
  diagramHide: (airport) => `hide ${airport} airport diagram`,
  loading: "loading…",
  loadStep: (step) => ({ terrain: "loading terrain…", chart: "loading charts…", airspace: "building airspace…", prepare: "preparing 3D view…" })[step],
  powered: "powered by skycake",
  unavailable: "chart unavailable",
  retry: "try again",
  inView: "in view",
  number: "Placeholder: Number",
  skip: "Placeholder: Skip",
  summary: (chart, areas, procedures) => `${chart}. Raised: ${areas.join("; ") || "none"}. Procedures: ${procedures.join("; ") || "none"}.`,
  camera: {
    group: "Camera",
    left: "Turn left",
    right: "Turn right",
    up: "Tilt up",
    down: "Tilt down",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    pan: "Pan",
    panLeft: "Move left",
    panRight: "Move right",
    panUp: "Move forward",
    panDown: "Move back",
  },
  ask: {
    findArea: (name) => `Placeholder: Tap the ${name}`,
    findPiece: (name, floor, ceiling) => `Placeholder: Tap the ${name} from ${floor} to ${ceiling}`,
    findFix: (fix) => `Placeholder: Tap ${fix}`,
    findFaf: (procedure) => `Placeholder: Tap the final approach fix of the ${procedure}`,
    findMap: (procedure) => `Placeholder: Tap the missed approach point of the ${procedure}`,
    floor: "Placeholder: What is the floor of the highlighted airspace?",
    ceiling: "Placeholder: What is its ceiling?",
    cls: "Placeholder: What class is the highlighted airspace?",
    airplaneClass: "Placeholder: What airspace is the airplane in?",
    clearance: "Placeholder: Does the pilot need an ATC clearance here?",
    radio: "Placeholder: Is two-way radio communication required here?",
    transponder: "Placeholder: Is an altitude-reporting transponder required here?",
    yes: "Placeholder: Yes",
    no: "Placeholder: No",
    altAt: (fix) => `Placeholder: What altitude is charted at ${fix}?`,
    after: (fix) => `Placeholder: Which fix comes after ${fix}?`,
    faf: "Placeholder: Which fix is the final approach fix?",
    missed: "Placeholder: Which fix starts the missed approach?",
  },
};

export type Options = {
  /** URL of the area's data folder, e.g. "/skycake/phoenix/". */
  base: string;
  /** What the view shows, in its header: the area's name and a note under it (skycake viewer: the current-through date). */
  title?: { name: string; note?: string };
  /** Free roam's first scene. Default: every type raised, the whole chart in view. */
  scene?: Scene;
  /** Shorthand for a first scene: types raised at first. */
  types?: Kind[];
  /** The airport current at first (search box, diagram). Default: none until an airport or procedure is picked. */
  airport?: string;
  /** Shorthand for a first scene: this approach (at `airport`, default KPHX) shown. */
  approach?: string;
  labels?: Omit<Partial<Labels>, "ask" | "camera"> & { ask?: Partial<Labels["ask"]>; camera?: Partial<Labels["camera"]> };
  /** For a standalone app: the view fills the window from the start, and its close button (phones: the Close tab;
   * desktop: in place of Full screen) calls this. */
  close?: () => void;
  /** The view's one job. "explore" (default): free roam. A walkthrough plays instead; its Explore button leaves into
   * free roam, and `next`, when given, is a link at its end (for example the topic's quiz). A quiz asks its items;
   * "practice" asks generated questions without end, of `types` (default all) within `kinds` and `airports`. */
  mode?: "explore" | { walkthrough: Walkthrough; next?: { label: string; href: string } } | QuizMode;
  /** A quiz calls this after each answer and at its end. skycake stores nothing; the site decides what to keep. */
  onResult?: (r: QuizResult) => void;
  /** Optional initial route plan (e.g. decoded from ?route=) to pre-populate and open the Route Planner. */
  route?: RoutePlan;
  /** Optional area identifier for offline saved route tagging and share links. */
  areaId?: string;
  /** Accessibility mode, driven by the site's own toggle (instrumentready.com: a11yOn()). Left out, skycake shows its own
   * button in free roam and keeps it per browser as "skycake-a11y". See docs/accessibility.md. */
  a11y?: boolean;
};
export type QuizMode = { quiz: Quiz | "practice"; kinds?: Kind[]; types?: QuestionType[]; airports?: string[] };

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false) continue;
    if (k === "class") e.className = String(v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids);
  return e;
}

const mounted = new WeakMap<HTMLElement, () => void>();

/** Builds the view inside `host`. Resolves once the view has loaded and shows its first scene. */
export async function mount(host: HTMLElement, o: Options): Promise<void> {
  mounted.get(host)?.();
  mounted.delete(host);
  const ac = new AbortController();
  const { signal } = ac;
  let mountedView: { dispose: () => void } | null = null;
  const teardown = () => {
    ac.abort();
    mountedView?.dispose();
    mountedView = null;
  };
  mounted.set(host, teardown);
  const L: Labels = { ...LABELS, ...o.labels, camera: { ...LABELS.camera, ...o.labels?.camera }, kinds: { ...LABELS.kinds, ...o.labels?.kinds }, groups: { ...LABELS.groups, ...o.labels?.groups }, charts: { ...LABELS.charts, ...o.labels?.charts }, modes: { ...LABELS.modes, ...o.labels?.modes }, ask: { ...LABELS.ask, ...o.labels?.ask } };
  const base = new URL(o.base, location.href);
  const url = (p: string) => new URL(p, base).href;
  const view = h("div", { class: "view", tabindex: "0", role: "application", "aria-label": L.view, "aria-keyshortcuts": "ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown + -" });
  const fig = h("figure", { class: "skycake sc-busy" }, view);
  const storage = browserStorage();
  const a11y = initial(o.a11y, storage);
  fig.toggleAttribute("data-a11y", a11y.on);

  // Embedded maps get their own loading screen with "powered by skycake" and an inline retry on error.
  // Standalone apps (o.close) drive their own full-window loading overlay.
  let loader: HTMLElement | null = null;
  let loadStatus: HTMLElement | null = null;
  if (!o.close) {
    loadStatus = h("p", { role: "status" }, L.loading);
    loader = h("div", { class: "sc-loading" }, h("span", { class: "sc-spinner", "aria-hidden": "true" }), loadStatus, h("small", { class: "sc-powered" }, L.powered));
    fig.append(loader);
    fig.addEventListener("skycake-loading", (e) => {
      const msg = L.loadStep((e as CustomEvent).detail?.step);
      if (msg && loadStatus) loadStatus.textContent = msg;
    }, { signal });
  }
  host.replaceChildren(fig);

  try {
    const data: AirspaceFile = await fetch(url("area.json"), { signal }).then((r) => {
      if (!r.ok) throw new Error(`skycake: ${r.status} for ${url("area.json")}`);
      return r.json();
    });
    if (signal.aborted) return;
    // Data built for an older engine can hold areas this one doesn't draw (the ADIZ, Class E by its floor).
    data.areas = data.areas.filter((x) => KINDS.includes(x.kind));
    // The viewer takes absolute URLs.
    data.charts = { sectional: url(data.charts.sectional), ...(data.charts.tac && { tac: { ...data.charts.tac, url: url(data.charts.tac.url) } }), ...(data.charts.low && { low: url(data.charts.low) }), ...(data.charts.area && { area: { ...data.charts.area, url: url(data.charts.area.url) } }) };
    data.dem = { ...data.dem, url: url(data.dem.url) };
    if (data.maxDem) data.maxDem = { ...data.maxDem, url: url(data.maxDem.url) };
    if (data.obstacles) data.obstacles = { ...data.obstacles, url: url(data.obstacles.url) };
    for (const a of data.airports) if (a.diagram) a.diagram = { ...a.diagram, url: url(a.diagram.url) };

    const tip = h("div", { class: "tip", hidden: true });
    view.append(tip);
    fig.append(h("p", { class: "sc-caption" }, L.caption(data.edition, chartsOf(data.charts)[0])));

    // Embedded views defer three.js and the chart until they scroll into sight; standalone apps load at once
    // (including in background tabs).
    if (!o.close) {
      await new Promise<void>((done) => {
        if (signal.aborted) return done();
        const io = new IntersectionObserver(([e]) => {
          if (!e.isIntersecting) return;
          io.disconnect();
          done();
        });
        io.observe(view);
        signal.addEventListener("abort", () => {
          io.disconnect();
          done();
        }, { once: true });
      });
    }
    if (signal.aborted) return;
    const { build, fraction, START_SCALE } = await import("./viewer.js");
    if (signal.aborted) return;
    const show = (a: Area | null, x: number, y: number) => {
      tip.hidden = !a;
      if (!a) return;
      tip.textContent = "";
      tip.append(Object.assign(document.createElement("span"), { className: "name", textContent: a.name }), a.kind === "E700" ? h("span", {}, L.floor700) : fraction(a, groundOf(a, data)));
      // Clear of the fixes and airports around the pointer.
      const o = view.getBoundingClientRect();
      const taken = [...view.querySelectorAll<HTMLElement>(".tag.fix, .tag.sym, .tag.apt")].filter((t) => t.style.visibility === "visible").map((t) => {
        const r = t.getBoundingClientRect();
        return [r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top];
      });
      const [left, top] = tipSpot([x, y], [tip.offsetWidth, tip.offsetHeight], [view.clientWidth, view.clientHeight], taken);
      tip.style.transform = `translate(${left}px, ${top}px)`;
    };
    const showObstacle = (obs: Obstacle | null, x: number, y: number) => {
      tip.hidden = !obs;
      if (!obs) return;
      tip.textContent = "";
      tip.append(h("span", { class: "name" }, L.obstacle(obs.amsl.toLocaleString("en-US"), obs.agl.toLocaleString("en-US"))));
      tip.style.transform = `translate(${Math.min(x + 12, view.clientWidth - tip.offsetWidth - 8)}px, ${Math.max(y - tip.offsetHeight - 8, 8)}px)`;
    };
    const v = await build(
      view,
      data,
      show,
      (kind, on) => fig.dispatchEvent(new CustomEvent("skycake-raised", { detail: { kind, on } })),
      (airport) => fig.dispatchEvent(new CustomEvent("skycake-airport", { detail: { airport } })),
      a11y.on,
      showObstacle,
    );
    if (signal.aborted) {
      v.dispose();
      return;
    }
    mountedView = v;

    // Keyboard: arrows turn the view, Shift and arrows move it, + and - zoom, only while the view has focus.
    const { turn: STEP, pan: PAN, zoom: ZOOM } = STEPS;
    view.addEventListener("keydown", (e) => {
      const pan: Record<string, () => void> = {
        ArrowLeft: () => v.pan(-PAN, 0),
        ArrowRight: () => v.pan(PAN, 0),
        ArrowUp: () => v.pan(0, PAN),
        ArrowDown: () => v.pan(0, -PAN),
      };
      const act: Record<string, () => void> = e.shiftKey && pan[e.key] ? pan : {
        ArrowLeft: () => v.orbit(-STEP, 0),
        ArrowRight: () => v.orbit(STEP, 0),
        ArrowUp: () => v.orbit(0, -STEP),
        ArrowDown: () => v.orbit(0, STEP),
        "+": () => v.zoom(ZOOM),
        "=": () => v.zoom(ZOOM),
        "-": () => v.zoom(1 / ZOOM),
      };
      // Not an arrow pressed on the camera pad (its own buttons move the camera), on Play (it sits in the view) or in a text field.
      if ((e.target as Element).closest(".sc-pad, .sc-pen-zoom, .sc-big-play, input, textarea") || !act[e.key] || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (view.hasAttribute("data-pen") && ["+", "=", "-"].includes(e.key)) return;
      act[e.key]();
    }, { signal });

    // Every mode: CSS covers most browsers; iPhone Safari also needs its own gesture events stopped, or a pinch zooms
    // the page. sc-preview (free roam's map in the page on a phone) and sc-asleep (a walkthrough's or quiz's, until tapped)
    // leave them to the page.
    const taken = () => !fig.classList.contains("sc-preview") && !(fig.classList.contains("sc-asleep") && !fig.classList.contains("full"));
    for (const t of ["gesturestart", "gesturechange", "gestureend"]) fig.addEventListener(t, (e) => taken() && e.preventDefault(), { signal });
    fig.addEventListener("dblclick", (e) => taken() && !(e.target instanceof HTMLInputElement) && e.preventDefault(), { signal });
    fig.addEventListener("touchmove", (e) => fig.classList.contains("full") && e.touches.length > 1 && e.preventDefault(), { passive: false, signal });
    // A long press on the map would open the browser's menu. The search box keeps its own, for paste.
    if (matchMedia("(pointer: coarse)").matches) fig.addEventListener("contextmenu", (e) => e.target instanceof HTMLInputElement || e.preventDefault(), { signal });

    const loaded = new Map<string, Promise<Procedure[]>>();
    const procedures = (id: string) => {
      if (!loaded.has(id)) loaded.set(id, fetch(url(`procedures/${id}.json`)).then((r) => (r.ok ? r.json() : [])).catch(() => []));
      return loaded.get(id)!;
    };
    const { freeRoam } = await import("./freeroam.js");
    if (signal.aborted) {
      teardown();
      return;
    }
    const { zoomButtons } = await import("./pad.js");
    if (signal.aborted) {
      teardown();
      return;
    }
    const airport = o.airport ?? null;
    const context: Context = {
      fig,
      view: v,
      data,
      first: firstScene(o, data, (m) => console.warn(m)),
      airport,
      labels: L,
      procedures,
      url,
      startScale: START_SCALE,
      close: o.close,
      a11y: a11y.on,
      title: o.title,
      signal,
      ...(o.route ? { initialRoute: o.route } : {}),
      ...(o.areaId ? { areaId: o.areaId } : {}),
    };
    view.append(h("div", { class: "sc-pen-zoom", role: "group", "aria-label": L.camera.group }, ...zoomButtons(context)));
    // Free roam's new controls are always built and shown by CSS, so the switch changes the mode in place.
    if (a11y.row)
      context.setA11y = (on) => {
        context.a11y = on;
        fig.toggleAttribute("data-a11y", on);
        v.setA11y(on);
        store(storage, on);
      };
    const mode = o.mode ?? "explore";
    const ready = () => {
      if (signal.aborted) return;
      fig.classList.remove("sc-busy");
      loader?.remove();
    };
    if (mode === "explore") {
      await freeRoam(context);
      return ready();
    }
    const explore = (from: Scene, back?: () => void) => {
      if (signal.aborted) return;
      void freeRoam({ ...context, first: from, back });
    };
    if ("quiz" in mode) {
      const { quiz } = await import("./quizui.js");
      if (signal.aborted) {
        teardown();
        return;
      }
      await quiz(context, mode, o.onResult ?? (() => {}), explore);
      return ready();
    }
    const { player } = await import("./player.js");
    if (signal.aborted) {
      teardown();
      return;
    }
    await player(context, mode.walkthrough, mode.next, explore);
    ready();
  } catch (err) {
    if (signal.aborted) {
      teardown();
      return;
    }
    teardown();
    if (mounted.get(host) === teardown) mounted.delete(host);
    if (loader) {
      const retry = h("button", { type: "button", class: "sc-pill sc-retry" }, L.retry);
      retry.addEventListener("click", () => void mount(host, o).catch((e) => console.error(e)));
      loader.replaceChildren(h("p", { role: "alert" }, L.unavailable), retry, h("small", { class: "sc-powered" }, L.powered));
    }
    throw err;
  }
}
