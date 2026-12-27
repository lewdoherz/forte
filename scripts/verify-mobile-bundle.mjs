// Exercise the packaged HTML directly. No Next server, network, credentials,
// existing browser state, or native SDK is used. This is not a WKWebView test.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";

const browser = await chromium.launch();
const baseURL = "https://forte.invalid";

// The K50 can render every row in the DOM while the filters and footer leave
// zero tappable pixels. Exercise the actual button and keep the draft open.
async function pickAcrossResize(page) {
  const original = page.viewportSize();
  const dialog = page.getByRole("dialog");
  const search = dialog.getByRole("searchbox");
  const row = dialog.getByRole("button", { name: "Select 21s Bicep Curl", exact: true }).first();
  const selected = dialog.getByRole("button", { name: "Deselect 21s Bicep Curl", exact: true }).first();
  const add = dialog.getByRole("button", { name: "Add 1 exercise", exact: true });
  await page.setViewportSize({ width: 865, height: 303 });
  await search.fill("21s");
  await row.click({ timeout: 3500 });
  await page.setViewportSize({ width: 360, height: 340 });
  assert.equal(await search.inputValue(), "21s");
  await selected.click();
  await row.click();
  // With the real landscape keyboard, the K50 has only 90 CSS pixels left.
  await page.setViewportSize({ width: 865, height: 90 });
  const inView = async (locator) => locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  });
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.clientHeight <= 90);
  assert(await inView(search), "Search hidden by keyboard");
  assert(await inView(add), "Add hidden by keyboard");
  assert(await inView(selected), "Selected exercise hidden by keyboard");
  await page.setViewportSize({ width: 568, height: 240 });
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.clientHeight > 180);
  const name = await selected.getByText("21s Bicep Curl", { exact: true }).boundingBox();
  assert(name && name.height < 60, "Exercise name collapsed into a column of letters");
  await page.setViewportSize({ width: 865, height: 351 });
  await add.click();
  await dialog.waitFor({ state: "hidden" });
  await page.setViewportSize(original);
}

async function checkGuestRoutine(page) {
  const click = (pattern) => page.getByText(pattern).filter({ visible: true }).first().click();
  const reps = page.getByLabel("Reps", { exact: true });
  const target = page.getByLabel("Weight in kilograms", { exact: true });
  await click(/^All routines$/i);
  await click(/Create routine/i);
  await page.locator("input:visible").first().fill("Forte QA routine");
  await click(/Add exercise$/i);
  await pickAcrossResize(page);
  assert.equal(await page.locator("input:visible").first().inputValue(), "Forte QA routine");
  await target.fill("12");
  await reps.fill("9");
  await page.getByRole("button", { name: "Create routine", exact: true }).click();
  await page.getByText("Forte QA routine", { exact: true }).first().waitFor();
  await page.reload();
  await click(/^All routines$/i);
  await click(/^Edit routine$/i);
  assert.equal(await target.inputValue(), "12");
  assert.equal(await reps.inputValue(), "9");
  await reps.fill("11");
  await click(/^Save changes$/i);
  await click(/^Start routine/i);
  const weight = page.getByLabel("kg", { exact: true });
  assert.equal(await weight.getAttribute("placeholder"), "12");
  assert.equal(await reps.getAttribute("placeholder"), "11");
  await weight.fill("12");
  await reps.fill("11");
  await page.getByRole("button", { name: "Complete set", exact: true }).click();
  await click(/^Finish$/i);
  await click(/^Save workout$/i);
  await page.getByText(/This workout stays on this device/).waitFor();
  await page.getByText(/12 kg × 11 reps/).first().waitFor();
  await page.reload();
  await click(/^Workout history$/i);
  assert.equal(await page.getByText("Forte QA routine", { exact: true }).count(), 1);
  await page.getByText(/132 kg/).first().waitFor();
  await page.reload();
  await page.getByText("Ready when you are.", { exact: true }).waitFor();
}

