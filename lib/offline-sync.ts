import type { RoutineFolder, RoutineTree, WorkoutSet } from "@/schema/types";
import type { LoggedWorkout, WorkoutSyncInput } from "@/lib/workout-sync";
import type { WorkoutPlan } from "@/lib/workout-reuse";
import type { RoutineFolderInput, RoutineInput } from "@/lib/routines";
import {
  getOfflineStoreEpoch,
  LOCAL_GUEST_OWNER,
  openExistingOfflineStore,
  openOfflineStore,
  warmOfflineShell,
  type OfflineCatalogSnapshot,
  type OfflineStore,
  type PendingFolderEntry,
  type PendingRoutineEntry,
  type PendingWorkoutDiscard,
} from "@/lib/offline-store";

export type OfflineSyncStatus =
  | "idle"
  | "syncing"
  | "synced"
  | "offline"
  | "auth_required"
  | "error";

export interface OfflineSyncSnapshot {
  status: OfflineSyncStatus;
  pendingCount: number;
  pendingWorkoutIds: string[];
  pendingRoutineIds: string[];
  pendingFolderIds: string[];
  lastSyncedAt: string | null;
  error: string | null;
  flushedCount?: number;
  workoutFailures?: Array<{ id: string; code?: "permanent" | "transient"; error?: string }>;
}

export const OFFLINE_SYNC_EVENT = "forte:offline-sync-status";
export const SIGN_OUT_START_EVENT = "forte:sign-out-start";

let inflightSync: Promise<OfflineSyncSnapshot> | null = null;
let signOutInProgress = false;
const activeBatches = new Map<string, Promise<OfflineSyncSnapshot>>();

/**
 * Halts background sync timers and waits for any in-flight sync cycle to settle
 * before sign-out or account deletion vaults and clears `forte-offline`.
 */
export async function beginOfflineSignOut(): Promise<void> {
  signOutInProgress = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SIGN_OUT_START_EVENT));
  }
  await Promise.allSettled([inflightSync, ...activeBatches.values()]);
}

export function endOfflineSignOut(): void {
  signOutInProgress = false;
}

function hydrateDatesOnWorkout(raw: unknown): LoggedWorkout {
  const w = raw as LoggedWorkout & {
    started_at: string | Date;
    ended_at: string | Date | null;
    created_at: string | Date;
    updated_at: string | Date;
  };
  return {
    ...w,
    started_at: new Date(w.started_at),
    ended_at: w.ended_at ? new Date(w.ended_at) : null,
    created_at: new Date(w.created_at),
    updated_at: new Date(w.updated_at),
    exercises: (w.exercises ?? []).map((ex) => ({
      ...ex,
      created_at: new Date(ex.created_at),
      updated_at: new Date(ex.updated_at),
      sets: (ex.sets ?? []).map((s) => ({
        ...s,
        completed_at: s.completed_at ? new Date(s.completed_at) : null,
        created_at: new Date(s.created_at),
        updated_at: new Date(s.updated_at),
      })),
    })),
  };
}

function hydrateDatesOnFolder(raw: unknown): RoutineFolder {
  const f = raw as RoutineFolder & { created_at: string | Date; updated_at: string | Date };
  return {
    ...f,
    created_at: new Date(f.created_at),
    updated_at: new Date(f.updated_at),
  };
}

function hydrateDatesOnRoutine(raw: unknown): RoutineTree {
  const r = raw as RoutineTree & { created_at: string | Date; updated_at: string | Date };
  return {
    ...r,
    folder: r.folder ? hydrateDatesOnFolder(r.folder) : null,
    created_at: new Date(r.created_at),
    updated_at: new Date(r.updated_at),
    exercises: (r.exercises ?? []).map((ex) => ({
      ...ex,
      created_at: new Date(ex.created_at),
      updated_at: new Date(ex.updated_at),
      sets: (ex.sets ?? []).map((s) => ({
        ...s,
        created_at: new Date(s.created_at),
        updated_at: new Date(s.updated_at),
      })),
    })),
  };
}

