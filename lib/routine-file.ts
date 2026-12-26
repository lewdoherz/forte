import { z } from "zod";
import { DURATION_RECORD_DIRECTIONS, EXERCISE_TYPES, SET_TYPES } from "@/schema/types";

// Both the local preview and the server parse the same allowlist. An account
// backup (or a row with an owner, template or folder id) is never a routine file.
export const MAX_ROUTINE_FILE_BYTES = 512 * 1024;
export const MAX_FILE_ROUTINES = 50;
const text = (max: number) => z.string().max(max).refine((s) => !s.includes("\0"));
const name = text(120).trim().min(1);
const code = text(100).min(1);
const count = z.int().min(0).max(2_147_483_647);

const template = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("catalog"),
    slug: text(256).min(1),
    exercise_type: z.enum(EXERCISE_TYPES),
  }),
  z.strictObject({
    kind: z.literal("custom"),
    title: name,
    exercise_type: z.enum(EXERCISE_TYPES),
    primary_muscle: code,
    secondary_muscles: z.array(code).max(8),
    equipment: code,
    duration_record_direction: z.enum(DURATION_RECORD_DIRECTIONS),
    how_to: text(20_000).nullable(),
  }),
]);

const plannedSet = z.strictObject({
  set_type: z.enum(SET_TYPES),
  reps: count.nullable(),
  weight_kg: z.string().regex(/^\d{1,4}(\.\d{1,3})?$/).nullable(),
  duration_seconds: count.nullable(),
  distance_meters: count.nullable(),
  metrics: z.strictObject({ floors: count.optional(), steps: count.optional() }),
});

export const portableRoutineSchema = z.strictObject({
  title: name,
  notes: text(2000).nullable(),
  exercises: z.array(z.strictObject({
    template,
    superset_key: text(40).trim().min(1).nullable(),
    rest_seconds: count.nullable(),
    notes: text(500).nullable(),
    sets: z.array(plannedSet).max(50),
  })).max(100),
});

export const routineFileSchema = z.strictObject({
  format: z.literal("forte.routines"),
  version: z.literal(1),
  routines: z.array(portableRoutineSchema).min(1).max(MAX_FILE_ROUTINES),
});

export type PortableRoutine = z.infer<typeof portableRoutineSchema>;
export type PortableTemplate = z.infer<typeof template>;
export type RoutineFile = z.infer<typeof routineFileSchema>;

export function parseRoutineFile(contents: string): RoutineFile | null {
  if (typeof contents !== "string" || new TextEncoder().encode(contents).length > MAX_ROUTINE_FILE_BYTES) {
    return null;
  }
  try {
    return routineFileSchema.parse(JSON.parse(contents));
  } catch {
    return null;
  }
}
