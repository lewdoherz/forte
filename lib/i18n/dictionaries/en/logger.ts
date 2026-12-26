/**
 * Messages for the "logger" area.
 *
 * Flat, dotted keys. A key whose text differs by count is written as
 * "singular|plural" and rendered with `t(key, { count })`, which selects
 * the form with Intl.PluralRules for the active locale.
 */
export const logger = {
  "logger.progression.weight": "Try {kg} kg × {reps}",
  "logger.progression.assisted": "Try {kg} kg assist × {reps}",
  "logger.progression.reps": "Try {count} rep|Try {count} reps",
  "logger.progression.return": "Back after {days} days",
  "logger.progression.increase": "You hit your target twice. Try a little more weight.",
  "logger.progression.assistance": "You hit your target twice. Try less assistance.",
  "logger.progression.extraRep": "Two steady sessions. Try one more rep per set.",
  "logger.progression.range": "Add one rep toward the top of your range.",
  "logger.progression.repeat": "Match your target once more before progressing.",
  "logger.progression.short": "Last time fell short of this plan. Hold steady.",
  "logger.progression.failure": "You trained to failure last time. Hold steady.",
  "logger.progression.break": "Start easy and check how the first set feels before reusing old numbers.",
  "logger.progression.apply": "Apply",
  "logger.progression.sets": "{count} sets",
  "logger.progression.applyLabel": "Apply to {count} working set|Apply to {count} working sets",
  "logger.session": "Training",
  "logger.minimize": "Minimize workout",
  "logger.exercise.notes": "Exercise notes",
  "logger.exercise.emptyTitle": "Make this session yours",
  "logger.rest.setting": "Rest · {value}",
  "logger.rest.off": "Off",
  "logger.rest.defaults": "Rest settings",
  "logger.rest.deviceDefault": "Default rest on this device",
  "logger.rest.override": "Rest after this exercise's sets",
  "logger.rest.duration": "Rest duration",
  "logger.rest.inherit": "Use default ({value})",
  "logger.rest.scope": "The default is remembered for your account on this device. Exercise overrides stay with this workout; the source routine is unchanged.",
  "logger.finish.review": "Review workout",
  "logger.finish.save": "Save workout",
  "logger.finish.unchecked": "{count} unchecked set stays uncompleted and does not count toward history, volume or records.|{count} unchecked sets stay uncompleted and do not count toward history, volume or records.",
  "logger.finish.pending": "Your finished draft is kept on this device. Retry Save to confirm it reached history; no sets will be completed for you.",
  /* The sticky header: navigation, the live session metrics and the finish
     action. */
  "logger.nav.back": "Back to {label}",
  "logger.metric.duration": "Duration",
  "logger.metric.volume": "Volume",
  "logger.metric.sets": "Sets",
  "logger.summary.completed": "Completed · {duration}",
  "logger.finish.action": "Finish",
  "logger.finish.finishing": "Finishing…",

  /* The quiet status line under the metrics. The store's pending marker decides
     which of the three states is shown, not the renderer. */
  "logger.sync.unsaved": "Changes not saved on this device",
  "logger.sync.saved": "Synced · All changes saved",
  "logger.sync.pending": "Saved on this device · syncing…",
  "logger.sync.offline": "Saved on this device · offline",
  "logger.sync.authRequired": "Saved on this device · sign in to sync",

  /* Failure copy surfaced above the exercise list. `{message}` is the server's
     own reason, which is why the wording is split into a prefix and a suffix. */
  "logger.sync.unreachable":
    "Could not reach the server. Your changes are kept on this device.",
  "logger.sync.keptSuffix": "{message} Your changes are kept on this device.",
  "logger.sync.permanentSuffix":
    "{message} Your changes are kept on this device, but syncing will not be retried.",
  "logger.sync.storageUnavailable":
    "Offline storage is unavailable. Changes on this screen may not survive a reload.",

  /* Set type names, shown on every set row. */
  "logger.setType.warmup": "Warm-up",
  "logger.setType.normal": "Normal",
  "logger.setType.failure": "Failure",
  "logger.setType.dropset": "Drop set",

  /* Set row controls and labels. */
  "logger.set.previous": "Previous",
  "logger.set.add": "Add set",
  "logger.set.undoLabel": "Undo set completion",
  "logger.set.removeLabel": "Remove set",

  /* Exercise cards, the picker and its empty states. */
  "logger.exercise.add": "Add exercise",
  "logger.exercise.removeLabel": "Remove {title}",
  "logger.exercise.rest": "Rest {duration}",
  "logger.exercise.removeTitle": "Remove exercise",
  "logger.exercise.removeConfirm": "Remove {title}? {tail}",
  "logger.exercise.removeSets":
    "Its {count} set will be removed too.|Its {count} sets will be removed too.",
  "logger.exercise.emptyActive": "No exercises yet. Add one to start logging sets.",
  "logger.exercise.emptyCompleted": "No exercises were performed in this workout.",

  "logger.superset.title": "Superset",
  "logger.superset.hint": "Alternate between these, then rest",

  /* The finish confirmation. The first line agrees with the total set count and
     the second with the number of sets still open, so the two are separate
     keys. */
  "logger.finish.title": "Finish workout",
  "logger.finish.keep": "Keep logging",
  "logger.finish.openSets":
    "{incomplete} of {count} set is not completed. {tail}|{incomplete} of {count} sets are not completed. {tail}",
  "logger.finish.openTail":
    "It will be saved as not completed — nothing is marked done for you.|They will be saved as not completed — nothing is marked done for you.",

  /* The discard confirmation. */
  "logger.discard.action": "Discard",
  "logger.discard.title": "Discard workout",
  "logger.discard.confirming": "Discarding…",
  "logger.discard.body":
    "This deletes the workout without saving a completed one. This cannot be undone.",
} as const;
