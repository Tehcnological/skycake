// The quiz over the 3D view: the count (top left), Explore (top right), the question card along the bottom (phone: the
// answer area under the view). The attempt is quiz.ts; this draws it, shows each question's scene and reports each
// answer to the site. One DOM for desktop and phone; style.css decides the layout.
import { card } from "./card.js";
import { h, wakeOnTap } from "./freeroam.js";
import { classAt } from "./airclass.js";
import { areaFacts } from "./generate.js";
import { locator, plateChoice, questionScene, revealScene, score } from "./question.js";
import { advance, answer, attempt, maker, practice, progress, skip } from "./quiz.js";
import { inheritedPlate, stripPlayback } from "./scene.js";
import { scenes } from "./scenes.js";
import { pad } from "./pad.js";
import { plateView } from "./plate.js";
const TYPES = ["find", "read", "airplane", "procedure"];
/** Maximum airport procedure files fetched for an unfiltered quiz on large national maps (e.g. USA's 2,889 airports). */
export const MAX_QUIZ_AIRPORTS = 24;
/** Picks which airport procedure files a quiz should load: honors explicit mode or generator filters, keeps all
 * airports on regional maps (up to 48), and samples up to the remaining `max` cap on large national maps only when
 * at least one procedure-capable generator has no airport filter. */
export function selectQuizAirports(data, explicit, rng = Math.random, max = MAX_QUIZ_AIRPORTS, gens) {
    const samplePool = (poolInput, count) => {
        if (poolInput.length <= count)
            return poolInput;
        // Partial Fisher-Yates shuffle to sample `count` distinct airports without biasing toward the first alphabetical IDs.
        const pool = [...poolInput];
        for (let i = 0; i < count; i++) {
            const j = i + Math.floor(rng() * (pool.length - i));
            const tmp = pool[i];
            pool[i] = pool[j];
            pool[j] = tmp;
        }
        return pool.slice(0, count);
    };
    const cap = data.projection ? max : Math.max(max, 48);
    if (gens !== undefined) {
        const procGens = gens.filter((g) => (g.generate === "find" || g.generate === "procedure") && !(g.kinds && !g.airports));
        if (procGens.length === 0)
            return [];
        const required = [];
        const seen = new Set();
        const addReq = (id) => {
            if (!seen.has(id)) {
                seen.add(id);
                required.push(id);
            }
        };
        let hasUnfiltered = false;
        for (const g of procGens) {
            if (g.airports !== undefined) {
                for (const id of g.airports)
                    addReq(id);
            }
            else if (explicit !== undefined) {
                for (const id of explicit)
                    addReq(id);
            }
            else {
                hasUnfiltered = true;
            }
        }
        if (!hasUnfiltered)
            return required;
        const all = data.airports.filter((a) => a.procedures.length > 0).map((a) => a.id);
        const remainingPool = all.filter((id) => !seen.has(id));
        if (all.length <= cap)
            return [...required, ...remainingPool];
        const remainingCap = Math.max(0, cap - required.length);
        if (remainingCap === 0)
            return required;
        return [...required, ...samplePool(remainingPool, remainingCap)];
    }
    if (explicit !== undefined)
        return explicit;
    const all = data.airports.filter((a) => a.procedures.length > 0).map((a) => a.id);
    return samplePool(all, cap);
}
/**
 * Resolves once the first question shows. explore: leave into free roam from the scene on screen; the quiz's DOM is gone
 * by then, and back (while the quiz is unfinished) returns to it. resume: the attempt to carry on with, and whether its
 * current question was already answered.
 */
