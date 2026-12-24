// Exercise the packaged HTML directly. No Next server, network, credentials,
// existing browser state, or native SDK is used. This is not a WKWebView test.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";

const browser = await chromium.launch();
const baseURL = "https://forte.invalid";

async function checkGuestRoutine(page) {
  const click = (pattern) => page.getByText(pattern).filter({ visible: true }).first().click();
  const reps = page.getByLabel("Reps", { exact: true });
  const target = page.getByLabel("Weight in kilograms", { exact: true });
  await click(/^All routines$/i);
  await click(/Create routine/i);
  await page.locator("input:visible").first().fill("Forte QA routine");
  await click(/Add exercise$/i);
  await click(/^21s Bicep Curl$/i);
  await click(/Add 1 exercise/i);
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
    await page.getByText(/Start empty workout/i).first().click();
    await page.getByText(/Add exercise$/i).first().click();
    const exercise = page.getByText("21s Bicep Curl", { exact: true }).first();
    await exercise.click();
    await page.getByText("Add 1 exercise", { exact: true }).click();
    await page.getByText("Add 1 exercise", { exact: true }).waitFor({ state: "hidden" });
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
