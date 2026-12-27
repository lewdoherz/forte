import assert from "node:assert/strict";
import {
  blankPlan, goalStreak, isDay, localDay, monthGrid, moveDay, planKey, readPlan, scheduled, setDay, shiftDay, suggestMove, trainingWeek, upcomingWeek, weekAdditions,
} from "../lib/training-plan";
import { weeklyInsights, type TrainingLog } from "../lib/training-insights";
import { fillBlankTargets } from "../lib/routine-targets";
import { previousSession } from "../lib/session-comparison";

const before = new Date("2026-12-26T16:01:00Z");
assert.equal(localDay(before, "Asia/Shanghai"), "2026-12-27");
assert.equal(localDay(before, "America/New_York"), "2026-12-26");
assert.equal(localDay(new Date("2026-03-08T07:01:00Z"), "America/New_York"), "2026-03-08");
assert.equal(shiftDay("2026-03-08", 1), "2026-03-09");
assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
assert.equal(isDay("2025-02-29"), false);
assert(monthGrid("2024-02-01").includes("2024-02-29"));
assert.deepEqual(monthGrid("2026-11-03").length, 42);
assert.notEqual(planKey("personA"), planKey("personB"));
assert.notEqual(planKey("local-guest"), planKey("personB"));
for (const invalid of ["{", "null", '{"goal":0}', '{"goal":2,"weekly":{},"dates":{"x":"x"}}']) {
  assert.throws(() => readPlan(invalid));
}
const base = setDay(blankPlan(), "2026-12-21", "press", true);
const next = setDay(base, "2026-12-23", "pull", true);
assert.throws(() => moveDay(next, "2026-12-21", "2026-12-23", "2026-12-22"));
assert.throws(() => moveDay(next, "2026-12-21", "2026-12-20", "2026-12-22"));
const moved = moveDay(next, "2026-12-21", "2026-12-22", "2026-12-22");
assert.equal(scheduled(moved, "2026-12-21"), null);
assert.equal(scheduled(next, "2026-12-21"), "press");
assert.equal(scheduled(moved, "2026-12-22"), "press");
assert.equal(scheduled(moved, "2026-12-28"), "press");
assert.equal(scheduled(moved, "2026-12-30"), "pull");
assert.deepEqual(upcomingWeek(moved, "2026-12-21"), [
  { date: "2026-12-22", id: "press" },
  { date: "2026-12-23", id: "pull" },
  { date: "2026-12-28", id: "press" },
]);
assert.deepEqual(upcomingWeek(setDay(next, "2027-01-04", null, false), "2026-12-29"),
  [{ date: "2026-12-30", id: "pull" }]);
assert.equal(suggestMove(moved, "2026-12-21", "2026-12-22"), "2026-12-24");
assert.equal(suggestMove(next, "2026-12-21", "2026-12-25"), "2026-12-25");
let full = blankPlan();
for (let n = 0; n < 7; n++) full = setDay(full, shiftDay("2026-12-21", n), "daily", true);
assert.equal(suggestMove(full, "2026-12-31", "2026-12-31"), "");
assert.equal(suggestMove(setDay(full, "2027-01-03", null, false), "2026-12-31", "2026-12-31"), "2027-01-03");
assert.equal(upcomingWeek(full, "2026-12-31").length, 7);
console.log("PASS upcoming sessions, exceptions, year boundary and next available move date");
const sourceWeek = readPlan(JSON.stringify({
  ...next, dates: {
    "2026-12-22": "press", "2026-12-24": "pull", "2026-12-25": "missing",
    "2026-12-26": "press", "2026-12-27": "pull",
    "2026-12-29": null, "2026-12-31": "squat",
  },
}));
const allowed = new Set(["press", "pull"]);
const additions = weekAdditions(sourceWeek, "2026-12-23", "2026-12-25", allowed);
assert.deepEqual(additions, { "2027-01-02": "press", "2027-01-03": "pull" });
assert.deepEqual(weekAdditions(sourceWeek, "2026-12-23", "2026-12-28", allowed), {});
const copied = { ...sourceWeek, dates: { ...sourceWeek.dates, ...additions } };
assert.deepEqual(weekAdditions(copied, "2026-12-27", "2026-12-25", allowed), {});
assert.equal(scheduled(sourceWeek, "2027-01-03"), null);
assert.equal(scheduled(copied, "2027-01-10"), null);
assert.equal(scheduled(copied, "2026-12-29"), null);
assert.equal(scheduled(copied, "2026-12-31"), "squat");
assert.equal(scheduled(copied, "2026-12-30"), "pull");
console.log("PASS preview and copy a week once, preserve repeats and days off, skip missing routines");
const changed = setDay(moved, "2027-01-04", "squat", true);
assert.deepEqual(readPlan(JSON.stringify(changed)), changed);
assert.equal(scheduled(changed, "2026-12-28"), "press");
assert.equal(scheduled(changed, "2027-01-11"), "squat");
const ended = setDay(changed, "2027-01-11", null, true);
assert.equal(scheduled(ended, "2027-01-11"), null);
assert.equal(scheduled(ended, "2027-01-04"), "squat");
console.log("PASS civil days, DST, leap year, week and month boundaries, recurrence, missed sessions, rescheduling, damaged storage and owner isolation");

