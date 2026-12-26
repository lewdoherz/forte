import { z } from "zod";
import type { Kysely, Transaction } from "kysely";
import type { ExerciseTemplate, RoutineTree } from "@/schema/types";
import type { Database } from "./db";
import { createCustomExercise } from "./exercises";
import { createRoutineInTransaction, getRoutineTree, routineInputSchema } from "./routines";
import { lockSharedRoutine } from "./share";
import { normaliseSupersetKeys } from "./supersets";
import {
  MAX_FILE_ROUTINES,
  MAX_ROUTINE_FILE_BYTES,
  parseRoutineFile,
  portableRoutineSchema,
  type PortableRoutine,
  type PortableTemplate,
  type RoutineFile,
} from "./routine-file";

function portableTemplate(t: ExerciseTemplate, fromLink: boolean): PortableTemplate {
  if (t.owner_id === null) return { kind: "catalog", slug: t.slug, exercise_type: t.exercise_type };
  return {
    kind: "custom",
    title: t.title,
    exercise_type: t.exercise_type,
    primary_muscle: t.primary_muscle,
    secondary_muscles: t.secondary_muscles,
    equipment: t.equipment,
    duration_record_direction: t.duration_record_direction,
    how_to: fromLink ? null : t.how_to,
  };
}

// Only export fields the editor uses. Public links have never shared exercise
// cues or custom instructions. Never pass through media URLs, arbitrary metrics,
// internal keys, folder metadata or another person's account identifiers.
function portableRoutine(tree: RoutineTree, fromLink = false): PortableRoutine {
  const groups = new Map<string, string>();
  return {
    title: tree.title,
    notes: tree.notes,
    exercises: tree.exercises.map((ex) => {
      if (!ex.template) throw new Error("invalid_exercise");
      if (ex.superset_key && !groups.has(ex.superset_key)) {
        groups.set(ex.superset_key, "ss-" + groups.size);
      }
      return {
        template: portableTemplate(ex.template, fromLink),
        superset_key: ex.superset_key ? groups.get(ex.superset_key)! : null,
        rest_seconds: ex.rest_seconds,
        notes: fromLink ? null : ex.notes,
        sets: ex.sets.map((s) => ({
          set_type: s.set_type,
          reps: s.reps,
          weight_kg: s.weight_kg,
          duration_seconds: s.duration_seconds,
          distance_meters: s.distance_meters,
          metrics: {
            floors: s.metrics.floors ?? undefined,
            steps: s.metrics.steps ?? undefined,
          },
        })),
      };
    }),
  };
}

export async function exportRoutineFile(db: Kysely<Database>, owner: string, ids: string[]) {
  const selection = z.array(z.uuid()).min(1).max(MAX_FILE_ROUTINES).safeParse(ids);
  if (!selection.success || new Set(ids).size !== ids.length) throw new Error("invalid_selection");

  return db.transaction().execute(async (trx) => {
    const owned = await trx.selectFrom("routine").select("id")
      .where("owner_id", "=", owner).where("id", "in", ids).forShare().execute();
    if (owned.length !== ids.length) throw new Error("not_found");

    const file: RoutineFile = { format: "forte.routines", version: 1, routines: [] };
    let bytes = 0;
    for (const id of ids) {
      const tree = await getRoutineTree(trx, id, owner);
      if (!tree) throw new Error("not_found");
      const routine = portableRoutineSchema.parse(portableRoutine(tree));
      bytes += Buffer.byteLength(JSON.stringify(routine));
      if (bytes > MAX_ROUTINE_FILE_BYTES) throw new Error("file_too_large");
      file.routines.push(routine);
    }
    const contents = JSON.stringify(file);
    if (Buffer.byteLength(contents) > MAX_ROUTINE_FILE_BYTES) throw new Error("file_too_large");
    return contents;
  });
}

