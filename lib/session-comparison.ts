import { summarizeWorkout, type SummarizableWorkout } from "./workout-stats";
import { localDay } from "./training-plan";

interface ComparableWorkout extends SummarizableWorkout {
  id: string;
  owner_id: string;
  routine_id: string | null;
}

/** The last earlier, completed session from the same routine. Titles are not identities. */
export function previousSession(workout: ComparableWorkout, history: ComparableWorkout[], zone: string) {
  if (!workout.routine_id || !workout.ended_at) return null;
  const previous = history.filter(row => row.owner_id === workout.owner_id && row.id !== workout.id &&
    row.routine_id === workout.routine_id && row.ended_at && row.ended_at <= workout.started_at)
    .sort((a,b) => b.ended_at!.getTime() - a.ended_at!.getTime() || b.id.localeCompare(a.id))[0];
  if (!previous) return null;
  const { volumeKg, completedSets } = summarizeWorkout(previous);
  return { day: localDay(previous.ended_at!, zone), volumeKg, completedSets };
}
