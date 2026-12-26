import type { DurationRecordDirection, ExerciseType } from "@/schema/types";
import type { OfflineCatalogExercise, OfflineCatalogSnapshot } from "@/lib/offline-store";
import type { Locale } from "@/lib/i18n";

export interface RawBuiltinExercise {
  id: string;
  slug: string;
  title: string;
  title_zh: string | null;
  exercise_type: ExerciseType;
  primary_muscle: string;
  secondary_muscles: string[];
  equipment: string;
  how_to: string | null;
  how_to_zh: string | null;
  media_url: string | null;
  has_thumbnail?: boolean;
  duration_record_direction?: DurationRecordDirection;
  is_custom?: boolean;
}

export interface RawBuiltinCatalog {
  version: number;
  muscles: Array<{ code: string; display_name: string; display_name_zh: string | null }>;
  equipment: Array<{ code: string; display_name: string; display_name_zh: string | null }>;
  exercises: RawBuiltinExercise[];
}

const UPSTREAM_PLACEHOLDER_PATTERNS = [
  /^\(?\s*Hevy provides no How-to steps/i,
  /^[（(]?\s*Hevy\s*未提供此动作的分步说明/,
];

const BUILTIN_HOW_TO_OVERRIDES: Record<string, { en: string; zh: string }> = {
  "deficit-deadlift": {
    en: [
      "1. Stand on a stable 1–3 inch platform or weight plate with your midfoot under the barbell.",
      "2. Hinge at the hips and bend your knees to grip the bar just outside your legs, keeping your chest up and spine neutral.",
      "3. Brace your core, engage your lats to pull slack out of the bar, and push through the floor to drive the bar straight up.",
      "4. Lock out your hips and knees together at the top without leaning back.",
      "5. Hinge back and lower the bar under control to the floor before starting the next rep.",
    ].join("\n"),
    zh: [
      "1. 双脚踩在稳固的 2.5–7.5 厘米垫板或杠铃片上，使杠铃位于足中正上方。",
      "2. 屈髋屈膝，双手在双腿外侧握紧杠铃，挺胸并保持脊柱中立。",
      "3. 核心收紧、背阔肌发力拉紧杠铃空隙，双脚蹬地将杠铃沿小腿垂直拉起。",
      "4. 站直时髋膝同时锁定，避免腰部过度后仰。",
      "5. 屈髋屈膝有控制地将杠铃放回地面，完成一次重复。",
    ].join("\n"),
  },
};

/**
 * Removes upstream placeholder strings ("(Hevy provides no How-to steps…)") so
 * Forte shows its own empty state cleanly, and fills native instructions where
 * curated overrides exist (such as Deficit Deadlift).
 */
export function sanitizeHowTo(
  howTo: string | null | undefined,
  slug?: string | null,
  locale: Locale = "en",
): string | null {
  const trimmed = typeof howTo === "string" ? howTo.trim() : "";
  const isPlaceholder =
    trimmed.length === 0 ||
    UPSTREAM_PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
  if (!isPlaceholder) return trimmed;
  if (slug && BUILTIN_HOW_TO_OVERRIDES[slug]) {
    const entry = BUILTIN_HOW_TO_OVERRIDES[slug];
    return locale === "zh-CN" ? entry.zh : entry.en;
  }
  return null;
}

/**
 * Returns the asset prefix for bundled native assets.
 * - On Android & web: `""` (same-origin `/exercise-media/thumbnails/...`, `/body-heatmap/...`)
 * - On iOS offline bundle: `"forte-asset://local"` (served from `Forte.app/OfflineBundle/`
 *   via `WKURLSchemeHandler` while the document stays on `https://<FORTE_HOST>`).
 */
export function nativeAssetBase(): string {
  if (typeof window === "undefined") return "";
  const injected = Reflect.get(window, "__FORTE_ASSET_BASE__");
  return typeof injected === "string" ? injected : "";
}

export function resolveAssetUrl(path: string): string {
  const base = nativeAssetBase();
  if (!base) return path;
  if (path.startsWith("http://") || path.startsWith("https://") || path.startsWith("forte-asset://")) {
    return path;
  }
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

let cachedRawCatalog: RawBuiltinCatalog | null = null;
let inflightCatalog: Promise<RawBuiltinCatalog | null> | null = null;

/**
 * Loads the bundled built-in exercise catalogue (`public/offline-catalog.json`
 * or an inlined native snapshot on `window.__FORTE_BUILTIN_CATALOG__`).
 * Works 100% offline from first-ever native launch with zero network calls.
 */
export async function loadBuiltinCatalog(): Promise<RawBuiltinCatalog | null> {
  if (cachedRawCatalog) return cachedRawCatalog;

  if (typeof window !== "undefined") {
    const inlined = Reflect.get(window, "__FORTE_BUILTIN_CATALOG__") as RawBuiltinCatalog | undefined;
    if (inlined && Array.isArray(inlined.exercises) && inlined.exercises.length > 0) {
      cachedRawCatalog = inlined;
      return cachedRawCatalog;
    }
  }

  if (inflightCatalog) return inflightCatalog;
  inflightCatalog = (async () => {
    try {
      const url = resolveAssetUrl("/offline-catalog.json");
      const res = await fetch(url, {
        credentials: url === "/offline-catalog.json" ? "same-origin" : "omit",
        redirect: "error",
      });
      if (!res.ok) return null;
      const parsed = (await res.json()) as RawBuiltinCatalog;
      if (!parsed || !Array.isArray(parsed.exercises)) return null;
      cachedRawCatalog = parsed;
      return cachedRawCatalog;
    } catch {
      return null;
    } finally {
      inflightCatalog = null;
    }
  })();

  return inflightCatalog;
}

export function localizeBuiltinCatalog(
  raw: RawBuiltinCatalog,
  locale: Locale,
  ownerId: string,
): OfflineCatalogSnapshot {
  const isZh = locale === "zh-CN";
  const timeZone =
    typeof Intl !== "undefined"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      : "UTC";

  return {
    profile: {
      id: ownerId,
      email: "",
      displayName: "Forte",
      timeZone,
      locale,
    },
    muscles: raw.muscles.map((m) => ({
      code: m.code,
      display_name: isZh && m.display_name_zh ? m.display_name_zh : m.display_name,
    })),
    equipment: raw.equipment.map((e) => ({
      code: e.code,
      display_name: isZh && e.display_name_zh ? e.display_name_zh : e.display_name,
    })),
    exercises: raw.exercises.map(
      (ex): OfflineCatalogExercise => ({
        id: ex.id,
        slug: ex.slug,
        title: isZh && ex.title_zh ? ex.title_zh : ex.title,
        primary_muscle: ex.primary_muscle,
        secondary_muscles: ex.secondary_muscles,
        equipment: ex.equipment,
        exercise_type: ex.exercise_type,
        how_to: sanitizeHowTo(isZh && ex.how_to_zh ? ex.how_to_zh : ex.how_to, ex.slug, locale),
        media_url: ex.media_url ?? null,
        duration_record_direction: ex.duration_record_direction ?? "higher",
        is_custom: false,
      }),
    ),
    previousPerformances: {},
    cachedAt: new Date().toISOString(),
  };
}

/**
 * Merges a server-cached catalog with the bundled built-in catalog so that
 * even if a device cached an older bootstrap payload (missing `media_url`,
 * `duration_record_direction`, or `how_to`), every built-in exercise still has
 * its complete metadata offline.
 */
export function enrichCatalogWithBuiltin(
  existing: OfflineCatalogSnapshot | undefined,
  raw: RawBuiltinCatalog | null,
  locale: Locale,
  ownerId: string,
): OfflineCatalogSnapshot | undefined {
  if (!raw) return existing;
  const builtin = localizeBuiltinCatalog(raw, locale, ownerId);
  if (!existing || existing.exercises.length === 0) return builtin;

  const builtinBySlug = new Map(builtin.exercises.map((e) => [e.slug, e]));
  const mergedExercises = existing.exercises.map((ex) => {
    const match = builtinBySlug.get(ex.slug);
    const cleanedExisting = sanitizeHowTo(ex.how_to, ex.slug, locale);
    if (!match) {
      return cleanedExisting === ex.how_to ? ex : { ...ex, how_to: cleanedExisting };
    }
    return {
      ...ex,
      how_to: cleanedExisting ?? match.how_to,
      media_url: ex.media_url ?? match.media_url ?? null,
      duration_record_direction:
        ex.duration_record_direction ?? match.duration_record_direction ?? "higher",
    };
  });

  // Also ensure any built-in exercises absent from an older partial cache are available.
  const seenSlugs = new Set(mergedExercises.map((e) => e.slug));
  for (const b of builtin.exercises) {
    if (!seenSlugs.has(b.slug)) mergedExercises.push(b);
  }

  return {
    ...existing,
    muscles: existing.muscles.length > 0 ? existing.muscles : builtin.muscles,
    equipment: existing.equipment.length > 0 ? existing.equipment : builtin.equipment,
    exercises: mergedExercises,
  };
}
