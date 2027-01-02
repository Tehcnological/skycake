// Isolated security-hardened loopback-only review preview server for SkyCake Viewer.
// Binds strictly to 127.0.0.1 (never exposed to LAN or public preview hosts) and emits exact
// skycake-site /viewer/* security headers plus X-Robots-Tag: noindex, nofollow on every response.
// Default mode compiles app/main.ts in memory via esbuild (0 MB www/ copy on disk).
// Pass --www to serve an existing www/ directory instead.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { contours } from "./contours.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DATA_FORMAT = 2;
const DAY = 864e5;
const DEFAULT_PORT = 5180;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".bin": "application/octet-stream",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

const APP_STATIC_FILES = new Set([
  "index.html",
  "help.html",
  "privacy.html",
  "terms.html",
  "accessibility.html",
  "404.html",
  "app.css",
  "a11y.js",
  "manifest.webmanifest",
  "preview-usa.webp",
  "preview-alaska.webp",
]);

const CONTOUR_SPECS = {
  "/contours-page.svg": ["page", true],
  "/contours-page-still.svg": ["page", false],
  "/contours-card.svg": ["card", true],
  "/contours-card-still.svg": ["card", false],
};

export const VIEWER_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https://skycake-plates.pages.dev; connect-src 'self' data: blob: https://skycake-charts.pages.dev https://skycake-alaska.pages.dev https://skycake-tac.pages.dev https://skycake-ifr.pages.dev https://tiles.arcgis.com; font-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Security headers matching skycake-site /viewer/* 1:1 plus X-Robots-Tag: noindex, nofollow.
 */
export function previewHeaders(pathname = "/") {
  const clean = typeof pathname === "string" ? pathname.split("?")[0] : "/";
  const headers = {
    "X-Robots-Tag": "noindex, nofollow",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Content-Security-Policy": VIEWER_CSP,
  };
  if (clean === "/" || clean === "/index.html" || clean === "/main.js" || clean === "/sw.js") {
    headers["Cache-Control"] = "no-cache";
  }
  return headers;
}

/**
 * Validate HTTP Host header against strict loopback origins (localhost or 127.0.0.1)
 * to defend against DNS rebinding into the local preview server.
 */
export function isLoopbackHost(host, port) {
  if (typeof host !== "string" || host.length === 0) return false;
  const m = host.match(/^(localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/i);
  if (!m) return false;
  if (m[2] !== undefined) {
    const parsedPort = Number(m[2]);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) return false;
    if (port !== undefined && parsedPort !== Number(port)) return false;
  } else if (port !== undefined && Number(port) !== 80) {
    return false;
  }
  return true;
}

function safeContainedPath(baseDir, relPath) {
  if (relPath.includes("\0")) return null;
  const base = resolve(baseDir);
  const full = resolve(base, relPath);
  if (full !== base && !full.startsWith(base + sep)) return null;
  return full;
}

async function buildInMemoryBundle(root) {
  const virtualOut = join(root, ".skycake-preview-memory");
  const result = await build({
    entryPoints: [join(root, "app", "main.ts")],
    bundle: true,
    splitting: true,
    format: "esm",
    target: "es2022",
    minify: false,
    write: false,
    define: { DATA_FORMAT: String(DATA_FORMAT) },
    outdir: virtualOut,
    logLevel: "warning",
  });
  const map = new Map();
  for (const file of result.outputFiles) {
    const rel = "/" + relative(virtualOut, file.path).replaceAll("\\", "/");
    map.set(rel, Buffer.from(file.contents));
  }
  return map;
}