async function checkTraining(page) {
  const card = page.locator(".plan-card");
  const open = () => card.getByRole("button", { name: "Plan week", exact: true }).click();
  await open();
  await card.locator('select[name="routine"]').selectOption({ label: "Forte QA routine" });
  await card.locator('input[name="weekly"]').check();
  await card.getByRole("button", { name: "Save plan", exact: true }).click();
  await card.getByText("Plan saved").waitFor();
  const upcoming = card.locator("[data-planned]");
  await upcoming.click();
  const nextDate = await upcoming.getAttribute("data-planned");
  assert.equal(await card.locator('.plan-cell[aria-pressed="true"]').getAttribute("data-date"), nextDate);
  await card.getByRole("button", { name: "Clear this day" }).click();
  assert.equal(await upcoming.count(), 0);
  await card.getByRole("button", { name: "Undo last change" }).click();
  await card.getByText("Change undone").waitFor();
  assert.equal(await upcoming.getAttribute("data-planned"), nextDate);
  await card.getByRole("button", { name: "Close calendar" }).click();
  await card.getByText(/Up next/).waitFor();
  await page.reload();
  await open();
  await card.getByText("Today ✓ Completed").waitFor();
  await card.getByRole("button", { name: /✓ Forte QA routine/ }).click();
  await page.getByRole("region", { name: "Session highlights" }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "View progress", exact: true }).click();
  const trends = page.getByRole("region", { name: "Training trends" });
  await trends.getByText("Primary muscle groups").waitFor();
  await trends.getByText("132", { exact: true }).first().waitFor();
  assert.equal(await trends.locator("button[data-week]").count(), 8);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.reload();
  await open();
  await card.getByRole("button", { name: "End weekly repeat from this day" }).click();
  await card.getByText("No routine planned").waitFor();
  await card.locator('select[name="routine"]').selectOption({ label: "Forte QA routine" });
  await card.getByRole("button", { name: "Save plan", exact: true }).click();
  await card.locator("details summary").click();
  await card.getByRole("button", { name: "Add 1 session" }).click();
  assert.equal(await upcoming.count(), 1);
  await card.getByRole("button", { name: "Undo last change" }).click();
  assert.equal(await upcoming.count(), 0);
  await card.getByText("Today ✓ Completed").waitFor();
  await card.getByRole("button", { name: "Clear this day" }).click();
  await page.reload();
}

async function checkGuestReuse(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const text = (value) => page.getByText(value, { exact: true }).first();
  const reps = page.getByLabel("Reps", { exact: true });
  const weight = page.getByLabel("kg", { exact: true });
  const replace = async (from, to) => {
    await button("Replace " + from).click();
    await page.getByRole("searchbox").fill(to);
    await text(to).click();
    await button("Replace").click();
    await page.getByRole("heading", { name: to, exact: true }).waitFor();
  };
  await text("Workout history").click();
  await text("Forte QA routine").click();
  await button("Save as routine").click();
  assert.equal(await reps.inputValue(), "11");
  await button("Cancel").click();
  await button("Save as routine").click();
  await page.locator("input:visible").first().fill("Independent copy");
  await reps.fill("8");
  await button("Create routine").click();
  await text("Independent copy").waitFor();
  await page.reload();
  await text("All routines").click();
  await text("Forte QA routine").waitFor();
  await text("Independent copy").waitFor();
  await page.reload();
  await text("Workout history").click();
  await text("Forte QA routine").click();
  await button("Repeat workout").click();
  await button("Replace 21s Bicep Curl").waitFor();
  assert.equal(await weight.inputValue(), "");
  assert.equal(await weight.getAttribute("placeholder"), "12");
  assert.equal(await reps.inputValue(), "");
  assert.equal(await reps.getAttribute("placeholder"), "11");
  await button("Replace 21s Bicep Curl").click();
  await button("Cancel").click();
  await replace("21s Bicep Curl", "Bicep Curl (Cable)");
  assert.equal(await weight.getAttribute("placeholder"), "—");
  await page.getByText(/Add set$/).first().click();
  await reps.first().fill("7");
  await replace("Bicep Curl (Cable)", "Bicep Curl (Dumbbell)");
  await page.reload();
  await page.getByText(/Resume workout/i).first().click();
  await text("Bicep Curl (Dumbbell)").waitFor();
  await text("Bicep Curl (Cable)").waitFor();
  assert.equal(await reps.count(), 2);
  assert.equal(await reps.first().inputValue(), "7");
  assert.equal(await reps.last().inputValue(), "");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await button("Discard workout").click();
  await button("Discard workout").last().click();
  await page.getByText(/Start empty workout/i).first().waitFor();
  await page.reload();
  await text("Workout history").click();
  await page.getByText(/132 kg/).first().waitFor();
  assert.equal(await text("Forte QA routine").isVisible(), true);
  await page.reload();
}

