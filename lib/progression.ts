import type { WorkoutSet } from "@/schema/types";
import type { LoggedExercise, LoggedWorkout } from "./workout-sync";
import { untouched } from "./workout-reuse";

/** One entry per finished workout and template. No notes, exercise names or user data. */
export interface ProgressionSession {
  workoutId: string;
  startedAt: number;
  count: number;
  reps: number | null;
  kg: number | null;
  prescribedKg: number | null;
  mixedLoad: boolean;
  missed: boolean;
  failed: boolean;
}

type Evidence = Pick<WorkoutSet, "set_type" | "weight_kg" | "reps" | "completed_at" | "metrics">;

function positiveReps(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 100_000;
}

function goal(set: Evidence) {
  const t = set.metrics.forte_target;
  if (!t || typeof t !== "object") return null;
  const { reps, rep_range_start: low, rep_range_end: high } = t as Record<string, unknown>;
  if (positiveReps(low) && positiveReps(high) && low <= high) return { low, high };
  return positiveReps(reps) ? { low: reps, high: reps } : null;
}

function load(value: unknown) {
  if (value == null || !/^\d{1,4}(\.\d{1,3})?$/.test(String(value))) return null;
  return Number(value);
}

function prescribedLoad(set: Evidence) {
  const t = set.metrics.forte_target;
  return load(t && typeof t === "object" && "weight_kg" in t ? t.weight_kg : null);
}

/** Shared by the SQL reader and the device. A skipped working set blocks an
 * increase but its prescription must never become evidence of a performance. */
export function summarizeSession(workoutId: string, startedAt: Date, sets: Evidence[]): ProgressionSession | null {
  const working = sets.filter(s => s.set_type === "normal" || s.set_type === "failure");
  if (!working.length) return null;
  const done = working.filter(s => s.completed_at != null && positiveReps(s.reps));
  const loads = new Set(done.map(s => load(s.weight_kg)));
  const prescribed = new Set(working.map(prescribedLoad));
  return {
    workoutId, startedAt: new Date(startedAt).getTime(), count: done.length,
    reps: done.length ? Math.min(...done.map(s => s.reps!)) : null,
    kg: loads.size === 1 ? load(done[0].weight_kg) : null,
    prescribedKg: prescribed.size === 1 ? prescribedLoad(working[0]) : null,
    mixedLoad: loads.size > 1,
    missed: done.length < working.length || done.some(s => s.reps! < (goal(s)?.low ?? 0)),
    failed: done.some(s => s.set_type === "failure"),
  };
}

/** A downloaded workout and its local copy count once. The caller supplies
 * local versions last so an offline edit wins over an older cached summary. */
export function recentSessions(rows: ProgressionSession[]) {
  return [...new Map(rows.map(row => [row.workoutId, row])).values()]
    .sort((a, b) => b.startedAt - a.startedAt || b.workoutId.localeCompare(a.workoutId))
    .slice(0, 2);
}

export type ProgressionReason = "increase" | "assistance" | "extraRep" | "repeat" | "short" | "failure" | "break" | "range";

export interface Progression {
  reason: ProgressionReason;
  kg: number | null;
  reps: number;
  count: number;
  days: number;
}

const BREAK_DAYS = 21;
const DAY = 86_400_000;

/** Advice is opt-in. Never rewrite a mixed prescription, an edit or a completed set. */
export function suggestProgression(
  exercise: LoggedExercise,
  history: ProgressionSession[] | undefined,
  startedAt: Date,
): Progression | null {
  const kind = exercise.template.exercise_type;
  const weighted = kind === "weight_reps" || kind === "bodyweight_weighted" || kind === "bodyweight_assisted";
  if (!weighted && kind !== "bodyweight_reps" && kind !== "reps_only") return null;
  const sets = exercise.sets.filter(s => s.set_type === "normal");
  if (!sets.length || sets.some(s => !untouched(s)) ||
      exercise.sets.some(s => s.set_type === "failure" && s.completed_at != null)) return null;
  const target = goal(sets[0]);
  const plannedKg = prescribedLoad(sets[0]);
  if (sets.some(s => goal(s)?.low !== target?.low || goal(s)?.high !== target?.high ||
    (weighted && prescribedLoad(s) !== plannedKg))) return null;

  const start = new Date(startedAt).getTime();
  const [last, prior] = recentSessions((history ?? []).filter(s =>
    s.workoutId !== exercise.workout_id && s.startedAt < start));
  if (!last || !positiveReps(last.reps) || (weighted && (last.mixedLoad || last.kg == null))) return null;
  const days = Math.floor((start - last.startedAt) / DAY);
  const kg = weighted ? last.kg : null;
  const count = sets.length;
  const high = target?.high ?? last.reps;
  const low = target?.low ?? last.reps;
  const base = { kg, reps: Math.min(last.reps, high), count, days };
  if (days >= BREAK_DAYS) return { ...base, reason: "break" };
  // Respect a new load. An unchanged routine can still follow the weight
  // actually performed last time without rewriting the routine itself.
  if (weighted && plannedKg != null && plannedKg !== kg && plannedKg !== last.prescribedKg) return null;
  if (last.failed) return { ...base, reason: "failure" };
  if (last.missed || last.count < count || last.reps < low)
    return { ...base, reason: "short" };
  if (last.reps < high) return { ...base, reason: "range", reps: last.reps + 1 };
  const consistent = prior && !prior.missed && !prior.failed && prior.count >= count &&
    last.startedAt - prior.startedAt < BREAK_DAYS * DAY &&
    (!weighted || (!prior.mixedLoad && prior.kg === kg)) &&
    prior.reps != null && (target ? prior.reps >= high : prior.reps === last.reps);
  if (!consistent) return { ...base, reason: "repeat" };
  if (kg == null || !target || kg === 0) {
    // Only add a rep both sessions support, even if the latest was a one-off high.
    const baseline = Math.min(last.reps, prior.reps!);
    if (baseline >= 100_000) return null;
    return { ...base, reason: "extraRep", reps: baseline + 1 };
  }
  const assisted = kind === "bodyweight_assisted";
  const step = kg < 25 || kind === "bodyweight_weighted" ? 1 : 2.5;
  const nextKg = Math.max(0, Math.round((kg + (assisted ? -step : step)) * 1000) / 1000);
  if (nextKg >= 10_000) return null;
  return { ...base, reason: assisted ? "assistance" : "increase", kg: nextKg, reps: low };
}

export function applyProgression(workout: LoggedWorkout, exercise: LoggedExercise, tip: Progression): LoggedWorkout {
  if (workout.ended_at != null || !workout.exercises.includes(exercise) || tip.reason === "break") return workout;
  const sets = exercise.sets.filter(s => s.set_type === "normal");
  if (sets.length !== tip.count || sets.some(s => !untouched(s))) return workout;
  const fields = tip.kg == null ? ["reps"] : ["weight_kg", "reps"];
  return {
    ...workout,
    exercises: workout.exercises.map(ex => ex !== exercise ? ex : {
      ...ex,
      sets: ex.sets.map(s => s.set_type !== "normal" ? s : {
        ...s, reps: tip.reps, weight_kg: tip.kg == null ? s.weight_kg : String(tip.kg),
        metrics: { ...s.metrics, forte_edited_fields: fields },
      }),
    }),
  };
}
