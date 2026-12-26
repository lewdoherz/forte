import type { RecordCategory } from "./records";
import type { LoggedWorkout } from "./workout-sync";
import type { LocalDashboardSummary } from "./local-analytics";
import { localDay, monday, shiftDay, weekday } from "./training-plan";
import { summarizeWorkout } from "./workout-stats";

export interface Load {
  muscle: string;
  sets: number;
  kg: number;
}
export interface TrainingLog {
  id: string;
  day: string;
  load: Load[];
  records: { templateId: string; exercise: string; category: RecordCategory; value: number }[];
}

export function localLogs(
  workouts: LoggedWorkout[], owner: string, zone: string,
  catalog: Map<string, { primary_muscle: string }>,
  dashboard: LocalDashboardSummary,
): TrainingLog[] {
  return workouts.flatMap(w => {
    if (w.owner_id !== owner || !w.ended_at) return [];
    return [{
      id: w.id, day: localDay(new Date(w.ended_at), zone),
      load: w.exercises.map(ex => {
        const totals = summarizeWorkout({ started_at: w.started_at, ended_at: w.ended_at, exercises: [ex] });
        return { muscle: catalog.get(ex.template_id)?.primary_muscle ?? ex.template.primary_muscle, kg: totals.volumeKg, sets: totals.completedSets };
      }),
      records: (dashboard.earnedByWorkoutId.get(w.id) ?? []).map(r => ({
        templateId: r.templateId, exercise: r.exerciseTitle, value: r.value, category: r.category,
      })),
    }];
  });
}

// Eight Monday-based weeks, with a ninth as the earliest comparison baseline.
// Match elapsed weekdays for the current week rather than comparing to seven days.
export function weeklyInsights(logs: TrainingLog[], today: string) {
  function measure(start: string, span: number) {
    const end = shiftDay(start, span - 1);
    const entries = logs.filter(l => start <= l.day && l.day <= end)
      .sort((a, b) => b.day.localeCompare(a.day));
    const loads = new Map<string, Load>();
    let sets = 0, kg = 0;
    for (const log of entries) for (const x of log.load) {
      if (!x.sets) continue;
      const group = loads.get(x.muscle) ?? { muscle: x.muscle, sets: 0, kg: 0 };
      group.sets += x.sets;
      group.kg += x.kg;
      loads.set(x.muscle, group);
      sets += x.sets;
      kg += x.kg;
    }
    return {
      start, end, sets, kg, sessions: entries.length, days: new Set(entries.map(e => e.day)).size,
      muscles: [...loads.values()].sort((a, b) => b.sets - a.sets || b.kg - a.kg),
      records: entries.flatMap(e => e.records.map(r => ({ ...r, id: e.id, day: e.day }))),
    };
  }
  return Array.from({ length: 8 }, (_, index) => {
    const start = shiftDay(monday(today), -7 * index);
    const span = index === 0 ? weekday(today) + 1 : 7;
    return { ...measure(start, span), previous: measure(shiftDay(start, -7), span) };
  });
}
