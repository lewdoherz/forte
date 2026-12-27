/** Civil dates are local calendar labels, never elapsed 24-hour intervals. */
export interface TrainingSession {
  id: string;
  title: string;
  routineId: string | null;
  day: string;
  endedAt: string;
}

export interface TrainingPlan {
  goal: number;
  weekly: Record<string, { from: string; id: string }>;
  // An explicit null means a day off even if a weekly rule exists.
  dates: Record<string, string | null>;
}

export const blankPlan = (): TrainingPlan => ({ goal: 3, weekly: {}, dates: {} });
export const favoritesKey = (owner: string) => "forte.favorites.v1:" + owner;
export const planKey = (owner: string) => "forte.training.v1:" + owner;

const formats = new Map<string, Intl.DateTimeFormat>();
export function localDay(instant: Date, zone: string): string {
  let formatter = formats.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, calendar: "gregory", year: "numeric", month: "2-digit", day: "2-digit",
    });
    formats.set(zone, formatter);
  }
  const parts = formatter.formatToParts(instant);
  return ["year", "month", "day"].map(k => parts.find(p => p.type === k)!.value).join("-");
}

export function asDate(day: string) {
  return new Date(day + "T12:00:00Z");
}

export function shiftDay(day: string, delta: number) {
  const d = asDate(day);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export const weekday = (day: string) => (asDate(day).getUTCDay() + 6) % 7;
export const monday = (day: string) => shiftDay(day, -weekday(day));
export const monthStart = (day: string) => day.slice(0, 7) + "-01";
export function shiftMonth(day: string, delta: number) {
  const d = asDate(monthStart(day));
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 10);
}

export function monthGrid(day: string) {
  const start = monthStart(day);
  const end = shiftMonth(day, 1);
  const cells = Math.ceil((weekday(start) + asDate(shiftDay(end, -1)).getUTCDate()) / 7) * 7;
  return Array.from({ length: cells }, (_, i) => shiftDay(start, i - weekday(start)));
}

export function isDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(asDate(value).getTime()) && shiftDay(value, 0) === value;
}

// Reject damaged or future records instead of overwriting an unreadable plan.
export function readPlan(raw: string | null): TrainingPlan {
  if (raw === null) return blankPlan();
  const plan = JSON.parse(raw);
  const id = (x: unknown) => typeof x === "string" && /^[\w-]{1,128}$/.test(x);
  const record = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
  if (!record(plan) || !Number.isInteger(plan.goal) || plan.goal < 1 || plan.goal > 7 ||
    !record(plan.dates) || !record(plan.weekly) ||
    !Object.keys(plan.dates).every(k => isDay(k) && (plan.dates[k] === null || id(plan.dates[k]))) ||
    !Object.keys(plan.weekly).every(k => /^[0-6]$/.test(k) &&
      isDay(plan.weekly[k]?.from) && weekday(plan.weekly[k].from) === Number(k) && id(plan.weekly[k].id) &&
      Object.prototype.hasOwnProperty.call(plan.weekly[k], "id"))) throw Error("invalid_plan");
  return plan as TrainingPlan;
}

export function scheduled(plan: TrainingPlan, day: string): string | null {
  if (Object.hasOwn(plan.dates, day)) return plan.dates[day];
  const rule = plan.weekly[weekday(day)];
  return rule && rule.from <= day ? rule.id : null;
}

/** The next seven civil dates, excluding today's separate start action. */
export function upcomingWeek(plan: TrainingPlan, today: string) {
  const result: { date: string; id: string }[] = [];
  for (let offset = 1; offset <= 7; offset++) {
    const date = shiftDay(today, offset);
    const id = scheduled(plan, date);
    if (id) result.push({ date, id });
  }
  return result;
}

/** One-off copies for the week following the selected Monday–Sunday week.
 * A deliberately cleared day is occupied even though it has no routine.
 * Returning only the additions keeps preview and save on the same decisions. */
export function weekAdditions(
  plan: TrainingPlan, selected: string, today: string, available: ReadonlySet<string>,
) {
  const additions: Record<string, string> = {};
  const start = monday(selected);
  if (start < monday(today)) return additions;
  for (let offset = 0; offset < 7; offset++) {
    const source = shiftDay(start, offset);
    const id = scheduled(plan, source);
    if (!id || !available.has(id)) continue;
    const dest = shiftDay(source, 7);
    if (!Object.hasOwn(plan.dates, dest) && !scheduled(plan, dest)) additions[dest] = id;
  }
  return additions;
}

/** Suggest a free day, never replacing a repeating session or a one-off move. */
export function suggestMove(plan: TrainingPlan, from: string, today: string) {
  const start = from < today ? today : shiftDay(from, 1);
  for (let offset = 0; offset < 14; offset++) {
    const date = shiftDay(start, offset);
    if (!scheduled(plan, date)) return date;
  }
  return "";
}

export function setDay(plan: TrainingPlan, day: string, id: string | null, repeat: boolean) {
  if (!isDay(day)) throw Error("invalid_day");
  const dates = { ...plan.dates };
  const weekly = { ...plan.weekly };
  const key = weekday(day);
  if (!repeat) dates[day] = id;
  else {
    // Preserve past occurrences when a weekly schedule changes. One-off
    // exceptions on other dates, including moved sessions, always win.
    const old = weekly[key];
    if (old) {
      for (let d = old.from; d < day; d = shiftDay(d, 7)) {
        if (!Object.hasOwn(dates, d)) dates[d] = old.id;
      }
    }
    if (id) weekly[key] = { from: day, id };
    else delete weekly[key];
    if (id) delete dates[day];
  }
  return { ...plan, dates, weekly };
}

export function moveDay(plan: TrainingPlan, from: string, to: string, today: string) {
  const id = scheduled(plan, from);
  if (!id || !isDay(to) || to < today || scheduled(plan, to)) throw Error("unavailable");
  return { ...plan, dates: { ...plan.dates, [from]: null, [to]: id } };
}

export function trainingWeek(sessions: Pick<TrainingSession, "day">[], today: string) {
  const start = monday(today);
  const week = sessions.filter(s => s.day >= start && s.day <= today);
  return new Set(week.map(s => s.day)).size;
}

/** A week in progress doesn't break an earned streak until it ends. */
export function goalStreak(sessions: Pick<TrainingSession, "day">[], today: string, goal: number) {
  const counts = new Map<string, Set<string>>();
  for (const { day } of sessions) {
    if (day > today) continue;
    const key = monday(day);
    const days = counts.get(key) ?? new Set<string>();
    days.add(day);
    counts.set(key, days);
  }
  if (!Number.isInteger(goal) || goal < 1 || goal > 7) return 0;
  let count = 0;
  let cursor = monday(today);
  if ((counts.get(cursor)?.size ?? 0) < goal) cursor = shiftDay(cursor, -7);
  while ((counts.get(cursor)?.size ?? 0) >= goal) {
    count++;
    cursor = shiftDay(cursor, -7);
  }
  return count;
}
