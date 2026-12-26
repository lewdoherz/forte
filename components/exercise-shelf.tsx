"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { favoritesKey } from "@/lib/training-plan";
import { useI18n } from "@/lib/i18n/context";

const signal = "forte-favorites-change";
function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(signal, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(signal, update);
  };
}
function decode(raw: string | null) {
  const ids: unknown = raw == null ? [] : JSON.parse(raw);
  if (!Array.isArray(ids) || ids.some(id => typeof id !== "string")) throw Error("invalid_favorites");
  return new Set<string>(ids);
}

export function useExerciseShelf(owner: string, recentIds: string[]) {
  const key = favoritesKey(owner);
  const [mode, change] = useState<"all" | "saved" | "recent">("all");
  const [error, warn] = useState(false);
  const raw = useSyncExternalStore(subscribe, useCallback(() => {
    try { return localStorage.getItem(key); } catch { return ""; }
  }, [key]), () => null);
  const saved = useMemo(() => {
    try { return decode(raw); } catch { return new Set<string>(); }
  }, [raw]);
  const recent = useMemo(() => new Map(recentIds.map((id, i) => [id, i])), [recentIds]);
  const filter = useCallback(<T extends { id: string },>(items: T[]) => {
    if (mode === "saved") return items.filter(x => saved.has(x.id));
    if (mode === "recent") return items.filter(x => recent.has(x.id)).sort((a, b) => recent.get(a.id)! - recent.get(b.id)!);
    return items;
  }, [mode, saved, recent]);
  function toggle(id: string) {
    try {
      if (!owner) throw Error("missing_owner");
      const next = decode(localStorage.getItem(key));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem(key, JSON.stringify([...next]));
      window.dispatchEvent(new Event(signal));
      warn(false);
    } catch { warn(true); }
  }
  return { mode, change, error, saved, filter, toggle };
}

type Shelf = ReturnType<typeof useExerciseShelf>;

export function ShelfControls({ shelf }: { shelf: Shelf }) {
  const { t } = useI18n();
  return (
    <div className="my-1 min-w-0">
      <div className="flex flex-wrap gap-1">
        {(["all", "saved", "recent"] as const).map(m => (
          <button type="button" key={m} aria-pressed={shelf.mode === m} onClick={() => shelf.change(m)}
            className="min-h-10 rounded-xl px-3 text-sm font-semibold text-[var(--text-muted)] aria-pressed:bg-[var(--accent-soft-bg)] aria-pressed:text-[var(--accent-text)]">
            {t(`picks.${m}`)}
          </button>
        ))}
      </div>
      {shelf.error ? <p role="alert" className="py-1 text-xs">{t("picks.problem")}</p> :
        shelf.mode === "saved" && <p className="p-1 text-xs text-[var(--text-muted)]">{t("picks.here")}</p>}
    </div>
  );
}

export function Favorite({ shelf, item }: { shelf: Shelf; item: { id: string; title: string } }) {
  const { t } = useI18n();
  const saved = shelf.saved.has(item.id);
  return (
    <button type="button" aria-pressed={saved} aria-label={t("picks.star", { title: item.title })}
      className="inline-grid size-11 shrink-0 place-items-center rounded-full text-[var(--text-muted)] aria-pressed:text-[var(--accent-text)]"
      onClick={() => shelf.toggle(item.id)}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        <path d="m12 2.5 3 6.2 6.8 1-4.9 4.8 1.1 6.9-6-3.3-6 3.3 1.1-6.9-4.9-4.8 6.8-1Z" />
      </svg>
    </button>
  );
}