function log(day: string): TrainingLog {
  return { day, id: day, records: [], load: [
    { muscle: "back", sets: 2, kg: 250 }, { muscle: "back", sets: 1, kg: 120 },
    { muscle: "core", sets: 1, kg: 0 }, { muscle: "legs", sets: 0, kg: 0 },
  ] };
}
const logs = ["2026-12-21", "2026-12-21", "2026-12-22", "2026-12-14", "2026-12-15", "2026-12-19", "2026-12-23"].map(log);
const week = weeklyInsights(logs, "2026-12-22")[0];
assert.deepEqual([week.sessions, week.days, week.sets, week.kg], [3, 2, 12, 1110]);
assert.deepEqual([week.previous.sessions, week.previous.days, week.previous.sets, week.previous.kg], [2, 2, 8, 740]);
assert.deepEqual(week.muscles, [{ muscle: "back", sets: 9, kg: 1110 }, { muscle: "core", sets: 3, kg: 0 }]);
assert.equal(trainingWeek(logs, "2026-12-22"), 2);
assert.equal(goalStreak(logs, "2026-12-22", 2), 2);
assert.equal(goalStreak(logs, "2026-12-22", 3), 1);
assert.equal(goalStreak(logs, "2026-12-22", 4), 0);
assert.equal(goalStreak(logs, "2027-01-08", 1), 0);
console.log("PASS matching weekdays, day vs session counts, weekly streak, primary muscle accounting and unweighted sets");

const target = { id: "a", weight_kg: "55", reps: "8", steps: "", floors: "", distance_meters: "", duration_seconds: "", set_type: "normal" };
const sets = [target, { ...target, id: "b", weight_kg: "0", reps: "" }, { ...target, id: "c", weight_kg: "", reps: "6" },
  { ...target, id: "d", set_type: "warmup", weight_kg: "", reps: "" }];
const filled = fillBlankTargets(sets);
assert.deepEqual(filled.map(s => [s.id, s.weight_kg, s.reps]), [["a","55","8"],["b","0","8"],["c","55","6"],["d","",""]]);
assert.equal(sets[1].reps, "");
assert.equal(fillBlankTargets(filled), filled);
const past = { id: "1", owner_id: "a", routine_id: "routine", started_at: new Date(0), ended_at: new Date(5000), exercises: [] };
const session = { ...past, id: "2", started_at: new Date(6000), ended_at: new Date(8500) };
assert.equal(previousSession(session, [{...past, owner_id: "b"}, {...past, routine_id: "other"}, {...past, ended_at: null}, session], "UTC"), null);
assert.equal(previousSession(session, [past], "UTC")?.day, "1970-01-01");
assert.equal(previousSession({...session, routine_id: null}, [past], "UTC"), null);
console.log("PASS bulk targets, deliberate zero, untouched warm-ups, earlier completed routine sessions only");
