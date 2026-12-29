// Builds SkyCake Viewer (app/) into www/: the app bundled with three.js, the library's style.css, the area data, a data
// manifest and the service worker. npm run app; skycake-site's build runs the same. www/ is not in package.json files, so sites
// that install skycake never get it.
import { build } from "esbuild";
import sharp from "sharp";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { contours } from "./contours.mjs";

const out = "www";
const DAY = 864e5;
// The format of data/. Raise it when an older viewer could not read the new files, so a rollback leaves nobody with them
// (app/sw.js). 2: compressed terrain, 1.3.0.
const DATA_FORMAT = 2;

await rm(out, { recursive: true, force: true });
await build({ entryPoints: ["app/main.ts"], bundle: true, splitting: true, format: "esm", target: "es2022", minify: true, define: { DATA_FORMAT: String(DATA_FORMAT) }, outdir: out, logLevel: "warning" });
for (const f of ["index.html", "help.html", "privacy.html", "terms.html", "accessibility.html", "404.html", "app.css", "a11y.js", "manifest.webmanifest", "_headers", "preview-usa.webp", "preview-alaska.webp"]) await cp(`app/${f}`, `${out}/${f}`);
await cp("style.css", `${out}/style.css`);
// The icons all come from the Icon Composer Liquid Glass render (design/icon). Android, desktop and the favicon use it
// with its own rounded corners; iOS's apple-touch-icon (icon-180.png) is flattened onto #0c0c0c, as iOS rounds it.
// Maskable pads it inside Android's safe zone on #0c0c0c, so adaptive circles never clip the emblem or show its rim.
const glass = "design/icon/export/png/skycake-liquidglass-1024.png";
await sharp(glass).flatten({ background: "#0c0c0c" }).resize(180, 180).png({ palette: true, effort: 10 }).toFile(`${out}/icon-180.png`);
for (const size of [192, 512]) await sharp(glass).resize(size, size).png({ palette: true, effort: 10 }).toFile(`${out}/icon-${size}.png`);
const inner = await sharp(glass).flatten({ background: "#0c0c0c" }).resize(420, 420).toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: "#0c0c0c" } }).composite([{ input: inner, gravity: "center" }]).png({ palette: true, effort: 10 }).toFile(`${out}/icon-maskable-512.png`);
// The start screen's contour lines: top-level files, so they are in the shell below and work offline. The still ones,
// for reduced motion and accessibility mode, must not move.
for (const surface of ["page", "card"]) {
  const moving = contours(surface, true), still = contours(surface, false);
  assert.ok(moving.includes("animation") && !still.includes("animation"));
  await writeFile(`${out}/contours-${surface}.svg`, moving);
  await writeFile(`${out}/contours-${surface}-still.svg`, still);
}
await cp("data", `${out}/data`, { recursive: true });
await cp("maps", `${out}/maps`, { recursive: true });

// The data manifest: per area, its edition, the date it is current through, a revision that changes with any file,
// and its files for an offline copy.
// Through: the last day of the area's 28-day procedure cycle. Areas built before the cycle was recorded fall back to
// their chart edition, the earliest cycle they can be from.
const areas = {};
for (const id of (await readdir("data")).sort()) {
  await sharp(`data/${id}/sectional.webp`).resize(720, 210, { fit: "cover" }).webp({ quality: 72 }).toFile(`${out}/preview-${id}.webp`);
  const files = [];
  let bytes = 0;
  const rev = createHash("sha256");
  for (const f of (await readdir(`data/${id}`, { recursive: true })).map((p) => p.replaceAll("\\", "/")).sort()) {
    const s = await stat(`data/${id}/${f}`);
    if (!s.isFile()) continue;
    files.push(f);
    bytes += s.size;
    rev.update(f).update(await readFile(`data/${id}/${f}`));
  }
  const { edition, cycle = edition } = JSON.parse(await readFile(`data/${id}/area.json`, "utf8"));
  assert.match(edition, /^\d{4}-\d{2}-\d{2}$/, `${id}: edition`);
  assert.match(cycle, /^\d{4}-\d{2}-\d{2}$/, `${id}: cycle`);
  const through = new Date(Date.parse(cycle) + 27 * DAY).toISOString().slice(0, 10);
  areas[id] = { edition, through, rev: rev.digest("hex").slice(0, 12), bytes, files };
}
assert.ok(Object.keys(areas).length >= 16 && "phoenix" in areas, "every area built");
for (const a of Object.values(areas)) assert.ok(a.files.includes("area.json") && a.files.includes("sectional.webp"));
// The whole-country maps: streamed, so no files to save.
const maps = {};
for (const id of ["usa", "alaska"]) {
  const { edition, cycle } = JSON.parse(await readFile(`maps/${id}/area.json`, "utf8"));
  maps[id] = { edition, through: new Date(Date.parse(cycle) + 27 * DAY).toISOString().slice(0, 10) };
}
await writeFile(`${out}/data/manifest.json`, JSON.stringify({ areas, maps }));

// The service worker caches the top-level shell files and data manifest. Changing any of them updates VERSION.
// _headers is Cloudflare's, never served; 404.html is what a missing file gets, not a page to keep.
const shell = ["./", "data/manifest.json", ...(await readdir(out, { withFileTypes: true })).filter((d) => d.isFile() && !["_headers", "404.html"].includes(d.name)).map((d) => d.name).sort()];
const hash = createHash("sha256");
for (const f of shell.slice(1)) hash.update(f).update(await readFile(`${out}/${f}`));
const sw = `const VERSION = ${JSON.stringify(hash.digest("hex").slice(0, 12))};\nconst SHELL = ${JSON.stringify(shell)};\nconst DATA_FORMAT = ${DATA_FORMAT};\n${await readFile("app/sw.js", "utf8")}`;
await writeFile(`${out}/sw.js`, sw);
assert.ok(!shell.includes("_headers") && shell.includes("a11y.js"));
assert.ok(shell.includes("index.html") && shell.includes("main.js") && shell.includes("help.html") && shell.includes("privacy.html") && shell.includes("terms.html") && shell.includes("accessibility.html"));
for (const f of ["contours-page.svg", "contours-page-still.svg", "contours-card.svg", "contours-card-still.svg"]) assert.ok(shell.includes(f), f);
console.log(`www/: ${shell.length} shell files, areas ${Object.entries(areas).map(([id, a]) => `${id} ${a.edition} through ${a.through}`).join(", ")}`);
