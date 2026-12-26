import type { RecordCategory } from "./records";
import type { Locale } from "./i18n";
import type { useI18n } from "./i18n/context";
import { formatDuration, formatNumber } from "./i18n/format";

export function formatRecordMetric(
  category: RecordCategory,
  value: number,
  locale: Locale,
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (category) {
    case "heaviest_weight":
    case "heaviest_added_weight":
    case "lowest_assistance":
    case "best_e1rm":
      return t("common.quantity", { value: formatNumber(locale, Math.round(value * 10) / 10), unit: t("common.unit.kg") });
    case "best_set_volume":
      return t("common.quantity", { value: formatNumber(locale, Math.round(value)), unit: t("common.unit.kg") });
    case "most_reps":
      return t("common.plural.reps", { count: Math.round(value) });
    case "best_duration":
    case "longest_duration":
      return formatDuration(locale, Math.round(value));
    case "longest_distance":
      return t("common.quantity", { value: formatNumber(locale, Math.round(value)), unit: t("common.unit.m") });
    case "best_pace":
      return `${formatNumber(locale, Math.round(value * 100) / 100)} m/s`;
    case "most_floors":
      return formatNumber(locale, Math.round(value));
    case "best_floors_per_minute":
      return `${formatNumber(locale, Math.round(value * 10) / 10)}/min`;
    case "most_steps":
      return formatNumber(locale, Math.round(value));
    case "best_steps_per_minute":
      return `${formatNumber(locale, Math.round(value * 10) / 10)}/min`;
  }
}
