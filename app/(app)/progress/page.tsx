import { Suspense } from "react";
import { redirect } from "next/navigation";
import { TrainingInsights } from "@/components/training-insights";
import { loadTrainingLogs } from "@/lib/training-insights-server";
import { localDay } from "@/lib/training-plan";
import { getUserProfile } from "@/lib/users";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { db } from "@/lib/db";
import { getVisibleExercise, listExercises, getVocabularies } from "@/lib/exercises";
import { requireSessionUserId } from "@/lib/auth-session";
import { getI18n } from "@/lib/i18n/server";
import {
  PROGRESS_RANGES,
  progressQuerySchema,
  rangeLabel,
  type ProgressRange,
} from "@/lib/progress";
import { ProgressControls } from "@/components/progress-controls";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Progress is the exercise picker for the canonical Statistics view. Existing
 * `/progress?exercise=…&range=…` links redirect to that view, so bookmarks keep
 * working without preserving a second analytics implementation.
 */
export default async function ProgressPage({ searchParams }: { searchParams: SearchParams }) {
  const userId = await requireSessionUserId();
  const { locale, t } = await getI18n();
  const params = await searchParams;
  const exerciseParam = typeof params.exercise === "string" ? params.exercise : "";
  const rangeParam = typeof params.range === "string" ? params.range : "all";
  const range: ProgressRange = (PROGRESS_RANGES as readonly string[]).includes(rangeParam)
    ? (rangeParam as ProgressRange)
    : "all";

  if (exerciseParam) {
    const parsed = progressQuerySchema.safeParse({ templateId: exerciseParam, range });
    if (parsed.success) {
      const exercise = await getVisibleExercise(db, parsed.data.templateId, userId);
      if (exercise) {
        redirect(`/exercises/${exercise.id}?tab=statistics&range=${range}`);
      }
    }
  }

  const [exercises, profile, { muscles }] = await Promise.all([
    listExercises(db, userId, {}), getUserProfile(db, userId), getVocabularies(db),
  ]);
  const zone = profile?.timezone ?? DEFAULT_TIME_ZONE;
  const now = new Date();
  const logs = await loadTrainingLogs(userId, zone, now, new Map(exercises.map(e => [e.id, e.title])));
  const options = exercises.map((exercise) => ({ id: exercise.id, title: exercise.title }));
  const ranges = PROGRESS_RANGES.map((option) => ({
    value: option,
    label: rangeLabel(option, locale),
  }));

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold">{t("nav.progress")}</h1>
      <p className="mt-2 max-w-2xl text-sm text-zinc-500">{t("progress.intro")}</p>

      <TrainingInsights logs={logs} today={localDay(now, zone)} muscles={muscles} />

      <Suspense fallback={null}>
        <ProgressControls options={options} ranges={ranges} range={range} />
      </Suspense>

      {options.length === 0 ? (
        <p className="mt-8 text-zinc-500">{t("progress.empty")}</p>
      ) : (
        <p className="mt-8 text-sm text-zinc-500">{t("progress.footnote")}</p>
      )}
    </main>
  );
}
