import { recentExercises } from "@/lib/recent-exercises";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { previousSession } from "@/lib/session-comparison";
import { getWorkoutTree } from "@/lib/workouts";
import { getVocabularies, listExercises } from "@/lib/exercises";
import { getPreviousPerformances, type PreviousPerformance } from "@/lib/previous-performance";
import { getWorkoutRecords } from "@/lib/records-history";
import { requireSessionUserId } from "@/lib/auth-session";
import { WorkoutLogger } from "@/components/workout-logger";
import { WorkoutDetail } from "@/components/workout-detail";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { getUserProfile } from "@/lib/users";

export default async function WorkoutPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const userId = await requireSessionUserId();
  const { id } = await params;
  const workout = await getWorkoutTree(db, id, userId);
  if (!workout) notFound();

  const [profile, { muscles, equipment }] = await Promise.all([
    getUserProfile(db, userId),
    getVocabularies(db),
  ]);
  // The owner's zone, so times read the same here as on the history list.
  const timeZone = profile?.timezone ?? DEFAULT_TIME_ZONE;

  // A finished workout is a record, not a session to edit, so it gets the
  // read-only detail instead of the logger. Both views need the muscle
  // vocabulary — the logger for its set lines, the detail for the distribution
  // table's names and order — so it is loaded once, before the branch.
  if (workout.ended_at !== null) {
    // Earned records are derived from history strictly before this workout, so
    // they are read here rather than stored on the workout row.
    const [records, prior] = await Promise.all([
      getWorkoutRecords(db, userId, workout.id),
      workout.routine_id ? db.selectFrom("workout").select("id")
        .where("owner_id", "=", userId).where("routine_id", "=", workout.routine_id)
        .where("id", "!=", workout.id).where("ended_at", "<=", workout.started_at)
        .orderBy("ended_at", "desc").orderBy("id", "desc").limit(1).executeTakeFirst() : undefined,
    ]);
    const earlier = prior ? await getWorkoutTree(db, prior.id, userId) : undefined;
    return (
      <WorkoutDetail
        workout={workout}
        timeZone={timeZone}
        muscles={muscles}
        records={records}
        previous={previousSession(workout, earlier ? [earlier] : [], timeZone)}
      />
    );
  }

  // The logger's own data: the visible catalog the Add Exercise picker searches,
  // and last time's values for the exercises the workout started with. An
  // exercise added mid-workout is not in `previous` yet; the logger asks for it
  // when the row is added.
  const [recent, exercises, performances] = await Promise.all([
    recentExercises(userId),
    listExercises(db, userId, {}),
    getPreviousPerformances(
      db,
      userId,
      workout.exercises.map((exercise) => exercise.template_id),
    ),
  ]);

  // A Map does not need to cross the server/client boundary: the logger indexes
  // by template id, which a plain record expresses directly.
  const previous: Record<string, PreviousPerformance> = {};
  for (const [templateId, performance] of performances) previous[templateId] = performance;

  return (
    <WorkoutLogger recentExerciseIds={recent}
      initial={workout}
      userId={userId}
      timeZone={timeZone}
      muscles={muscles.map((muscle) => ({
        code: muscle.code,
        display_name: muscle.display_name,
      }))}
      equipment={equipment.map((entry) => ({
        code: entry.code,
        display_name: entry.display_name,
      }))}
      library={exercises.map((exercise) => ({
        id: exercise.id,
        slug: exercise.slug,
        title: exercise.title,
        primary_muscle: exercise.primary_muscle,
        exercise_type: exercise.exercise_type,
        equipment: exercise.equipment,
        secondary_muscles: exercise.secondary_muscles,
        how_to: exercise.how_to,
        media_url: exercise.media_url,
        duration_record_direction: exercise.duration_record_direction,
        is_custom: exercise.is_custom,
      }))}
      previous={previous}
    />
  );
}
