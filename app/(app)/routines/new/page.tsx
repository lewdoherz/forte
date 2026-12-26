import { recentExercises } from "@/lib/recent-exercises";
import { db } from "@/lib/db";
import { getVocabularies, listExercises } from "@/lib/exercises";
import { listRoutineFolders } from "@/lib/routines";
import { requireSessionUserId } from "@/lib/auth-session";
import { getI18n } from "@/lib/i18n/server";
import { RoutineEditor } from "@/components/routine-editor";
import { notFound } from "next/navigation";
import { getWorkoutTree, uuidSchema } from "@/lib/workouts";
import { planFromWorkout } from "@/lib/workout-reuse";

export default async function NewRoutinePage({ searchParams }: {
  searchParams: Promise<{ fromWorkout?: string }>;
}) {
  const userId = await requireSessionUserId();
  const { fromWorkout } = await searchParams;
  let seed;
  if (fromWorkout !== undefined) {
    if (!uuidSchema.safeParse(fromWorkout).success) notFound();
    const source = await getWorkoutTree(db, fromWorkout, userId);
    if (!source) notFound();
    seed = planFromWorkout(source);
    if (!seed) notFound();
  }
  const { t } = await getI18n();
  const [recent, exercises, { muscles, equipment }, folders] = await Promise.all([
    recentExercises(userId),
    listExercises(db, userId, {}),
    getVocabularies(db),
    listRoutineFolders(db, userId),
  ]);
  const library = exercises.map((e) => ({
    id: e.id,
    slug: e.slug,
    title: e.title,
    primary_muscle: e.primary_muscle,
    secondary_muscles: e.secondary_muscles,
    exercise_type: e.exercise_type,
    equipment: e.equipment,
    how_to: e.how_to,
    media_url: e.media_url,
    duration_record_direction: e.duration_record_direction,
    is_custom: e.is_custom,
  }));

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-2xl font-semibold">{t("routines.create")}</h1>
      <RoutineEditor owner={userId} recentExerciseIds={recent} library={library} muscles={muscles} equipment={equipment} folders={folders} seed={seed} />
    </main>
  );
}
