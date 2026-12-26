import { z } from "zod";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./db";
import { normaliseSupersetKeys } from "./supersets";
import { pickNullableText, pickText } from "./i18n/content";
import { getLocaleSafe } from "./i18n/server";
import { DEFAULT_LOCALE, createTranslator, getMessages, type Translate } from "./i18n";
import {
  SET_TYPES,
  type Routine,
  type RoutineExerciseTree,
  type RoutineFolder,
  type RoutineSet,
  type RoutineTree,
} from "@/schema/types";

/** The English wording, for the schemas that have no request locale. */
const DEFAULT_TRANSLATOR = createTranslator(DEFAULT_LOCALE, getMessages(DEFAULT_LOCALE));

/** A prescribed weight string, with `t` wording the rejection the reader sees. */
function weightStringFor(t: Translate) {
  return z
    .string()
    .trim()
    .refine((s) => /^\d{1,4}(\.\d{1,3})?$/.test(s), t("routines.validation.weightInvalid"));
}

/**
 * The routine editor's input, with the issues worded by `t`.
 *
 * `saveRoutine` returns the schema's own issue text, so a Chinese reader must
 * not be answered by an English validation error. Structure and bounds are
 * unchanged; only the sentences the reader can see are translated.
 */
export function routineInputSchemaFor(t: Translate) {
  const weightString = weightStringFor(t);

  const routineSetInputSchema = z.object({
    set_type: z.enum(SET_TYPES),
    reps: z.number().int().min(0).nullish(),
    weight_kg: weightString.nullish(),
    // A routine prescribes targets, not results. Only the fields the exercise
    // type uses are supplied by the editor; the rest arrive as null. Seconds and
    // metres are whole units, matching the integer columns.
    duration_seconds: z.number().int().min(0).nullish(),
    distance_meters: z.number().int().min(0).nullish(),
    // Sidecar metrics for the types that count something other than reps, weight,
    // seconds or metres — currently floors and steps. The same `SetMetrics` the
    // completed side stores, so `floors_duration` and `steps_duration` are
    // prescribable. Optional: a type that uses none sends an empty object.
    metrics: z
      .object({
        geospatial: z.unknown().nullish(),
        steps: z.number().int().min(0).nullish(),
        floors: z.number().int().min(0).nullish(),
      })
      .nullish(),
  });

  const routineExerciseInputSchema = z.object({
    template_id: z.string().uuid(),
    // Consecutive exercises sharing a key are performed together. Optional: most
    // exercises are not supersetted.
    superset_key: z.string().trim().min(1).max(40).nullish(),
    rest_seconds: z.number().int().min(0).nullish(),
    notes: z.string().trim().max(500).nullish(),
    sets: z.array(routineSetInputSchema).max(50).default([]),
  });

  return z.object({
    id: z.string().uuid().optional(),
    title: z
      .string()
      .trim()
      .min(1, t("routines.validation.nameRequired"))
      .max(120, t("routines.validation.nameTooLong")),
    folder_id: z.string().uuid().nullish(),
    position: z.number().int().min(0).optional(),
    notes: z.string().trim().max(2000).nullish(),
    exercises: z.array(routineExerciseInputSchema).max(100),
  });
}

export function routineFolderInputSchemaFor(t: Translate) {
  return z.object({
    id: z.string().uuid().optional(),
    title: z
      .string()
      .trim()
      .min(1, t("routines.validation.nameRequired"))
      .max(80, t("routines.validation.nameTooLong")),
    position: z.number().int().min(0).optional(),
  });
}

export const routineFolderInputSchema = routineFolderInputSchemaFor(DEFAULT_TRANSLATOR);
export type RoutineFolderInput = z.infer<typeof routineFolderInputSchema>;

/**
 * The English-message instance, for callers that have no request locale — the
 * verification suites drive this module directly, outside any request scope.
 */
export const routineInputSchema = routineInputSchemaFor(DEFAULT_TRANSLATOR);

export type RoutineInput = z.infer<typeof routineInputSchema>;

export interface RoutineListItem extends Routine {
  exercise_count: number;
  /** Exercise titles in routine order, for the card's one-line preview. */
  exercise_names: string[];
}

