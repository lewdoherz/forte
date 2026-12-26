"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { addSharedRoutine } from "@/lib/routine-transfer-actions";
import { refreshTransferredRoutines } from "@/lib/offline-sync";
import { rememberSharedRoutine } from "@/lib/shared-routine-return";

export function SaveSharedRoutine({ viewerId }: { viewerId?: string }) {
  const { token } = useParams<{ token: string }>();
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [savedOnline, setSavedOnline] = useState(false);
  const [error, setError] = useState("");
  const style = "training-action inline-flex min-h-11 items-center justify-center rounded-xl px-5 text-sm font-semibold disabled:opacity-60";

  async function save() {
    if (busy || !viewerId) return;
    setBusy(true);
    setError("");
    try {
      const result = await addSharedRoutine(token, viewerId);
      if ("signIn" in result) {
        rememberSharedRoutine(token);
        router.push("/sign-in");
        return;
      }
      if (result.id) {
        if (await refreshTransferredRoutines(viewerId, [result.id])) {
          router.push("/routines/" + result.id);
        } else {
          setSavedOnline(true);
        }
        return;
      }
      setError(result.error ?? t("routines.error.saveFailed"));
    } catch {
      setError(t("routines.error.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5">
      {savedOnline ? (
        <>
          <p role="status" className="mb-3 text-sm">{t("routines.files.offlinePending")}</p>
          <Link href="/routines" className={style}>{t("nav.routines")}</Link>
        </>
      ) : viewerId ? (
        <button type="button" className={style} disabled={busy} onClick={save}>
          {t(busy ? "common.saving" : "routines.shared.save")}
        </button>
      ) : (
        <Link href="/sign-in" className={style} onClick={() => rememberSharedRoutine(token)}>
          {t("routines.shared.signIn")}
        </Link>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-[var(--danger-text)]">{error}</p>}
    </div>
  );
}
