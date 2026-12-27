import { getCurrentAdapter, queueAfterTransactionHook, tryGetCurrentAuthEndpointContext } from "@better-auth/core/context";
import { log } from "./log";
import { invitationProof, INVITATION_HEADER } from "./invitations";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import type { Kysely } from "kysely";
import type { Database } from "@/lib/db";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/i18n";
import { env, isProductionRuntime } from "./env";
import { sendEmail } from "./email";
import { passwordResetEmail, verificationEmail } from "./email-templates";
import { isPlaceholderEmail } from "./auth-email";
import { socialProviderOptions } from "./social-provider-config";
import { nativeAuth } from "./native-auth";
import { isEmbeddedAuthUserAgent } from "./social-auth";

function invitationError() {
  return new APIError("FORBIDDEN", {
    code: "INVITATION_REQUIRED",
    message: "Use a valid invitation for this email address.",
  });
}

/** Development-only fallback; production must set BETTER_AUTH_SECRET. */
const DEV_AUTH_SECRET = "forte-dev-secret";

/**
 * The recipient's stored interface language.
 *
 * Mail is composed in a background task: there is no request, so no cookie can
 * carry the language, and `app_user.locale` is the only durable record of the
 * reader's choice. The id is Better Auth's own record for the account being
 * mailed — never a value the caller supplies — so the read cannot be pointed at
 * another account. A missing row, or a value that is not a supported locale,
 * falls back to the default.
 */
async function recipientLocale(
  instance: Kysely<Database>,
  userId: string,
): Promise<Locale> {
  const row = await instance
    .selectFrom("app_user")
    .select("locale")
    .where("id", "=", userId)
    .executeTakeFirst();
  return row !== undefined && isLocale(row.locale) ? row.locale : DEFAULT_LOCALE;
}

/**
 * Better Auth mapped onto the application's `app_user` table (single identity:
 * user.id == app_user.id == owner_id/user_id). `database` is the app's Kysely
 * instance. Raw SQL migrations remain the schema authority, so runtime schema
 * validation is disabled in favour of schema/tests/verify-auth.ts.
 */