/** The user's routines with an exercise count, ordered by title. */
export async function listRoutines(db: Kysely<Database>, userId: string) {
  const rows = await db
    .selectFrom("routine as r")
    .select(["r.id", "r.owner_id", "r.folder_id", "r.title", "r.notes", "r.position", "r.created_at", "r.updated_at"])
    .select(
      sql<number>`(select count(*)::int from routine_exercise where routine_id = r.id)`.as(
        "exercise_count",
      ),
    )
    // The list card previews the routine by its exercise names, so the names
    // are aggregated here in `position` order — one query for every routine,
    // never one per card. `array(...)` yields an empty array (not null) for a
    // routine with no exercises. Each entry carries both the English title and
    // its translation, so the locale-aware pick below keeps the aggregation in
    // SQL while the choice of language stays in JavaScript.
    .select(
      sql<{ title: string; title_zh: string | null }[]>`array(
        select jsonb_build_object('title', t.title, 'title_zh', t.title_zh)
        from routine_exercise re
        join exercise_template t on t.id = re.template_id
        where re.routine_id = r.id
        order by re.position
      )`.as("exercise_names"),
    )
    .where("r.owner_id", "=", userId)
    .orderBy("r.position", "asc")
    .orderBy("r.title", "asc")
    .execute();

  const locale = await getLocaleSafe();
  return rows.map((row) => ({
    ...row,
    exercise_names: row.exercise_names.map((entry) =>
      pickText(locale, entry.title, entry.title_zh),
    ),
  }));
}

/** A routine (owner-scoped) with its ordered exercises and planned sets. */
export async function getRoutineTree(
  db: Kysely<Database>,
  id: string,
  userId: string,
): Promise<RoutineTree | undefined> {
  const routine = await db
    .selectFrom("routine")
    .selectAll()
    .where("id", "=", id)
    .where("owner_id", "=", userId)
    .executeTakeFirst();
  if (!routine) return undefined;

  const exercises = await db
    .selectFrom("routine_exercise")
    .selectAll()
    .where("routine_id", "=", id)
    .orderBy("position", "asc")
    .execute();

  const templateIds = exercises.map((e) => e.template_id);
  const templates = templateIds.length
    ? await db
        .selectFrom("exercise_template")
        .selectAll()
        .where("id", "in", templateIds)
        // Mirrors assertExercisesVisible: a foreign custom template must never
        // resolve here.
        .where((eb) => eb.or([eb("owner_id", "is", null), eb("owner_id", "=", userId)]))
        .execute()
    : [];
  const locale = await getLocaleSafe();
  const templateMap = new Map(
    templates.map((t) => {
      // Field names are preserved (`title`, `how_to`) so every renderer keeps
      // reading the same keys; only the language changes.
      const localized = {
        ...t,
        title: pickText(locale, t.title, t.title_zh),
        how_to: pickNullableText(locale, t.how_to, t.how_to_zh),
      };
      return [t.id, localized] as const;
    }),
  );

  const sets = exercises.length
    ? await db
        .selectFrom("routine_set")
        .selectAll()
        .where(
          "routine_exercise_id",
          "in",
          exercises.map((e) => e.id),
        )
        .orderBy("position", "asc")
        .execute()
    : [];
  const setsByExercise = new Map<string, RoutineSet[]>();
  for (const s of sets) {
    const list = setsByExercise.get(s.routine_exercise_id);
    if (list) list.push(s);
    else setsByExercise.set(s.routine_exercise_id, [s]);
  }

  const folder = routine.folder_id
    ? (await db
        .selectFrom("routine_folder")
        .selectAll()
        .where("id", "=", routine.folder_id)
        .where("owner_id", "=", userId)
        .executeTakeFirst()) ?? null
    : null;

  return {
    ...routine,
    folder,
    exercises: exercises.map(
      (e): RoutineExerciseTree => ({
        ...e,
        template: templateMap.get(e.template_id)!,
        sets: setsByExercise.get(e.id) ?? [],
      }),
    ),
  };
}

/** Rejects any referenced exercise that is not visible to the user. */
async function assertExercisesVisible(
  trx: Transaction<Database>,
  userId: string,
  templateIds: string[],
) {
  const unique = [...new Set(templateIds)];
  if (unique.length === 0) return;
  const rows = await trx
    .selectFrom("exercise_template")
    .select("id")
    // Deliberately NOT filtered on archived_at, unlike listExercises. This
    // decides whether a reference may be kept, and a routine written before an
    // exercise was archived still holds it — refusing here would make existing
    // routines unsaveable, which is a worse failure than showing the row.
    .where((eb) => eb.or([eb("owner_id", "is", null), eb("owner_id", "=", userId)]))
    .where("id", "in", unique)
    .execute();
  if (rows.length !== unique.length) throw new Error("invalid_exercise");
}

