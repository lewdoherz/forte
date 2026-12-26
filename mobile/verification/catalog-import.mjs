import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

// Local browser fixture. No live hosts, real cookies or user files are needed.
const code = await readFile(new URL("../android/app/src/main/assets/catalog-import.js", import.meta.url), "utf8");
const origin = "https://training.example";
const catalog = JSON.parse(await readFile(new URL("../../public/offline-catalog.json", import.meta.url), "utf8"))
  .exercises.map(e => ({ ...e, is_custom: false }));
const plan = {
  title: "Sample <img src=x>", notes: "Example",
  exercises: [{
    template: { kind: "catalog", slug: "cycling", exercise_type: "distance_duration" },
    notes: "Steady", rest_seconds: 0, superset_key: null,
    sets: [{ set_type: "normal", weight_kg: null, reps: null, duration_seconds: 600, distance_meters: null, metrics: {} }],
  }],
};
const doc = process.argv[2] ? JSON.parse(await readFile(process.argv[2], "utf8")) :
  { format: "forte.routines", version: 1, routines: [plan, { ...plan, title: "Ride 2" }] };
const routines = [];
const requests = [];
let account = "test-owner";
let partial = false;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/offline/bootstrap") return route.fulfill({ json: {
      profile: { id: account, displayName: account }, routines, exercises: catalog
    } });
    if (url.pathname === "/api/offline/sync") {
      const req = route.request();
      const data = req.postDataJSON();
      requests.push({ owner: req.headers()["x-forte-owner"], data });
      if (!partial) routines.push(...data.routines.map(r => ({ ...r.input, id: r.id })));
      return route.fulfill({ json: { ok: true, routines: data.routines.map(r => ({ id: r.id, ok: !partial })) } });
    }
    return route.fulfill({ contentType: "text/html",
      body: '<html lang="en"><main><div><a href="/routines/new">Create routine</a></div></main></html>' });
  });
  await page.goto(origin + "/workout");
  async function install(host) {
    await page.evaluate("(" + code + ")(" + JSON.stringify(host) + ")");
  }
  const box = page.locator("#forte-catalog-import");
  const pick = async file => {
    const chooser = page.waitForEvent("filechooser");
    await box.getByText("Import routines", { exact: true }).click();
    await (await chooser).setFiles({ name: "example.forte.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file)) });
  };
  const submit = box.getByText("Import selected", { exact: true });
  await install("https://different.example");
  await page.evaluate(() => history.pushState({}, "", "/routines"));
  assert.equal(await box.count(), 0);
  await install(origin);
  await install(origin);
  assert.equal(await box.count(), 1);
  await pick({ ...doc, owner_id: "arbitrary" });
  await box.getByText(/Choose a Forte/).waitFor();
  await pick({ ...doc, routines: [{ ...plan, exercises: [{ ...plan.exercises[0], template: { kind: "custom" } }] }] });
  await box.getByText(/Choose a Forte/).waitFor();
  await pick(doc);
  await submit.waitFor();
  assert.equal(await box.locator("img").count(), 0);
  assert.equal(await box.locator("input:checked").count(), doc.routines.length);
  account = "another";
  await submit.click();
  await box.getByText(/sign in again/).waitFor();
  assert.equal(requests.length, 0);
  account = "test-owner";
  await pick(doc);
  await box.getByText("Cancel").click();
  assert.equal(requests.length, 0);
  partial = true;
  await pick(doc);
  await submit.click();
  await box.getByText(/could not be verified/).waitFor();
  partial = false;
  await pick(doc);
  await Promise.all([page.waitForEvent("load"), submit.click()]);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].owner, account);
  assert.deepEqual(Object.keys(requests[1].data), ["routines"]);
  assert.equal(routines.length, doc.routines.length);
  for (const [i, item] of requests[1].data.routines.entries()) {
    assert.equal(item.op, "upsert");
    assert.match(item.id, /^[a-f0-9-]{36}$/);
    const { folder_id, position, exercises, ...rest } = item.input;
    assert.equal(folder_id, null);
    assert.equal(position, i);
    const normalized = exercises.map(({ template_id, ...ex }) => {
      const { slug, exercise_type } = catalog.find(e => e.id === template_id);
      return { ...ex, template: { kind: "catalog", slug, exercise_type } };
    });
    assert.deepEqual({ ...rest, exercises: normalized }, doc.routines[i]);
  }
  await install(origin);
  await pick(doc);
  await submit.waitFor();
  assert.ok(await submit.isDisabled());
  await page.evaluate(() => {
    document.querySelector("main").insertAdjacentHTML("beforeend", '<input type="file" accept=".json">');
  });
  await box.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("PASS: origin, picker, rejection, account change, cancel, failed save, " +
    routines.length + " round-trips, duplicates, hosted UI precedence");
} finally {
  await browser.close();
}