export function workoutToSyncPayload(
  doc: LoggedWorkout,
  catalogSlugs?: Set<string>,
): {
  sync: WorkoutSyncInput;
  createdMeta: {
    title: string;
    notes: string | null;
    routineId: string | null;
    startedAt: string;
  };
  templateSlugs: Record<string, string>;
  customTemplates: Array<{
    id: string;
    title: string;
    exercise_type: LoggedWorkout["exercises"][number]["template"]["exercise_type"];
  }>;
} {
  const templateSlugs: Record<string, string> = {};
  const customTemplates: Array<{
    id: string;
    title: string;
    exercise_type: LoggedWorkout["exercises"][number]["template"]["exercise_type"];
  }> = [];
  const seenCustom = new Set<string>();

  for (const ex of doc.exercises) {
    if (ex.template?.slug) {
      templateSlugs[ex.template_id] = ex.template.slug;
    }
    if (
      catalogSlugs &&
      ex.template?.slug &&
      !catalogSlugs.has(ex.template.slug) &&
      !seenCustom.has(ex.template_id)
    ) {
      seenCustom.add(ex.template_id);
      customTemplates.push({
        id: ex.template_id,
        title: ex.template.title || "Local Exercise",
        exercise_type: ex.template.exercise_type,
      });
    }
  }

  return {
    sync: {
      workoutId: doc.id,
      endedAt: doc.ended_at ? new Date(doc.ended_at).toISOString() : null,
      exercises: doc.exercises.map((exercise) => ({
        id: exercise.id,
        template_id: exercise.template_id,
        position: exercise.position,
        superset_key: exercise.superset_key,
        rest_seconds: exercise.rest_seconds,
        notes: exercise.notes,
      })),
      sets: doc.exercises.flatMap((exercise) =>
        exercise.sets.map((set) => ({
          id: set.id,
          workout_exercise_id: set.workout_exercise_id,
          position: set.position,
          set_type: set.set_type,
          reps: set.reps,
          weight_kg: set.weight_kg,
          duration_seconds: set.duration_seconds,
          distance_meters: set.distance_meters,
          rpe: set.rpe,
          metrics: set.metrics,
          completed_at: set.completed_at ? new Date(set.completed_at).toISOString() : null,
        })),
      ),
    },
    createdMeta: {
      title: doc.title,
      notes: doc.notes,
      routineId: doc.routine_id,
      startedAt: new Date(doc.started_at).toISOString(),
    },
    templateSlugs,
    customTemplates,
  };
}

export function emitSyncSnapshot(snapshot: OfflineSyncSnapshot): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT, { detail: snapshot }));
  }
}

export async function readOfflineSyncSnapshot(store: OfflineStore): Promise<OfflineSyncSnapshot> {
  const [pendingWorkoutIds, pendingRoutines, pendingFolders, lastSyncedAt] = await Promise.all([
    store.pendingWorkoutIds(),
    store.pendingRoutines(),
    store.pendingFolders(),
    store.lastSyncedAt(),
  ]);
  const pendingRoutineIds = pendingRoutines.map((r) => r.id);
  const pendingFolderIds = pendingFolders.map((f) => f.id);
  const pendingCount =
    pendingWorkoutIds.length + pendingRoutineIds.length + pendingFolderIds.length;
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  return {
    status: pendingCount === 0 ? "synced" : online ? "idle" : "offline",
    pendingCount,
    pendingWorkoutIds,
    pendingRoutineIds,
    pendingFolderIds,
    lastSyncedAt,
    error: null,
  };
}

/**
 * Flushes pending offline folders, routines, and workouts to `/api/offline/sync`.
 * Preserves all pending items if offline, on transient error, or on HTTP 401
 * session expiry so work is never lost and retries remain idempotent.
 */
