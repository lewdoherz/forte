import { sql } from "kysely";
import { db } from "./db";
import { getEarnedRecordsForWorkouts } from "./records-history";
import { startOfLocalDay } from "./timezone";
import { localDay, weekday } from "./training-plan";
import type { TrainingLog } from "./training-insights";

/** One aggregate per primary muscle and day session. Include finished sessions with zero sets. */
export async function loadTrainingLogs(userId: string, zone: string, now: Date, names: Map<string, string>) {
  const days = 56 + weekday(localDay(now, zone));
  const rows = await db.selectFrom("workout as w")
    .leftJoin("workout_exercise as ex", "ex.workout_id", "w.id")
    .leftJoin("exercise_template as et", "et.id", "ex.template_id")
    .leftJoin("workout_set as s", join => join.onRef("s.workout_exercise_id", "=", "ex.id")
      .on("s.completed_at", "is not", null))
    .select(["w.id", "w.ended_at", "et.primary_muscle",
      sql<number>`count(s.id)::int`.as("sets"),
      sql<number>`coalesce(sum(s.weight_kg * s.reps), 0)::float8`.as("kg")])
    .where("w.owner_id", "=", userId)
    .where("w.ended_at", ">=", startOfLocalDay(now, zone, { days: -days }))
    .where("w.ended_at", "<", startOfLocalDay(now, zone, { days: 1 }))
    .groupBy(["w.id", "w.ended_at", "et.primary_muscle"])
    .orderBy("w.ended_at", "desc").execute();
  const logs = new Map<string, TrainingLog>();
  for (const r of rows) {
    if (!r.ended_at) continue;
    const log: TrainingLog = logs.get(r.id) ?? { id: r.id, day: localDay(r.ended_at, zone), load: [], records: [] };
    if (r.sets) log.load.push({ muscle: r.primary_muscle ?? "", sets: r.sets, kg: r.kg });
    logs.set(r.id, log);
  }
  const records = await getEarnedRecordsForWorkouts(db, userId, Array.from(logs.keys()));
  for (const log of logs.values()) {
    log.records = (records.get(log.id) ?? []).map(r => ({
      templateId: r.templateId, exercise: names.get(r.templateId) ?? "", category: r.category, value: r.value,
    }));
  }
  return Array.from(logs.values());
}