async function buildInMemoryManifest(root) {
  const dataDir = join(root, "data");
  const areas = {};
  for (const id of (await readdir(dataDir)).sort()) {
    const areaDir = join(dataDir, id);
    const info = await stat(areaDir).catch(() => null);
    if (!info?.isDirectory()) continue;
    const files = [];
    let bytes = 0;
    const rev = createHash("sha256");
    for (const f of (await readdir(areaDir, { recursive: true })).map((p) => p.replaceAll("\\", "/")).sort()) {
      const s = await stat(join(areaDir, f)).catch(() => null);
      if (!s?.isFile()) continue;
      files.push(f);
      bytes += s.size;
      rev.update(`${f}:${s.size}:${Math.trunc(s.mtimeMs)}\n`);
    }
    const areaJson = JSON.parse(await readFile(join(areaDir, "area.json"), "utf8"));
    const edition = areaJson.edition;
    const cycle = areaJson.cycle ?? edition;
    const through = new Date(Date.parse(cycle) + 27 * DAY).toISOString().slice(0, 10);
    areas[id] = { edition, through, rev: rev.digest("hex").slice(0, 12), bytes, files };
  }

  const maps = {};
  for (const id of ["usa", "alaska"]) {
    const mapJsonPath = join(root, "maps", id, "area.json");
    const raw = await readFile(mapJsonPath, "utf8").catch(() => null);
    if (!raw) continue;
    const { edition, cycle = edition } = JSON.parse(raw);
    maps[id] = { edition, through: new Date(Date.parse(cycle) + 27 * DAY).toISOString().slice(0, 10) };
  }
  return Buffer.from(JSON.stringify({ areas, maps }), "utf8");
}

async function buildIcon(root, pathname) {
  const glass = join(root, "design", "icon", "export", "png", "skycake-liquidglass-1024.png");
  if (pathname === "/icon-180.png") {
    return sharp(glass).flatten({ background: "#0c0c0c" }).resize(180, 180).png({ palette: true }).toBuffer();
  }
  if (pathname === "/icon-192.png") {
    return sharp(glass).resize(192, 192).png({ palette: true }).toBuffer();
  }
  if (pathname === "/icon-512.png") {
    return sharp(glass).resize(512, 512).png({ palette: true }).toBuffer();
  }
  if (pathname === "/icon-maskable-512.png") {
    const inner = await sharp(glass).flatten({ background: "#0c0c0c" }).resize(420, 420).toBuffer();
    return sharp({ create: { width: 512, height: 512, channels: 4, background: "#0c0c0c" } })
      .composite([{ input: inner, gravity: "center" }])
      .png({ palette: true })
      .toBuffer();
  }
  return null;
}

/**
 * Create a loopback-only preview HTTP server.
 * When `useWww` is false (default), serves directly in-place from the checkout with in-memory esbuild bundling.
 * When `useWww` is true, serves from `<root>/www`.
 */
