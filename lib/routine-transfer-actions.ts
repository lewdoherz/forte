"use server";

import { revalidatePath } from "next/cache";
import { getSession, requireSessionUserId } from "./auth-session";
import { db } from "./db";
import { getI18n } from "./i18n/server";
import { reportFailure } from "./log";
import { exportRoutineFile, importRoutineFile, saveSharedRoutine } from "./routine-transfer";

export async function downloadRoutines(ids: string[]) {
  const userId = await requireSessionUserId();
  const { t } = await getI18n();
  try {
    return { contents: await exportRoutineFile(db, userId, ids) };
  } catch (error) {
    if (error instanceof Error && error.message === "file_too_large") {
      return { error: t("routines.files.tooLarge") };
    }
    reportFailure("downloadRoutines", error, ["invalid_selection", "not_found"]);
    return { error: t("routines.files.exportError") };
  }
}

function refreshLibrary() {
  for (const path of ["/routines", "/workout", "/exercises", "/"]) revalidatePath(path);
}

export async function uploadRoutines(data: FormData) {
  const userId = await requireSessionUserId();
  const { t } = await getI18n();
  // Keep the same account-change protection as the tablet importer.
  // The authenticated session alone determines the recipient.
  if (!(data instanceof FormData) || data.get("expectedOwner") !== userId) {
    return { error: t("routines.files.accountChanged") };
  }
  const contents = data.get("contents");
  if (typeof contents !== "string") return { error: t("routines.files.invalid") };

  try {
    const result = await importRoutineFile(db, userId, contents);
    if (result.created) refreshLibrary();
    return result;
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "invalid_file") return { error: t("routines.files.invalid") };
      if (error.message === "invalid_exercise") return { error: t("routines.files.unavailable") };
    }
    reportFailure("uploadRoutines", error);
    return { error: t("routines.files.importError") };
  }
}

export async function addSharedRoutine(token: string, expectedViewer: string) {
  const session = await getSession();
  if (!session) return { signIn: true } as const;
  const { t } = await getI18n();
  if (expectedViewer !== session.user.id) return { error: t("routines.shared.accountChanged") };
  try {
    const result = await saveSharedRoutine(db, session.user.id, token);
    if (result.created) refreshLibrary();
    return { id: result.ids[0] };
  } catch (error) {
    if (error instanceof Error && error.message === "not_found") {
      return { error: t("routines.shared.unavailable") };
    }
    reportFailure("addSharedRoutine", error);
    return { error: t("routines.error.saveFailed") };
  }
}
