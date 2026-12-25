import assert from "node:assert/strict";
import { createTestDatabase } from "./harness";
import { createRoutine, getRoutineTree, routineInputSchema } from "../../lib/routines";
import { workoutToSyncPayload } from "../../lib/offline-sync";
import { getSetSuggestion } from "../../lib/set-suggestions";
import { blankSet, canSubstitute, planFromWorkout, repeatWorkoutDraft, substituteExercise } from "../../lib/workout-reuse";
import {
  finishWorkout, getWorkoutTree, logSet, repeatCompletedWorkout, startWorkout,
  syncOfflineWorkoutDocument, syncWorkoutDocument, syncWorkoutInputSchema,
} from "../../lib/workouts";

const { db, query, close, dialect } = await createTestDatabase();
try {
  const user = async (email: string) => (await query<{ id: string }>(
    "insert into app_user (email) values ($1) returning id", [email],
  )).rows[0].id;
  const owner = await user("reuse-owner@example.com");
  const other = await user("reuse-other@example.com");
  const [a, b, c, d] = await db.selectFrom("exercise_template").selectAll()
    .where("exercise_type", "=", "weight_reps").where("owner_id", "is", null).limit(4).execute();
  const routine = await createRoutine(db, owner, {
    title: "Strength",
    notes: "Alternate",
    exercises: [a, b, c].map((template, i) => ({
      template_id: template.id, superset_key: i === 2 ? null : "pair",
      rest_seconds: 75, notes: "Slow tempo",
      sets: Array.from({ length: i ? 1 : 4 }, (_, j) => ({
        set_type: j ? "normal" : "warmup", reps: 10, weight_kg: "60",
      })),
    })),
  });
  const originalRoutine = await getRoutineTree(db, routine.id, owner);
  const session = await startWorkout(db, owner, routine.id);
  const initial = await getWorkoutTree(db, session.id, owner);
  assert(initial);
  assert.equal(planFromWorkout(initial), null);
  assert.equal(await repeatCompletedWorkout(db, owner, initial.id), null);
  assert(canSubstitute(initial, initial.exercises[0]));
  const protectedRows = structuredClone(initial.exercises[0]);
  protectedRows.sets[0].metrics.forte_edited_fields = ["reps"];
  protectedRows.sets[1].metrics.forte_timer = { startedAt: new Date().toISOString(), elapsedSeconds: 0 };
  protectedRows.sets[2].metrics.forte_blank_fields = ["weight_kg"];
  protectedRows.sets[3].rpe = "8";
  assert.equal(canSubstitute(initial, protectedRows), false);
  for (const row of [...initial.exercises[0].sets.slice(0, 3), initial.exercises[1].sets[0]]) {
    await logSet(db, owner, { setId: row.id, weight_kg: "45.5", reps: 8, rpe: "7" });
  }
  await finishWorkout(db, owner, session.id);
  const source = await getWorkoutTree(db, session.id, owner);
  assert(source);
  assert.equal(repeatWorkoutDraft(source, other), null);
  assert.equal(await repeatCompletedWorkout(db, other, session.id), null);
  const plan = planFromWorkout(source);
  assert(plan);
  assert.deepEqual(plan.exercises.map((exercise) => exercise.sets.length), [3, 1]);
  const copy = await createRoutine(db, owner, routineInputSchema.parse({ ...plan, title: "Copy" }));
  assert.notEqual(copy.id, routine.id);
  const saved = await getRoutineTree(db, copy.id, owner);
  assert(saved);
  assert.equal(saved.exercises[0].sets[0].reps, 8);
  assert.equal(saved.exercises[0].rest_seconds, 75);
  assert.equal(saved.exercises[0].notes, "Slow tempo");
  assert.deepEqual(saved.exercises.map((exercise) => exercise.superset_key), ["pair", "pair"]);
  console.log("PASS", dialect, "ownership, completed sets only, independent routine targets and supersets");

  const typed = structuredClone(source);
  typed.exercises[1].sets[0].completed_at = null;
  const row = typed.exercises[0].sets[0];
  row.metrics = { steps: 567, floors: 23, forte_timer: { startedAt: null, elapsedSeconds: 15 },
    forte_blank_fields: ["reps"], forte_edited_fields: ["weight_kg"], forte_target: { reps: 300 } };
  row.duration_seconds = 90;
  row.distance_meters = 400;
  const typedPlan = planFromWorkout(typed);
  assert(typedPlan);
  assert.equal(typedPlan.exercises[0].superset_key, null);
  const target = typedPlan.exercises[0].sets[0];
  assert.deepEqual(target.metrics, { steps: 567, floors: 23 });
  assert.equal(target.duration_seconds, 90);
  assert.equal(target.distance_meters, 400);
  assert.equal(target.reps, 8);
  console.log("PASS typed targets, timer removal and singleton superset cleanup");

  const repeated = await repeatCompletedWorkout(db, owner, session.id);
  assert(repeated && !repeated.active);
  assert.deepEqual(await repeatCompletedWorkout(db, owner, session.id), { id: repeated.id, active: true });
  const draft = await getWorkoutTree(db, repeated.id, owner);
  assert(draft);
  assert.equal(draft.routine_id, null);
  assert.equal(draft.ended_at, null);
  assert.equal(draft.visibility, "private");
  const first = draft.exercises[0];
  assert.notEqual(first.id, source.exercises[0].id);
  assert.notEqual(first.sets[0].id, source.exercises[0].sets[0].id);
  assert(first.sets.every((set) => !set.completed_at && set.reps === null && set.weight_kg === null && set.rpe === null));
  const suggestion = getSetSuggestion(first, first.sets[0], 0, undefined);
  assert.equal(suggestion.reps, 8);
  assert.equal(Number(suggestion.weight_kg), 45.5);
  console.log("PASS repeat guard, fresh identities, blank results and actual values as suggestions");

  const replacement = (template: typeof d) => {
    const id = crypto.randomUUID();
    return { ...first, template, template_id: template.id, id, sets: [blankSet(id, 0, new Date())] };
  };
  const full = substituteExercise(draft, first.id, replacement(c));
  assert.equal(full.exercises[0].sets[0].set_type, "warmup");
  assert.equal(full.exercises[0].notes, "Slow tempo");
  assert.deepEqual(full.exercises[0].sets[0].metrics, {});
  assert.equal(substituteExercise(draft, first.id, replacement(b)), draft);
  await syncWorkoutDocument(db, owner, syncWorkoutInputSchema.parse(workoutToSyncPayload(full).sync));
  const swapped = full.exercises[0];
  swapped.sets[0].completed_at = new Date();
  swapped.sets[0].reps = 6;
  swapped.sets[1].weight_kg = "0";
  const partial = substituteExercise(full, swapped.id, replacement(d));
  assert.deepEqual(partial.exercises.map((item) => item.template_id), [c.id, d.id, b.id]);
  assert.deepEqual(partial.exercises[0].sets.map((set) => set.id), swapped.sets.slice(0, 2).map((set) => set.id));
  assert.equal(partial.exercises[1].sets.length, 1);
  assert.equal(partial.exercises[1].notes, null);
  assert.equal(partial.exercises[1].rest_seconds, 75);
  assert.equal(canSubstitute(partial, partial.exercises[0]), false);
  const payload = workoutToSyncPayload(partial);
  for (let i = 0; i < 2; i++) await syncOfflineWorkoutDocument(db, owner,
    syncWorkoutInputSchema.parse(payload.sync), payload.createdMeta);
  const reconciled = await getWorkoutTree(db, repeated.id, owner);
  assert(reconciled);
  assert.deepEqual(reconciled.exercises.map((item) => item.template_id), [c.id, d.id, b.id]);
  assert.equal(reconciled.exercises[0].sets[0].reps, 6);
  assert.equal(Number(reconciled.exercises[0].sets[1].weight_kg), 0);
  assert.equal(reconciled.exercises[1].sets[0].reps, null);
  assert.deepEqual(await getWorkoutTree(db, source.id, owner), source);
  assert.deepEqual(await getRoutineTree(db, routine.id, owner), originalRoutine);
  console.log("PASS full and partial substitutions, retry-safe sync, original history and routine unchanged");
} finally {
  await close();
}