async function insertExercises(
  trx: Transaction<Database>,
  routineId: string,
  exercises: RoutineInput["exercises"],
) {
  const supersetKeys = normaliseSupersetKeys(exercises);

  if (!exercises.length) return;
  // A multi-routine import can contain thousands of sets. Map by position
  // rather than assuming RETURNING follows insertion order.
  const rows = await trx.insertInto("routine_exercise")
    .values(exercises.map((ex, position) => ({
      routine_id: routineId,
      template_id: ex.template_id,
      position,
      superset_key: supersetKeys[position],
      rest_seconds: ex.rest_seconds ?? null,
      notes: ex.notes ?? null,
    })))
    .returning(["id", "position"])
    .execute();
  const sets = rows.flatMap((row) =>
    exercises[row.position].sets.map((s, position) => ({
      routine_exercise_id: row.id,
      position,
      set_type: s.set_type,
      reps: s.reps ?? null,
      rep_range_start: null,
      rep_range_end: null,
      weight_kg: s.weight_kg ?? null,
      duration_seconds: s.duration_seconds ?? null,
      distance_meters: s.distance_meters ?? null,
      custom_metric: null,
      metrics: s.metrics ?? {},
    })),
  );
  for (let i = 0; i < sets.length; i += 500) {
    await trx.insertInto("routine_set").values(sets.slice(i, i + 500)).execute();
  }
}

/** Lists the user's routine folders in display order. */
export async function listRoutineFolders(
  db: Kysely<Database>,
  userId: string,
): Promise<RoutineFolder[]> {
  return db
    .selectFrom("routine_folder")
    .selectAll()
    .where("owner_id", "=", userId)
    .orderBy("position", "asc")
    .orderBy("title", "asc")
    .execute();
}

