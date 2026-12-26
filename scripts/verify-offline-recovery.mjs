// Run with Bun. Exercise the real browser store in a fresh Chromium profile.
// Only the transport is simulated. No live host, account or database is used.
import { chromium } from "playwright";
import { resolve } from "node:path";

const bundle = await Bun.build({
  entrypoints: ["recovery-fixture"],
  target: "browser",
  plugins: [{
    name: "recovery-fixture",
    setup(builder) {
      builder.onResolve({ filter: /^recovery-fixture$/ }, () => ({ path: "entry", namespace: "qa" }));
      builder.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
        loader: "ts",
        contents: 'import * as db from "@/lib/offline-store"; import * as sync from "@/lib/offline-sync"; window.fixture = { db, sync };',
        resolveDir: resolve("."),
      }));
    },
  }],
});
if (!bundle.success) throw new AggregateError(bundle.logs);
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("http://localhost/");
  await page.addScriptTag({ content: await bundle.outputs[0].text() });
  const results = await page.evaluate(async () => {
    const { db, sync } = window.fixture;
    const checks = [];
    const check = (condition, name) => checks.push([Boolean(condition), name]);
    const alice = await db.openOfflineStore("alice");
    const otherHandle = await db.openOfflineStore("alice");
    const workout = (reps) => ({
      id: "session", title: "Recovery", started_at: new Date(), ended_at: null,
      exercises: [{ id: "curl", template_id: "t", sets: [{ id: "one", reps }] }],
    });
    async function edit(store, reps) {
      await store.queueWorkout(workout(reps));
      await store.markRoutinePending({ id: "plan", op: "upsert", input: { title: String(reps) } });
      await store.markFolderPending({ id: "folder", op: "upsert", input: { title: String(reps) } });
    }
    const calls = [];
    let gate, entered, mode = "ok";
    function delayResponse() {
      gate = Promise.withResolvers();
      entered = Promise.withResolvers();
    }
    window.fetch = async (url, options) => {
      if (url !== "/api/offline/sync") throw Error("Unexpected URL");
      const body = JSON.parse(options.body);
      calls.push({ body, owner: new Headers(options.headers).get("X-Forte-Owner") });
      if (gate) {
        entered.resolve();
        await gate.promise;
      }
      if (mode === "network") throw TypeError("interrupted");
      if (mode === "expired") return new Response(null, { status: 401 });
      if (mode === "invalid") return new Response("<html>");
      const ok = ({ id }) => ({ id, ok: true });
      return Response.json({
        folders: body.folders.map(ok), routines: body.routines.map(ok),
        workoutDiscards: mode === "legacy" ? undefined : body.workoutDiscards.map(id => ({ id, ok: true })),
        workouts: body.workouts.map(({ sync: item }) => mode === "partial"
          ? { id: item.workoutId, ok: false, code: "permanent", error: "test failure" }
          : { id: item.workoutId, ok: true }),
      });
    };
    const flush = sync.flushOfflineQueue;
    const count = async store => (await sync.readOfflineSyncSnapshot(store)).pendingCount;
    await edit(alice, 7);
    delayResponse();
    const concurrent = Promise.all([flush(alice), flush(otherHandle), flush(alice)]);
    await entered.promise;
    await new Promise(resolve => setTimeout(resolve, 50));
    gate.resolve();
    await concurrent;
    check(calls.length === 1 && await count(alice) === 0, "overlapping callers send one batch");
    check(calls[0].owner === "alice", "authenticated request includes its queue owner");
    await edit(alice, 8);
    delayResponse();
    const slow = flush(alice);
    await entered.promise;
    await edit(otherHandle, 9);
    gate.resolve();
    await slow;
    check(await count(alice) === 3, "late acknowledgement preserves newer workout, routine and folder edits");
    await flush(alice);
    check(calls.at(-1).body.workouts[0].sync.sets[0].reps === 9 && await count(alice) === 0, "new revision delivered");
    await edit(alice, 10);
    for (const [failure, status] of [["expired","auth_required"], ["network","error"], ["invalid","error"]]) {
      mode = failure;
      const result = await flush(alice).catch(() => null);
      check(result?.status === status && await count(alice) === 3, failure + " preserves queue");
    }
    mode = "partial";
    await flush(alice);
    check(await count(alice) === 1, "partial success clears only confirmed items");
    mode = "ok";
    await edit(alice, 11);
    delayResponse();
    const pending = flush(alice);
    await entered.promise;
    const bob = await db.openOfflineStore("bob");
    check(!await bob.readWorkout("session") && await count(bob) === 0, "second account starts isolated");
    await edit(bob, 12);
    gate.resolve();
    await pending;
    check(await count(bob) === 3, "late first-account response leaves second account untouched");
    const again = await db.openOfflineStore("alice");
    check((await again.readWorkout("session")).exercises[0].sets[0].reps === 11 &&
      (await again.pendingRoutines())[0].input.title === "11" &&
      (await again.pendingFolders())[0].input.title === "11", "first account restores only its vaulted data");
    await flush(again);
    const returned = await db.openOfflineStore("bob");
    check((await returned.readWorkout("session")).exercises[0].sets[0].reps === 12 && await count(returned) === 3,
      "second account also recovers its pending data");
    check(await alice.readWorkout("session").then(() => false, () => true),
      "stale account handle cannot read the new owner's workout");
    await flush(returned);
    const request = Promise.withResolvers();
    const reply = Promise.withResolvers();
    const send = window.fetch;
    window.fetch = async () => { request.resolve(); return reply.promise; };
    const bootstrap = sync.refreshOfflineBootstrap(returned);
    await request.promise;
    window.fetch = send;
    await edit(returned, 15);
    await flush(returned);
    reply.resolve(Response.json({
      profile: { id: "bob" }, folders: [], routines: [], exercises: [],
      activeWorkout: workout(12), recentWorkouts: [],
    }));
    await bootstrap;
    check((await returned.readWorkout("session")).exercises[0].sets[0].reps === 15,
      "old bootstrap cannot revert an already acknowledged edit");

    const newest = await returned.hydrateWorkout(workout(1), true);
    check(newest.exercises[0].sets[0].reps === 15 && !await count(returned),
      "cached workout HTML cannot roll back a clean synchronized set");
    await returned.queueWorkout(workout(16));
    const queued = await returned.hydrateWorkout(workout(1), false);
    check(queued.exercises[0].sets[0].reps === 16, "a pending edit outranks even an online page");
    delayResponse();
    const inFlight = flush(returned);
    await entered.promise;
    await returned.queueDiscard("session");
    gate.resolve();
    await inFlight;
    check(await count(returned) === 1 && !await returned.readWorkout("session"),
      "an upload acknowledgement cannot clear a newer discard");
    const revision = await returned.revision();
    await returned.mergeBootstrap(revision, { catalog: { exercises: [] }, workouts: [workout(16)], routines: [], folders: [] });
    check(!await returned.hydrateWorkout(workout(16), false) && !(await returned.listWorkouts()).length,
      "bootstrap and stale page props cannot resurrect a discarded workout");
    for (const failure of ["legacy", "expired", "network"]) {
      mode = failure;
      await flush(returned);
      check(await count(returned) === 1 && calls.at(-1).body.workouts.length === 0 &&
        calls.at(-1).body.workoutDiscards[0] === "session", failure + " preserves only the discard intent");
    }
    const owner = await returned.ownerId();
    const isolated = await db.openOfflineStore("isolated");
    check(!await count(isolated), "a pending discard never crosses accounts");
    const restored = await db.openOfflineStore(owner);
    check(await count(restored) === 1 && !await restored.readWorkout("session"), "discard survives the account vault");
    mode = "ok";
    await flush(restored);
    check(!await count(restored) && calls.at(-1).body.workoutDiscards[0] === "session",
      "only an explicit discard acknowledgement drains the pending intent");

    const guest = await db.openOfflineStore(db.LOCAL_GUEST_OWNER);
    await edit(guest, 13);
    const before = calls.length;
    await flush(guest);
    check(await count(guest) === 3 && calls.length === before, "guest stays local");
    await db.clearOfflineClientData();
    const active = await new Promise((resolve, reject) => {
      const open = indexedDB.open("forte-offline");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const names = Array.from(active.objectStoreNames);
    const tx = active.transaction(names);
    const counts = await Promise.all(names.map(name => new Promise((resolve, reject) => {
      const request = tx.objectStore(name).count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })));
    active.close();
    check(counts.every(n => n === 0), "sign-out clears all account data and metadata");
    check(await count(guest) === 3, "sign-out leaves guest data untouched");
    return checks;
  });
  // Two tabs have independent JS module state but share the store. Keep the
  // first response pending until the second tab has requested the same lock.
  const second = await context.newPage();
  await second.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await second.goto("http://localhost/");
  await second.addScriptTag({ content: await bundle.outputs[0].text() });
  for (const tab of [page, second]) {
    await tab.evaluate(async () => {
      const { db, sync } = window.fixture;
      window.store = await db.openOfflineStore("same-owner");
      window.sent = 0;
      window.gate = Promise.withResolvers();
      window.fetch = async () => {
        window.sent++;
        await window.gate.promise;
        return Response.json({ workouts: [{ id: "shared", ok: true }] });
      };
      window.flush = () => sync.flushOfflineQueue(window.store);
    });
  }
  await page.evaluate(async () => {
    await window.store.queueWorkout({
      id: "shared", title: "Two tabs", started_at: new Date(), ended_at: null, exercises: [],
    });
    window.flushing = window.flush();
  });
  await page.waitForFunction(() => window.sent === 1, undefined, { timeout: 5000 });
  await second.evaluate(() => {
    window.gate.resolve();
    window.flushing = window.flush();
  });
  await second.waitForFunction(async () => window.sent || (await navigator.locks.query()).pending
    .some((lock) => lock.name === "forte:queue-flush"), undefined, { timeout: 5000 });
  await page.evaluate(() => window.gate.resolve());
  const tabs = await Promise.all([page, second].map(tab => tab.evaluate(async () => {
    const status = await window.flushing;
    return { sent: window.sent, pending: status.pendingCount };
  })));
  results.push([tabs[0].sent === 1 && tabs[1].sent === 0 && tabs.every(tab => tab.pending === 0),
    "two tabs finish the same queue with a single POST"]);
  const repeats = await Promise.all([page, second].map(tab => tab.evaluate(async () => {
    const session = await window.store.queueRepeat({
      id: crypto.randomUUID(), owner_id: "same-owner", title: "Repeat",
      started_at: new Date(), ended_at: null, exercises: [],
    });
    return session.id;
  })));
  const pending = await page.evaluate(() => window.store.pendingWorkoutIds());
  results.push([repeats[0] === repeats[1] && pending.length === 1 && pending[0] === repeats[0],
    "two tabs racing to repeat a workout queue a single new session"]);
  const archived = await page.evaluate(async () => {
    const template = { id: "stairs", slug: "stairs-history", title: "Stairs", exercise_type: "floors_duration" };
    const seed = { title: "Old session", exercises: [{
      template_id: template.id, template, sets: [{ set_type: "normal", duration_seconds: 90, metrics: { floors: 8 } }],
    }] };
    const saved = await window.fixture.sync.saveRoutineOffline(window.store, "same-owner", seed, undefined, seed);
    const [entry] = await window.store.pendingRoutines();
    const item = (await window.store.readRoutine(saved.id)).exercises[0];
    return item.template.exercise_type === template.exercise_type && item.template.title === template.title &&
      item.sets[0].metrics.floors === 8 && entry.templateSlugs[template.id] === template.slug;
  });
  results.push([archived, "history supplies the original exercise and typed targets without a matching catalog entry"]);
  for (const [ok, name] of results) console.log(ok ? "PASS" : "FAIL", name);
  if (results.some(([ok]) => !ok)) process.exitCode = 1;
} finally {
  await browser.close();
}
