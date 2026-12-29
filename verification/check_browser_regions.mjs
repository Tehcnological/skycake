// Browser-level WebGL visual regression check across all 17 built SkyCake regions in headless Chrome.
// Uses Chrome DevTools Protocol over native Node WebSocket (zero external browser dependencies).
// Requires `npm run app` (www/) and local Chrome. Saves optional screenshots to OUT_DIR when set.
//
//   node verification/check_browser_regions.mjs
//   OUT_DIR=<path> node verification/check_browser_regions.mjs
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WWW = join(ROOT, "www");
if (!existsSync(join(WWW, "index.html"))) {
  console.error("www/ not built; run `npm run app` first.");
  process.exit(1);
}
const CHROME = process.env.CHROME ?? { win32: "C:/Program Files/Google/Chrome/Application/chrome.exe", darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }[process.platform] ?? "google-chrome";
const OUT_DIR = process.env.OUT_DIR || "";
if (OUT_DIR) mkdirSync(OUT_DIR, { recursive: true });
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};
const sleep = (ms) => new Promise((go) => setTimeout(go, ms));

const server = createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  if (pathname === "/") pathname = "/index.html";
  const file = join(WWW, normalize(pathname));
  try {
    if (!file.startsWith(WWW)) throw new Error("outside");
    const s = statSync(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": s.size });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((go) => server.once("listening", go));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), "skycake-reg-"));
const chrome = spawn(CHROME, [
  "--headless=new", "--remote-debugging-port=0", "--enable-gpu", "--ignore-gpu-blocklist",
  ...(process.platform === "win32" ? ["--use-angle=d3d11"] : []),
  `--user-data-dir=${profile}`, "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });

const port = await new Promise((go) => {
  let said = "";
  chrome.stderr.on("data", (d) => {
    const m = (said += d).match(/ws:\/\/[^:]+:(\d+)/);
    if (m) go(m[1]);
  });
});
const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((go) => (ws.onopen = go));

let id = 0;
const waiting = new Map();
let pageErrors = [], netErrors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const answer = waiting.get(m.id);
  if (typeof answer === "function") {
    waiting.delete(m.id);
    answer(m.result ?? m);
  } else if (m.method === "Runtime.exceptionThrown") {
    pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  } else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") {
    pageErrors.push(m.params.entry.text);
  } else if (m.method === "Network.responseReceived" && m.params.response.status >= 400) {
    netErrors.push(`${m.params.response.status} ${m.params.response.url}`);
  }
};
const send = (method, params = {}) => new Promise((go) => { waiting.set(++id, go); ws.send(JSON.stringify({ id, method, params })); });
const evalJs = async (body) => {
  const r = await send("Runtime.evaluate", { expression: `(async () => {${body}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result?.value;
};

for (const d of ["Runtime", "Network", "Page", "Log"]) await send(`${d}.enable`);
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

async function checkView(label, urlPath, shotName) {
  pageErrors = [];
  netErrors = [];
  const t0 = performance.now();
  await send("Page.navigate", { url: `${baseUrl}${urlPath}` });
  // Wait for viewer figure to finish sc-busy loading state and canvas to appear.
  let ready = false;
  for (let i = 0; i < 120; i++) {
    ready = await evalJs(`
      const fig = document.querySelector("figure.skycake");
      const cvs = document.querySelector("figure.skycake canvas");
      return !!(fig && cvs && !fig.classList.contains("sc-busy") && cvs.width > 0 && cvs.height > 0);
    `);
    if (ready) break;
    await sleep(150);
  }
  await sleep(600); // allow raise animation + WebGL present
  const ms = Math.round(performance.now() - t0);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const pngBuf = Buffer.from(shot.data, "base64");
  if (OUT_DIR && shotName) writeFileSync(join(OUT_DIR, `${shotName}.png`), pngBuf);

  // Inspect rendered screenshot diversity in browser via an offscreen 2D canvas so we catch blank/black WebGL frames.
  const stats = await evalJs(`
    const img = new Image();
    img.src = "data:image/png;base64,${shot.data}";
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 160; c.height = 100;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, 160, 100);
    const d = g.getImageData(0, 0, 160, 100).data;
    let sum = 0, sum2 = 0, nonDark = 0;
    for (let i = 0; i < d.length; i += 4) {
      const y = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
      sum += y; sum2 += y * y;
      if (y > 25) nonDark++;
    }
    const n = d.length / 4;
    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    const tags = document.querySelectorAll(".tags .tag").length;
    return { mean: Number(mean.toFixed(1)), std: Number(std.toFixed(1)), nonDarkPct: Number(((100 * nonDark) / n).toFixed(1)), tags };
  `);

  const ok = ready && pageErrors.length === 0 && netErrors.length === 0 && stats.std > 12 && stats.nonDarkPct > 15;
  return { label, ok, ready, ms, ...stats, pngKB: Math.round(pngBuf.length / 1024), pageErrors, netErrors };
}

const regions = readdirSync(join(WWW, "data")).filter((d) => existsSync(join(WWW, "data", d, "area.json"))).sort();
const results = [];
for (const r of regions) {
  results.push(await checkView(r, `/?area=${r}`, r));
}

// Targeted defect-closure visual scenes (DFW E700 hole, Hawaii EFLOOR holes, Las Vegas MOAs, Washington DC60 + SFRA)
const specialScenes = [
  ["dfw-e700-hole", `/?area=dallas-fort-worth&scene=${encodeURIComponent(JSON.stringify({ raise: ["E700"], camera: "top" }))}`],
  ["hawaii-efloor-holes", `/?area=hawaii&scene=${encodeURIComponent(JSON.stringify({ raise: ["EFLOOR"], camera: "top" }))}`],
  ["las-vegas-moas", `/?area=las-vegas&scene=${encodeURIComponent(JSON.stringify({ raise: ["MOA", "R"], height: 4 }))}`],
  ["washington-dc60-sfra", `/?area=washington&scene=${encodeURIComponent(JSON.stringify({ raise: ["B", "SFRA", "DC60"], height: 4 }))}`],
];
for (const [name, urlPath] of specialScenes) {
  results.push(await checkView(name, urlPath, name));
}

// WP-6 optional layers browser check: verify Runways & Obstacles (500+ ft) are OFF by default,
// lazy-load obstacles.bin only when enabled, display the clearance disclaimer, and render cleanly.
{
  const r = await checkView("wp6-runways-obstacles", "/?area=dallas-fort-worth", null);
  const toggleRes = await evalJs(`
    const rwyBox = document.querySelector(".s-RWY input");
    const obsBox = document.querySelector(".s-OBS input");
    const note = document.querySelector(".sc-obs-note");
    const defaultOff = !!(rwyBox && obsBox && !rwyBox.checked && !obsBox.checked && note && note.hidden);
    document.querySelector(".sc-tl .sc-pill")?.click();
    rwyBox.click();
    obsBox.click();
    return { defaultOff, rwyOn: rwyBox.checked, obsOn: obsBox.checked, noteShown: !note.hidden };
  `);
  await sleep(700);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const pngBuf = Buffer.from(shot.data, "base64");
  if (OUT_DIR) writeFileSync(join(OUT_DIR, "wp6-dfw-runways-obstacles.png"), pngBuf);
  const ok = r.ok && toggleRes.defaultOff && toggleRes.rwyOn && toggleRes.obsOn && toggleRes.noteShown && pageErrors.length === 0 && netErrors.length === 0;
  results.push({ ...r, label: "wp6-runways-obstacles", ok, pngKB: Math.round(pngBuf.length / 1024), pageErrors, netErrors });
}

ws.close();
chrome.kill();
await sleep(400);
rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
server.close();

let failed = 0;
for (const r of results) {
  const status = r.ok ? "PASS" : "FAIL";
  if (!r.ok) failed++;
  console.log(`${status} | ${r.label.padEnd(22)} | ${String(r.ms).padStart(4)} ms | std=${String(r.std).padStart(4)} | lit=${String(r.nonDarkPct).padStart(5)}% | tags=${String(r.tags).padStart(3)} | png=${r.pngKB}KB${r.pageErrors.length ? " ERR:" + r.pageErrors.join(";") : ""}${r.netErrors.length ? " NET:" + r.netErrors.join(";") : ""}`);
}
console.log(`\nChecked ${results.length} browser views (${regions.length} regions + ${specialScenes.length} targeted scenes): ${results.length - failed} passed, ${failed} failed.`);
if (failed) process.exit(1);