export async function flushOfflineQueue(store: OfflineStore): Promise<OfflineSyncSnapshot> {
  const epoch = getOfflineStoreEpoch();
  const owner = await store.ownerId();
  if (!owner || owner === LOCAL_GUEST_OWNER || signOutInProgress || epoch !== getOfflineStoreEpoch()) {
    return readOfflineSyncSnapshot(store);
  }
  // The shell and logger open separate handles to the same IndexedDB queue.
  // Share one operation per owner and epoch, never a result across sign-ins.
  const key = epoch + ":" + owner;
  const current = activeBatches.get(key);
  if (current) return current;
  const send = () => sendOfflineBatch(store, owner, epoch);
  async function withQueueLock(): Promise<OfflineSyncSnapshot> {
    if (typeof navigator === "undefined" || !navigator.locks) return send();
    return await navigator.locks.request("forte:queue-flush", send);
  }
  const batch = withQueueLock();
  activeBatches.set(key, batch);
  try {
    return await batch;
  } finally {
    if (activeBatches.get(key) === batch) activeBatches.delete(key);
  }
}

async function sendOfflineBatch(store: OfflineStore, owner: string, startEpoch: number): Promise<OfflineSyncSnapshot> {
  const base = await readOfflineSyncSnapshot(store);
  const stale = () => getOfflineStoreEpoch() !== startEpoch || signOutInProgress;
  if (stale()) return base;
  if (base.pendingCount === 0) {
    const synced: OfflineSyncSnapshot = { ...base, status: "synced" };
    emitSyncSnapshot(synced);
    return synced;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const off: OfflineSyncSnapshot = { ...base, status: "offline" };
    emitSyncSnapshot(off);
    return off;
  }

  emitSyncSnapshot({ ...base, status: "syncing" });

  const [pendingFolders, pendingRoutines, pendingWorkouts, catalog] = await Promise.all([
    store.pendingFolders(),
    store.pendingRoutines(),
    store.pendingWorkouts(),
    store.readCatalog(),
  ]);
  const catalogSlugs = catalog ? new Set(catalog.exercises.map((e) => e.slug)) : undefined;

  const submitted: LoggedWorkout[] = [];
  const discards: PendingWorkoutDiscard[] = [];
  for (const item of pendingWorkouts) {
    if ("op" in item) discards.push(item);
    else submitted.push(item);
  }

  if (stale()) return base;
  let response: Response;
  try {
    response = await fetch("/api/offline/sync", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Forte-Owner": owner },
      body: JSON.stringify({
        folders: pendingFolders.map((entry) => ({
          id: entry.id,
          op: entry.op,
          input: entry.input,
        })),
        routines: pendingRoutines.map((entry) => ({
          id: entry.id,
          op: entry.op,
          input: entry.input,
          templateSlugs: entry.templateSlugs,
        })),
        workouts: submitted.map(doc => workoutToSyncPayload(doc, catalogSlugs)),
        workoutDiscards: discards.map(item => item.id),
      }),
    });
  } catch {
    if (stale()) return base;
    const offlineSnap: OfflineSyncSnapshot = {
      ...(await readOfflineSyncSnapshot(store)),
      status: typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error",
      error: "network",
    };
    emitSyncSnapshot(offlineSnap);
    return offlineSnap;
  }

  if (stale()) return base;
  if (response.status === 401) {
    const authSnap: OfflineSyncSnapshot = {
      ...(await readOfflineSyncSnapshot(store)),
      status: "auth_required",
      error: "unauthorized",
    };
    emitSyncSnapshot(authSnap);
    return authSnap;
  }

  if (!response.ok) {
    const errSnap: OfflineSyncSnapshot = {
      ...(await readOfflineSyncSnapshot(store)),
      status: "error",
      error: `http_${response.status}`,
    };
    emitSyncSnapshot(errSnap);
    return errSnap;
  }

  type Result = { id: string; ok: boolean; code?: "permanent" | "transient"; error?: string };
  const data = await response.json().catch(() => null) as {
    syncedAt?: string;
    folders?: Result[];
    routines?: Result[];
    workouts?: Result[];
    workoutDiscards?: Result[];
  } | null;
  if (stale()) return base;
  function confirmed<T extends { id: string }>(items: T[], results?: Result[]) {
    if (!Array.isArray(results)) return [];
    const ids = new Set(results.filter(row => row?.ok === true).map(row => row.id));
    return items.filter(item => ids.has(item.id));
  }
  const workouts = confirmed(submitted, data?.workouts);
  // A legacy server ignores the new field. Keep the discard pending until
  // the server explicitly confirms this operation for this workout.
  const confirmedDiscards = confirmed(discards, data?.workoutDiscards);
  const routines = confirmed(pendingRoutines, data?.routines);
  const folders = confirmed(pendingFolders, data?.folders);
  const hadFailure = workouts.length !== submitted.length || confirmedDiscards.length !== discards.length ||
    routines.length !== pendingRoutines.length || folders.length !== pendingFolders.length;
  const flushedCount = await store.acknowledge({ workouts, discards: confirmedDiscards, routines, folders });
  if (stale()) return base;
  const finalSnap = await readOfflineSyncSnapshot(store);
  if (!hadFailure && finalSnap.pendingCount === 0) {
    finalSnap.lastSyncedAt = data?.syncedAt ?? new Date().toISOString();
    await store.setLastSyncedAt(finalSnap.lastSyncedAt);
  }
  const result: OfflineSyncSnapshot = {
    ...finalSnap,
    status: finalSnap.pendingCount === 0 ? "synced" : hadFailure ? "error" : "idle",
    error: hadFailure ? "partial" : null,
    flushedCount,
    workoutFailures: Array.isArray(data?.workouts) ? data.workouts.filter(row => row?.ok === false) : [],
  };
  emitSyncSnapshot(result);
  return result;
}

