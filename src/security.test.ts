import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";
import type { AirspaceFile } from "./airspace.js";
import type { Procedure } from "./procedure.js";
import type { Quiz } from "./quiz.js";
import { validateQuiz, validateWalkthrough } from "./validate.js";
import type { Walkthrough } from "./walkthrough.js";

const ROOT = resolve(import.meta.dirname, "..");
const readText = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

test("AVN-01: workflows pin all GitHub Actions by 40-char SHA, disable checkout credential persistence, and declare least-privilege permissions", () => {
  const wfDir = join(ROOT, ".github", "workflows");
  const files = readdirSync(wfDir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
  assert.ok(files.length >= 4, "expected all workflow files");

  for (const file of files) {
    const content = readFileSync(join(wfDir, file), "utf8");
    assert.match(content, /^permissions:/m, `${file} must declare top-level permissions`);

    const usesMatches = [...content.matchAll(/uses:\s*([^\s#]+)/g)];
    assert.ok(usesMatches.length > 0, `${file} must contain uses: steps`);
    for (const [, ref] of usesMatches) {
      assert.match(
        ref,
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[0-9a-f]{40}$/,
        `${file}: action ${ref} must be pinned to a full 40-char commit SHA`,
      );
    }

    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/uses:\s*actions\/checkout@/.test(lines[i])) {
        const block = lines.slice(i, i + 10).join("\n");
        assert.match(block, /persist-credentials:\s*false/, `${file}:${i + 1} actions/checkout must set persist-credentials: false`);
      }
    }
  }
});

test("AVN-01: charts.yml and plates.yml replace floating npx wrangler with lockfile-pinned npm ci --ignore-scripts separated from Cloudflare secrets", () => {
  const pkgPath = join(ROOT, ".github", "wrangler", "package.json");
  const lockPath = join(ROOT, ".github", "wrangler", "package-lock.json");
  assert.ok(existsSync(pkgPath), ".github/wrangler/package.json must exist");
  assert.ok(existsSync(lockPath), ".github/wrangler/package-lock.json must exist");

  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { devDependencies?: Record<string, string> };
  const wranglerVer = pkg.devDependencies?.wrangler ?? "";
  assert.match(wranglerVer, /^\d+\.\d+\.\d+$/, `wrangler must be exact-pinned in .github/wrangler/package.json, got ${JSON.stringify(wranglerVer)}`);

  const lock = JSON.parse(readFileSync(lockPath, "utf8")) as { packages?: Record<string, { integrity?: string }> };
  const entries = Object.entries(lock.packages ?? {}).filter(([k]) => k !== "");
  assert.ok(entries.length > 0, "wrangler lockfile must contain resolved packages");
  assert.ok(entries.every(([, v]) => typeof v.integrity === "string" && v.integrity.startsWith("sha512-")), "all locked wrangler packages must have sha512 integrity");

  for (const rel of [".github/workflows/charts.yml", ".github/workflows/plates.yml"]) {
    const wf = readText(rel);
    assert.doesNotMatch(wf, /\bnpx\b[^\n]*wrangler/, `${rel} must not invoke floating npx wrangler`);
    assert.match(wf, /npm\s+--prefix\s+wrangler-tool\/\.github\/wrangler\s+ci\s+--ignore-scripts/, `${rel} must install wrangler via lockfile npm ci --ignore-scripts`);
    assert.match(wf, /\.\/wrangler-tool\/\.github\/wrangler\/node_modules\/\.bin\/wrangler\s+pages\s+deploy/, `${rel} must invoke the locally installed lockfile wrangler binary`);

    // Verify the Install Wrangler step does not carry Cloudflare secrets in env.
    const installIdx = wf.indexOf("- name: Install Wrangler");
    const uploadIdx = wf.indexOf("- name: Upload");
    assert.ok(installIdx > 0 && uploadIdx > installIdx, `${rel} must run Install Wrangler before Upload`);
    const installSegment = wf.slice(installIdx, uploadIdx);
    assert.doesNotMatch(installSegment, /CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID/, `${rel} Install Wrangler step must not receive Cloudflare secrets`);
  }
});

test("AVN-03: charts.yml and plates.yml record immutable deploy provenance (--commit-hash github.sha --commit-dirty=false)", () => {
  for (const rel of [".github/workflows/charts.yml", ".github/workflows/plates.yml"]) {
    const wf = readText(rel);
    assert.doesNotMatch(wf, /--commit-dirty=true/, `${rel} must not pass --commit-dirty=true`);
    assert.match(wf, /--commit-hash\s+"\$\{\{\s*github\.sha\s*\}\}"/, `${rel} must pass --commit-hash "\${{ github.sha }}"`);
    assert.match(wf, /--commit-dirty=false/, `${rel} must pass --commit-dirty=false`);
  }
});

test("AVN-04: all 5 tile/plate Cloudflare Pages _headers include HSTS, nosniff, DENY, and sandbox CSP while preserving CORS", () => {
  const requiredHeaders = [
    "Access-Control-Allow-Origin: *",
    "Cache-Control: public, max-age=86400",
    "X-Robots-Tag: noindex",
    "Strict-Transport-Security: max-age=31536000",
    "X-Content-Type-Options: nosniff",
    "X-Frame-Options: DENY",
    "Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox",
  ];

  for (const rel of [".github/workflows/charts.yml", ".github/workflows/plates.yml"]) {
    const wf = readText(rel);
    for (const header of requiredHeaders) {
      assert.ok(wf.includes(header), `${rel} _headers generation must include "${header}"`);
    }
  }
});

test("AVN-05: scripts/build-area.ts validates airport IDs and enforces containment BEFORE writeFile", async () => {
  const src = readText("scripts/build-area.ts");
  assert.doesNotMatch(
    src,
    /for\s*\(\s*const\s+a\s+of\s+kept\s*\)\s*await\s+writeFile\(join\(dir,\s*`\$\{a\.id\}\.json`\)/,
    "build-area.ts must not write <a.id>.json before validating airport IDs",
  );
  assert.match(src, /writeAirportProcedures\(/, "build-area.ts procedures() must delegate to validated writeAirportProcedures()");

  const mod = (await import("../scripts/procedure-files.js")) as {
    isValidAirportId: (id: string) => boolean;
    safeAirportJsonPath: (dir: string, id: string) => string;
    writeAirportProcedures: <A extends { id: string }, P extends { airport: string }>(
      dir: string,
      airports: A[],
      procedures: P[],
    ) => Promise<{ valid: A[]; rejected: A[] }>;
  };

  const sandbox = await mkdtemp(join(tmpdir(), "skycake-avn05-"));
  const procDir = join(sandbox, "procedures");
  try {
    for (const badId of ["../pwn", "..\\pwn", "/pwn", "A/B", "A\\B", "..", ".", "", "kphx", "K1", "KPHX1", "KP X", "KPH\0"]) {
      assert.equal(mod.isValidAirportId(badId), false, `expected invalid airport ID: ${JSON.stringify(badId)}`);
      assert.throws(() => mod.safeAirportJsonPath(procDir, badId), `expected safeAirportJsonPath to reject ${JSON.stringify(badId)}`);
    }

    const okPath = mod.safeAirportJsonPath(procDir, "KPHX");
    assert.ok(resolve(okPath).startsWith(resolve(procDir) + sep));

    const airports = [
      { id: "KPHX" },
      { id: "04G" },
      { id: "../escaped" },
      { id: "..\\escaped2" },
      { id: "A/B" },
      { id: "kphx" },
    ];
    const procedures = [
      { airport: "KPHX", name: "ILS RWY 07L" },
      { airport: "../escaped", name: "PWN" },
    ];

    const { valid, rejected } = await mod.writeAirportProcedures(procDir, airports, procedures);
    assert.deepEqual(valid.map((a) => a.id), ["KPHX", "04G"]);
    assert.deepEqual(rejected.map((a) => a.id), ["../escaped", "..\\escaped2", "A/B", "kphx"]);

    assert.ok(existsSync(join(procDir, "KPHX.json")), "valid airport KPHX.json must be written");
    assert.ok(existsSync(join(procDir, "04G.json")), "valid 3-char airport 04G.json must be written");
    assert.equal(existsSync(join(sandbox, "escaped.json")), false, "traversal file ../escaped.json must NOT be created");
    assert.equal(existsSync(join(sandbox, "escaped2.json")), false, "traversal file ..\\escaped2.json must NOT be created");
    assert.deepEqual(readdirSync(procDir).sort(), ["04G.json", "KPHX.json"]);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("AVN-15: diagramPdf enforces https: scheme only in freeroam and validate, and demo avoids innerHTML", async () => {
  const freeroam = (await import("./freeroam.js")) as { safeDiagramPdfUrl?: (raw: unknown) => string | undefined };
  assert.equal(typeof freeroam.safeDiagramPdfUrl, "function", "freeroam.ts must export safeDiagramPdfUrl()");

  const safe = freeroam.safeDiagramPdfUrl!;
  assert.equal(safe("https://aeronav.faa.gov/d-tpp/2613/00322AD.PDF"), "https://aeronav.faa.gov/d-tpp/2613/00322AD.PDF");
  assert.equal(safe("HTTPS://aeronav.faa.gov/d-tpp/2613/00322AD.PDF"), "https://aeronav.faa.gov/d-tpp/2613/00322AD.PDF");
  for (const bad of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "  javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "http://aeronav.faa.gov/d-tpp/2613/00322AD.PDF",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
    "//evil.example/diagram.pdf",
    "",
    "   ",
    undefined,
    null,
  ]) {
    assert.equal(safe(bad), undefined, `must reject non-https diagramPdf: ${JSON.stringify(bad)}`);
  }

  const freeroamSrc = readText("src/freeroam.ts");
  assert.match(freeroamSrc, /window\.open\(pdf,\s*"_blank",\s*"noopener,noreferrer"\)/, "freeroam.ts must open diagramPdf with noopener,noreferrer");
  assert.match(freeroamSrc, /safeDiagramPdfUrl\(/, "freeroam.ts must validate diagramPdf with safeDiagramPdfUrl()");

  const phoenix: AirspaceFile = JSON.parse(readText("data/phoenix/area.json"));
  const files = async (airport: string): Promise<Procedure[]> => JSON.parse(readText(`data/phoenix/procedures/${airport}.json`));
  const badData: AirspaceFile = {
    ...phoenix,
    airports: phoenix.airports.map((a, idx) =>
      idx === 0 ? { ...a, diagramPdf: "javascript:alert(1)" } : idx === 1 ? { ...a, diagramPdf: "http://aeronav.faa.gov/a.pdf" } : a,
    ),
  };
  const w: Walkthrough = { id: "t", title: "T", area: "phoenix", steps: [{ caption: "a", scene: { raise: ["B"] } }] };
  const wProblems = await validateWalkthrough(w, badData, files, "phoenix");
  assert.ok(wProblems.some((p) => p.includes("diagramPdf")), `validateWalkthrough must flag invalid diagramPdf, got: ${JSON.stringify(wProblems)}`);

  const q: Quiz = { id: "q", title: "Q", area: "phoenix", items: [{ type: "find", prompt: "?", answer: { area: phoenix.areas[0].id } }] };
  const qProblems = await validateQuiz(q, badData, files, "phoenix");
  assert.ok(qProblems.some((p) => p.includes("diagramPdf")), `validateQuiz must flag invalid diagramPdf, got: ${JSON.stringify(qProblems)}`);

  const demoHtml = readText("demo/amdb-prototype.html");
  assert.doesNotMatch(demoHtml, /\.innerHTML\s*=/, "demo/amdb-prototype.html must not assign innerHTML");
});
