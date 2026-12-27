"use client";

import { ForteWordmark } from "@/components/forte-mark";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { authTimeout, requestError, useAuthFormReady } from "@/components/use-auth-form";
import { prepareOfflineDataForUser } from "@/lib/offline-store";
import { destinationAfterSignIn } from "@/lib/shared-routine-return";
import { useI18n } from "@/lib/i18n/context";
import type { MessageKey } from "@/lib/i18n";

/**
 * Better Auth replies with an English `message` and a stable `code` — the latter
 * arrives at runtime but is missing from the client's declared error type, so it
 * is read through a cast. Mapping the code is what keeps the alert localized; an
 * unrecognized code falls back to the line this form used before, so the
 * server's English text is never rendered.
 */
function signUpErrorKey(error: unknown): MessageKey {
  switch (String((error as { code?: unknown } | null)?.code)) {
    case "INVITATION_REQUIRED":
      return "auth.error.invitation";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "auth.error.userExists";
    case "PASSWORD_TOO_SHORT":
      return "auth.error.passwordTooShort";
    case "INVALID_EMAIL":
      return "auth.error.invalidEmail";
    default:
      return "auth.error.signUpFailed";
  }
}

export function SignUpForm() {
  const router = useRouter();
  const { t } = useI18n();
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const ready = useAuthFormReady();
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || loading) return;
    if (pending.current) return;
    pending.current = true;
    setErrorKey(null);
    setLoading(true);

    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const invitation = String(form.get("invitation") ?? "").trim();

    if (!email) {
      setErrorKey("auth.error.emailRequired");
      pending.current = false;
      setLoading(false);
      return;
    }
    if (password.length < 8) {
      setErrorKey("auth.error.passwordTooShort");
      pending.current = false;
      setLoading(false);
      return;
    }

    // Better Auth's email signup requires a `name` (mapped to display_name).
    // Derive a default display name from the email; changeable in onboarding.
    const result = await authClient.signUp.email({
      email,
      password,
      name: email.split("@")[0] ?? email,
      // Where the emailed verification link lands. Left unset it resolves to "/",
      // so a just-verified account arrives at the dashboard with no word about
      // what happened. This changes only the link's destination — the form still
      // navigates itself below.
      callbackURL: "/verify-email",
    }, { headers: { "x-forte-invitation": invitation }, timeout: authTimeout }).catch(() => null);

    if (!result || result.error) {
      setErrorKey(requestError(result?.error, signUpErrorKey(result?.error), "auth.error.registrationUnknown"));
      pending.current = false;
      setLoading(false);
      return;
    }

    try {
      await prepareOfflineDataForUser(result.data.user.id);
    } catch {
      const signedOut = await authClient.signOut({ fetchOptions: { timeout: authTimeout } }).catch(() => null);
      if (!signedOut || signedOut.error) {
        // Recovery stays on the existing owner-preparation screen until the
        // session can be isolated or signed out.
        router.replace("/auth/complete");
        return;
      }
      setErrorKey("auth.error.offlineAfterSignUp");
      pending.current = false;
      setLoading(false);
      return;
    }

    router.push(destinationAfterSignIn());
    router.refresh();
  }

  return (
    <section className="w-full max-w-sm space-y-4 rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
      <div className="auth-title"><ForteWordmark name={t("common.appName")} /></div>
      <h1 className="text-xl font-semibold">{t("auth.signUp.title")}</h1>

      {errorKey ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {t(errorKey)}
        </p>
      ) : null}

      <p className="text-sm text-zinc-600">{t("auth.signUp.invited")}</p>

      <form method="post" onSubmit={onSubmit} className="space-y-4">
      <label className="block space-y-1">
        <span className="text-sm font-medium">{t("auth.field.invitation")}</span>
        <input
          name="invitation"
          type="text"
          required
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={64}
          className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm"
        />
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-medium">{t("auth.field.email")}</span>
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm"
        />
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-medium">{t("auth.field.password")}</span>
        <input
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm"
        />
        <span className="text-xs text-zinc-500">{t("auth.password.rule")}</span>
      </label>

      <button
        type="submit"
        disabled={!ready || loading}
        className="min-h-11 w-full rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {!ready ? t("auth.preparing") : loading ? t("auth.signUp.submitting") : t("common.signUp")}
      </button>

      </form>

      <p className="text-sm text-zinc-500">
        {t("auth.signUp.haveAccount")}{" "}
        <Link href="/sign-in" className="font-medium text-zinc-900 underline">
          {t("common.signIn")}
        </Link>
      </p>
    </section>
  );
}
