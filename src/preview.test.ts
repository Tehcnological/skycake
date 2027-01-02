import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { VIEWER_CSP, createPreviewServer, isLoopbackHost, previewHeaders } from "../scripts/preview.mjs";

function rawRequest(
  port: number,
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("previewHeaders emits exact skycake-site /viewer/* security headers and X-Robots-Tag: noindex, nofollow", () => {
  const rootHeaders = previewHeaders("/");
  assert.equal(rootHeaders["X-Robots-Tag"], "noindex, nofollow");
  assert.equal(rootHeaders["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
  assert.equal(rootHeaders["X-Content-Type-Options"], "nosniff");
  assert.equal(rootHeaders["X-Frame-Options"], "DENY");
  assert.equal(rootHeaders["Referrer-Policy"], "no-referrer");
  assert.equal(rootHeaders["Permissions-Policy"], "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  assert.match(rootHeaders["Permissions-Policy"], /payment=\(\), usb=\(\)/);
  assert.equal(rootHeaders["Content-Security-Policy"], VIEWER_CSP);
  for (const directive of [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ]) {
    assert.ok(rootHeaders["Content-Security-Policy"].includes(directive), `CSP must include ${directive}`);
  }
  assert.equal(rootHeaders["Cache-Control"], "no-cache");

  const cssHeaders = previewHeaders("/style.css");
  assert.equal(cssHeaders["Content-Security-Policy"], VIEWER_CSP);
  assert.equal(cssHeaders["Referrer-Policy"], "no-referrer");
  assert.equal(cssHeaders["Permissions-Policy"], "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  assert.equal(cssHeaders["X-Robots-Tag"], "noindex, nofollow");
  assert.equal(cssHeaders["Cache-Control"], undefined);
});

test("isLoopbackHost accepts localhost / 127.0.0.1 and rejects remote or rebinding hosts", () => {
  assert.equal(isLoopbackHost("127.0.0.1:5180", 5180), true);
  assert.equal(isLoopbackHost("localhost:5180", 5180), true);
  assert.equal(isLoopbackHost("LOCALHOST:5180", 5180), true);
  assert.equal(isLoopbackHost("127.0.0.1"), true);
  assert.equal(isLoopbackHost("localhost"), true);

  for (const bad of [
    "",
    undefined,
    null,
    "evil.example:5180",
    "127.0.0.1.evil.example:5180",
    "localhost.evil.example:5180",
    "192.168.1.50:5180",
    "0.0.0.0:5180",
    "127.0.0.1:9999",
    "localhost:70000",
    "skycake-site.pages.dev",
  ]) {
    assert.equal(isLoopbackHost(bad, 5180), false, `must reject host ${JSON.stringify(bad)}`);
  }
});

test("isolated loopback preview serves in-place viewer assets with full security headers and rejects non-localhost Host", async () => {
  const server = await createPreviewServer({ useWww: false });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port, address } = server.address() as AddressInfo;
  assert.equal(address, "127.0.0.1");

  try {
    const expected = {
      "x-robots-tag": "noindex, nofollow",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "content-security-policy": VIEWER_CSP,
    };

    // Fetch /
    const rootRes = await rawRequest(port, "/", { Host: `127.0.0.1:${port}` });
    assert.equal(rootRes.status, 200);
    assert.match(rootRes.body, /skycake viewer/i);
    assert.equal(rootRes.headers["cache-control"], "no-cache");
    for (const [k, v] of Object.entries(expected)) {
      assert.equal(rootRes.headers[k], v, `root response header ${k}`);
    }

    // Fetch /style.css
    const cssRes = await rawRequest(port, "/style.css", { Host: `localhost:${port}` });
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers["content-type"] ?? "", /text\/css/);
    assert.ok(cssRes.body.includes(".skycake"));
    for (const [k, v] of Object.entries(expected)) {
      assert.equal(cssRes.headers[k], v, `/style.css response header ${k}`);
    }

    // Fetch in-memory compiled /main.js and /data/manifest.json
    const mainRes = await rawRequest(port, "/main.js", { Host: `127.0.0.1:${port}` });
    assert.equal(mainRes.status, 200);
    assert.match(mainRes.headers["content-type"] ?? "", /text\/javascript/);
    assert.equal(mainRes.headers["cache-control"], "no-cache");
    assert.ok(mainRes.body.length > 500);

    const manifestRes = await rawRequest(port, "/data/manifest.json", { Host: `127.0.0.1:${port}` });
    assert.equal(manifestRes.status, 200);
    const manifest = JSON.parse(manifestRes.body) as { areas: Record<string, unknown>; maps: Record<string, unknown> };
    assert.ok("phoenix" in manifest.areas);
    assert.ok("usa" in manifest.maps && "alaska" in manifest.maps);

    // Reject non-localhost Host header (DNS rebinding guard)
    const badHostRes = await rawRequest(port, "/", { Host: `evil.example:${port}` });
    assert.equal(badHostRes.status, 403);
    assert.equal(badHostRes.headers["x-robots-tag"], "noindex, nofollow");

    // Block sensitive checkout paths (.git, package.json, _headers, traversal)
    for (const blocked of ["/.git/HEAD", "/package.json", "/_headers", "/data/../package.json", "/src/viewer.ts"]) {
      const r = await rawRequest(port, blocked, { Host: `127.0.0.1:${port}` });
      assert.ok(r.status === 403 || r.status === 404, `expected 403/404 for ${blocked}, got ${r.status}`);
      assert.equal(r.headers["x-robots-tag"], "noindex, nofollow");
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
