// Checks the streamed ground (demo/usa.html) for flashes and holes: the camera steps through the same places twice, once while
// tiles load over a slow connection and once with everything held, and the two pictures are compared block by block.
//
//   npm run build && node scripts/check-ground.mjs [usa] [trouble] [alaska] [speed]
//
// Needs charts/ (npm run charts) and Chrome; CHROME names it where it isn't in the usual place.
import { spawn } from "node:child_process";
import { createReadStream, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHROME = process.env.CHROME ?? { win32: "C:/Program Files/Google/Chrome/Application/chrome.exe", darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }[process.platform] ?? "google-chrome";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webp": "image/webp" };
const OFF = 18, MOST = 0.2; // of 255; percent of screen-time
const sleep = (ms) => new Promise((go) => setTimeout(go, ms));

const server = createServer((req, res) => {
  const file = join(ROOT, normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)));
  try {
    if (!file.startsWith(ROOT)) throw new Error("outside");
    const { size } = statSync(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": size });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((go) => server.once("listening", go));

async function open(map, before) {
  const profile = mkdtempSync(join(tmpdir(), "skycake-")), chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", "--enable-gpu", "--ignore-gpu-blocklist", ...(process.platform === "win32" ? ["--use-angle=d3d11"] : []), `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const port = await new Promise((go) => { let said = ""; chrome.stderr.on("data", (d) => { const m = (said += d).match(/ws:\/\/[^:]+:(\d+)/); if (m) go(m[1]); }); });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"), ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((go) => (ws.onopen = go));
  let id = 0;
  const waiting = new Map(), errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const answer = waiting.get(m.id);
    if (typeof answer === "function") {
      waiting.delete(m.id);
      answer(m.result ?? m);
    } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((go) => { waiting.set(++id, go); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (body) => {
    const r = await send("Runtime.evaluate", { expression: `(async () => {${body}})()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  for (const d of ["Runtime", "Network", "Page"]) await send(`${d}.enable`);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  // window.stall: requests neither finish nor fail. window.down: chart requests fail at once.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `${before ?? ""};
    const real = window.fetch;
    window.fetch = (url, init) => {
      if (window.down && /charts|arcgis/.test(url)) return Promise.reject(new TypeError("down"));
      if (window.stall) return new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal.reason)));
      return real(url, init);
    };` });
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/demo/usa.html?map=${map}` });
  for (let i = 0; i < 120 && !(await run("return !!window.test")); i++) await sleep(250);
  // The picture as 26 by 56 brightness averages: blocks, not lettering, so sharpening alone barely moves them.
  await run(`
    const small = Object.assign(document.createElement("canvas"), { width: 26, height: 56 }), g = small.getContext("2d", { willReadFrequently: true });
    g.filter = "blur(1px)";
    window.blocks = () => {
      test.frame();
      g.drawImage(document.querySelector("canvas"), 0, 0, 26, 56);
      const d = g.getImageData(0, 0, 26, 56).data;
      return Uint8Array.from({ length: 1456 }, (_, i) => (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10);
    };
    window.paint = () => new Promise(requestAnimationFrame);`);
  const close = async () => { ws.close(); chrome.kill(); await sleep(500); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); };
  return { send, run, errors, close };
}
const slow = (p) => p.send("Network.emulateNetworkConditions", { offline: false, latency: 120, downloadThroughput: 1.5e6, uploadThroughput: 1e6 });

// lat, lon, distance NM, tilt.
const ROUTES = {
  usa: { "down the California coast": [[41, -124, 350, 45], [36, -122, 250, 45]], "in to Nevada": [[39.5, -119, 900, 50], [39.5, -119, 120, 50]], "out from Nevada": [[37, -114, 120, 40], [37, -114, 900, 40]] },
  alaska: { "along the Alaska coast": [[60, -150, 500, 50], [58, -156, 350, 50]] },
};
const failures = [];
async function route(map, name, [from, to]) {
  const p = await open(map);
  await p.run(`test.look(${from}); await test.idle(20000);`);
  await slow(p);
  const r = await p.run(`
    const A = ${JSON.stringify(from)}, B = ${JSON.stringify(to)}, N = 240;
    const go = (e) => test.look(A[0] + (B[0] - A[0]) * e, A[1] + (B[1] - A[1]) * e, A[2] * (B[2] / A[2]) ** e, A[3] + (B[3] - A[3]) * e);
    test.hold(true);
    const first = [];
    // At 60 frames a second, however fast this computer's screen is.
    const begun = performance.now();
    for (let k = 0; k <= N; k++) { go(k / N); do await paint(); while (performance.now() - begun < k * 1000 / 60); first.push(blocks()); }
    const settle = async () => { for (let i = 0; i < 400; i++) { test.frame(); if (!test.busy()) return; await new Promise((r) => setTimeout(r, 15)); } throw new Error("never settled"); };
    let off = 0, flicker = 0;
    const state = new Uint8Array(1456), turns = new Uint8Array(1456);
    for (let k = 0; k <= N; k++) {
      go(k / N);
      await settle();
      const b = blocks();
      for (let i = 0; i < 1456; i++) { const bad = +(Math.abs(b[i] - first[k][i]) > ${OFF}); off += bad; if (bad && !state[i]) turns[i]++; state[i] = bad; }
    }
    for (const t of turns) if (t > 1) flicker++;
    return [100 * off / 1456 / (N + 1), 100 * flicker / 1456];`);
  if (r[0] > MOST || p.errors.length) failures.push(name);
  console.log(`${name}: brightness off for ${r[0].toFixed(2)}% of screen-time, ${r[1].toFixed(1)}% of blocks more than once`, ...p.errors);
  await p.close();
}
// The connection drops in the middle of a drag and comes back.
async function blocked() {
  const p = await open("usa");
  await p.run("test.look(38, -120, 200, 50); await test.idle(20000);");
  await p.send("Network.setBlockedURLs", { urls: ["*.webp", "*arcgis*"] });
  const dark = await p.run(`
    let most = 0;
    for (const end = performance.now() + 5000; performance.now() < end; ) {
      test.view.x += 0.25; test.view.dist *= 0.9992;
      await paint();
      most = Math.max(most, blocks().filter((v) => v < 40).length);
    }
    return most;`);
  await p.send("Network.setBlockedURLs", { urls: [] });
  const back = await p.run("const t = performance.now(); return (await test.idle(15000)) ? performance.now() - t : -1;");
  if (dark || back < 0 || back > 5000) failures.push("connection drops");
  console.log(`connection drops for 5 s of dragging: ${dark} blocks went dark, everything there ${(back / 1000).toFixed(1)} s after it returned`);
  await p.close();
}
const result = (name, ok, said) => {
  if (!ok) failures.push(name);
  console.log(`${name}: ${said}`);
};
// A phone takes the graphics card back while another app is in front.
async function lost() {
  const p = await open("usa");
  const [before, after] = await p.run(`
    test.look(38, -100, 200, 60); await test.idle(20000);
    const dark = () => blocks().filter((v) => v < 40).length, was = dark(), gl = test.renderer.getContext().getExtension("WEBGL_lose_context");
    gl.loseContext(); await new Promise((r) => setTimeout(r, 500)); gl.restoreContext(); await new Promise((r) => setTimeout(r, 500));
    await test.idle(20000);
    return [was, dark()];`);
  result("graphics card taken back", after <= before, `${before} dark blocks before, ${after} after`);
  await p.close();
}
async function stalled() {
  const p = await open("usa");
  const ok = await p.run(`
    test.look(38, -100, 200, 60); await test.idle(20000);
    window.stall = true; test.look(33, -112, 150, 60); await new Promise((r) => setTimeout(r, 1500)); window.stall = false;
    return await test.idle(30000);`);
  result("connection stalls", ok, ok ? "loads again once it returns" : "never loads again");
  await p.close();
}
async function down() {
  const p = await open("usa", "window.down = true");
  const [land, sharp] = await p.run(`
    await new Promise((r) => setTimeout(r, 3000));
    const land = blocks().filter((v) => v > 200).length;
    window.down = false;
    await test.idle(20000);
    return [land, blocks().filter((v) => v > 40 && v < 235).length];`);
  result("chart site down at opening", land > 100 && sharp > 100, `${land} blocks of plain land and water, then ${sharp} of chart when it returns`);
  await p.close();
}
async function speed() {
  const p = await open("usa");
  await p.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const t = await p.run(`
    test.look(41, -124, 350, 45); await test.idle(15000); test.times.length = 0;
    for (let k = 0; k < 500; k++) { test.look(41 - k * 0.01, -124 + k * 0.012, 350 * 0.998 ** k, 45); await paint(); }
    const s = [...test.times].sort((a, b) => a - b); return [s[s.length >> 1], s[Math.floor(s.length * 0.95)]];`);
  if (t[1] > 17) failures.push("speed");
  console.log(`phone size, processor slowed 4 times: frames ${t[0].toFixed(1)} ms, 95th percentile ${t[1].toFixed(1)}`);
  await p.close();
}

const want = process.argv.slice(2);
const has = (k) => !want.length || want.includes(k);
if (has("usa")) await Promise.all([...Object.entries(ROUTES.usa).map(([n, r]) => route("usa", n, r)), blocked()]);
if (has("trouble")) await Promise.all([lost(), stalled(), down()]);
if (has("alaska")) await Promise.all(Object.entries(ROUTES.alaska).map(([n, r]) => route("alaska", n, r)));
if (has("speed")) await speed(); // alone, so nothing else slows it
server.close();
if (failures.length) {
  console.error(`Failed: ${failures.join(", ")}`);
  process.exit(1);
}