export type OfflineBootstrapResult = "ok" | "auth_required" | "offline" | "error";

/**
 * Probes whether the Forte server is currently reachable (bypassing the service
 * worker because `/api/*` is never intercepted). Any HTTP response — including
 * `401 Unauthorized` — proves network connectivity is live.
 */
export async function probeServerReachable(): Promise<"ok" | "auth_required" | "offline" | "error"> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return "offline";
  try {
    const res = await fetch("/api/offline/bootstrap", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.status === 401) return "auth_required";
    if (res.ok) return "ok";
    return "error";
  } catch {
    return "offline";
  }
}

/**
 * Fetches `/api/offline/bootstrap` and merges server state into IndexedDB
 * without overwriting any locally pending folder, routine, or workout.
 */
export async function refreshOfflineBootstrap(
  store: OfflineStore,
  signal?: AbortSignal,
): Promise<OfflineBootstrapResult> {
  const startEpoch = getOfflineStoreEpoch();
  const stale = () => signal?.aborted || signOutInProgress || getOfflineStoreEpoch() !== startEpoch;
  const owner = await store.ownerId();
  if (!owner || owner === LOCAL_GUEST_OWNER) return "error";
  const revision = await store.revision();
  if (typeof navigator !== "undefined" && !navigator.onLine) return "offline";

  let response: Response;
  try {
    response = await fetch("/api/offline/bootstrap", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch {
    return "offline";
  }
  if (stale()) return "error";
  if (response.status === 401) return "auth_required";
  if (!response.ok) return "error";

  const payload = (await response.json()) as {
    profile: OfflineCatalogSnapshot["profile"];
    muscles: OfflineCatalogSnapshot["muscles"];
    equipment: OfflineCatalogSnapshot["equipment"];
    exercises: OfflineCatalogSnapshot["exercises"];
    folders?: unknown[];
    routines: unknown[];
    activeWorkout: unknown | null;
    recentWorkouts: unknown[];
    previousPerformances: OfflineCatalogSnapshot["previousPerformances"];
    cachedAt: string;
  };

  if (stale() || payload.profile.id !== owner) return "error";
  if ((await store.ownerId()) !== owner || stale()) return "error";

  const applied = await store.mergeBootstrap(revision, {
    catalog: {
      profile: payload.profile,
      muscles: payload.muscles,
      equipment: payload.equipment,
      exercises: payload.exercises,
      previousPerformances: payload.previousPerformances,
      cachedAt: payload.cachedAt,
    },
    folders: (payload.folders ?? []).map(hydrateDatesOnFolder),
    routines: payload.routines.map(hydrateDatesOnRoutine),
    workouts: [
      ...(payload.activeWorkout ? [hydrateDatesOnWorkout(payload.activeWorkout)] : []),
      ...payload.recentWorkouts.map(hydrateDatesOnWorkout),
    ],
  });
  if (stale()) return "error";
  // A more recent write won. Connectivity is healthy, keep the current local state.
  if (!applied) return "ok";

  // Warm the offline shell + full catalog thumbnails for PWA offline use.
  const slugs = new Set<string>();
  for (const r of payload.routines as Array<{
    exercises?: Array<{ template?: { slug?: string } }>;
  }>) {
    for (const ex of r.exercises ?? []) if (ex.template?.slug) slugs.add(ex.template.slug);
  }
  for (const w of payload.recentWorkouts as Array<{
    exercises?: Array<{ template?: { slug?: string } }>;
  }>) {
    for (const ex of w.exercises ?? []) if (ex.template?.slug) slugs.add(ex.template.slug);
  }
  for (const ex of payload.exercises) {
    if (ex.slug) slugs.add(ex.slug);
  }
  warmOfflineShell([...slugs]);

  return "ok";
}

/**
 * A sync already running when a transfer commits may have fetched the old
 * library. Read again without flushing unrelated edits or claiming a store.
 * A concurrent local write (including another bootstrap) can win the revision
 * check. Verify the actual IDs on disk and retry that read once if necessary.
 */
export async function refreshTransferredRoutines(ownerId: string, ids: string[]): Promise<boolean> {
  if (signOutInProgress || !ids.length) return false;
  const epoch = getOfflineStoreEpoch();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const current = () => !controller.signal.aborted && !signOutInProgress && getOfflineStoreEpoch() === epoch;
  const timeout = window.setTimeout(cancel, 12_000);
  window.addEventListener(SIGN_OUT_START_EVENT, cancel);
  try {
    const existing = await openExistingOfflineStore();
    if (existing?.ownerId !== ownerId) return false;
    const { store } = existing;
    for (let attempt = 0; attempt < 2 && current(); attempt++) {
      const result = await refreshOfflineBootstrap(store, controller.signal);
      if (result !== "ok" || !current()) return false;
      const saved = await Promise.all(ids.map(id => store.readRoutine(id)));
      if (saved.every(row => row?.owner_id === ownerId)) return current();
    }
  } catch {
    // The server transaction succeeded even if storage or connectivity failed.
  } finally {
    window.clearTimeout(timeout);
    window.removeEventListener(SIGN_OUT_START_EVENT, cancel);
  }
  return false;
}

/**
 * Full sync cycle for an authenticated account (or existing offline owner):
 * 1. Flushes pending folders + routines + workouts first so server state is up to date.
 * 2. Refreshes the offline catalog/folders/routines/history snapshot and warms the SW.
 */
export async function syncOfflineData(userId?: string): Promise<OfflineSyncSnapshot> {
  if (signOutInProgress) {
    return {
      status: "idle",
      pendingCount: 0,
      pendingWorkoutIds: [],
      pendingRoutineIds: [],
      pendingFolderIds: [],
      lastSyncedAt: null,
      error: null,
    };
  }
  if (inflightSync) return inflightSync;
  const run = (async (): Promise<OfflineSyncSnapshot> => {
    const startEpoch = getOfflineStoreEpoch();
    let store: OfflineStore | null = null;
    if (userId) {
      store = await openOfflineStore(userId);
    } else {
      const existing = await openExistingOfflineStore();
      store = existing?.store ?? null;
    }
    if (!store || signOutInProgress || getOfflineStoreEpoch() !== startEpoch) {
      return {
        status: "idle",
        pendingCount: 0,
        pendingWorkoutIds: [],
        pendingRoutineIds: [],
        pendingFolderIds: [],
        lastSyncedAt: null,
        error: null,
      };
    }

    const flushResult = await flushOfflineQueue(store);
    if (
      !signOutInProgress &&
      getOfflineStoreEpoch() === startEpoch &&
      flushResult.status !== "auth_required" &&
      flushResult.status !== "offline"
    ) {
      await refreshOfflineBootstrap(store);
    }
    return flushResult;
  })();

  inflightSync = run;
  try {
    return await run;
  } finally {
    if (inflightSync === run) inflightSync = null;
  }
}

function routineTreeToInput(routine: RoutineTree): RoutineInput {
  return {
    id: routine.id,
    title: routine.title,
    folder_id: routine.folder_id,
    position: routine.position,
    notes: routine.notes,
    exercises: routine.exercises.map((ex) => ({
      template_id: ex.template_id,
      superset_key: ex.superset_key,
      rest_seconds: ex.rest_seconds,
      notes: ex.notes,
      sets: ex.sets.map((s) => ({
        set_type: s.set_type,
        reps: s.reps,
        weight_kg: s.weight_kg,
        duration_seconds: s.duration_seconds,
        distance_meters: s.distance_meters,
        metrics: s.metrics,
      })),
    })),
  };
}

/**
 * Saves a created or edited routine locally in IndexedDB and queues it for sync.
 */
export async function saveRoutineOffline(
  store: OfflineStore,
  ownerId: string,
  input: RoutineInput,
  catalog: OfflineCatalogSnapshot | undefined,
  seed?: WorkoutPlan,
): Promise<RoutineTree> {
  const now = new Date();
  const id = input.id ?? crypto.randomUUID();
  const [existing, folders, allRoutines] = await Promise.all([
    store.readRoutine(id),
    store.listFolders(),
    store.listRoutines(),
  ]);
  const exerciseMap = new Map((catalog?.exercises ?? []).map((e) => [e.id, e]));
  const nextFolderId =
    input.folder_id !== undefined ? (input.folder_id ?? null) : (existing?.folder_id ?? null);
  const folderObj = nextFolderId ? (folders.find((f) => f.id === nextFolderId) ?? null) : null;
  const maxPosition = allRoutines
    .filter((r) => (r.folder_id ?? null) === nextFolderId)
    .reduce((max, r) => Math.max(max, r.position), -1);
  const nextPosition =
    input.position !== undefined ? input.position : (existing?.position ?? maxPosition + 1);

  const templateSlugs: Record<string, string> = {};
  const routineTree: RoutineTree = {
    id,
    owner_id: ownerId,
    folder_id: nextFolderId,
    folder: folderObj,
    title: input.title.trim(),
    notes: input.notes?.trim() || null,
    position: nextPosition,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    exercises: input.exercises.map((ex, i) => {
      const exId = crypto.randomUUID();
      const cat = exerciseMap.get(ex.template_id);
      const existingEx = existing?.exercises.find((e) => e.template_id === ex.template_id);
      // An older or archived exercise may only exist in the cached history.
      const template = cat ?? seed?.exercises.find((e) => e.template_id === ex.template_id)?.template;
      const slug = template?.slug ?? existingEx?.template.slug ?? ex.template_id;
      templateSlugs[ex.template_id] = slug;
      return {
        id: exId,
        routine_id: id,
        template_id: ex.template_id,
        position: i,
        superset_key: ex.superset_key ?? null,
        rest_seconds: ex.rest_seconds ?? null,
        notes: ex.notes ?? null,
        created_at: now,
        updated_at: now,
        template: existingEx?.template ?? {
          id: ex.template_id,
          slug,
          title: template?.title ?? "Exercise",
          title_zh: null,
          exercise_type: template?.exercise_type ?? "weight_reps",
          primary_muscle: template?.primary_muscle ?? "other",
          secondary_muscles: cat?.secondary_muscles ?? [],
          equipment: cat?.equipment ?? "other",
          how_to: cat?.how_to ?? null,
          how_to_zh: null,
          media_url: cat?.media_url ?? null,
          duration_record_direction: cat?.duration_record_direction ?? "higher",
          is_custom: cat?.is_custom ?? false,
          owner_id: null,
          archived_at: null,
          created_at: now,
          updated_at: now,
        },
        sets: ex.sets.map((s, j) => ({
          id: crypto.randomUUID(),
          routine_exercise_id: exId,
          position: j,
          set_type: s.set_type,
          reps: s.reps ?? null,
          rep_range_start: null,
          rep_range_end: null,
          weight_kg: s.weight_kg ?? null,
          duration_seconds: s.duration_seconds ?? null,
          distance_meters: s.distance_meters ?? null,
          custom_metric: null,
          metrics: {
            ...(s.metrics?.steps != null ? { steps: s.metrics.steps } : {}),
            ...(s.metrics?.floors != null ? { floors: s.metrics.floors } : {}),
          },
          created_at: now,
          updated_at: now,
        })),
      };
    }),
  };

  const entry: PendingRoutineEntry = {
    id,
    op: "upsert",
    input: { ...input, id, folder_id: nextFolderId, position: nextPosition },
    templateSlugs,
    updatedAt: now.toISOString(),
  };

  await store.markRoutinePending(entry);
  await store.writeRoutine(routineTree);
  return routineTree;
}

export async function deleteRoutineOffline(store: OfflineStore, routineId: string): Promise<void> {
  const entry: PendingRoutineEntry = {
    id: routineId,
    op: "delete",
    updatedAt: new Date().toISOString(),
  };
  await store.markRoutinePending(entry);
  await store.deleteRoutine(routineId);
}

export async function duplicateRoutineOffline(
  store: OfflineStore,
  ownerId: string,
  routine: RoutineTree,
  catalog: OfflineCatalogSnapshot | undefined,
): Promise<RoutineTree> {
  const copySuffix = " (copy)";
  const base = routine.title.slice(0, 120 - copySuffix.length);
  return saveRoutineOffline(
    store,
    ownerId,
    {
      ...routineTreeToInput(routine),
      id: undefined,
      title: `${base}${copySuffix}`,
    },
    catalog,
  );
}

export async function saveRoutineFolderOffline(
  store: OfflineStore,
  ownerId: string,
  input: RoutineFolderInput,
): Promise<RoutineFolder> {
  const now = new Date();
  const id = input.id ?? crypto.randomUUID();
  const existingFolders = await store.listFolders();
  const existing = existingFolders.find((f) => f.id === id);
  const maxPos = existingFolders.reduce((m, f) => Math.max(m, f.position), -1);
  const folder: RoutineFolder = {
    id,
    owner_id: ownerId,
    title: input.title.trim(),
    position: input.position ?? existing?.position ?? maxPos + 1,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  const entry: PendingFolderEntry = {
    id,
    op: "upsert",
    input: { id, title: folder.title, position: folder.position },
    updatedAt: now.toISOString(),
  };
  await store.markFolderPending(entry);
  await store.writeFolder(folder);
  return folder;
}

export async function deleteRoutineFolderOffline(
  store: OfflineStore,
  folderId: string,
): Promise<void> {
  const now = new Date();
  const routines = await store.listRoutines();
  for (const routine of routines) {
    if (routine.folder_id !== folderId) continue;
    const moved: RoutineTree = { ...routine, folder_id: null, folder: null, updated_at: now };
    const templateSlugs: Record<string, string> = {};
    for (const ex of moved.exercises) templateSlugs[ex.template_id] = ex.template.slug;
    await store.markRoutinePending({
      id: moved.id,
      op: "upsert",
      input: routineTreeToInput(moved),
      templateSlugs,
      updatedAt: now.toISOString(),
    });
    await store.writeRoutine(moved);
  }
  await store.markFolderPending({
    id: folderId,
    op: "delete",
    updatedAt: now.toISOString(),
  });
  await store.deleteFolder(folderId);
}

/**
 * Updates folder assignments and display order for one or more routines locally
 * and queues each updated routine for cloud sync.
 */
export async function organizeRoutinesOffline(
  store: OfflineStore,
  updates: Array<{ id: string; folder_id: string | null; position: number }>,
): Promise<void> {
  if (updates.length === 0) return;
  const now = new Date();
  const folders = await store.listFolders();
  const folderById = new Map(folders.map((f) => [f.id, f]));

  for (const item of updates) {
    const routine = await store.readRoutine(item.id);
    if (!routine) continue;
    const nextFolder = item.folder_id ? (folderById.get(item.folder_id) ?? null) : null;
    const next: RoutineTree = {
      ...routine,
      folder_id: nextFolder?.id ?? null,
      folder: nextFolder,
      position: Math.max(0, Math.floor(item.position)),
      updated_at: now,
    };
    const templateSlugs: Record<string, string> = {};
    for (const ex of next.exercises) templateSlugs[ex.template_id] = ex.template.slug;
    await store.markRoutinePending({
      id: next.id,
      op: "upsert",
      input: routineTreeToInput(next),
      templateSlugs,
      updatedAt: now.toISOString(),
    });
    await store.writeRoutine(next);
  }
}

/**
 * Snapshots a routine into a new active workout stored in IndexedDB with
 * client-generated UUIDs, matching the server's `startWorkout` semantics.
 */
export async function startWorkoutFromRoutineOffline(
  store: OfflineStore,
  ownerId: string,
  routine: RoutineTree,
): Promise<LoggedWorkout> {
  const now = new Date();
  const workoutId = crypto.randomUUID();
  const workout: LoggedWorkout = {
    id: workoutId,
    owner_id: ownerId,
    routine_id: routine.id,
    title: routine.title,
    notes: routine.notes,
    visibility: "private",
    started_at: now,
    ended_at: null,
    created_at: now,
    updated_at: now,
    exercises: routine.exercises.map((re, i) => {
      const weId = crypto.randomUUID();
      const sets: WorkoutSet[] = re.sets.map((rs, j) => ({
        id: crypto.randomUUID(),
        workout_exercise_id: weId,
        position: j,
        set_type: rs.set_type,
        reps: rs.reps,
        weight_kg: rs.weight_kg,
        duration_seconds: null,
        distance_meters: null,
        rpe: null,
        metrics: {
          forte_target: {
            reps: rs.reps,
            rep_range_start: rs.rep_range_start,
            rep_range_end: rs.rep_range_end,
            weight_kg: rs.weight_kg,
            duration_seconds: rs.duration_seconds,
            distance_meters: rs.distance_meters,
            metrics: rs.metrics,
          },
        },
        completed_at: null,
        created_at: now,
        updated_at: now,
      }));
      return {
        id: weId,
        workout_id: workoutId,
        template_id: re.template_id,
        position: i,
        superset_key: re.superset_key,
        rest_seconds: re.rest_seconds,
        notes: re.notes,
        created_at: now,
        updated_at: now,
        template: {
          id: re.template.id,
          slug: re.template.slug,
          title: re.template.title,
          exercise_type: re.template.exercise_type,
          primary_muscle: re.template.primary_muscle,
        },
        sets,
      };
    }),
  };

  await store.queueWorkout(workout);
  return workout;
}

/** Starts an empty workout offline with a client-generated UUID. */
export async function startEmptyWorkoutOffline(
  store: OfflineStore,
  ownerId: string,
  title = "Workout",
): Promise<LoggedWorkout> {
  const now = new Date();
  const workout: LoggedWorkout = {
    id: crypto.randomUUID(),
    owner_id: ownerId,
    routine_id: null,
    title,
    notes: null,
    visibility: "private",
    started_at: now,
    ended_at: null,
    created_at: now,
    updated_at: now,
    exercises: [],
  };
  await store.queueWorkout(workout);
  return workout;
}
