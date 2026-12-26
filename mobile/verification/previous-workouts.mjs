// Run with node mobile/verification/previous-workouts.mjs. All requests stay in Playwright.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const html = await readFile(new URL("../previous-workouts.html", import.meta.url), "utf8");
const browser = await chromium.launch();
try {
  for (const locale of ["en-US", "zh-CN"]) {
    const context = await browser.newContext({ locale, serviceWorkers: "block" });
    const page = await context.newPage();
    const unexpected = [];
    const origin = "https://previous.invalid/";
    await context.route("**/*", route => {
      if (route.request().url() === origin && route.request().isNavigationRequest()) {
        return route.fulfill({ contentType: "text/html", body: html });
      }
      unexpected.push(route.request().url());
      return route.abort();
    });
    await page.goto(origin);
    await page.locator("main p").waitFor();
    assert.deepEqual(await page.evaluate(() => indexedDB.databases()), []);
    await page.evaluate(async () => {
      const guest = {
        id: "draft", owner_id: "local-guest", title: "My workout", started_at: 1000,
        notes: '<img src="/leak" onerror="window.changed = true">',
        exercises: [{ template: { title: "Curl" }, sets: [{ weight_kg: 12, reps: 7, completed_at: 1001 }] }],
      };
      for (const [name, version] of [["forte-local-guest", 1], ["forte-offline", 3], ["forte-pending:other", 2]]) {
        await new Promise((resolve, reject) => {
          const r = indexedDB.open(name, version);
          r.onupgradeneeded = () => r.result.createObjectStore("workouts");
          r.onerror = () => reject(r.error);
          r.onsuccess = () => {
            const tx = r.result.transaction("workouts", "readwrite");
            const store = tx.objectStore("workouts");
            store.put({ ...guest, owner_id: "other", title: "PRIVATE" }, "private");
            if (name === "forte-local-guest") store.put(guest, guest.id);
            tx.oncomplete = () => { r.result.close(); resolve(); };
            tx.onabort = () => reject(tx.error);
          };
        });
      }
    });
    await page.addInitScript(() => {
      window.audit = [];
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (...args) {
        window.audit.push(args[0]);
        return open.apply(this, args);
      };
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        window.audit.push(args[1]);
        return transaction.apply(this, args);
      };
    });
    await page.reload();
    await page.locator("summary").click({ timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => window.audit), ["forte-local-guest", "readonly"]);
    const body = await page.locator("main").innerText();
    assert.match(body, /Curl/);
    assert.ok(body.includes(locale === "en-US" ? "✓ 12 kg · 7 reps" : "✓ 12 kg · 7 次"));
    assert.doesNotMatch(body, /PRIVATE/);
    assert.equal(await page.locator("img").count(), 0);
    assert.deepEqual(unexpected, []);
    await context.close();
    console.log("PASS", locale, "empty storage, guest-only access, read-only transaction and inert workout text");
  }
} finally {
  await browser.close();
}
