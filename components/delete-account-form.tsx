"use client";

import { useActionState, useCallback } from "react";
import { useI18n } from "@/lib/i18n/context";
import type { AccountActionState } from "@/lib/account-actions";
import { clearOfflineClientData } from "@/lib/offline-store";
import { beginOfflineSignOut, endOfflineSignOut } from "@/lib/offline-sync";

type FormAction = (
  prev: AccountActionState | null,
  formData: FormData,
) => Promise<AccountActionState>;

/**
 * Deletion is irreversible and takes the training history with it, so it asks
 * for a typed word rather than a single click — a stray tap should not be able
 * to end an account.
 */
export function DeleteAccountForm({ action }: { action: FormAction }) {
  const { t } = useI18n();
  const isolatedAction = useCallback<FormAction>(
    async (prev, formData) => {
      // Preserve the server action's validation for every other value. Once the
      // destructive confirmation is correct, private device data must be gone
      // before the server account and session disappear. "DELETE" is the token
      // the action compares against, so it is the same in every language.
      if (String(formData.get("confirmation") ?? "").trim() === "DELETE") {
        await beginOfflineSignOut();
        try {
          await clearOfflineClientData({ discardPending: true });
        } catch {
          endOfflineSignOut();
          return { error: t("account.danger.offlineError") };
        }
        try {
          return await action(prev, formData);
        } finally {
          endOfflineSignOut();
        }
      }
      return action(prev, formData);
    },
    [action, t],
  );
  const [state, formAction, pending] = useActionState(isolatedAction, null);
  const error = state && "error" in state ? state.error : undefined;

  return (
    <form action={formAction} className="mt-4 space-y-3">
      {error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      <label className="block space-y-1">
        <span className="text-sm font-medium">{t("account.danger.confirmLabel")}</span>
        <input
          name="confirmation"
          required
          autoComplete="off"
          className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm"
        />
      </label>

      <button
        type="submit"
        disabled={pending}
        className="h-11 rounded-md border border-red-300 bg-white px-4 text-sm font-medium text-red-700 disabled:opacity-60"
      >
        {pending ? t("common.deleting") : t("account.danger.confirmSubmit")}
      </button>
    </form>
  );
}