export function createAuth(instance: Kysely<Database>) {
  // The development fallback below must never apply in production.
  // assertProductionEnv() rejects a missing secret at server start; this is the
  // second line of defence for any code path that builds the auth instance first.
  if (isProductionRuntime && !env.BETTER_AUTH_SECRET) {
    throw new Error("BETTER_AUTH_SECRET is required in production — see .env.example.");
  }

  const previewHosts =
    process.env.VERCEL_ENV === "preview"
      ? [process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL]
          .filter((host): host is string => Boolean(host && host.trim()))
          .map((host) => (host.startsWith("https://") ? host : `https://${host}`))
      : [];
  const baseURL = previewHosts[0] ?? env.BETTER_AUTH_URL;
  const trustedOrigins = [
    ...(socialProviderOptions.apple ? ["https://appleid.apple.com"] : []),
    ...previewHosts,
  ];

  return betterAuth({
    // Keep invitation redemption, account creation and session issuance atomic.
    database: kyselyAdapter(instance, { type: "postgres", transaction: true }),
    secret: env.BETTER_AUTH_SECRET ?? DEV_AUTH_SECRET,
    // Absolute origin used for callbacks and redirects. Left undefined locally
    // so Better Auth derives it from the incoming request; on Vercel Preview
    // deployments it uses the preview hostname so sign-in/CSRF checks match.
    baseURL,
    socialProviders: socialProviderOptions,
    trustedOrigins: trustedOrigins.length > 0 ? [...new Set(trustedOrigins)] : undefined,
    plugins: [nativeAuth(instance)],
    databaseHooks: {
      user: {
        create: {
          // Every first identity, including provider callbacks, crosses this gate.
          // Spend the code in the same transaction as the user and credential.
          before: async (user, context) => {
            if (context?.path !== "/sign-up/email") throw invitationError();
            const proof = invitationProof(user.email, context.headers?.get(INVITATION_HEADER));
            if (!proof) throw invitationError();
            const adapter = await getCurrentAdapter(context.context.adapter);
            const claimed = await adapter.consumeOne({
              model: "verification",
              where: [
                { field: "identifier", value: proof.identifier },
                { field: "value", value: proof.value },
                { field: "expiresAt", operator: "gt", value: new Date() },
              ],
            });
            if (!claimed) throw invitationError();
          },
        },
      },
    },
    // Non-deliverable provider identities cannot be claimed or recovered by mail.
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (context.path === "/sign-up/email") {
          // Reject before account lookup and expensive password hashing. This
          // read does not consume a code if later form validation fails.
          const proof = invitationProof(context.body?.email, context.headers?.get(INVITATION_HEADER));
          if (!proof || !await instance.selectFrom("verification").select("id")
            .where("identifier", "=", proof.identifier).where("value", "=", proof.value)
            .where("expires_at", ">", new Date()).executeTakeFirst()) throw invitationError();
        }
        if (["/sign-in/social", "/link-social"].includes(context.path) &&
          isEmbeddedAuthUserAgent(context.headers?.get("user-agent") ?? "")) {
          throw new APIError("BAD_REQUEST", { message: "Use the system browser for social sign-in." });
        }
        for (const email of [context.body?.email, context.body?.newEmail]) {
          if (typeof email === "string" && isPlaceholderEmail(email)) {
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_EMAIL",
              message: "Enter a deliverable email address.",
            });
          }
        }
      }),
    },
    // Invalid/missing OAuth state cannot recover the request's error callback.
    // Keep that fallback on the localized login page as well.
    onAPIError: { errorURL: "/sign-in?social=error" },
    emailAndPassword: {
      enabled: true,
      // Sends the reset link. The URL is absolute and already carries the token,
      // so the template only presents it.
      sendResetPassword: async ({ user, url }) => {
        if (isPlaceholderEmail(user.email)) return;
        // Look up the committed profile, including on single-connection PGlite.
        await queueAfterTransactionHook(async () => {
          await sendEmail({
            to: user.email,
            ...passwordResetEmail({
              name: user.name ?? null,
              url,
              locale: await recipientLocale(instance, user.id),
            }),
          });
        });
      },
      // A reset is the recovery path for an account someone else may hold, so
      // every other session must die with the old password — otherwise whoever
      // had access keeps it, which defeats the point of resetting.
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: {
      // Sent at sign-up, but verification is deliberately NOT required to sign
      // in. Enforcement would strand every account created before this flow
      // existed, whose email_verified is still false. The account page surfaces
      // the state instead, and enforcement can be enabled once no such accounts
      // remain.
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        if (isPlaceholderEmail(user.email)) return;
        // A rejected first email must not turn an already committed signup into
        // an error response. Leave explicit resend and contact changes alone.
        const signup = tryGetCurrentAuthEndpointContext()?.path === "/sign-up/email";
        await queueAfterTransactionHook(async () => {
          await sendEmail({
            to: user.email,
            ...verificationEmail({
              name: user.name ?? null,
              url,
              locale: await recipientLocale(instance, user.id),
            }),
          });
        }, signup ? { onError: () => log.error("signup.verification_email.failed") } : undefined);
      },
    },
    user: {
      modelName: "app_user",
      // Off by default in Better Auth. The account page offers deletion, and
      // `app_user` cascades to every table the user owns, so this cascades too.
      deleteUser: { enabled: true },
      changeEmail: { enabled: true, updateEmailWithoutVerification: false },
      fields: {
        name: "display_name",
        email: "email",
        emailVerified: "email_verified",
        image: "profile_pic_url",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    session: {
      modelName: "session",
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    account: {
      modelName: "account",
      storeStateStrategy: "database",
      // Linking requires an authenticated session plus fresh provider proof.
      // Matching (even verified) emails never implicitly merge identities.
      accountLinking: {
        enabled: true, disableImplicitLinking: true, allowDifferentEmails: true,
        trustedProviders: ["google", "apple", "facebook", "linkedin"],
      },
      fields: {
        userId: "user_id",
        accountId: "account_id",
        providerId: "provider_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    verification: {
      modelName: "verification",
      fields: {
        expiresAt: "expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    rateLimit: {
      // Enabled in production by the framework default (window 10s, max 100) —
      // deliberately not overridden, so development stays unlimited.
      //
      // The store is moved off the in-process default so limits survive a deploy
      // and are shared between instances; the table comes from 0009.
      storage: "database",
      modelName: "rate_limit",
      fields: { key: "key", count: "count", lastRequest: "last_request" },
      window: 60,
      max: 100,
      customRules: {
        // Password endpoints need a credential policy, not a traffic policy: the
        // global allowance is far too generous for guessing a password.
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 5 },
        // Endpoints that send mail to an address the caller chooses, so they get
        // a mail policy rather than the global traffic allowance.
        //
        // These are the real route paths: `/request-password-reset` is the one
        // that exists — there is no `/forget-password` route, and a rule naming
        // it would be silently inert. Better Auth ships a 60s/3 default for the
        // first two through its own path matcher; stating them here keeps the
        // policy visible in one place instead of resting on an internal default.
        "/request-password-reset": { window: 60, max: 3 },
        "/change-email": { window: 60, max: 3 },
        "/send-verification-email": { window: 60, max: 3 },
        // Sends no mail, but it consumes a reset token, so it is throttled
        // rather than left on the global allowance.
        "/reset-password": { window: 60, max: 5 },
      },
    },
    advanced: {
      // Apple returns by cross-site form POST. Only its short-lived state cookie
      // needs SameSite=None; the application session remains HttpOnly/Lax.
      ...(socialProviderOptions.apple ? {
        cookies: { state: { attributes: { sameSite: "none" as const, secure: true } } },
      } : {}),
      database: {
        generateId: "uuid",
        validateSchema: false,
      },
      // Forwarded headers are only trusted when the deployment actually sits
      // behind a proxy, and only for the addresses it sits behind.
      //
      // Both failure modes are real: with no trusted proxies Better Auth accepts
      // a single-value X-Forwarded-For from anyone, so a caller can mint a fresh
      // bucket per request and never be limited; and it refuses a multi-hop chain
      // outright, which makes every caller share one bucket, so a single abusive
      // client can lock everyone out. Which of those you get depends on topology,
      // which is why this is configuration and not a guess — see
      // TRUSTED_PROXY_CIDRS.
      ...(env.TRUSTED_PROXY_CIDRS
        ? { ipAddress: { trustedProxies: env.TRUSTED_PROXY_CIDRS } }
        : {}),
    },
  });
}