async function checkGuestProgression(page, platform) {
  const text = (name) => page.getByText(name, { exact: true }).first();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const weight = page.getByLabel("kg", { exact: true });
  const reps = page.getByLabel("Reps", { exact: true });
  const apply = button("Apply to 1 working set");
  const repeat = async () => {
    await text("Workout history").click();
    await text("Forte QA routine").click();
    await button("Repeat workout").click();
    await apply.waitFor();
  };
  await repeat();
  await text("Try 12 kg × 11").waitFor();
  assert.equal(await weight.inputValue(), "");
  await apply.click();
  await apply.waitFor({ state: "hidden" });
  assert.equal(await weight.inputValue(), "12");
  assert.equal(await reps.inputValue(), "11");
  await button("Complete set").click();
  await text("Finish").click();
  await text("Save workout").click();
  await page.getByText(/This workout stays on this device/).waitFor();
  await page.reload();
  await repeat();
  await text("Try 13 kg × 11").waitFor();
  assert.equal(await weight.getAttribute("placeholder"), "12");
  assert.equal(await weight.inputValue(), "");
  assert.equal(await reps.inputValue(), "");
  if (process.env.FORTE_TEST_SCREENSHOTS) {
    await page.screenshot({ path: resolve(process.env.FORTE_TEST_SCREENSHOTS, platform + "-progression.png") });
  }
  await page.setViewportSize({ width: 320, height: 690 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await apply.click();
  await apply.waitFor({ state: "hidden" });
  assert.equal(await weight.inputValue(), "13");
  assert.equal(await reps.inputValue(), "11");
  assert.equal(await apply.count(), 0);
  // Simulate a busy device. Hold the next write in the disposable guest
  // store so "Saved" cannot race ahead of IndexedDB or a second edit.
  await page.evaluate(async () => {
    const open = indexedDB.open("forte-local-guest");
    const db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction("workouts", "readwrite");
    const store = tx.objectStore("workouts");
    let held = true;
    const keepOpen = () => { if (held) store.count().onsuccess = keepOpen; };
    window.releaseProgressionWrite = () => { held = false; db.close(); };
    keepOpen();
  });
  await weight.fill("12");
  await weight.fill("12.5");
  await text("Saving…").waitFor();
  assert.equal(await text("Saved on this device · offline").count(), 0);
  await page.evaluate(() => window.releaseProgressionWrite());
  await text("Saved on this device · offline").waitFor();
  await page.reload();
  await page.getByText(/Resume workout/i).first().click();
  await text("Saved on this device · offline").waitFor();
  await button("Complete set").waitFor();
  assert.equal(await weight.inputValue(), "12.5");
  assert.equal(await reps.inputValue(), "11");
  assert.equal(await apply.count(), 0);
  await button("Discard workout").click();
  await button("Discard workout").last().click();
  await page.getByText(/Start empty workout/i).first().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await text("Workout history").click();
  await text("Forte QA routine").waitFor();
  assert.equal(await page.getByText("Forte QA routine", { exact: true }).count(), 2);
  await page.reload();
}

async function verify(platform, colorScheme) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    colorScheme,
    locale: "en-US",
    serviceWorkers: "block",
  });
  const failures = [];
  try {
    await context.addInitScript((ios) => {
      Object.defineProperty(navigator, "onLine", { get: () => false });
      if (!ios) return;
      // Chromium lacks WKURLSchemeHandler for fetch. Route only the local
      // catalog request through our Playwright fixture. Keep real asset URLs
      // for CSS, font files and images so absolute hosted paths will fail.
      const original = window.fetch;
      window.fetch = (url, options) => original(
        url === "forte-asset://local/offline-catalog.json" ? "/offline-catalog.json" : url,
        options,
      );
    }, platform === "ios");

    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      const path = decodeURIComponent(url.pathname);
      const site = url.origin === baseURL;
      const asset = platform === "android" ? site :
        url.protocol === "forte-asset:" && url.host === "local";
      if (!path.includes("..") && !path.includes("\\")) {
        if (site && path === "/offline-app") {
          return route.fulfill({ path: resolve("mobile/offline-dist", platform, "offline-app.html") });
        }
        if (asset && path.startsWith("/_next/static/")) {
          return route.fulfill({ path: resolve("mobile/offline-dist" + path) });
        }
        if ((site && path === "/offline-catalog.json") ||
            (asset && /^\/(?:exercise-media\/thumbnails|body-heatmap)\//.test(path))) {
          return route.fulfill({ path: resolve("public" + path) });
        }
      }
      failures.push("Unexpected asset " + path);
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on("pageerror", (error) => failures.push(error.message || error.name));
    await page.goto("/offline-app");
    await page.getByText("Ready when you are.", { exact: true }).waitFor();
    const layout = await page.evaluate(async () => {
      await document.fonts.ready;
      return {
        theme: document.documentElement.dataset.theme,
        overflow: document.documentElement.scrollWidth > innerWidth,
        loaded: Array.from(document.fonts).some((f) => f.status === "loaded" && f.family === "dmSans"),
      };
    });
    assert.deepEqual(layout, { theme: colorScheme, overflow: false, loaded: true });
    await checkGuestRoutine(page);
    console.log("PASS", platform, "guest routine, edit, set targets, local finish and history");
    if (process.argv.includes("--training")) {
      await checkTraining(page);
      console.log("PASS", platform, "guest schedule, completed session, weekly trends, reload and layout");
    }
    await checkGuestReuse(page);
    console.log("PASS", platform, "offline routine copy, repeat, full and partial swaps, restart and intact history");
    await checkGuestProgression(page, platform);
    console.log("PASS", platform, "opt-in offline progression, manual override, reload and intact history");
    await page.getByText(/Start empty workout/i).first().click();
    await page.getByText(/Add exercise$/i).first().click();
    const exercise = page.getByText("21s Bicep Curl", { exact: true }).first();
    await pickAcrossResize(page);
    await exercise.waitFor();
    await page.reload();
    await page.getByText(/Resume workout/i).first().click();
    await exercise.waitFor();
    assert.deepEqual(failures, []);
    console.log("PASS", platform, colorScheme, "packaged guest workout restored with its exercise");
  } catch (error) {
    if (failures.length) console.error(platform, failures.slice(0, 5));
    throw error;
  } finally {
    await context.close();
  }
}

try {
  await verify("android", "light");
  await verify("ios", "dark");
} finally {
  await browser.close();
}
