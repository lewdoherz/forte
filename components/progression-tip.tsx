import { useI18n } from "@/lib/i18n/context";
import type { Progression } from "@/lib/progression";

export function ProgressionTip({ tip, assisted, disabled, onApply }: {
  tip: Progression;
  assisted: boolean;
  disabled: boolean;
  onApply: () => void;
}) {
  const { t } = useI18n();
  const returning = tip.reason === "break";
  const holding = tip.reason === "short" || tip.reason === "failure" || tip.reason === "repeat";
  const title = returning
    ? t("logger.progression.return", { days: tip.days })
    : tip.kg === null
      ? t("logger.progression.reps", { count: tip.reps })
      : t(assisted ? "logger.progression.assisted" : "logger.progression.weight", { kg: tip.kg, reps: tip.reps });
  return (
    <div className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--accent-soft-bg)] p-2 pl-3">
      <div className="min-w-0 flex-1 py-0.5">
        <p className="flex items-center gap-1.5 text-sm font-semibold tabular-nums text-[var(--accent-text)]">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            {returning
              ? <><circle cx="10" cy="10" r="8" /><path d="M10 5v5l3 2" /></>
              : <path d={holding ? "M2 10h15l-5-5m5 5-5 5" : "M2 14l5-5 4 3 7-8m-6 0h6v6"} />}
          </svg>
          {title}
        </p>
        <p className="mt-1 text-xs leading-4 text-[var(--text-primary)]">
          {t(`logger.progression.${tip.reason}`)}
        </p>
      </div>
      {!returning && (
        <button
          type="button"
          disabled={disabled}
          aria-label={t("logger.progression.applyLabel", { count: tip.count })}
          onClick={onApply}
          className="min-h-11 shrink-0 rounded-xl bg-[var(--accent)] px-3 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-40"
        >
          {t("logger.progression.apply")}
          {tip.count > 1 && (
            <span className="block text-xs font-medium">{t("logger.progression.sets", { count: tip.count })}</span>
          )}
        </button>
      )}
    </div>
  );
}
