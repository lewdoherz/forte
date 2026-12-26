import assert from "node:assert/strict";
import { createCustomExercise } from "../../lib/exercises";
import { createRoutine, deleteRoutine, getRoutineTree, listRoutines, updateRoutine } from "../../lib/routines";
import { MAX_ROUTINE_FILE_BYTES, parseRoutineFile } from "../../lib/routine-file";
import { exportRoutineFile, importRoutineFile, saveSharedRoutine } from "../../lib/routine-transfer";
import { getOrCreateRoutineShareToken, revokeRoutineShareLinks } from "../../lib/share";
import { createTestDatabase } from "./harness";

const { db, query, close, dialect } = await createTestDatabase();

try {
  const [alice, bob, carol] = (await query<{ id: string }>(
    "insert into app_user (email) values ('a@example.com'), ('b@example.com'), ('c@example.com') returning id",
  )).rows.map((u) => u.id);
  const bench = await db.selectFrom("exercise_template").selectAll()
    .where("slug", "=", "bench-press").executeTakeFirstOrThrow();
  const custom = await createCustomExercise(db, alice, {
    title: "Stair drill 楼梯", exercise_type: "floors_duration", primary_muscle: "chest",
    secondary_muscles: ["triceps"], equipment: "bodyweight", duration_record_direction: "lower",
    how_to: "Private instructions", media_url: "https://private.example.com/image",
  });
  const first = await createRoutine(db, alice, {
    title: "Day A", notes: "Public routine note",
    exercises: [
      { template_id: bench.id, rest_seconds: 0, notes: "Private cue", superset_key: "internal-key",
        sets: [{ set_type: "warmup", reps: 5, weight_kg: "40.125" }, { set_type: "dropset", reps: 8 }] },
      { template_id: custom.id, rest_seconds: 45, superset_key: "internal-key",
        sets: [{ set_type: "normal", duration_seconds: 120, metrics: { floors: 9, geospatial: "hidden" } }] },
    ],
  });
  const second = await createRoutine(db, alice, {
    title: "Day B", exercises: [{ template_id: custom.id, sets: [] }],
  });
  const existing = await createRoutine(db, bob, { title: "Day A", exercises: [] });
  const link = (await getOrCreateRoutineShareToken(db, alice, first.id))!;
  const contents = await exportRoutineFile(db, alice, [second.id, first.id]);
  const file = parseRoutineFile(contents)!;
  assert.deepEqual(file.routines.map((r) => r.title), ["Day B", "Day A"]);
  for (const privateValue of [alice, first.id, second.id, bench.id, custom.id, custom.slug, link, "@example.com",
    "internal-key", "private.example", "geospatial", "workouts", "owner_id", "template_id"]) {
    assert(!contents.includes(privateValue), "file contains a non-portable field");
  }
  await assert.rejects(exportRoutineFile(db, alice, [second.id, existing.id]), /not_found/);
  await assert.rejects(exportRoutineFile(db, bob, [first.id]), /not_found/);
  await assert.rejects(exportRoutineFile(db, alice, [first.id, first.id]), /invalid_selection/);
  console.log("PASS  Ordered, owner-scoped export excludes account, media, raw metrics and internal identifiers");

  for (const invalid of ["{}", "[", " ".repeat(MAX_ROUTINE_FILE_BYTES + 1),
    JSON.stringify({ ...file, version: 2 }), JSON.stringify({ ...file, account: {}, workouts: [] }),
    contents.replace('"title":"Day A"', '"title":"Day A","owner_id":"foreign"'),
    contents.replace('"reps":5', '"reps":-1'), contents.replace('"floors":9', '"floors":"9"'),
    contents.replace('"kind":"catalog"', '"kind":"catalog","template_id":"' + custom.id + '"')]) {
    await assert.rejects(importRoutineFile(db, bob, invalid), /invalid_file/);
  }
  for (const invalid of [contents.replace("bench-press", custom.slug),
    contents.replace('"weight_reps"', '"reps_only"'), contents.replace("triceps", "missing-muscle")]) {
    await assert.rejects(importRoutineFile(db, bob, invalid), /invalid_exercise/);
  }
  assert.equal((await listRoutines(db, bob)).length, 1);
  assert.equal((await db.selectFrom("exercise_template").select("id").where("owner_id", "=", bob).execute()).length, 0);
  console.log("PASS  Invalid files and unavailable exercises leave no partial copies or custom exercises");

  const result = await importRoutineFile(db, bob, contents);
  assert.equal(result.created, 2);
  const copy = (await getRoutineTree(db, result.ids[1], bob))!;
  const other = (await getRoutineTree(db, result.ids[0], bob))!;
  assert.notEqual(copy.id, existing.id);
  assert.equal((await getRoutineTree(db, existing.id, bob))!.exercises.length, 0);
  assert.equal((await getRoutineTree(db, copy.id, alice)), undefined);
  assert.equal(copy.exercises[0].template_id, bench.id);
  assert.notEqual(copy.exercises[1].template_id, custom.id);
  assert.equal(copy.exercises[1].template.owner_id, bob);
  assert.equal(copy.exercises[1].template.media_url, null);
  assert.equal(copy.exercises[1].template.how_to, "Private instructions");
  assert.equal(copy.exercises[1].template.duration_record_direction, "lower");
  assert.equal(copy.exercises[1].template_id, other.exercises[0].template_id);
  assert.equal(copy.exercises[0].notes, "Private cue");
  assert.equal(copy.exercises[0].rest_seconds, 0);
  assert.equal(copy.exercises[0].sets[0].weight_kg, "40.125");
  assert.equal(copy.exercises[1].sets[0].metrics.floors, 9);
  assert.equal(await exportRoutineFile(db, bob, result.ids), contents);
  const retry = await importRoutineFile(db, bob, contents);
  assert.equal(retry.skipped, 2);
  assert.deepEqual(retry.ids, result.ids);
  console.log("PASS  Round trip preserves order, prescriptions, notes, supersets and independent custom templates");

  // The tablet importer compares numeric weights and relative superset
  // membership. A retry on the hosted page must find the same copy.
  const tablet = contents.replace('"40.125"', '"40"').replaceAll('"ss-0"', '"pair-a"');
  const variant = await importRoutineFile(db, bob, tablet);
  assert.equal(variant.created, 1, "a different target is a distinct routine");
  const again = await importRoutineFile(db, bob, tablet);
  assert.equal(again.created, 0, "a retry must tolerate PostgreSQL decimal formatting and new group labels");
  assert.deepEqual(again.ids, variant.ids);
  console.log("PASS  Tablet and hosted imports agree on equivalent weights and supersets");

  const saved = await saveSharedRoutine(db, carol, link);
  const linked = (await getRoutineTree(db, saved.ids[0], carol))!;
  assert.equal(linked.notes, "Public routine note");
  assert.equal(linked.exercises[0].notes, null);
  assert.equal(linked.exercises[1].template.how_to, null);
  assert.equal(linked.exercises[1].template.media_url, null);
  assert.equal(linked.exercises[1].template.owner_id, carol);
  assert.equal(linked.exercises[1].sets[0].metrics.floors, 9);
  assert.equal(linked.exercises[0].sets[1].set_type, "dropset");
  assert.equal((await saveSharedRoutine(db, carol, link)).skipped, 1);
  await revokeRoutineShareLinks(db, alice, first.id);
  await assert.rejects(saveSharedRoutine(db, carol, link), /not_found/);
  const fresh = (await getOrCreateRoutineShareToken(db, alice, first.id))!;
  await query("update share set created_at = now() - interval '2 days', expires_at = now() - interval '1 day' where token = $1", [fresh]);
  await assert.rejects(saveSharedRoutine(db, carol, fresh), /not_found/);
  await assert.rejects(saveSharedRoutine(db, carol, "Missing000000"), /not_found/);
  await updateRoutine(db, bob, copy.id, { title: "Bob's edit", exercises: [] });
  assert.equal((await getRoutineTree(db, first.id, alice))!.title, "Day A");
  await deleteRoutine(db, alice, first.id);
  assert.equal((await getRoutineTree(db, linked.id, carol))!.exercises.length, 2);
  assert.equal((await db.selectFrom("workout").select("id").execute()).length, 0);
  console.log("PASS  Live links only, private fields stay hidden, copies survive revocation and source deletion");
  console.log("Routine transfers verified on " + dialect);
} finally {
  await close();
}
