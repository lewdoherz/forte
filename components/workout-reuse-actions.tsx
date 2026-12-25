"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { repeatWorkoutAction } from "@/lib/workout-actions";
import { navigateOffline, openExistingOfflineStore } from "@/lib/offline-store";
import { repeatWorkoutDraft } from "@/lib/workout-reuse";
import type { LoggedWorkout } from "@/lib/workout-sync";

interface OfflineActions {
  repeat: () => Promise<{ id: string; active: boolean } | null>;
  resume: (id: string) => void;
  createRoutine: () => void;
}

export function WorkoutReuseActions({ workout, offline }: { workout: LoggedWorkout; offline?: OfflineActions }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState<{ id: string; local: boolean } | null>(null);

  // A hosted recap can stay open while connectivity disappears. Use only
  // its own account's store and retain older history outside the recent page.
  async function localSource() {
    const account = await openExistingOfflineStore();
    if (!account || account.ownerId !== workout.owner_id) throw new Error("offline_account_unavailable");
    const source = await account.store.hydrateWorkout(workout, true);
    if (!source?.ended_at) throw new Error("history_unavailable");
    return { source, store: account.store };
  }

  async function saveRoutine() {
    if (offline) return offline.createRoutine();
    const path = `/routines/new?fromWorkout=${encodeURIComponent(workout.id)}`;
    if (navigator.onLine) return router.push(path);
    setBusy(true);
    try {
      await localSource();
      navigateOffline({ fromWorkout: workout.id });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  async function repeat() {
    if (busy) return;
    if (active) {
      if (offline) offline.resume(active.id);
      else if (active.local) navigateOffline({ resume: active.id });
      else router.push(`/workouts/${active.id}`);
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      if (!offline && !navigator.onLine) {
        const { source, store } = await localSource();
        const draft = repeatWorkoutDraft(source, workout.owner_id);
        if (!draft) throw new Error("history_unavailable");
        const result = await store.queueRepeat(draft);
        if (result.id === draft.id) navigateOffline({ resume: draft.id });
        else setActive({ id: result.id, local: true });
        return;
      }
      const result = await (offline ? offline.repeat() : repeatWorkoutAction(workout.id));
      if (!result) setFailed(true);
      else if (result.active) setActive({ id: result.id, local: !!offline });
      else if (!offline) router.push(`/workouts/${result.id}`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="training-panel space-y-3 rounded-2xl p-3 sm:p-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
        <button
          type="button" onClick={repeat} disabled={busy}
          className="training-action flex min-h-12 items-center justify-center gap-2 rounded-xl px-2 py-2 text-sm font-bold disabled:opacity-60"
        >
          <svg aria-hidden="true" className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7" />
          </svg>
          {t(active ? "workouts.reuse.resume" : "workouts.reuse.repeat")}
        </button>
        <button
          type="button" disabled={busy}
          onClick={saveRoutine}
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] px-2 py-2 text-sm font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
        >
          <svg aria-hidden="true" className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1ZM9 9h6m-3-3v6" />
          </svg>
          {t("workouts.reuse.save")}
        </button>
      </div>
      <p role="status" className="training-muted text-center text-xs leading-relaxed">
        {t(failed ? "workouts.reuse.error" : active ? "workouts.reuse.active" : "workouts.reuse.hint")}
      </p>
    </div>
  );
}