/** Idempotent upsert for a routine folder (supports client-generated UUIDs). */
export async function upsertRoutineFolderWithId(
  db: Kysely<Database>,
  userId: string,
  id: string,
  input: RoutineFolderInput,
): Promise<RoutineFolder> {
  return db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom("routine_folder")
      .select(["id", "owner_id", "position"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (existing && existing.owner_id !== userId) {
      throw new Error("not_authorized");
    }
    if (existing) {
      return trx
        .updateTable("routine_folder")
        .set({
          title: input.title.trim(),
          position: input.position ?? existing.position,
        })
        .where("id", "=", id)
        .returningAll()
        .executeTakeFirstOrThrow();
    }
    const maxPos = await trx
      .selectFrom("routine_folder")
      .select(sql<number>`coalesce(max(position), -1)::int`.as("max_pos"))
      .where("owner_id", "=", userId)
      .executeTakeFirst();
    return trx
      .insertInto("routine_folder")
      .values({
        id,
        owner_id: userId,
        title: input.title.trim(),
        position: input.position ?? (maxPos?.max_pos ?? -1) + 1,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  });
}

/** Deletes a routine folder after moving its routines to the default unfiled list. */
export async function deleteRoutineFolder(
  db: Kysely<Database>,
  userId: string,
  id: string,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom("routine_folder")
      .select(["id", "owner_id"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!existing) throw new Error("not_found");
    if (existing.owner_id !== userId) throw new Error("not_authorized");
    await trx
      .updateTable("routine")
      .set({ folder_id: null })
      .where("owner_id", "=", userId)
      .where("folder_id", "=", id)
      .execute();
    await trx.deleteFrom("routine_folder").where("id", "=", id).execute();
  });
}

async function assertFolderOwned(
  trx: Transaction<Database>,
  userId: string,
  folderId: string | null | undefined,
): Promise<string | null> {
  if (!folderId) return null;
  const folder = await trx
    .selectFrom("routine_folder")
    .select("id")
    .where("id", "=", folderId)
    .where("owner_id", "=", userId)
    .executeTakeFirst();
  if (!folder) throw new Error("not_found");
  return folder.id;
}

export async function createRoutine(db: Kysely<Database>, userId: string, input: RoutineInput) {
  return db.transaction().execute((trx) => createRoutineInTransaction(trx, userId, input));
}

/** Also used when custom exercises and several routines must commit together. */
export async function createRoutineInTransaction(
  trx: Transaction<Database>,
  userId: string,
  input: RoutineInput,
) {
  await assertExercisesVisible(trx, userId, input.exercises.map((e) => e.template_id));
  const folderId = await assertFolderOwned(trx, userId, input.folder_id);
  const routine = await trx
    .insertInto("routine")
    .values({
      owner_id: userId,
      folder_id: folderId,
      title: input.title,
      notes: input.notes ?? null,
      position: input.position ?? 0,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await insertExercises(trx, routine.id, input.exercises);
  return routine;
}

/**
 * Idempotent upsert for offline-created or offline-edited routines using a
 * client-generated UUID. Replaying the same create or edit produces one row
 * and rejects any id belonging to a different owner.
 */
export async function upsertRoutineWithId(
  db: Kysely<Database>,
  userId: string,
  id: string,
  input: RoutineInput,
) {
  return db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom("routine")
      .select(["id", "owner_id", "folder_id", "position"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();

    if (existing && existing.owner_id !== userId) {
      throw new Error("not_authorized");
    }

    await assertExercisesVisible(trx, userId, input.exercises.map((e) => e.template_id));
    const nextFolderId =
      input.folder_id !== undefined
        ? await assertFolderOwned(trx, userId, input.folder_id)
        : (existing?.folder_id ?? null);
    const nextPosition = input.position ?? existing?.position ?? 0;

    let routine: Routine;
    if (existing) {
      routine = await trx
        .updateTable("routine")
        .set({
          title: input.title,
          notes: input.notes ?? null,
          folder_id: nextFolderId,
          position: nextPosition,
        })
        .where("id", "=", id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx.deleteFrom("routine_exercise").where("routine_id", "=", id).execute();
    } else {
      routine = await trx
        .insertInto("routine")
        .values({
          id,
          owner_id: userId,
          folder_id: nextFolderId,
          title: input.title,
          notes: input.notes ?? null,
          position: nextPosition,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    }

    await insertExercises(trx, routine.id, input.exercises);
    return routine;
  });
}

export async function updateRoutine(
  db: Kysely<Database>,
  userId: string,
  id: string,
  input: RoutineInput,
) {
  return db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom("routine")
      .select(["id", "owner_id", "folder_id", "position"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!existing) throw new Error("not_found");
    if (existing.owner_id !== userId) throw new Error("not_authorized");

    await assertExercisesVisible(trx, userId, input.exercises.map((e) => e.template_id));
    const nextFolderId =
      input.folder_id !== undefined
        ? await assertFolderOwned(trx, userId, input.folder_id)
        : existing.folder_id;
    const nextPosition = input.position ?? existing.position;

    const routine = await trx
      .updateTable("routine")
      .set({
        title: input.title,
        notes: input.notes ?? null,
        folder_id: nextFolderId,
        position: nextPosition,
      })
      .where("id", "=", id)
      .returningAll()
      .executeTakeFirstOrThrow();

    // Replace children atomically: deleting the exercises cascades to their
    // planned sets, then the new tree is re-inserted.
    await trx.deleteFrom("routine_exercise").where("routine_id", "=", id).execute();
    await insertExercises(trx, id, input.exercises);

    return routine;
  });
}

/** Moves a routine into a folder (or null for default) and updates its position. */
export async function organizeRoutines(
  db: Kysely<Database>,
  userId: string,
  updates: Array<{ id: string; folder_id: string | null; position: number }>,
): Promise<void> {
  if (updates.length === 0) return;
  await db.transaction().execute(async (trx) => {
    for (const item of updates) {
      const folderId = await assertFolderOwned(trx, userId, item.folder_id);
      await trx
        .updateTable("routine")
        .set({ folder_id: folderId, position: Math.max(0, Math.floor(item.position)) })
        .where("id", "=", item.id)
        .where("owner_id", "=", userId)
        .execute();
    }
  });
}

export async function deleteRoutine(db: Kysely<Database>, userId: string, id: string) {
  const existing = await db
    .selectFrom("routine")
    .select(["id", "owner_id"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!existing) throw new Error("not_found");
  if (existing.owner_id !== userId) throw new Error("not_authorized");

  await db.deleteFrom("routine").where("id", "=", id).execute();
}

/** The reference app's suffix for a duplicated routine. */
const COPY_SUFFIX = " (copy)";

/**
 * Copies a routine with an independent exercise/set tree.
 *
 * The copy is written through `createRoutine`, so it gets its own
 * `routine_exercise` and `routine_set` rows — there is no mutable state shared
 * with the source. The only shared reference is the `exercise_template`, which is
 * an immutable catalog row and is meant to be shared. Superset grouping is
 * re-normalised on insert, a no-op for an already-normalised tree.
 */
export async function duplicateRoutine(db: Kysely<Database>, userId: string, id: string) {
  const tree = await getRoutineTree(db, id, userId);
  if (!tree) throw new Error("not_found");

  // Keep the name inside the 120-character limit the input schema enforces, so a
  // routine already at the cap still duplicates.
  const base = tree.title.slice(0, 120 - COPY_SUFFIX.length);

  return createRoutine(db, userId, {
    title: `${base}${COPY_SUFFIX}`,
    notes: tree.notes,
    exercises: tree.exercises.map((exercise) => ({
      template_id: exercise.template_id,
      superset_key: exercise.superset_key,
      rest_seconds: exercise.rest_seconds,
      notes: exercise.notes,
      sets: exercise.sets.map((set) => ({
        set_type: set.set_type,
        reps: set.reps,
        weight_kg: set.weight_kg,
        duration_seconds: set.duration_seconds,
        distance_meters: set.distance_meters,
        metrics: set.metrics,
      })),
    })),
  });
}