async function resolveTemplates(
  trx: Transaction<Database>,
  userId: string,
  routines: PortableRoutine[],
) {
  const templates = routines.flatMap((r) => r.exercises.map((ex) => ex.template));
  const slugs = [...new Set(templates.flatMap((t) => t.kind === "catalog" ? [t.slug] : []))];
  const catalog = slugs.length ? await trx.selectFrom("exercise_template")
    .select(["id", "slug", "exercise_type"])
    .where("owner_id", "is", null).where("slug", "in", slugs).execute() : [];
  const ids = new Map(catalog.map((t) => [
    JSON.stringify({ kind: "catalog", slug: t.slug, exercise_type: t.exercise_type }), t.id,
  ]));

  const custom = templates.filter((t) => t.kind === "custom");
  if (custom.length) {
    const muscles = new Set((await trx.selectFrom("muscle_group").select("code").execute()).map((m) => m.code));
    const equipment = new Set((await trx.selectFrom("equipment").select("code").execute()).map((e) => e.code));
    const existing = await trx.selectFrom("exercise_template").selectAll()
      .where("owner_id", "=", userId).where("archived_at", "is", null)
      .where("title", "in", [...new Set(custom.map((t) => t.title))]).execute();
    for (const row of existing) ids.set(JSON.stringify(portableTemplate(row, false)), row.id);
    for (const t of custom) {
      const key = JSON.stringify(t);
      if (ids.has(key)) continue;
      if (!equipment.has(t.equipment) || ![t.primary_muscle, ...t.secondary_muscles].every((m) => muscles.has(m))) {
        throw new Error("invalid_exercise");
      }
      const created = await createCustomExercise(trx, userId, { ...t, how_to: t.how_to ?? undefined });
      ids.set(key, created.id);
    }
  }

  return (template: PortableTemplate) => {
    const id = ids.get(JSON.stringify(template));
    if (!id) throw new Error("invalid_exercise");
    return id;
  };
}

// Match the Android fallback's definition of a copy. PostgreSQL pads
// decimal weights, and exports assign fresh names to superset groups.
function routineKey(routine: PortableRoutine) {
  const keys = normaliseSupersetKeys(routine.exercises);
  const groups = new Map<string, number>();
  return JSON.stringify([routine.title, routine.notes?.trim(), routine.exercises.map((ex, i) => {
    const key = keys[i];
    if (key && !groups.has(key)) groups.set(key, groups.size);
    return [ex.template, key ? groups.get(key) : null, ex.rest_seconds, ex.notes?.trim(),
      ex.sets.map(s => [s.set_type, s.reps, s.weight_kg == null ? null : Number(s.weight_kg),
        s.duration_seconds, s.distance_meters, s.metrics.floors, s.metrics.steps])];
  })]);
}

async function saveCopies(trx: Transaction<Database>, userId: string, routines: PortableRoutine[]) {
  // Serialize imports for this recipient so a retry or double tap cannot add a
  // second copy. Same-name routines with different prescriptions are independent.
  await trx.selectFrom("app_user").select("id").where("id", "=", userId).forUpdate().executeTakeFirstOrThrow();
  const existing = await trx.selectFrom("routine").select("id").where("owner_id", "=", userId)
    .where("title", "in", routines.map((r) => r.title)).execute();
  const copies = new Map<string, string>();
  for (const { id } of existing) {
    const tree = await getRoutineTree(trx, id, userId);
    if (tree) copies.set(routineKey(portableRoutine(tree)), id);
  }

  const pending = routines.filter((r) => !copies.has(routineKey(r)));
  const templateId = await resolveTemplates(trx, userId, pending);
  const last = await trx.selectFrom("routine").select((eb) => eb.fn.max("position").as("last"))
    .where("owner_id", "=", userId).where("folder_id", "is", null).executeTakeFirst();
  let position = (last?.last ?? -1) + 1;
  const ids: string[] = [];
  let created = 0;
  for (const routine of routines) {
    const key = routineKey(routine);
    const previous = copies.get(key);
    if (previous) {
      ids.push(previous);
      continue;
    }
    const input = routineInputSchema.parse({
      title: routine.title,
      notes: routine.notes,
      position: position++,
      exercises: routine.exercises.map(({ template, ...ex }) => ({ ...ex, template_id: templateId(template) })),
    });
    const row = await createRoutineInTransaction(trx, userId, input);
    copies.set(key, row.id);
    ids.push(row.id);
    created++;
  }
  return { ids, created, skipped: ids.length - created };
}

export async function importRoutineFile(db: Kysely<Database>, userId: string, contents: string) {
  const file = parseRoutineFile(contents);
  if (!file) throw new Error("invalid_file");
  return db.transaction().execute((trx) => saveCopies(trx, userId, file.routines));
}

export async function saveSharedRoutine(db: Kysely<Database>, userId: string, token: string) {
  if (typeof token !== "string" || !/^[a-zA-Z0-9_-]{10,128}$/.test(token)) throw new Error("not_found");
  return db.transaction().execute(async (trx) => {
    const source = await lockSharedRoutine(trx, token);
    if (!source) throw new Error("not_found");
    const tree = await getRoutineTree(trx, source.id, source.owner_id);
    if (!tree) throw new Error("not_found");
    return saveCopies(trx, userId, [portableRoutineSchema.parse(portableRoutine(tree, true))]);
  });
}
