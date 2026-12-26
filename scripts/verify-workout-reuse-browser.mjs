// Run after a production Next build. No shared DB, existing browser profile
// or installed app is used. The demo account lives only in this scratch cluster.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";
import { Pool } from "pg";
import { chromium } from "playwright";

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  probe.close();
  await once(probe, "close");
  return port;
}

async function eventually(check, description) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await sleep(150);
  }
  throw new Error("Timed out waiting for " + description);
}

assert(existsSync(".next/BUILD_ID"), "Build Forte first");
const port = await freePort();
const password = randomUUID();
const pg = new EmbeddedPostgres({
  databaseDir: join(tmpdir(), "forte-reuse-" + randomUUID()),
  user: "postgres", password, port, persistent: false,
  initdbFlags: ["--encoding=UTF8"], postgresFlags: ["-h", "127.0.0.1"],
  onLog() {}, onError() {},
});
const databaseURL = "postgresql://postgres:" + password + "@127.0.0.1:" + port + "/forteqa";
let server, browser, pool;
await pg.initialise();
await pg.start();
try {
  await pg.createDatabase("forteqa");
  const appPort = await freePort();
  const baseURL = "http://localhost:" + appPort;
  const env = {
    ...process.env, DATABASE_URL: databaseURL, BETTER_AUTH_URL: baseURL,
    BETTER_AUTH_SECRET: randomUUID() + randomUUID(), NEXT_TELEMETRY_DISABLED: "1",
    EMAIL_API_KEY: "re_local_fixture", EMAIL_FROM: "Forte <noreply@example.invalid>",
    NODE_ENV: "production",
  };
  for (const script of ["scripts/migrate.ts", "scripts/seed-dev.ts"]) {
    const seed = spawnSync("bun", ["--no-env-file", "run", script], {
      env: { ...env, NODE_ENV: "development", EMAIL_API_KEY: undefined, EMAIL_FROM: undefined },
      windowsHide: true, timeout: 60000,
    });
    assert.equal(seed.status, 0, "Local fixture failed in " + script);
  }
  pool = new Pool({ connectionString: databaseURL });
  await pool.query("update workout set ended_at=now() where ended_at is null");
  // Give the disposable demo history a consistent load and target on one
  // exercise. Use the same history on the hosted logger and the offline shell.
  const lift = "Romanian Deadlift (Barbell)";
  await pool.query(
    "update workout_set s set weight_kg=80, reps=8, completed_at=w.started_at " +
    "from workout_exercise e join exercise_template t on t.id=e.template_id " +
    "join workout w on e.workout_id=w.id where s.workout_exercise_id=e.id " +
    "and t.title=$1 and w.title='Pull Day' and w.ended_at is not null", [lift]);
  server = spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(appPort),
  ], { env, stdio: "ignore", windowsHide: true });
  await eventually(async () => {
    assert.equal(server.exitCode, null, "Local server exited");
    return fetch(baseURL + "/sign-in").then(response => response.ok, () => false);
  }, "local production server");
  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL, locale: "en-US", viewport: { width: 390, height: 844 }, serviceWorkers: "allow",
  });
  await context.route("**/*", route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const button = name => page.getByRole("button", { name, exact: true });
  const reps = page.getByLabel("Reps", { exact: true }).first();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const active = async () => (await pool.query("select id from workout where ended_at is null")).rows;
  const sets = async id => (await pool.query(
    "select s.id, t.title, s.reps, s.weight_kg, s.completed_at from workout_set s " +
    "join workout_exercise e on s.workout_exercise_id=e.id join exercise_template t on e.template_id=t.id " +
    "where e.workout_id=$1 order by e.position,s.position", [id])).rows;
  const queue = () => page.evaluate(async () => {
    const open = indexedDB.open("forte-offline");
    const db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const read = store => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return { pending: await read("pending"), routines: await read("pending_routines"),
        sessions: (await read("workouts")).filter(w => !w.ended_at) };
    } finally { db.close(); }
  });
  const discard = async () => {
    await button("Discard workout").click();
    await button("Discard workout").last().click();
    await page.getByText(/Start empty workout/i).first().waitFor();
  };
  const { id: source, owner_id: owner } = (await pool.query(
    "select id, owner_id from workout where title='Pull Day' order by started_at desc limit 1")).rows[0];
  const original = await sets(source);
  const recap = "/workouts/" + source;
  const openRecap = async () => {
    await page.goto(recap);
    await button("Repeat workout").waitFor();
    await page.waitForFunction(async () => navigator.serviceWorker.controller && !!await caches.match("/offline-app"));
  };
  await page.goto("/sign-in");
  await page.locator("input[name=email]").fill("demo@forte.local");
  await page.locator("input[name=password]").fill("forte-demo-password");
  await button("Sign in").click();
  await page.waitForURL(baseURL + "/");
  await page.waitForSelector('h1:text-is("Dashboard")');

  if (process.argv.includes("--training")) {
    const { verifyTraining } = await import("./verify-training-browser.mjs");
    await verifyTraining({ page, context, pool, owner, baseURL, queue, openRecap, errors });
  } else await verifyReuse();

  async function verifyReuse() {
    // A private snapshot exists for the initial, unmodified active workout.
    await openRecap();
    await button("Repeat workout").click();
    const swap = button("Replace Bent Over Row (Barbell)");
    await swap.waitFor();
    const tip = page.getByText("Try 82.5 kg × 8", { exact: true });
    await tip.waitFor();
    await page.reload();
    await swap.waitFor();
    await page.waitForFunction(async () => !!await caches.match(location.href));
    const session = (await active())[0].id;
    await swap.click();
    const replacement = "Bench Press (Dumbbell)";
    await page.getByRole("searchbox").fill(replacement);
    await page.getByText(replacement, { exact: true }).first().click();
    await button("Replace").click();
    await page.getByRole("heading", { name: replacement, exact: true }).waitFor();
    await page.getByLabel("kg", { exact: true }).first().fill("17");
    await reps.fill("12");
    await button("Complete set").first().click();
    await eventually(async () => (await sets(session))[0].completed_at && !(await queue()).pending.length,
      "acknowledged swap");
    const synced = await sets(session);
    assert.equal(synced[0].title, replacement);
    assert.equal(synced[0].reps, 12);
    assert.equal(Number(synced[0].weight_kg), 17);
    let writes = 0;
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && ["/workouts/" + session, "/api/offline/sync"].includes(path)) writes++;
    });
    await context.setOffline(true);
    assert((await page.reload()).fromServiceWorker());
    await button("Undo completed set").first().waitFor();
    const local = (await queue()).sessions.find(w => w.id === session).exercises[0];
    assert.equal(local.template.title, replacement);
    assert.equal(local.sets[0].id, synced[0].id);
    assert(local.sets[0].completed_at);
    await context.setOffline(false);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await sleep(2300);
    assert.equal(writes, 0, "clean reconnect must not submit any workout");
    assert.deepEqual(await sets(session), synced);
    console.log("PASS synced substitution survives a cached reload and reconnect");

    await discard();
    await eventually(async () => !(await active()).length && !(await queue()).pending.length,
      "server discard acknowledgement");
    await page.reload();
    await page.getByText(/Start empty workout/i).first().waitFor();
    assert.equal((await queue()).sessions.length, 0);
    console.log("PASS discarded synchronized repeat stays gone after reload");

    // Lose connectivity after the hosted recap has already rendered.
    await openRecap();
    await context.setOffline(true);
    await button("Save as routine").click();
    await button("Create routine").waitFor();
    const name = page.locator("input:visible").first();
    assert.equal(await name.inputValue(), "Pull Day");
    assert.equal(await reps.inputValue(), String(original[0].reps));
    await name.fill("Offline copy");
    await reps.fill("13");
    await button("Create routine").click();
    await page.getByText("Offline copy", { exact: true }).first().waitFor();
    assert.equal((await queue()).routines.length, 1);
    await context.setOffline(false);
    await eventually(async () => !(await queue()).routines.length, "routine sync");
    assert.equal((await pool.query("select id from routine where title='Offline copy'")).rowCount, 1);
    console.log("PASS open web recap creates an editable routine after disconnect");

    await openRecap();
    await context.setOffline(true);
    await button("Repeat workout").click();
    await swap.waitFor();
    assert.equal(await reps.inputValue(), "");
    assert.equal(await reps.getAttribute("placeholder"), String(original[0].reps));
    const pending = await queue();
    assert.equal(pending.pending.length, 1);
    assert.equal(pending.sessions.length, 1);
    assert.equal((await active()).length, 0);
    const repeated = pending.sessions[0].id;
    await tip.waitFor();
    const apply = tip.locator("../..").getByRole("button", { name: /^Apply to / });
    if (process.env.FORTE_TEST_SCREENSHOTS) {
      await tip.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(process.env.FORTE_TEST_SCREENSHOTS, "signed-progression.png") });
    }
    await apply.click();
    const applied = async () => (await queue()).sessions.find(w => w.id === repeated)
      ?.exercises.find(e => e.template.title === lift)?.sets ?? [];
    const expected = original.filter(s => s.title === lift).length;
    assert(expected > 0);
    await eventually(async () => (await applied()).filter(s =>
      Number(s.weight_kg) === 82.5 && s.reps === 8 && s.completed_at === null).length === expected,
      "progression recorded locally without completing sets");
    assert.equal((await queue()).pending.length, 1);
    await page.reload();
    await swap.waitFor();
    assert.equal(await tip.count(), 0);
    await context.setOffline(false);
    await eventually(async () => (await active()).length === 1 && !(await queue()).pending.length,
      "offline repeat sync");
    assert.deepEqual(await active(), [{ id: repeated }]);
    const uploaded = (await sets(repeated)).filter(s => s.title === lift);
    assert.equal(uploaded.length, expected);
    assert(uploaded.every(s => Number(s.weight_kg) === 82.5 && s.reps === 8 && s.completed_at === null));
    assert.deepEqual(await sets(source), original);
    console.log("PASS signed-in suggestion matches offline, survives restart and syncs without completing sets");
    console.log("PASS open web recap queues exactly one repeat after disconnect");

    await context.setOffline(true);
    await discard();
    assert.deepEqual((await queue()).pending, [{ id: repeated, op: "discard" }]);
    await page.reload();
    await page.getByText(/Start empty workout/i).first().waitFor();
    assert.equal((await queue()).sessions.length, 0);
    assert.deepEqual(await active(), [{ id: repeated }]);
    await context.setOffline(false);
    await eventually(async () => !(await active()).length && !(await queue()).pending.length,
      "deferred discard sync");
    const endpoint = "/api/offline/sync";
    const data = { workoutDiscards: [source, repeated] };
    const post = id => context.request.post(endpoint, { data, headers: { "X-Forte-Owner": id } });
    assert.equal((await post(randomUUID())).status(), 401);
    assert.equal((await context.request.post(endpoint, { data })).status(), 400);
    assert.equal((await post(owner)).status(), 200);
    assert.deepEqual(await sets(source), original);
    assert.equal((await active()).length, 0);
    assert.deepEqual(errors, []);
    console.log("PASS offline discard survives restart, retries safely and preserves completed history");
    if (process.argv.includes("--routine-transfer")) {
      const { verifyTransfers } = await import("./verify-routine-transfer-browser.mjs");
      await verifyTransfers({ browser, source: page, env, baseURL, pool });
      assert.deepEqual(errors, []);
    }
  }
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const closed = once(server, "exit");
    server.kill();
    await closed;
  }
  await pool?.end();
  await pg.stop();
}
