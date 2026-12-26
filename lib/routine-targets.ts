const targets = ["weight_kg", "reps", "duration_seconds", "distance_meters", "steps", "floors"] as const;
type Targets = Record<typeof targets[number], string> & { set_type: string };

/** Never overwrite a deliberate target, a zero, a type, or a row identity. */
export function fillBlankTargets<T extends Targets>(sets: T[]): T[] {
  const first = sets[0];
  let changed = false;
  const result = sets.map((row, index) => {
    if (!index || row.set_type !== first.set_type) return row;
    const next = { ...row };
    for (const key of targets) {
      if (!row[key].trim() && first[key].trim()) {
        next[key] = first[key];
        changed = true;
      }
    }
    return next;
  });
  return changed ? result : sets;
}
