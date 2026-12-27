"use client";

import { ForteWordmark } from "@/components/forte-mark";
import { useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { authTimeout, requestError, useAuthFormReady } from "@/components/use-auth-form";
import { prepareOfflineDataForUser } from "@/lib/offline-store";
import { destinationAfterSignIn } from "@/lib/shared-routine-return";
import { useI18n } from "@/lib/i18n/context";
import type { MessageKey } from "@/lib/i18n";
import { SocialSignIn } from "@/components/social-sign-in";
import type { SocialProviderId } from "@/lib/social-auth";

/**
 * Better Auth replies with an English `message` and a stable `code` — the latter
 * arrives at runtime but is missing from the client's declared error type, so it
 * is read through a cast. Mapping the code is what keeps the alert localized; an
 * unrecognized code falls back to the line this form used before, so the
 * server's English text is never rendered.
 */
function signInErrorKey(error: unknown): MessageKey {
  switch (String((error as { code?: unknown } | null)?.code)) {
    case "EMAIL_NOT_VERIFIED":
      return "auth.error.emailNotVerified";
    case "INVALID_EMAIL":
      return "auth.error.invalidEmail";
    default:
      return "auth.error.invalidCredentials";
  }
}

// A worker-controlled navigation can lose the native marker on the server.
// WebView exposes it for the lifetime of this document, including after Connect.
const subscribeToUserAgent = () => () => {};
const hasOfflineChoice = () => navigator.userAgent.includes("ForteOfflineChoice/1");

export function SignInForm({
  providers = [],
  offlineChoice = false,
  socialError = false,
}: {
  providers?: SocialProviderId[];
  offlineChoice?: boolean;
  socialError?: boolean;
}) {
  const router = useRouter();
  const showOfflineChoice = useSyncExternalStore(
    subscribeToUserAgent, hasOfflineChoice, () => offlineChoice,
  );
  const { t } = useI18n();
  const [errorKey, setErrorKey] = useState<MessageKey | null>(
    socialError ? "auth.error.socialFailed" : null,
  );
  const ready = useAuthFormReady();
  const [loading, setLoading] = useState(false);
  const [socialLoading, setSocialLoading] = useState(false);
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

    if (!email || !password) {
      setErrorKey("auth.signIn.missingFields");
      pending.current = false;
      setLoading(false);
      return;
    }

    const result = await authClient.signIn.email({ email, password }, { timeout: authTimeout }).catch(() => null);
    if (!result || result.error) {
      setErrorKey(requestError(result?.error, signInErrorKey(result?.error)));
      pending.current = false;
      setLoading(false);
      return;
    }

    try {
      await prepareOfflineDataForUser(result.data.user.id);
    } catch {
      // Fail closed: entering the authenticated app while another account's
      // offline data may still be present is worse than requiring another try.
      const signedOut = await authClient.signOut({ fetchOptions: { timeout: authTimeout } }).catch(() => null);
      if (!signedOut || signedOut.error) {
        // Recovery stays on the existing owner-preparation screen until the
        // session can be isolated or signed out.
        router.replace("/auth/complete");
        return;
      }
      setErrorKey("auth.error.offlinePreparationFailed");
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
      <h1 className="text-xl font-semibold">{t("common.signIn")}</h1>

      {errorKey ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {t(errorKey)}
        </p>
      ) : null}

      <SocialSignIn
        providers={providers}
        disabled={!ready || loading}
        busyRef={pending}
        onPendingChange={setSocialLoading}
      />

      <form method="post" onSubmit={onSubmit} className="space-y-4">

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
          autoComplete="current-password"
          className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm"
        />
      </label>

      <button
        type="submit"
        disabled={!ready || loading || socialLoading}
        className="min-h-11 w-full rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {!ready ? t("auth.preparing") : loading ? t("auth.signIn.submitting") : t("common.signIn")}
      </button>

      </form>

      <Link href="/forgot-password" className="inline-flex min-h-11 items-center text-sm font-medium text-zinc-900 underline">
        {t("auth.forgotPassword.title")}
      </Link>

      {showOfflineChoice && (
        <a href="/offline-app?mode=local" className="inline-flex min-h-11 items-center text-sm font-medium underline">
          {t("auth.signIn.offline")}
        </a>
      )}

      <p className="text-sm text-zinc-500">
        {t("auth.signIn.noAccount")}{" "}
        <Link href="/sign-up" className="font-medium text-zinc-900 underline">
          {t("common.signUp")}
        </Link>
      </p>
    </section>
  );
}
