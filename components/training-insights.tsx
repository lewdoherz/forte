"use client";

import { useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { recordCategoryLabel } from "@/lib/records";
import { formatRecordMetric } from "@/lib/record-metric";
import { asDate } from "@/lib/training-plan";
import { weeklyInsights, type TrainingLog } from "@/lib/training-insights";

export function TrainingInsights({ logs, today, muscles, showOffline }: {
  logs: TrainingLog[];
  today: string;
  muscles: { code: string; display_name: string }[];
  showOffline?: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const [index, select] = useState(0);
  const weeks = weeklyInsights(logs, today);
  const week = weeks[index];
  const previous = week.previous;
  const names = new Map(muscles.map(m => [m.code, m.display_name]));
  const max = Math.max(1, ...weeks.map(w => w.sessions));
  const date = (day: string) => asDate(day).toLocaleDateString(locale, { timeZone: "UTC", month: "short", day: "numeric" });
  const range = (w: { start: string; end: string }) => t("insights.period", { from: date(w.start), to: date(w.end) });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const delta = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, signDisplay: "exceptZero" });
  const metrics = [
    ["days", "insights.days"], ["sessions", "insights.sessions"],
    ["sets", "insights.sets"], ["kg", "insights.volume"],
  ] as const;

  return (
    <section aria-label={t("insights.title")} className="training-panel my-5 min-w-0 space-y-5 rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 className="text-lg font-semibold">{t("insights.title")}</h2>
        <span className="text-sm font-medium text-[var(--accent-text)]" aria-live="polite">{index === 0 && t("insights.this") + " · "}{range(week)}</span>
      </div>
      <div>
        <h3 className="text-xs font-medium text-[var(--text-muted)]">{t("insights.weekly")}</h3>
        <div className="mt-2 grid grid-cols-8 gap-0.5 sm:gap-2">
          {weeks.map((w, i) => (
            <button type="button" key={w.start} aria-pressed={i === index} data-week={w.start}
              aria-label={t("insights.weekLabel", { count: w.sessions, range: range(w) })}
              onClick={() => select(i)}
              className="flex min-w-0 flex-col items-center justify-end rounded-lg py-2 text-xs tabular-nums aria-pressed:bg-[var(--accent-soft-bg)]">
              <span className="font-semibold">{number.format(w.sessions)}</span>
              <span className="my-1.5 w-1/2 max-w-8 rounded-md" style={{
                height: Math.max(3, Math.round(w.sessions / max * 72)),
                background: i === index ? "var(--accent)" : "var(--border-strong)",
              }} />
              <span className="text-[10px] text-[var(--text-muted)] sm:text-xs">{asDate(w.start).toLocaleDateString(locale, {
                timeZone: "UTC", month: "numeric", day: "numeric",
              })}</span>
            </button>
          )).reverse()}
        </div>
      </div>
      <div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {metrics.map(([key, label]) => (
            <div key={key} className="rounded-xl bg-[var(--bg-canvas)] p-3">
              <dt className="text-xs text-[var(--text-muted)]">{t(label)}</dt>
              <dd className="break-words text-xl font-semibold tabular-nums">
                {number.format(week[key])}
                {previous.sessions > 0 && <span className="ml-1.5 text-xs font-medium text-[var(--accent-text)]">{Math.abs(week[key] - previous[key]) < 0.05 ? "—" : delta.format(week[key] - previous[key])}</span>}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-[var(--text-muted)]">
          {t("insights.compare", { range: range(previous) })} {!previous.sessions && t("insights.baseline")}
        </p>
      </div>
      {!week.sessions ? <p className="text-sm">{t("insights.empty")}</p> : (
        <>
          {week.muscles.length > 0 && (
            <div>
              <h3 className="font-semibold">{t("insights.groups")}</h3>
              <div className="mt-2 divide-y divide-[var(--border-subtle)] text-sm">
                {week.muscles.map(g => (
                  <div className="py-2" key={g.muscle}>
                    <div className="flex flex-wrap justify-between gap-x-3">
                      <span className="font-medium">{names.get(g.muscle) ?? t("insights.unknown")}</span>
                      <span className="text-xs tabular-nums text-[var(--text-muted)]">
                        {t("insights.sets")} {number.format(g.sets)} · {number.format(g.kg)} {t("common.unit.kg")}
                      </span>
                    </div>
                    <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-[var(--border-subtle)]">
                      <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: g.sets / week.muscles[0].sets * 100 + "%" }} />
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-[var(--text-muted)]">{t("insights.explain")}</p>
            </div>
          )}
          <div>
            <h3 className="font-semibold">{t("insights.records")} · {number.format(week.records.length)}</h3>
            {!week.records.length && <p className="mt-1 text-sm text-[var(--text-muted)]">{t("insights.noRecords")}</p>}
            <ol className="mt-1 max-h-80 divide-y divide-[var(--border-subtle)] overflow-auto">
              {week.records.map(r => {
                const item = (
                  <>
                    <span className="block break-words font-medium">{r.exercise || t("dashboard.records.unknownExercise")}</span>
                    <span className="text-xs text-[var(--text-muted)]">{date(r.day)} · {recordCategoryLabel(r.category, locale)} · </span>
                    <span className="text-xs font-semibold text-[var(--accent-text)]">{formatRecordMetric(r.category, r.value, locale, t)} →</span>
                  </>
                );
                const style = "block w-full py-2 text-left text-sm";
                return <li key={[r.id, r.templateId, r.category].join(":")}>
                  {showOffline ? <button className={style} type="button" onClick={() => showOffline(r.id)}>{item}</button> :
                    <Link className={style} href={"/workouts/" + r.id}>{item}</Link>}
                </li>;
              })}
            </ol>
          </div>
        </>
      )}
      {showOffline && <p className="text-xs text-[var(--text-muted)]">{t("plan.cached")}</p>}
    </section>
  );
}
