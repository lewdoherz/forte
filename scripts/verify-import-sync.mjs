// Uses only the disposable PostgreSQL and browser from verify:routine-transfer.
import assert from "node:assert/strict";

async function offlineState(page, queueEdits = false) {
  return page.evaluate(async queue => {
    const read = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await read(indexedDB.open("forte-offline"));
    try {
      const tx = db.transaction(["meta", "routines", "workouts", "pending", "pending_routines"],
        queue ? "readwrite" : "readonly");
      const table = name => tx.objectStore(name);
      const routines = await read(table("routines").getAll());
      const workouts = await read(table("workouts").getAll());
      if (queue) {
        const routine = routines[0], workout = workouts[0];
        routine.title = "Local routine edit";
        workout.notes = "Local workout edit";
        await read(table("routines").put(routine, routine.id));
        await read(table("pending_routines").put({
          id: routine.id, op: "upsert", input: { title: routine.title, exercises: [] },
          updatedAt: new Date().toISOString(),
        }, routine.id));
        await read(table("workouts").put(workout, workout.id));
        await read(table("pending").put(workout.id, workout.id));
        const revision = await read(table("meta").get("local_revision"));
        await read(table("meta").put((revision ?? 0) + 1, "local_revision"));
      }
      return {
        owner: await read(table("meta").get("owner_id")),
        titles: routines.map(r => r.title),
        workout: workouts.find(w => w.notes === "Local workout edit"),
        routine: routines.find(r => r.title === "Local routine edit"),
        pending: await read(table("pending").getAll()),
        edits: await read(table("pending_routines").getAll()),
      };
    } finally { db.close(); }
  }, queueEdits);
}

export async function verifyImportSync({ browser, source, baseURL, pool, data }) {
  const context = await browser.newContext({ baseURL, locale: "en-US" });
  await context.addCookies(await source.context().cookies());
  await context.route("**/*", route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const button = name => page.getByRole("button", { name, exact: true });
  const add = async prefix => {
    const routines = data.routines.map(r => ({ ...r, title: prefix + r.title }));
    const [picker] = await Promise.all([page.waitForEvent("filechooser"), button("Import routines").click()]);
    await picker.setFiles({ name: "plans.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...data, routines })) });
    await button("Add 2 routines").click();
  };
  const gate = Promise.withResolvers();
  const captured = Promise.withResolvers();
  let gets = 0, uploads = 0, edits, routeError;
  try {
    const bootstrap = "**/api/offline/bootstrap";
    await Promise.all([page.waitForResponse(bootstrap), page.goto("/")]);
    await page.waitForFunction(async () =>
      navigator.serviceWorker.controller && !!await caches.match("/offline-app"));
    // An installed shell can predate the first account snapshot.
    for (let i = 0; i < 100 && !(await offlineState(page)).titles.length; i++) {
      await page.waitForTimeout(50);
    }
    assert((await offlineState(page)).titles.length > 0, "missing initial account snapshot");
    await context.route("**/api/offline/sync", route => {
      uploads++;
      return route.abort();
    });
    await page.route(bootstrap, async route => {
      const n = ++gets;
      try {
        const response = await route.fetch();
        if (n === 1) {
          // The hub's bootstrap has read the pre-import library. Keep it in flight.
          captured.resolve();
          await gate.promise;
        } else if (n === 2) {
          // A concurrent local edit invalidates the first fresh merge revision.
          edits = await offlineState(page, true);
        }
        await route.fulfill({ response });
      } catch (error) {
        routeError = error;
        await route.abort().catch(() => {});
      }
    });
    await page.goto("/routines");
    await Promise.race([captured.promise, page.waitForTimeout(8000).then(() => assert.fail("missing hub bootstrap"))]);
    assert.equal(gets, 1, "hold the hub request before confirming the import");
    await add("Race ");
    await page.getByText("Added 2 routines.", { exact: true }).waitFor();
    gate.resolve();
    await page.unrouteAll({ behavior: "wait" });
    assert.ifError(routeError);
    assert.equal(gets, 3, "one pre-import read, a fresh read and one revision retry");
    const after = await offlineState(page);
    for (const key of ["owner", "pending", "edits", "workout", "routine"]) {
      assert.deepEqual(after[key], edits[key], "changed local " + key);
    }
    for (const r of data.routines) assert(after.titles.includes("Race " + r.title));
    assert.equal(uploads, 0, "a transfer must not flush unrelated changes");

    // Drop only the cache download after a second successful server write.
    await page.route(bootstrap, route => route.abort(), { times: 1 });
    await add("Retry ");
    await page.getByText(/Saved to your account.*offline/).waitFor();
    assert.deepEqual(await offlineState(page), after, "failed download changed local data");

    // Simulate another tab switching the session after a successful save.
    // A response for a different owner must never enter this account's store.
    const foreign = await context.request.get(baseURL + "/api/offline/bootstrap");
    assert(foreign.ok());
    const snapshot = await foreign.json();
    snapshot.profile.id = crypto.randomUUID();
    await page.route(bootstrap, route => route.fulfill({ json: snapshot }), { times: 1 });
    await add("Retry ");
    await page.getByText(/Skipped 2 duplicates.*Saved to your account/).waitFor();
    assert.deepEqual(await offlineState(page), after, "foreign response changed local data");

    await add("Retry ");
    await page.getByText("Skipped 2 duplicates.", { exact: true }).waitFor();
    const recovered = await offlineState(page);
    for (const key of ["owner", "pending", "edits", "workout", "routine"]) {
      assert.deepEqual(recovered[key], edits[key], "retry changed local " + key);
    }
    assert.equal(uploads, 0);
    const titles = ["Race ", "Retry "].flatMap(prefix => data.routines.map(r => prefix + r.title));
    const rows = await pool.query("select title from routine where owner_id=$1 and title=any($2::text[])",
      [after.owner, titles]);
    assert.deepEqual(rows.rows.map(r => r.title).sort(), [...titles].sort());
    await context.setOffline(true);
    await page.goto("/offline-app");
    await page.getByText("All routines", { exact: true }).first().click();
    for (const title of titles) await page.getByText(title, { exact: true }).first().waitFor();
    console.log("PASS stale bootstrap, revision retry, protected edits, interrupted and foreign downloads, duplicate recovery and offline list");
  } finally {
    gate.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await context.close();
  }
}
