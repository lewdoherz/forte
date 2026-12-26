"use client";

import { useI18n } from "@/lib/i18n/context";
import { formatRecordMetric } from "@/lib/record-metric";
import { recordCategoryLabel, type RecordCategory } from "@/lib/records";
import { asDate } from "@/lib/training-plan";
import type { previousSession } from "@/lib/session-comparison";
import type { WorkoutStats } from "@/lib/workout-stats";

export function SessionHighlights({ stats, previous, awards }: {
  stats: WorkoutStats;
  previous: ReturnType<typeof previousSession>;
  awards: { id: string; title: string; category: RecordCategory; value: number }[];
}) {
  const { locale, t } = useI18n();
  if (!stats.completedSets) return null;
  const change = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, signDisplay: "exceptZero" });
  const recordLines = awards.map(r => (
    <li key={r.id + ":" + r.category} className="flex flex-wrap items-center justify-between gap-1 border-t border-[var(--border-subtle)] py-2">
      <div className="min-w-0">
        <div className="break-words text-sm font-medium">{r.title}</div>
        <div className="text-xs text-[var(--text-muted)]">{recordCategoryLabel(r.category, locale)}</div>
      </div>
      <span className="text-base font-semibold tabular-nums text-[var(--accent-text)]">{formatRecordMetric(r.category, r.value, locale, t)}</span>
    </li>
  ));
  return (
    <section aria-label={t("recap.heading")} className="training-panel my-4 rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t("recap.heading")}</h3>
        {awards.length > 0 && <span className="rounded-full bg-[var(--accent-soft-bg)] px-3 py-1 text-xs font-semibold text-[var(--accent-text)]">
          {t("recap.records", { count: awards.length })}
        </span>}
      </div>
      <div className="my-3 text-sm">
        <p className="text-[var(--text-muted)]">{t("recap.sets")} · {stats.completedSets} / {stats.totalSets}</p>
        <div className="mt-1.5 h-1.5 rounded-full bg-[var(--border-subtle)]" aria-hidden="true">
          <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: stats.completedSets / stats.totalSets * 100 + "%" }} />
        </div>
      </div>
      {previous && (
        <div className="mb-3 rounded-xl bg-[var(--bg-canvas)] p-3">
          <p className="text-xs text-[var(--text-muted)]">{t("recap.previous", {
            date: asDate(previous.day).toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" }),
          })}</p>
          <div className="mt-1 flex flex-wrap justify-between gap-2 text-sm font-semibold tabular-nums">
            <span>{t("insights.sets")} {stats.completedSets === previous.completedSets ? t("recap.same") : change.format(stats.completedSets - previous.completedSets)}</span>
            <span>{t("insights.volume")} {Math.abs(stats.volumeKg - previous.volumeKg) < 0.05 ? t("recap.same") : change.format(stats.volumeKg - previous.volumeKg)}</span>
          </div>
        </div>
      )}
      <ul>{recordLines.slice(0, 2)}</ul>
      {recordLines.length > 2 && <details>
        <summary className="cursor-pointer py-2 text-sm font-semibold text-[var(--accent-text)]">{t("recap.bests")}</summary>
        <ul>{recordLines.slice(2)}</ul>
      </details>}
    </section>
  );
}
