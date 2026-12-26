import type { SetMetrics, WorkoutSet } from "@/schema/types";
import { normaliseSupersetKeys } from "./supersets";
import {
  MAX_SYNC_EXERCISES,
  MAX_SYNC_SETS,
  type LoggedExercise,
  type LoggedWorkout,
} from "./workout-sync";

/** Whitelist performed values. Never carry effort, timer state or old prescriptions forward. */
function targetFromSet(set: WorkoutSet) {
  const metrics: SetMetrics = {};
  if (set.metrics.steps != null) metrics.steps = set.metrics.steps;
  if (set.metrics.floors != null) metrics.floors = set.metrics.floors;
  return {
    set_type: set.set_type,
    reps: set.reps,
    weight_kg: set.weight_kg,
    duration_seconds: set.duration_seconds,
    distance_meters: set.distance_meters,
    metrics,
  };
}

export function planFromWorkout(source: LoggedWorkout) {
  if (!source.ended_at) return null;
  const exercises = source.exercises.map((exercise) => ({
    template_id: exercise.template_id,
    template: exercise.template,
    rest_seconds: exercise.rest_seconds,
    notes: exercise.notes,
    superset_key: exercise.superset_key,
    sets: exercise.sets.filter((set) => set.completed_at != null).map(targetFromSet),
  })).filter((exercise) => exercise.sets.length > 0);
  if (!exercises.length || exercises.length > MAX_SYNC_EXERCISES ||
    exercises.some((exercise) => !exercise.template) ||
    exercises.reduce((total, exercise) => total + exercise.sets.length, 0) > MAX_SYNC_SETS) return null;
  const keys = normaliseSupersetKeys(exercises);
  return {
    title: source.title,
    notes: source.notes,
    exercises: exercises.map((exercise, i) => ({ ...exercise, superset_key: keys[i] })),
  };
}

export type WorkoutPlan = NonNullable<ReturnType<typeof planFromWorkout>>;

export function blankSet(workoutExerciseId: string, position: number, now: Date): WorkoutSet {
  return {
    id: crypto.randomUUID(),
    workout_exercise_id: workoutExerciseId,
    position,
    set_type: "normal",
    reps: null,
    weight_kg: null,
    duration_seconds: null,
    distance_meters: null,
    rpe: null,
    metrics: {},
    completed_at: null,
    created_at: now,
    updated_at: now,
  };
}

export function repeatWorkoutDraft(source: LoggedWorkout, ownerId: string): LoggedWorkout | null {
  if (source.owner_id !== ownerId) return null;
  const plan = planFromWorkout(source);
  if (!plan) return null;
  const now = new Date();
  const workoutId = crypto.randomUUID();
  return {
    id: workoutId,
    owner_id: ownerId,
    routine_id: null,
    title: plan.title,
    notes: plan.notes,
    visibility: "private",
    started_at: now,
    ended_at: null,
    created_at: now,
    updated_at: now,
    exercises: plan.exercises.map((exercise, position) => {
      const id = crypto.randomUUID();
      return {
        ...exercise,
        id,
        workout_id: workoutId,
        position,
        created_at: now,
        updated_at: now,
        sets: exercise.sets.map(({ set_type, ...target }, index) => ({
          ...blankSet(id, index, now),
          set_type,
          metrics: { forte_target: target },
        })),
      };
    }),
  };
}

/** Routine starts can store prescribed reps and weight directly on an untouched row. */
export function untouched(set: WorkoutSet): boolean {
  if (set.completed_at || set.rpe != null || set.duration_seconds != null || set.distance_meters != null) return false;
  const { forte_target: target, ...rest } = set.metrics;
  if (Object.keys(rest).length) return false;
  return (["reps", "weight_kg"] as const).every((field) => {
    if (set[field] == null) return true;
    if (!target || typeof target !== "object") return false;
    const value = Reflect.get(target, field);
    return (typeof value === "string" || typeof value === "number") && Number(value) === Number(set[field]);
  });
}

export function canSubstitute(workout: LoggedWorkout, exercise: LoggedExercise): boolean {
  if (workout.ended_at) return false;
  if (exercise.sets.every(untouched)) return true;
  return workout.exercises.length < MAX_SYNC_EXERCISES && exercise.sets.some(untouched);
}

/** A template change is a remove/add in the sync protocol. Never reparent existing set IDs. */
export function substituteExercise(
  workout: LoggedWorkout,
  exerciseId: string,
  replacement: LoggedExercise,
): LoggedWorkout {
  const original = workout.exercises.find((exercise) => exercise.id === exerciseId);
  if (!original || !canSubstitute(workout, original) || replacement.workout_id !== workout.id ||
    workout.exercises.some((exercise) => exercise.template_id === replacement.template_id)) return workout;

  const retained = original.sets.filter((set) => !untouched(set));
  const remaining = original.sets.filter(untouched);
  const next = {
    ...replacement,
    rest_seconds: original.rest_seconds,
    superset_key: original.superset_key,
    notes: retained.length ? null : original.notes,
    sets: remaining.map((set, i) => ({
      ...blankSet(replacement.id, i, replacement.created_at),
      set_type: set.set_type,
    })),
  };
  const items = retained.length
    ? [{ ...original, sets: retained.map((set, position) => ({ ...set, position })) }, next]
    : [next];
  const exercises = workout.exercises.flatMap((exercise) => exercise.id === exerciseId ? items : [exercise]);
  return { ...workout, exercises: exercises.map((exercise, position) => ({ ...exercise, position })) };
}