export async function createPreviewServer(options = {}) {
  const root = resolve(options.root ?? ROOT);
  const useWww = Boolean(options.useWww);
  const wwwDir = join(root, "www");

  let bundleFiles = null;
  let manifestCache = null;
  let swCache = null;
  const generatedAssets = new Map();

  if (!useWww) {
    bundleFiles = await buildInMemoryBundle(root);
    for (const [pathKey, [surface, moving]] of Object.entries(CONTOUR_SPECS)) {
      generatedAssets.set(pathKey, Buffer.from(contours(surface, moving), "utf8"));
    }
  }

  const getManifest = async () => {
    if (!manifestCache) manifestCache = await buildInMemoryManifest(root);
    return manifestCache;
  };

  const getSw = async () => {
    if (!swCache) {
      const shell = [
        "./",
        "data/manifest.json",
        ...[...APP_STATIC_FILES].filter((f) => f !== "404.html"),
        "style.css",
        ...[...bundleFiles.keys()].map((k) => k.slice(1)),
        ...Object.keys(CONTOUR_SPECS).map((k) => k.slice(1)),
      ].sort();
      const swBody = await readFile(join(root, "app", "sw.js"), "utf8");
      const version = createHash("sha256")
        .update(swBody)
        .update(bundleFiles.get("/main.js") ?? "")
        .digest("hex")
        .slice(0, 12);
      swCache = Buffer.from(
        `const VERSION = ${JSON.stringify(version)};\nconst SHELL = ${JSON.stringify(shell)};\nconst DATA_FORMAT = ${DATA_FORMAT};\n${swBody}`,
        "utf8",
      );
    }
    return swCache;
  };

  const resolveInPlaceAsset = async (pathname) => {
    const clean = pathname === "/" ? "/index.html" : pathname;
    if (bundleFiles.has(clean)) {
      return { body: bundleFiles.get(clean), type: MIME_TYPES[extname(clean)] ?? "application/octet-stream" };
    }
    if (generatedAssets.has(clean)) {
      return { body: generatedAssets.get(clean), type: MIME_TYPES[extname(clean)] ?? "application/octet-stream" };
    }
    if (clean === "/style.css") {
      return { body: await readFile(join(root, "style.css")), type: MIME_TYPES[".css"] };
    }
    if (clean === "/data/manifest.json") {
      return { body: await getManifest(), type: MIME_TYPES[".json"] };
    }
    if (clean === "/sw.js") {
      return { body: await getSw(), type: MIME_TYPES[".js"] };
    }

    const topName = clean.slice(1);
    if (!topName.includes("/") && APP_STATIC_FILES.has(topName)) {
      return {
        body: await readFile(join(root, "app", topName)),
        type: MIME_TYPES[extname(topName)] ?? "application/octet-stream",
      };
    }

    if (clean === "/icon-180.png" || clean === "/icon-192.png" || clean === "/icon-512.png" || clean === "/icon-maskable-512.png") {
      const icon = await buildIcon(root, clean);
      if (icon) {
        generatedAssets.set(clean, icon);
        return { body: icon, type: MIME_TYPES[".png"] };
      }
    }

    const previewMatch = clean.match(/^\/preview-([a-z0-9-]+)\.webp$/);
    if (previewMatch) {
      const areaId = previewMatch[1];
      const src = safeContainedPath(join(root, "data"), join(areaId, "sectional.webp"));
      if (src) {
        const buf = await sharp(src).resize(720, 210, { fit: "cover" }).webp({ quality: 72 }).toBuffer().catch(() => null);
        if (buf) {
          generatedAssets.set(clean, buf);
          return { body: buf, type: MIME_TYPES[".webp"] };
        }
      }
    }

    if (clean.startsWith("/data/")) {
      const target = safeContainedPath(join(root, "data"), clean.slice("/data/".length));
      if (!target) return null;
      const body = await readFile(target).catch(() => null);
      if (!body) return null;
      return { body, type: MIME_TYPES[extname(target)] ?? "application/octet-stream" };
    }

    if (clean.startsWith("/maps/")) {
      const target = safeContainedPath(join(root, "maps"), clean.slice("/maps/".length));
      if (!target) return null;
      const body = await readFile(target).catch(() => null);
      if (!body) return null;
      return { body, type: MIME_TYPES[extname(target)] ?? "application/octet-stream" };
    }

    return null;
  };

  const resolveWwwAsset = async (pathname) => {
    const clean = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
    const rel = clean.replace(/^\/+/, "");
    const parts = rel.split("/");
    if (parts.some((p) => p === "_headers" || p.startsWith("."))) return null;
    const target = safeContainedPath(wwwDir, rel);
    if (!target) return null;
    const body = await readFile(target).catch(() => null);
    if (!body) return null;
    return { body, type: MIME_TYPES[extname(target)] ?? "application/octet-stream" };
  };

  const server = createServer(async (req, res) => {
    const addr = server.address();
    const activePort = addr && typeof addr === "object" ? addr.port : undefined;

    let pathname = "/";
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
    } catch {
      res.writeHead(400, { ...previewHeaders("/"), "Content-Type": "text/plain; charset=utf-8" });
      res.end("bad request");
      return;
    }

    const secHeaders = previewHeaders(pathname);

    if (!isLoopbackHost(req.headers.host, activePort)) {
      res.writeHead(403, { ...secHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("forbidden: loopback host required");
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...secHeaders, Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
      res.end("method not allowed");
      return;
    }

    if (pathname.includes("\0") || pathname.split("/").includes("..")) {
      res.writeHead(403, { ...secHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("forbidden");
      return;
    }

    try {
      const asset = useWww ? await resolveWwwAsset(pathname) : await resolveInPlaceAsset(pathname);
      if (!asset) {
        res.writeHead(404, { ...secHeaders, "Content-Type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      res.writeHead(200, { ...secHeaders, "Content-Type": asset.type, "Content-Length": String(asset.body.length) });
      res.end(req.method === "HEAD" ? undefined : asset.body);
    } catch {
      res.writeHead(500, { ...secHeaders, "Content-Type": "text/plain; charset=utf-8" });
      res.end("internal error");
    }
  });

  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const useWww = args.has("--www");
  const portArg = process.argv.slice(2).find((a) => a.startsWith("--port="));
  const port = Number(portArg ? portArg.slice("--port=".length) : (process.env.PORT ?? DEFAULT_PORT));
  const server = await createPreviewServer({ useWww });
  server.listen(port, "127.0.0.1", () => {
    const mode = useWww ? "www/" : "in-place (in-memory esbuild, 0 MB www/)";
    console.log(`skycake preview (${mode}): http://127.0.0.1:${port}/`);
  });
}
