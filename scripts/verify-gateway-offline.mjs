/**
 * Run against an isolated production build: node scripts/verify-gateway-offline.mjs <port>
 * No production URL, app login, existing browser data, or database is required.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { chromium } from "playwright";

const port = Number(process.argv[2]);
assert(Number.isInteger(port) && port > 0 && port <= 65535, "Supply a loopback port");
const host = "127.0.0.1";
const password = randomBytes(20).toString("hex");
const expected = "Basic " + Buffer.from("fixture:" + password).toString("base64");
const previousWorker = 'self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()))';

// The signed-out language switch invalidates the root layout. A statically
// prerendered icon would now try to write to the immutable application tree,
// even though the request itself could still return a valid PNG.
async function checkIcons(browser) {
  const origin = "http://" + host + ":" + port;
  const ctx = await browser.newContext({ serviceWorkers: "block", locale: "en-US" });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(origin + "/sign-in");
    for (const lang of ["en", "zh-CN", "en"]) {
      if (await page.locator("html").getAttribute("lang") !== lang) {
        const action = page.waitForResponse((res) =>
          res.url().startsWith(origin + "/") && res.request().method() === "POST");
        await page.locator("select[name=locale]").selectOption(lang);
        assert.equal((await action).status(), 200);
        await page.waitForFunction((value) => document.documentElement.lang === value, lang);
      }
      for (const [path, size] of [["/icon", 32], ["/apple-icon", 180], ["/pwa-icon/192", 192], ["/pwa-icon/512", 512]]) {
        const res = await ctx.request.get(origin + path, { maxRedirects: 0 });
        assert.equal(res.status(), 200, path);
        assert.equal(res.headers()["x-nextjs-cache"], undefined, path + " used the prerender cache");
        assert.equal(res.headers()["content-type"], "image/png");
        const bytes = await res.body();
        assert.equal(bytes.toString("hex", 0, 8), "89504e470d0a1a0a");
        assert.equal(bytes.readUInt32BE(16), size);
        assert.equal(bytes.readUInt32BE(20), size);
      }
    }
    console.log("PASS all four icon sizes before and after layout revalidation");
  } finally {
    await ctx.close();
  }
}

async function run(browser, gated, returning) {
  let previous = returning;
  let challengeCount = 0;
  const server = createServer((req, res) => {
    if (gated && req.headers.authorization !== expected) {
      challengeCount++;
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="local fixture"' }).end();
      return;
    }
    if (req.url === "/fixture") {
      res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>Fixture</title>");
      return;
    }
    if (previous && req.url === "/sw.js") {
      res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }).end(previousWorker);
      return;
    }
    if (req.method !== "GET" || !req.url.startsWith("/") || req.url.startsWith("//")) {
      res.writeHead(405).end();
      return;
    }
    const headers = { ...req.headers, host: host + ":" + port };
    delete headers.authorization;
    const upstream = request({ host, port, path: req.url, headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    upstream.on("error", () => res.writeHead(502).end());
    upstream.end();
  });
  await new Promise((resolve) => server.listen(0, host, resolve));
  const origin = "http://" + host + ":" + server.address().port;
  const ctx = await browser.newContext({
    locale: "en-US",
    httpCredentials: gated ? { username: "fixture", password, origin } : undefined,
  });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await ctx.addCookies([
      { name: "forte_theme", value: "light", url: origin },
      { name: "fixture_session", value: "never-persist-fixture", url: origin },
    ]);
    if (returning) {
      await page.goto(origin + "/fixture");
      await page.evaluate(async () => {
        await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
        const cache = await caches.open("forte-static-v5");
        await cache.put("/offline-app", new Response("previous version"));
        await cache.put("/_next/static/old.js", new Response("old chunk"));
      });
      previous = false;
    }
    assert.equal((await page.goto(origin + "/sign-in")).status(), 200);
    assert.equal(await page.locator("html").getAttribute("data-theme-preference"), "light");
    await page.evaluate(async () => {
      const c = await caches.open("forte-static-v5");
      const deadline = Date.now() + 20000;
      do {
        if ((await c.match("/offline-app"))?.headers.get("X-Forte-Offline-Shell") === "1"
          && await c.match("/offline-catalog.json") && await c.match("/audio/rest_chime.wav")) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      } while (Date.now() < deadline);
      throw new Error("The offline shell or a required asset was not cached");
    });
    const cached = await page.evaluate(async () => {
      const c = await caches.open("forte-static-v5");
      const keys = (await c.keys()).map((key) => new URL(key.url).pathname);
      const text = await (await c.match("/offline-app")).text();
      return {
        neutral: text.includes('data-theme-preference="system"') && !text.includes("never-persist-fixture"),
        privateEntries: keys.filter((k) => /^\/(?:api\/|account|sign-in|workouts\/)/.test(k)).length,
        font: keys.some((k) => k.endsWith(".woff2")),
        oldChunk: keys.includes("/_next/static/old.js"),
      };
    });
    assert.deepEqual(cached, { neutral: true, privateEntries: 0, font: true, oldChunk: returning });
    assert.equal(challengeCount > 0, gated);
    await page.close();
    await ctx.setOffline(true);
    const offline = await ctx.newPage();
    await offline.goto(origin + "/", { waitUntil: "domcontentloaded" });
    offline.setDefaultTimeout(8000);
    await offline.getByRole("button", { name: "Start empty workout" }).waitFor();
    await offline.reload();
    await offline.getByRole("button", { name: "Start empty workout" }).waitFor();
    console.log("PASS", gated ? "gateway" : "direct", returning ? "upgrade" : "fresh", "offline launch and reload");
  } finally {
    await ctx.close();
    server.closeAllConnections();
    server.close();
  }
}

const browser = await chromium.launch({ args: ["--no-proxy-server"] });
try {
  await checkIcons(browser);
  await run(browser, true, false);
  await run(browser, true, true);
  await run(browser, false, false);
} finally {
  await browser.close();
}
