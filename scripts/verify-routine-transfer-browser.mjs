// Run via verify:routine-transfer. Reuse the isolated workout fixture and
// its disposable signed-in browser. Never touch the system clipboard.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { verifyImportSync } from "./verify-import-sync.mjs";

export async function verifyTransfers({ browser, source, env, baseURL, pool }) {
  const runner = spawnSync("bun", ["--no-env-file", "-e",
    'import {auth} from "./lib/auth-server"; import {db} from "./lib/db"; import {invitationHeaders} from "./schema/tests/invitation-fixture"; await auth.api.signUpEmail({headers:await invitationHeaders(db,"recipient@example.test"),body:{email:"recipient@example.test",password:"forte-recipient-password",name:"Test Recipient"}}); process.exit(0)'],
  { env: { ...env, NODE_ENV: "development", EMAIL_API_KEY: undefined, EMAIL_FROM: undefined },
    windowsHide: true, timeout: 30000 });
  assert.equal(runner.status, 0, "Unable to seed local recipient");
  const context = await browser.newContext({ baseURL, locale: "en-US", viewport: { width: 390, height: 844 } });
  await context.route("**/*", route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const target = await context.newPage();
  const errors = [];
  target.on("pageerror", error => errors.push(error.message));
  target.setDefaultTimeout(12000);
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const capture = async name => {
    if (process.env.FORTE_TEST_SCREENSHOTS) {
      await target.screenshot({ path: join(process.env.FORTE_TEST_SCREENSHOTS, name + ".png") });
    }
  };
  const history = async () => (await pool.query("select id, owner_id, ended_at from workout order by id")).rows;
  const original = await history();
  const choose = async file => {
    const [picker] = await Promise.all([
      target.waitForEvent("filechooser"), button(target, "Import routines").click(),
    ]);
    await picker.setFiles(file);
  };
  try {
    await source.goto("/routines");
    await button(source, "Export routines").click();
    // Only the exercise picker can collapse its header in short windows.
    const originalSize = source.viewportSize();
    await source.setViewportSize({ width: 865, height: 220 });
    await source.waitForFunction(() => document.querySelector('[role="dialog"]')?.clientHeight <= 220);
    await source.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await source.setViewportSize(originalSize);
    await button(source, "Export routines").click();
    for (const title of [/Leg Day/, /Push Day/]) await source.getByRole("checkbox", { name: title }).check();
    const [download] = await Promise.all([
      source.waitForEvent("download"), button(source, "Download Forte JSON (2)").click(),
    ]);
    const file = await download.path();
    const data = JSON.parse(await readFile(file, "utf8"));
    assert.equal(data.routines.length, 2);
    assert.deepEqual(Object.keys(data).sort(), ["format", "routines", "version"]);
    assert.match(download.suggestedFilename(), /\.forte\.json$/);
    // Leg Day includes a custom exercise, so retain that file for the full
    // importer. Older servers support the two catalog-only plans.
    assert(data.routines.some(r => r.exercises.some(e => e.template.kind === "custom")));
    await button(source, "Export routines").click();
    for (const title of [/Pull Day/, /Push Day/]) await source.getByRole("checkbox", { name: title }).check();
    const [catalogExport] = await Promise.all([
      source.waitForEvent("download"), button(source, "Download Forte JSON (2)").click(),
    ]);
    const tablet = spawnSync(process.execPath, ["mobile/verification/catalog-import.mjs", await catalogExport.path()], {
      stdio: "inherit", windowsHide: true, timeout: 45000,
    });
    assert.equal(tablet.status, 0, "The tablet fallback must accept the real web export");
    await source.getByRole("link", { name: "Pull Day", exact: true }).click();
    await button(source, "Copy routine link").waitFor();
    await source.evaluate(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.copiedForTest = text; } },
    }));
    await button(source, "Copy routine link").click();
    await source.getByText("Public link copied to clipboard.").waitFor();
    const link = await source.evaluate(() => window.copiedForTest);
    assert(link.startsWith(baseURL + "/r/"));
    await target.goto(link);
    await target.getByRole("link", { name: "Sign in to save this routine" }).click();
    await target.locator("[name=email]").fill("recipient@example.test");
    await target.locator("[name=password]").fill("forte-recipient-password");
    await button(target, "Sign in").click();
    await target.waitForURL(link);
    const viewerCookies = await context.cookies();
    await context.clearCookies();
    await context.addCookies(await source.context().cookies());
    await button(target, "Save to my routines").click();
    await target.getByText(/The account changed/).waitFor();
    await context.clearCookies();
    await context.addCookies(viewerCookies);
    await button(target, "Save to my routines").click();
    await target.waitForURL(/\/routines\/[a-f0-9-]+$/);
    await target.getByRole("heading", { name: "Pull Day", exact: true }).waitFor();
    console.log("PASS selected file export, shared routine sign-in return and independent save");

    await target.goto("/routines");
    // Run the real tablet fallback against the full page. There must be
    // exactly one import control, owned by the web application.
    const js = await readFile(new URL("../mobile/android/app/src/main/assets/catalog-import.js", import.meta.url), "utf8");
    await target.addScriptTag({ content: "(" + js + ")(location.origin)" });
    assert.equal(await target.locator("main input[type=file]").count(), 1);
    assert.equal(await target.locator("#forte-catalog-import").count(), 0);
    await choose({ name: "account.json", mimeType: "application/json", buffer: Buffer.from('{"account":{},"workouts":[]}') });
    await target.getByText(/Choose a Forte routine JSON file/).waitFor();
    await choose(file);
    const add = button(target, "Add 2 routines");
    await add.waitFor();
    await capture("import-review");

    // Switch only between the two local synthetic accounts, while the dialog is open.
    const recipientCookies = await context.cookies();
    await context.clearCookies();
    await context.addCookies(await source.context().cookies());
    await add.click();
    await target.getByText(/The account changed/).waitFor();
    await context.clearCookies();
    await context.addCookies(recipientCookies);
    await target.goto("/routines");
    await choose(file);
    await add.click();
    await target.getByText("Added 2 routines.").waitFor();
    await target.getByRole("link", { name: "Leg Day", exact: true }).waitFor();
    await choose(file);
    await add.click();
    await target.getByText(/Skipped 2 duplicates/).waitFor();
    await capture("import-library");
    console.log("PASS one importer, wrong file refused, account switch blocked, two copies and no retry duplicates");

    await target.goto("/workout");
    for (const name of ["Push Day", "Pull Day", "Leg Day"]) {
      await target.getByRole("link", { name, exact: true }).waitFor();
    }
    await target.goto(link);
    await button(source, "Revoke share link").click();
    await source.getByText("Share link revoked.").waitFor();
    await button(target, "Save to my routines").click();
    await target.getByText(/expired or been revoked/).waitFor();
    assert.deepEqual(await history(), original);
    console.log("PASS stale preview refused after revocation and workout history unchanged");

    await context.addCookies([{ name: "forte_locale", value: "zh-CN", url: baseURL }]);
    await target.emulateMedia({ colorScheme: "dark" });
    await target.setViewportSize({ width: 340, height: 660 });
    await target.goto("/routines");
    await button(target, "导出训练计划").click();
    await button(target, "全选").click();
    await capture("export-zh");
    await button(target, "关闭").click();
    await target.getByRole("link", { name: "Leg Day", exact: true }).click();
    await button(target, "导出训练计划").click();
    const [single] = await Promise.all([
      target.waitForEvent("download"), button(target, "下载 Forte JSON 文件（1）").click(),
    ]);
    const exported = JSON.parse(await readFile(await single.path(), "utf8"));
    assert.deepEqual(exported.routines, data.routines.filter(r => r.title === "Leg Day"));
    await context.addCookies([{ name: "forte_locale", value: "en", url: baseURL }]);
    await target.setViewportSize({ width: 390, height: 844 });
    console.log("PASS Chinese single routine export matches the original prescription");

    await target.goto("/offline-app");
    await target.getByText("All routines", { exact: true }).first().waitFor();
    await context.setOffline(true);
    await target.getByText("All routines", { exact: true }).first().click();
    for (const name of ["Push Day", "Pull Day", "Leg Day"]) {
      await target.getByText(name, { exact: true }).first().waitFor();
    }
    const legDay = target.getByRole("listitem").filter({
      has: target.getByRole("heading", { name: "Leg Day", exact: true }),
    });
    await legDay.getByText(/Start routine/i).click();
    await button(target, "Finish").waitFor();
    // Built-in display names follow the last downloaded catalog language.
    // Check the stored slug and all set targets against the original file.
    const active = await target.evaluate(async () => {
      const request = indexedDB.open("forte-offline");
      const db = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const all = db.transaction("workouts").objectStore("workouts").getAll();
        const rows = await new Promise((resolve, reject) => {
          all.onsuccess = () => resolve(all.result);
          all.onerror = () => reject(all.error);
        });
        return rows.filter(w => w.ended_at === null);
      } finally { db.close(); }
    });
    assert.equal(active.length, 1);
    assert.equal(active[0].title, "Leg Day");
    const leg = data.routines.find(r => r.title === "Leg Day");
    assert.equal(active[0].exercises.length, leg.exercises.length);
    for (const [index, exercise] of active[0].exercises.entries()) {
      const expected = leg.exercises[index];
      if (expected.template.kind === "catalog") assert.equal(exercise.template.slug, expected.template.slug);
      else assert.equal(exercise.template.title, expected.template.title);
      assert.equal(exercise.rest_seconds, expected.rest_seconds);
      assert.deepEqual(exercise.sets.map(s => [s.reps, s.weight_kg, s.completed_at]),
        expected.sets.map(s => [s.reps, s.weight_kg, null]));
    }
    await target.getByRole("heading", { name: "Bulgarian Split Squat", exact: true }).waitFor();
    await target.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await capture("import-offline");
    assert.equal(await target.locator("input[aria-label=Reps]").first().getAttribute("placeholder"), "6");
    assert.equal(await target.getByRole("button", { name: /^Apply to / }).count(), 0);
    assert.deepEqual(await history(), original);
    console.log("PASS downloaded routines open offline without inheriting the sender's training history");
    await verifyImportSync({ browser, source, baseURL, pool, data });
    assert.deepEqual(await history(), original);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
