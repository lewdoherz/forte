"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import {
  asDate, blankPlan, goalStreak, localDay, monthGrid, moveDay, planKey, readPlan, scheduled,
  setDay, shiftDay, shiftMonth, suggestMove, trainingWeek, upcomingWeek, weekAdditions, weekday,
  type TrainingPlan, type TrainingSession,
} from "@/lib/training-plan";

type Props = {
  owner: string;
  zone: string;
  initialDay: string;
  routines: { id: string; title: string }[];
  sessions: TrainingSession[];
  busy: boolean;
  startAction?: (form: FormData) => Promise<void>;
  startOffline?: (id: string) => Promise<void>;
  showOffline?: (id: string) => void;
};

const button = "plan-button";
const primary = "plan-button plan-primary";
const changed = "forte-plan-change";
const unavailable = "unavailable";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(changed, notify);
  };
}
function read(key: string) {
  try { return window.localStorage.getItem(key); }
  catch { return unavailable; }
}

function Start({ title }: { title: string }) {
  const { t } = useI18n();
  const { pending } = useFormStatus();
  return <button className={primary} type="submit" disabled={pending}>{t("plan.start", { title })}</button>;
}

export function TrainingCalendar(props: Props) {
  return <Planner key={props.owner} {...props} />;
}

function Planner({ owner, zone, initialDay, routines, sessions, busy, startAction, startOffline, showOffline }: Props) {
  const { locale, t } = useI18n();
  const [today, setToday] = useState(initialDay);
  const [open, setOpen] = useState(false);
  const dayHeading = useRef<HTMLHeadingElement>(null);
  const [selected, select] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [undo, setUndo] = useState<{ before: string | null; after: string; day: string } | null>(null);
  const [notice, setNotice] = useState<"plan.saved" | "plan.undone" | "plan.changed" | "plan.conflict" | "plan.error" | "plan.startFailed" | null>(null);
  const key = planKey(owner);
  const raw = useSyncExternalStore(subscribe, useCallback(() => read(key), [key]), () => null);
  const plan = useMemo(() => {
    try { return readPlan(raw); } catch { return null; }
  }, [raw]);
  const schedule = plan ?? blankPlan();
  const day = selected ?? today;
  const grouped = useMemo(() => {
    const days = new Map<string, TrainingSession[]>();
    for (const s of sessions) {
      const entries = days.get(s.day) ?? [];
      entries.push(s);
      days.set(s.day, entries);
    }
    return days;
  }, [sessions]);
  const format = (date: string, options: Intl.DateTimeFormatOptions) =>
    asDate(date).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
  const fullDate = (date: string) => format(date, { dateStyle: "full" });
  const weekdayLabel = (date: string) => format(date, { weekday: "long" });
  const byId = new Map(routines.map(r => [r.id, r]));
  const matched = (date: string, id: string) => grouped.get(date)?.some(s => s.routineId === id);
  const id = scheduled(schedule, day);
  const current = scheduled(schedule, today);
  const agenda = upcomingWeek(schedule, today);
  const additions = open ? weekAdditions(schedule, day, today, new Set(byId.keys())) : {};
  const newDates = Object.keys(additions);
  const active = current ? byId.get(current) : null;
  const todayDone = current && matched(today, current);
  const streak = goalStreak(sessions, today, schedule.goal);
  const complete = trainingWeek(sessions, today);
  const repeat = schedule.weekly[weekday(day)];
  const lastMiss = Array.from({ length: 14 }, (_, i) => shiftDay(today, -1 - i)).find(date => {
    const routine = scheduled(schedule, date);
    return routine && byId.has(routine) && !matched(date, routine);
  });

  useEffect(() => {
    const refresh = () => setToday(localDay(new Date(), zone));
    const timer = setInterval(refresh, 60000);
    const initial = setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      clearTimeout(initial);
      window.removeEventListener("focus", refresh);
    };
  }, [zone]);

  function choose(date: string) {
    setNotice(null);
    select(date === today ? null : date);
  }

  function showAgendaDay(date: string) {
    setOpen(true);
    choose(date);
    // In a narrow layout the editor is below the month grid, off screen.
    requestAnimationFrame(() => {
      dayHeading.current?.focus({ preventScroll: true });
      dayHeading.current?.scrollIntoView({ block: "nearest" });
    });
  }

  function undoLastEdit() {
    if (!undo) return;
    try {
      // A different tab or a profile switch must never lose a newer plan.
      if (read(key) !== undo.after) {
        window.dispatchEvent(new Event(changed));
        setUndo(null);
        setNotice("plan.changed");
        return;
      }
      if (undo.before === null) localStorage.removeItem(key);
      else localStorage.setItem(key, undo.before);
      window.dispatchEvent(new Event(changed));
      select(undo.day === today ? null : undo.day);
      setUndo(null);
      setNotice("plan.undone");
    } catch {
      setNotice("plan.error");
    }
  }

  function save(next: TrainingPlan) {
    try {
      if (!plan || read(key) !== raw) {
        window.dispatchEvent(new Event(changed));
        throw Error("plan_changed");
      }
      const json = JSON.stringify(next);
      readPlan(json);
      if (json !== raw) {
        localStorage.setItem(key, json);
        setUndo({ before: raw, after: json, day });
      }
      window.dispatchEvent(new Event(changed));
      setNotice("plan.saved");
      return true;
    } catch {
      setNotice("plan.error");
      return false;
    }
  }

  return (
    <section className="training-panel plan-card mt-5 min-w-0 rounded-2xl p-4 sm:p-5" aria-label={t("plan.title")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t("plan.title")}</h2>
          <p className="text-xs text-[var(--text-muted)]">{t("plan.days", { done: complete, goal: schedule.goal })}{streak > 0 && " · " + t("plan.streak", { count: streak })}</p>
        </div>
        <button className={button} type="button" aria-expanded={open} onClick={() => { setOpen(!open); choose(today); }}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <rect x="3" y="5" width="18" height="16" rx="3" /><path d="M7 3v4m10-4v4M3 11h18M8 15h2m4 0h2" />
          </svg>{t(open ? "plan.close" : "plan.open")}
        </button>
      </div>
      <div className="mt-3 flex gap-1.5" aria-hidden="true">
        {Array.from({ length: schedule.goal }, (_, i) => (
          <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i < complete ? "var(--accent)" : "var(--border-subtle)" }} />
        ))}
      </div>
      {current && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--accent-soft-bg)] p-3">
          <div className="min-w-0 break-words text-sm font-semibold">
            <span className="block text-xs text-[var(--accent-text)]">{t("plan.today")}{todayDone && " ✓ " + t("plan.done")}</span>
            {active?.title ?? t("plan.unavailable")}
          </div>
          {active && !todayDone && (busy ? <span className="text-sm">{t("plan.active")}</span> :
            startAction ? <form action={startAction}><input type="hidden" name="routineId" value={active.id} /><Start title={active.title} /></form> :
            <button type="button" disabled={saving} className={primary} onClick={async () => {
              if (saving || !startOffline || read(key) !== raw || today !== localDay(new Date(), zone)) {
                setNotice("plan.startFailed");
                return;
              }
              setSaving(true);
              try { await startOffline(active.id); } catch { setNotice("plan.startFailed"); } finally { setSaving(false); }
            }}>{t("plan.start", { title: active.title })}</button>)}
        </div>
      )}
      {agenda.length > 0 && (
        <div className="mt-3 min-w-0" role="group" aria-label={t("plan.comingWeek")}>
          {open && <h3 className="mb-1 text-xs font-semibold text-[var(--text-muted)]">{t("plan.comingWeek")}</h3>}
          <div className={open ? "grid gap-1 sm:grid-cols-2" : ""}>
            {agenda.slice(0, open ? agenda.length : 1).map(entry => (
              <button key={entry.date} type="button" className="plan-upcoming" data-planned={entry.date}
                aria-pressed={open && day === entry.date}
                onClick={() => showAgendaDay(entry.date)}>
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-[var(--accent-text)]">
                    {!open && t("plan.upNext") + " · "}
                    {format(entry.date, { weekday: "short", month: "short", day: "numeric" })}
                  </span>
                  <span className="block truncate text-sm font-semibold">{byId.get(entry.id)?.title ?? t("plan.unavailable")}</span>
                </span>
                <span aria-hidden="true" className="text-xl text-[var(--accent-text)]">›</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!plan && <p role="alert" className="mt-3 text-sm">{t("plan.load")}</p>}
      {open && (
        <div className="mt-5 grid min-w-0 gap-5 md:grid-cols-[1.2fr_1fr]">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-1">
              <button className={button} type="button" aria-label={t("plan.previous")} onClick={() => choose(shiftMonth(day, -1))}>‹</button>
              <h3 className="font-semibold" aria-live="polite">{format(day, { month: "long", year: "numeric" })}</h3>
              <button className={button} type="button" aria-label={t("plan.next")} onClick={() => choose(shiftMonth(day, 1))}>›</button>
            </div>
            <div className="mt-3 grid grid-cols-7 gap-y-1 text-center text-xs">
              {monthGrid(day).slice(0, 7).map(date => <span key={date} className="pb-1 text-[var(--text-muted)]">{format(date, { weekday: "short" })}</span>)}
              {monthGrid(day).map(date => {
                const planned = scheduled(schedule, date);
                const done = grouped.has(date);
                const title = planned ? byId.get(planned)?.title ?? t("plan.unavailable") : "";
                const isMatch = planned && matched(date, planned);
                return (
                  <button type="button" key={date} className="plan-cell" data-other={date.slice(0, 7) !== day.slice(0, 7)}
                    data-date={date} aria-pressed={day === date} aria-current={date === today ? "date" : undefined}
                    aria-label={[fullDate(date), done && t("plan.done"), title].filter(Boolean).join(", ")} onClick={() => choose(date)}>
                    {Number(date.slice(-2))}
                    <span className="flex h-2 items-center justify-center gap-0.5" aria-hidden="true">
                      {done && <span className="plan-dot filled" />}
                      {planned && !isMatch && <span className="plan-dot" />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
              <span className="flex items-center gap-1.5"><span className="plan-dot filled" />{t("plan.done")}</span>
              <span className="flex items-center gap-1.5"><span className="plan-dot" />{t("plan.scheduled")}</span>
              <button type="button" className="ml-auto min-h-10 font-semibold text-[var(--accent-text)]" onClick={() => choose(today)}>{t("plan.today")}</button>
            </div>
            {lastMiss && <button type="button" className="min-h-10 text-left text-sm font-semibold text-[var(--accent-text)]" onClick={() => choose(lastMiss)}>
              {t("plan.recent")} · {format(lastMiss, { month: "short", day: "numeric" })} →
            </button>}
            <label className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-sm">
              {t("plan.goal")}
              <select disabled={!plan} value={schedule.goal} onChange={e => save({ ...schedule, goal: Number(e.target.value) })}>
                {Array.from({ length: 7 }, (_, i) => <option key={i} value={i + 1}>{t("plan.selectGoal", { count: i + 1 })}</option>)}
              </select>
            </label>
          </div>
          <div key={[day, id, repeat?.from, repeat?.id].join(":")} className="min-w-0 space-y-3 rounded-xl bg-[var(--bg-canvas)] p-3 sm:p-4">
            <h3 ref={dayHeading} tabIndex={-1} className="scroll-mt-20 scroll-mb-60 font-semibold">{fullDate(day)}</h3>
            {grouped.get(day)?.map(s => {
              const time = new Date(s.endedAt).toLocaleTimeString(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit" });
              const label = "✓ " + s.title + " · " + time + " →";
              const style = "block w-full break-words py-2 text-left text-sm font-semibold text-[var(--accent-text)]";
              return showOffline ?
                <button type="button" key={s.id} className={style} onClick={() => showOffline(s.id)}>{label}</button> :
                <Link key={s.id} href={"/workouts/" + s.id} className={style}>{label}</Link>;
            })}
            {id ? (
              <p className="break-words text-sm">
                <span className="block text-xs text-[var(--text-muted)]">
                  {day < today && !matched(day, id) ? t("plan.unfinished") :
                    repeat?.id === id && !Object.hasOwn(schedule.dates, day) ? t("plan.repeatLabel", { weekday: weekdayLabel(day) }) : t("plan.scheduled")}
                </span>
                {byId.get(id)?.title ?? t("plan.unavailable")}
              </p>
            ) : <p className="text-sm text-[var(--text-muted)]">{t("plan.empty")}</p>}
            {plan && (
              <>
                {day >= today && (routines.length ? (
                  <form className="space-y-3" onSubmit={e => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    const routine = String(data.get("routine"));
                    if (byId.has(routine)) save(setDay(plan, day, routine, data.has("weekly")));
                  }}>
                    <label className="block text-sm">{t("plan.choose")}
                      <select name="routine" required className="mt-1 w-full" defaultValue={id && byId.has(id) ? id : ""}>
                        <option disabled value="">{t("plan.choose")}</option>
                        {routines.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}
                      </select>
                    </label>
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input className="size-5 shrink-0 accent-[var(--accent)]" type="checkbox" name="weekly" />
                      {t("plan.repeat", { weekday: weekdayLabel(day) })}
                    </label>
                    <button className={primary} type="submit">{t("plan.add")}</button>
                  </form>
                ) : <p className="text-sm">{t("plan.noRoutines")}</p>)}
                {id && byId.has(id) && !matched(day, id) && (
                  <form className="flex flex-wrap items-end gap-2 border-t border-[var(--border-subtle)] pt-3" onSubmit={e => {
                    e.preventDefault();
                    const to = String(new FormData(e.currentTarget).get("to"));
                    try {
                      if (save(moveDay(plan, day, to, today))) select(to);
                    } catch { setNotice("plan.conflict"); }
                  }}>
                    <label className="min-w-0 flex-1 basis-36 text-sm">{t("plan.move")}
                      <input className="mt-1 w-full" type="date" required name="to" min={today} defaultValue={suggestMove(plan, day, today)} />
                    </label>
                    <button type="submit" className={button}>{t("plan.moveSave")}</button>
                  </form>
                )}
                <div className="flex flex-wrap gap-2">
                  {id && <button type="button" className={button} onClick={() => save(setDay(plan, day, null, false))}>{t("plan.remove")}</button>}
                  {repeat && repeat.from <= day && Object.hasOwn(plan.dates, day) && <button type="button" className={button} onClick={() => {
                    const dates = { ...plan.dates };
                    delete dates[day];
                    save({ ...plan, dates });
                  }}>{t("plan.restore")}</button>}
                  {day >= today && repeat && repeat.from <= day &&
                    <button type="button" className={button} onClick={() => save(setDay(plan, day, null, true))}>{t("plan.stop")}</button>}
                </div>
              </>
            )}
            {plan && newDates.length > 0 && (
              <details className="border-t border-[var(--border-subtle)] pt-2 text-sm">
                <summary className="min-h-11 cursor-pointer py-3 font-semibold text-[var(--accent-text)]">
                  {t("plan.copyWeek")}
                </summary>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">{t("plan.copyInfo")}</p>
                <ul className="my-2 divide-y divide-[var(--border-subtle)]">
                  {newDates.map(date => (
                    <li key={date} className="flex items-baseline justify-between gap-3 py-2">
                      <time dateTime={date} className="shrink-0 text-xs">
                        {format(date, { weekday: "short", month: "short", day: "numeric" })}
                      </time>
                      <span className="min-w-0 break-words text-right">{byId.get(additions[date])?.title}</span>
                    </li>
                  ))}
                </ul>
                <button className={button} type="button" onClick={() => {
                  if (today !== localDay(new Date(), zone)) {
                    setToday(localDay(new Date(), zone));
                    setNotice("plan.changed");
                    return;
                  }
                  save({ ...plan, dates: { ...plan.dates, ...additions } });
                }}>{t("plan.copyConfirm", { count: newDates.length })}</button>
              </details>
            )}
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">{t("plan.device")} {showOffline && t("plan.cached")}</p>
          </div>
        </div>
      )}
      {open && (notice || undo) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <p role="status">{undo && undo.after !== raw ? t("plan.changed") : notice && t(notice)}</p>
          {undo && undo.after === raw && (
            <button className={button} type="button" onClick={undoLastEdit}>{t("plan.undo")}</button>
          )}
        </div>
      )}
      {!open && notice === "plan.startFailed" && <p role="alert" className="mt-3 text-sm">{t(notice)}</p>}
    </section>
  );
}