export async function quiz(c, mode, onResult, explore, resume) {
    const { fig, view: v, data, labels: L } = c;
    const id = mode.quiz === "practice" ? "practice" : mode.quiz.id;
    const viewEl = fig.querySelector(".view");
    const count = h("p", { class: "sc-title sc-score" });
    const exploreTop = h("button", { type: "button", class: "sc-pill" }, L.explore);
    // The height scale, 1x or 4x: once picked it holds for every question after, over what each question asks for.
    let height = resume?.height;
    let onScreenHeight = 1;
    const heightButton = h("button", { type: "button", class: "sc-pill sc-height" });
    const drawHeight = () => {
        heightButton.textContent = `${onScreenHeight}×`;
        heightButton.setAttribute("aria-label", L.heightScale(onScreenHeight));
    };
    heightButton.addEventListener("click", () => {
        height = onScreenHeight = onScreenHeight === 1 ? 4 : 1;
        drawHeight();
        v.exaggerate(height);
    });
    const withHeight = (s) => {
        onScreenHeight = height ?? s.height ?? 1;
        drawHeight();
        return height ? { ...s, height } : s;
    };
    const top = h("div", { class: "sc-wtop" }, count, h("div", { class: "sc-wtools" }, heightButton, exploreTop));
    // One live region for the whole quiz, on the page before any text goes in, so each question and result is announced.
    const live = h("p", { class: "sc-hidden", "aria-live": "polite" });
    const say = (text) => live.replaceChildren(text);
    const box = h("div", { class: "sc-quiz" }, live);
    // The plate panel: a question's scene opens its chart; picking another leaves the question's scene as it is. On an
    // upright phone its room is between the count's row and the map's foot.
    let regions;
    const plates = plateView(c, {
        show: () => { },
        room: () => ({ top: top.getBoundingClientRect().bottom, bottom: viewEl.getBoundingClientRect().bottom }),
        pick: (at) => {
            if (regions)
                open?.selectChoice(plateChoice(regions, at));
        },
    });
    viewEl.after(top, ...(plates.el ? [plates.el] : []));
    // Find questions need the map moved to bring the answer into view; the pad is shown in accessibility mode.
    const camera = pad(c);
    viewEl.append(camera);
    fig.append(box);
    fig.classList.add("sc-quizzing");
    const unwake = wakeOnTap(c);
    const off = new AbortController();
    // Generated questions draw from the terrain the view loaded and, when a generator can ask about them, the procedures.
    const filters = { kinds: mode.kinds, airports: mode.airports };
    const gens = mode.quiz === "practice" ? (mode.types ?? TYPES).map((generate) => ({ generate, count: 1, ...filters })) : mode.quiz.items.filter((x) => "generate" in x);
    const rng = Math.random;
    const ids = selectQuizAirports(data, mode.airports, rng, MAX_QUIZ_AIRPORTS, gens);
    const procedures = ids.length ? (await Promise.all(ids.map(c.procedures))).flat() : [];
    if (c.signal?.aborted) {
        unwake();
        plates.destroy();
        return;
    }
    const make = maker({ data, grid: v.dem(), procedures, ask: L.ask, facts: L.facts }, rng);
    const start = () => (mode.quiz === "practice" ? practice(make, mode.types ?? TYPES, filters, rng) : attempt(mode.quiz, make, rng));
    const stage = scenes(c, undefined, plates.open);
    const show = stage.show;
    // The box holds one thing: the open card, the end or the nothing-to-ask note. Focus follows when it was in the box.
    let open = null;
    const put = (el) => {
        const had = box.contains(document.activeElement);
        open?.remove();
        open = null;
        for (const x of [...box.children])
            if (x !== live)
                x.remove();
        box.append(el);
        return had;
    };
    const pill = (text, onClick) => {
        const b = h("button", { type: "button", class: "sc-pill" }, text);
        b.addEventListener("click", onClick);
        return b;
    };
    const note = (text, ...buttons) => {
        say(text);
        if (put(h("section", { class: "sc-card" }, h("p", { class: "sc-prompt" }, text), h("div", { class: "sc-end" }, ...buttons))))
            buttons[0].focus();
    };
    // A throw in the site's onResult must not stall the quiz.
    const report = (r) => {
        try {
            onResult(r);
        }
        catch (e) {
            console.error(e);
        }
    };
    // A written airplane question names no area: the reveal raises the one the airplane is in, as for generated ones.
    const withArea = (q) => {
        const plane = q.scene?.airplane;
        if (q.type !== "airplane" || q.answerArea || !plane || !("at" in plane))
            return q;
        const area = classAt(data, v.dem(), ...plane.at).area;
        return area ? { ...q, answerArea: area } : q;
    };
    let a = resume?.a ?? start();
    // The open question's answer is in: leaving and coming back moves on rather than ask it again.
    let answered = false;
    const drawCount = () => {
        count.hidden = !a;
        if (!a)
            return;
        const { n, total } = progress(a);
        count.textContent = a.practice ? L.practiceCount(a.right, a.answered) : L.count(n, total, a.right);
    };
    // Written questions carry no facts; one whose answer is an area shows that area's.
    const factsOf = (it) => {
        if (it.facts || it.q.type !== "find" || !("area" in it.q.answer))
            return it.facts;
        const area = it.q.answer.area;
        const found = data.areas.find((x) => x.id === area);
        return found ? areaFacts(L.facts, data, found) : null;
    };
    // In accessibility mode each new question takes focus, except the first, so the page's own focus is never taken.
    let asked = 0;
    const ask = (now = false) => {
        if (!a || a.done) {
            drawCount();
            note(L.nothing, pill(L.explore, leave));
            return Promise.resolve();
        }
        const it = a.items[a.i];
        const picking = it.q.scene?.plate && "plateRegions" in it.q ? it.q.plateRegions : undefined;
        if (fig.classList.toggle("sc-plate-question", !!picking) === false && regions)
            plates.set("split");
        regions = picking;
        answered = false;
        let shownAt = 0;
        // Its chart, its own or the nearest earlier item's; plates.open leaves a chart already shown as it is.
        const scene = withHeight({ ...questionScene(it.q), plate: inheritedPlate(a.items.map((x) => x.q.scene), a.i) });
        const files = stage.filesOf(scene);
        // Skip (accessibility mode, find questions): moves on without scoring; a fixed quiz's total drops by one.
        const onSkip = () => {
            if (!a || a.done || open !== k || tries > 0)
                return;
            a = skip(a);
            report({ quiz: id, item: it.key, right: false, ms: Math.round(performance.now() - shownAt), skipped: true });
            next();
        };
        const find = !("choices" in it.q) && !("number" in it.q);
        // Only the first answer scores; a wrong one gets a second try (with the hint) before the reveal.
        let tries = 0;
        const k = card(it.q, L, v, say, async (ans) => {
            const loaded = await files;
            if (!a || a.done || open !== k)
                return;
            const right = score(it.q, ans, locator(data, loaded));
            if (tries++ === 0) {
                a = answer(a, right);
                answered = true;
                drawCount();
                report({ quiz: id, item: it.key, right, ms: Math.round(performance.now() - shownAt) });
                if (!right)
                    return k.retry();
            }
            void show(withHeight(revealScene(withArea(it.q))));
            k.reveal(right, factsOf(it), L.nextQuestion, () => open === k && next(), tries > 1);
        }, { a11y: c.a11y, platePick: !!picking, ...(find && { onSkip }) });
        const had = put(k.el) || (c.a11y && asked > 0);
        asked++;
        open = k;
        drawCount();
        shownAt = performance.now();
        // A find question is answered on the view, or by Tab into the list of what is on it.
        // The first choice, or a find question's number field; never a number button, whose focus outlines a thing on the map.
        if (had)
            (k.el.querySelector(".sc-choice, .sc-number") ?? viewEl).focus();
        return show(scene, now);
    };
    const next = () => {
        if (!a || a.done)
            return;
        a = advance(a, make, rng);
        if (!a.done)
            return void ask(); // practice is done only when nothing more can be made; it ends with its score too
        if (fig.classList.contains("sc-plate-question")) {
            fig.classList.remove("sc-plate-question");
            plates.set("split");
            regions = undefined;
        }
        const { total } = progress(a);
        report({ quiz: id, end: true, right: a.right, total });
        note(L.result(a.right, total), pill(L.again, () => {
            a = start();
            void ask();
        }), pill(L.explore, leave));
    };
    const onUnmount = () => {
        off.abort();
        unwake();
        stage.stop();
        open?.remove();
        open = null;
        plates.destroy();
    };
    if (c.signal) {
        if (c.signal.aborted) {
            onUnmount();
            return;
        }
        c.signal.addEventListener("abort", onUnmount, { once: true, signal: off.signal });
    }
    function leave() {
        off.abort();
        unwake();
        stage.stop();
        open?.remove();
        open = null;
        plates.destroy();
        top.remove();
        box.remove();
        camera.remove();
        fig.classList.remove("sc-quizzing", "sc-plate-question");
        viewEl.focus();
        const left = a && !a.done ? { a, answered, height } : undefined;
        explore(stripPlayback({ ...stage.onScreen(), camera: v.camera() }), left && (() => void quiz(c, mode, onResult, explore, left)));
    }
    exploreTop.addEventListener("click", leave);
    if (resume?.answered) {
        next();
        return Promise.resolve();
    }
    return ask(true);
}
