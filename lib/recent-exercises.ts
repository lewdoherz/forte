import { db } from "./db";

/** The catalogue and the pickers use the same owner-filtered shortlist. */
export async function recentExercises(owner: string) {
  const rows = await db.selectFrom("workout_exercise as ex")
    .innerJoin("workout as w", "w.id", "ex.workout_id")
    .where("w.owner_id", "=", owner)
    .select(eb => ["ex.template_id" as const, eb.fn.max("w.started_at").as("used")])
    .groupBy("ex.template_id").orderBy("used", "desc").orderBy("ex.template_id").limit(12)
    .execute();
  return rows.map(r => r.template_id);
}
