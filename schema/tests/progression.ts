import assert from "node:assert/strict";
import type { ExerciseType, WorkoutSet } from "../types";
import type { LoggedExercise, LoggedWorkout } from "../../lib/workout-sync";
import { blankSet } from "../../lib/workout-reuse";
import { applyProgression, recentSessions, suggestProgression, summarizeSession } from "../../lib/progression";
import { mergeLocalPreviousPerformances } from "../../lib/local-analytics";

export function verifyProgression() {
  const date = (days: number) => new Date(Date.UTC(2026, 2, 1 - days));
  const row = (i: number, patch: Partial<WorkoutSet> = {}): WorkoutSet =>
    ({ ...blankSet("exercise", i, date(0)), ...patch });
  const done = (reps: number, kg: string | null = "40", patch: Partial<WorkoutSet> = {}) =>
    row(0, { weight_kg: kg, reps, completed_at: date(1), ...patch });
  const exercise = (type: ExerciseType = "weight_reps", target: Record<string, unknown> = { reps: 8 }): LoggedExercise => ({
    id: "exercise", workout_id: "active", position: 0, notes: null, superset_key: null,
    template_id: "lift", rest_seconds: null, created_at: date(0), updated_at: date(0),
    template: { id: "lift", slug: "test", title: "Test", exercise_type: type, primary_muscle: "chest" },
    sets: [0, 1].map(i => row(i, { metrics: { forte_target: target } })),
  });
  const workout = (ex: LoggedExercise, days = 0, owner = "alice"): LoggedWorkout => ({
    id: days ? "log" + days : "active", owner_id: owner, exercises: [ex], routine_id: null,
    started_at: date(days), ended_at: days ? date(days) : null, title: "Test", notes: null,
    created_at: date(days), updated_at: date(days), visibility: "private",
  });
  const history = (reps: number, kg: string | null = "40") => [1, 4].map(days =>
    summarizeSession("log" + days, date(days), [done(reps, kg), done(reps, kg)])!);
  const records = history(8);
  const [last, prior] = records;
  const ex = exercise();
  const suggest = (current = ex, sessions = records) => suggestProgression(current, sessions, date(0));
  const higher = suggest()!;
  assert.equal(higher.reason, "increase");
  assert.equal(higher.kg, 42.5);
  assert.equal(higher.reps, 8);
  assert.equal(suggest(ex, []), null);
  assert.equal(suggest(ex, [last, last])?.reason, "repeat");
  assert.equal(suggest(ex, [{ ...last, workoutId: "active" }]), null);
  assert.equal(suggest(ex, [{ ...last, startedAt: date(-1).getTime() }]), null);
  assert.equal(suggest(ex, [last, { ...prior, kg: 35 }])?.reason, "repeat");
  assert.equal(suggest(ex, [last, { ...prior, failed: true }])?.reason, "repeat");
  assert.equal(suggest(ex, [last, { ...prior, startedAt: date(22).getTime() }])?.reason, "repeat");
  assert.equal(suggest(ex, [last, { ...prior, reps: 7 }])?.reason, "repeat");
  assert.equal(suggest(ex, [{ ...last, count: 1 }])?.reason, "short");
  assert.equal(suggest(ex, history(7))?.reason, "short");
  const afterBreak = suggest(ex, [{ ...last, startedAt: date(21).getTime() }])!;
  assert.equal(afterBreak.reason, "break");
  const range = exercise("weight_reps", { rep_range_start: 6, rep_range_end: 10 });
  assert.equal(suggest(range, history(8))?.reps, 9);
  assert.equal(suggest(range, history(8))?.kg, 40);
  assert.equal(suggest(range, history(10))?.kg, 42.5);
  assert.equal(suggest(range, history(10))?.reps, 6);
  assert.equal(suggest(ex, history(8, "12.25"))?.kg, 13.25);
  assert.equal(suggest(ex, history(8, "9999")), null);
  assert.equal(suggest(ex, history(8, null)), null);
  assert.equal(suggest(exercise("bodyweight_weighted"))?.kg, 41);
  assert.equal(suggest(exercise("bodyweight_assisted"))?.kg, 37.5);
  assert.equal(suggest(exercise("bodyweight_assisted"), history(8, "0.5"))?.kg, 0);
  assert.equal(suggest(exercise("bodyweight_reps"), history(8, null))?.reps, 9);
  assert.equal(suggest(exercise("reps_only"))?.kg, null);
  assert.equal(suggest(exercise("weight_reps", {}))?.reason, "extraRep");
  assert.equal(suggest(exercise("weight_reps", {}), [last, { ...prior, reps: 12 }])?.reason, "repeat");
  assert.equal(suggest(exercise("reps_only"), [{ ...last, reps: 15 }, prior])?.reps, 9);
  assert.equal(suggest(exercise("duration")), null);
  const planned = exercise("weight_reps", { weight_kg: "35", reps: 8 });
  assert.equal(suggest(planned), null);
  assert.equal(suggest(planned, records.map(s => ({ ...s, prescribedKg: 35 })))?.kg, 42.5);
  assert.equal(suggest({ ...ex, sets: [ex.sets[0], range.sets[1]] }), null);

  const session = (...sets: WorkoutSet[]) => summarizeSession("log1", date(1), sets)!;
  assert.equal(session(done(4, "10", { set_type: "warmup" }), done(6, "25", { set_type: "dropset" })), null);
  assert.equal(session(done(8), done(7, "40.000")).reps, 7);
  assert.equal(session(done(8), done(7, "40.000")).mixedLoad, false);
  assert.equal(suggest(ex, [session(done(8), done(8, "25")), prior]), null);
  assert.equal(suggest(ex, [session(done(8), done(8), row(1)), prior])?.reason, "short");
  assert.equal(suggest(ex, [session(done(8), done(8, "40", { set_type: "failure" })), prior])?.reason, "failure");
  assert.equal(session(done(8, "40", { metrics: { forte_target: { reps: 9 } } })).missed, true);
  assert.equal(suggest(ex, [session(row(1)), prior]), null);

  const withExtras = { ...ex, sets: [row(0, { set_type: "warmup" }), ...ex.sets, row(3, { set_type: "dropset" })] };
  const active = workout(withExtras);
  const snapshot = structuredClone(active);
  const next = applyProgression(active, withExtras, higher);
  assert.deepEqual(active, snapshot);
  assert.equal(next.exercises[0].sets[0], withExtras.sets[0]);
  assert.equal(next.exercises[0].sets[3], withExtras.sets[3]);
  for (const set of next.exercises[0].sets.slice(1, 3)) {
    assert.equal(set.completed_at, null);
    assert.equal(set.weight_kg, "42.5");
    assert.equal(set.reps, 8);
    assert.deepEqual(set.metrics.forte_target, { reps: 8 });
  }
  assert.equal(suggest(next.exercises[0]), null);
  assert.equal(applyProgression(active, withExtras, afterBreak), active);
  assert.equal(applyProgression(active, ex, higher), active);
  const finished = workout(ex, 1);
  assert.equal(applyProgression(finished, ex, higher), finished);
  for (const changed of [row(0, { reps: 2 }), done(8), row(0, { metrics: { forte_blank_fields: ["reps"] } }),
    row(0, { metrics: { forte_edited_fields: ["weight_kg"] } })]) {
    const edited = { ...ex, sets: [changed, ex.sets[1]] };
    const draft = workout(edited);
    assert.equal(suggest(edited), null);
    assert.equal(applyProgression(draft, edited, higher), draft);
  }

  const completed = { ...ex, sets: [done(8), done(8)] };
  const local = workout(completed, 1);
  const older = workout(completed, 4);
  const foreign = workout({ ...ex, sets: [done(90, "100")] }, 2, "bob");
  const cached = { lift: { performedAt: date(1), sets: [], progression: records } };
  const merged = mergeLocalPreviousPerformances(cached, [foreign, active, local, older], "alice");
  assert.deepEqual(merged.lift.progression, records);
  assert.equal(mergeLocalPreviousPerformances(undefined, [foreign, active], "alice").lift, undefined);
  assert.deepEqual(mergeLocalPreviousPerformances(undefined, [older, local], "alice").lift.progression, records);
  const changed = workout({ ...ex, sets: [done(7), done(7)] }, 1);
  const edited = mergeLocalPreviousPerformances(cached, [changed], "alice");
  assert.equal(suggest(ex, edited.lift.progression)?.reason, "short");
  assert.equal(cached.lift.progression[0].reps, 8);
  assert.deepEqual(recentSessions([prior, last, prior]), records);
}
