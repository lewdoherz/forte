# Deploying forte

The application runs unchanged against two PostgreSQL dialects:

| Environment | Driver | Configuration |
|---|---|---|
| Local development | PGlite (PostgreSQL compiled to WASM) in `.pglite/` | none — zero-config |
| Production | `pg` against a real PostgreSQL server | `DATABASE_URL` |

`lib/db.ts` selects the dialect from `DATABASE_URL`; no code changes are needed
to switch.

## Required environment variables

Validated by `lib/env.ts` with zod. Present values are always shape-checked; the
three marked below are **required in production**, and a production server
refuses to start without them (`assertProductionEnv()`, invoked from
`instrumentation.ts`).

| Variable | Notes |
|---|---|
| `DATABASE_URL` | **Required in production.** `postgres://` or `postgresql://`. Unset locally, this falls back to PGlite. |
| `BETTER_AUTH_SECRET` | **Required in production.** Token-signing secret, minimum 32 characters. Generate with `openssl rand -base64 32`. A development-only fallback is used outside production and must never protect real data. |
| `BETTER_AUTH_URL` | **Required in production.** Absolute origin used for auth callbacks and redirects, e.g. `https://forte.example.com` — no trailing slash. Unset locally, Better Auth derives the origin from the request. |
| `EMAIL_API_KEY` | **Required in production.** Resend API key. Verification and password-reset mail are part of sign-up and recovery, so the server refuses to start without it — an instance that cannot send them looks healthy while being unable to complete the flows. |
| `EMAIL_FROM` | **Required in production.** From address on outgoing mail, e.g. `forte <accounts@example.com>`. Resend requires a verified domain; until one is verified it delivers only to the account owner's own address. |
| `NODE_ENV` | Set by the platform. `production` activates the requirements above. |

See `.env.example`. Note that `next build` also runs with `NODE_ENV=production`
but is deliberately excluded from the startup check (`lib/env.ts` distinguishes
the build phase), so a build does not require runtime secrets to be present.

## Deployment sequence

```bash
bun install
bun run db:migrate      # applies schema/migrations to DATABASE_URL
bun run build
bun run start
```

`db:migrate` is idempotent — applied files are recorded in `schema_migrations`
and skipped on subsequent runs — so it is safe to run on every deploy.

**Migrations run before the new version starts.** They are additive SQL
(`schema/migrations/NNNN_*.sql`) and the raw SQL files remain the schema
authority; no ORM owns or generates the schema.

## Platform notes

- **Runtime:** Bun is the package manager and script runner (`packageManager:
  bun@1.4.2`). Node.js 20+ can run the built server if Bun is unavailable at
  runtime.
- **Framework:** Next.js 16 App Router. All data-backed routes are dynamic
  (server-rendered on demand); only the PWA metadata routes (`/icon`,
  `/apple-icon`, `/manifest.webmanifest`) and `/_not-found` are static.
- **Turbopack aliases server externals through junctions.** Under `.next` it
  creates `node_modules/<pkg>-<hash>` directory junctions for the packages it
  keeps external (`better-auth`, `pg`, `@electric-sql/pglite`, ...). Windows
  configurations that refuse to traverse a reparse point they did not create
  ("the path cannot be traversed because it contains an untrusted mount point")
  cannot resolve those imports, and then every server render fails with
  `Cannot find package '<pkg>-<hash>'`. `next dev --webpack` and
  `next build --webpack` take the alternative pipeline and are unaffected, which
  is why `verify:browser` builds with webpack. CI runs on Linux and is not
  affected.
- **Web PWA assets are generated, not static files.** `next/og` renders the web
  icons at request/build time. Native launcher assets are versioned in `mobile/`.
- **Service worker:** a hand-written, narrow runtime cache (`public/sw.js`),
  registered in production only. Immutable `/_next/static/*` assets and generated
  PWA metadata use a shared static cache. The exact `/workouts/[id]` HTML is the
  only personalized response retained, in a separate private cache that is
  deleted on sign-out, account deletion, or an account change. Every navigation
  goes to the network first; only that exact workout route can fall back to a
  private snapshot, while other uncached navigations get the small offline page.
  Arbitrary authenticated pages and Next RSC/prefetch GETs are never cached.
  `/api/`, writes, cross-origin traffic, and range requests are never intercepted.
  The first logger visit warms its own snapshot after a client-side transition,
  so an opened workout survives a later reload without making general account
  data available offline. A fresh install still cannot cold start offline. Do
  not configure a CDN to serve the app shell as if it were offline-capable.
- **The verification harness creates its embedded cluster as UTF8.** `initdb` on
  Windows defaults to the console code page (WIN1252), and such a cluster rejects
  the Chinese text migration 0017 stores with *"character … has no equivalent in
  encoding"*. `scripts/verify-browser.ts` and `scripts/verify-postgres.ts` pass
  `initdbFlags: ["--encoding=UTF8"]`. The collation is deliberately left at the
  platform default, because changing it would reorder anything sorted by text.
  CI already gets UTF8 from `postgres:18-alpine`.
- **Connection pooling:** a single `pg.Pool` per server process. If your platform
  runs many instances, use a pooler (e.g. PgBouncer) and set `DATABASE_URL`
  to it.

## Languages

The interface is English or Simplified Chinese (`en`, `zh-CN`). Migrations 0016
and 0017 add the storage and the translated catalog; `vercel.json` already runs
`db:migrate` before the build, so a deploy needs no extra step and no new
environment variable.

| Concern | Where it lives |
|---|---|
| Rendering | `forte_locale` cookie, read on the server before the first byte |
| Email | `app_user.locale`, because mail is sent from a background task with no request |
| Wording | `lib/i18n/dictionaries/{en,zh-CN}/<area>.ts`, flat typed key maps |
| Formatting | `lib/i18n/format.ts` — numbers, dates and durations per locale |
| Catalog content | `exercise_template.title_zh`/`how_to_zh`, `muscle_group.display_name_zh`, `equipment.display_name_zh` |

The cookie is deliberately **not** `httpOnly`: the service worker's offline
fallback page has no server render and reads it to choose a language. It carries a
language tag and nothing else, so this exposes no secret.

Adding a third language means adding a `LOCALES` entry, a dictionary module and a
complete key set; the compiler then reports every missing message, and
`zh-CN/index.ts`'s `Messages` annotation is what keeps a locale complete. Do not
add a language without a full dictionary — a partial one renders message keys.

The exercise catalog translation (0017) is hand-written data, not generated: the
Chinese bodies are the only source for those strings, unlike 0011, which is
regenerated from the git-ignored `exercises/` directory. Re-running
`scripts/import-exercises.ts` rewrites the English columns only.

## Native hosted clients

Android and iPhone/iPad projects live in `mobile/`; build and installation
commands are in [mobile/README.md](mobile/README.md). They load the same deployed
HTTPS origin and use ordinary web authentication/server actions. The server and
PostgreSQL are not bundled into an APK or Apple app.

- The native candidate defaults to `forte.lewsherz.org`. Android accepts the Gradle property
  `forteOrigin`; Apple uses the Xcode setting `FORTE_HOST`, shared with
  `WKAppBoundDomains`. Changing host changes the cookie/storage origin.
  Hong Kong users sign in with their Forte accounts. See
  [the upgrade and offline checks](mobile/README.md) before distributing a build.
  The previous Vercel domain is retained for a local, read-only guest view.
  Any future provider callback registration must use the actual deployment origin.
- Native social sign-in uses the system browser/auth session, never embedded
  Google authorization. A one-time code bound to the app's SHA-256 PKCE proof,
  platform and pending state returns by `forte://auth/callback`. The app exchanges
  it over HTTPS and installs only the host-only Secure/HttpOnly session cookie;
  no session token crosses a URL or JavaScript. A nonsecret cancellation event
  resets the existing web form without discarding its account-scoped draft.
- Sign-out/deletion still runs the web app's private-data cleanup. Android app
  backup is disabled. Uninstalling a client does not revoke its server session.
- The manual `mobile.yml` workflow builds a signed personal-install Release APK
  using the original certificate, plus Release simulator and unsigned device iOS
  apps. GitHub Secrets hold `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`; runner key material is removed after
  building. Unsigned Apple device apps are NOT installable IPAs. Physical iOS
  distribution requires an Apple Team ID, certificate/private key and matching
  provisioning profile. Store approval is not claimed.
- Web deployments update what both shells display without rebuilding them.
  Native changes require a new binary/version; preserve Android signing identity
  when installing updates.
- The browser runner asserts offline reload/reconciliation, but that does not
  prove embedded-engine offline startup or real software-keyboard behavior.
  Native build, simulator runtime, device runtime and browser viewport results
  must be reported separately.

## Invitation-only registration

Existing users keep their accounts, sessions, sign-in methods and recovery flow.
New users need an invitation for their email address and register with a password.
They can link a supported social provider after signing in. A provider callback
cannot create a new account.

### Issue or revoke an invitation

Use a private terminal in the project root with the intended server environment.
Check the database target before running either command. With no `DATABASE_URL`,
the commands use the local `.pglite` directory. Stop the local dev server first
when sharing that directory. PostgreSQL supports running the commands alongside
the app.

1. Run `bun run invite issue` and enter the recipient's email at the prompt.
2. Send the recipient the site’s `/sign-up` address and the displayed code
   privately. Forte does not deliver the code. Keep it out of URLs, logs and Git.
3. The recipient enters the code, that email and a new password. The usual
   verification email follows successful registration.

A code expires after seven days and works once. Reissuing for the same address
replaces the earlier code. Run `bun run invite revoke` and enter the address to
cancel an unused invitation. Revocation leaves registered accounts unchanged.
The database stores separate digests of the address and code in the existing
`verification` table. No migration or account conversion is needed.

### Server and client rollout

- Keep the current gateway in place while updating the application. Preserve
  the database, origin and authentication secret. Include `scripts/invite.ts`
  and its dependencies in the operator environment.
- Confirm that direct registration without a code returns 403, an existing
  account signs in and its data is intact. Then replace only Forte's site block
  using [the Caddy fragment](deploy/Forte.Caddyfile). Preserve other sites,
  shared settings and media mounts. Validate the combined config before reload.
- Confirm that a fresh browser reaches the account form without an HTTP
  password challenge, private data still requires a session and media loads.
  The sign-in page and exercise video files will be reachable publicly.
  Test the new native clients against this server before distributing them.
- To roll back, restore the previous Forte gateway **before** reverting to any
  application version with open registration. Keep the same database.

## Social sign-in and account linking

Email/password registration, sign-in and recovery remain independent. Google,
Apple, Facebook and LinkedIn use the existing Better Auth providers: no web SDK
dependency or provider-specific user table is added. Instagram is not included.

Store each `*_CLIENT_ID` and `*_CLIENT_SECRET` in Vercel's server-only environment,
never `NEXT_PUBLIC_` or Git. Keep production `*_VERIFIED=false` while staging.
For real end-to-end testing, use an isolated Preview database/auth origin,
register its exact callback URLs and enable the provider there. Promote the
production flag only after authorization, returning login, cancellation, explicit
linking, sign-out, native return and preserved account/workout data are verified.
Missing credentials/readiness leave both UI and backend provider unavailable.

| Provider | Required owner setup | Exact production callback | Requested scopes |
|---|---|---|---|
| Google | Web OAuth client, consent screen and allowed origin | `https://forte-delta.vercel.app/api/auth/callback/google` | `openid email` |
| Apple | Service ID, verified domain/return URL, Team ID, Key ID and `.p8` to generate an expiring client-secret JWT | `https://forte-delta.vercel.app/api/auth/callback/apple` | `email` |
| Facebook | Web Login app ID/secret, valid OAuth redirect and production permissions/review | `https://forte-delta.vercel.app/api/auth/callback/facebook` | `public_profile email` |
| LinkedIn | Application approved for Sign In with LinkedIn using OpenID Connect | `https://forte-delta.vercel.app/api/auth/callback/linkedin` | `openid email` |

The corresponding gates are `GOOGLE_VERIFIED`, `APPLE_VERIFIED`,
`FACEBOOK_VERIFIED` and `LINKEDIN_VERIFIED`. Apple JWTs expire and must be rotated
in the secret store before expiration. Apple form-post callbacks use a Secure
SameSite=None OAuth state cookie and the documented Apple trusted origin; the
application session remains HttpOnly/SameSite=Lax.

**No email-based merges.** Implicit linking is disabled, including verified
matching emails and Apple relay addresses. A user signs in to the existing
account, then links from Account settings through authenticated provider proof.
Different or omitted provider emails do not re-key ownership. Missing contact
emails use reserved subject-derived identities, never displayed or mailed.
An authenticated user can verify a new contact email before it replaces that
internal address; password recovery then enrolls a credential on the SAME user.
An email already owned by another account is not merged or reassigned.

**WeChat retirement is fail-closed.** Migration `0018_auth_retirement_audit.sql`
audits the production accounts before the replacement deployment starts. Any
legacy identity without an independently enrolled password blocks deployment;
the previous deployment stays active. The prerequisite audit commit
`821af672e3e6ab34630b764d8e18b464b7daf37e` deployed successfully before removing
access, establishing zero dependent identities. No account, routine, workout or
setting is deleted/re-keyed. The retired provider's UI, configuration and copy
are removed; no new dependency was needed for its replacement.

**Native sessions.** The shell intercepts `/auth/native/start?provider=...`, adds
random state and SHA-256 PKCE challenge, then opens Custom Tabs/system browser or
ASWebAuthenticationSession. The authenticated `/api/auth/native/authorize` issues
a code expiring in 60 seconds. `/api/auth/native/exchange` atomically consumes it
only for the original verifier and platform, creates a normal app session and
sets its HttpOnly cookie. Replay, wrong proof/platform and expired codes fail.
`/auth/complete` prepares owner-scoped offline storage after cookie installation.
Account linking in native clients opens the normal browser account page and
requires authenticating the same account there.

**Not App Store Ready.** Reviewed [App Review guideline 4.8](https://developer.apple.com/app-store/review/guidelines/#login-services):
primary social login generally requires an equivalent privacy-preserving login
option unless a listed exemption applies. An unconfigured/unverified Apple
button is not compliance. Apple signing, real-device checks and review remain
separate gates; personal-install binaries are not App Store submissions.

`schema/tests/verify-social-auth.ts` uses real Better Auth handlers, signed
identity tokens, cookies and SQL, with simulated remote-provider HTTP only.
It is not evidence of real provider credentials, permissions or live consent.

## Account lifecycle and email

Sign-up, recovery and deletion are Better Auth's flows; what was added is the mail
it sends, the pages that drive it, and the rules around both.

| Flow | Endpoints | Surfaces |
|---|---|---|
| Verification | `/send-verification-email` | Sent at sign-up; resendable from `/account` |
| Password reset | `/request-password-reset`, `/reset-password` | `/forgot-password`, `/reset-password` |
| Deletion | `deleteUser` | `/account`, behind a typed confirmation |
| Export | `/account/export` | A JSON download of everything the account owns |

**Verification does not gate sign-in.** Enforcing it would strand every account
created before the flow existed, whose `email_verified` is still false — including
the first production account. The state is surfaced on `/account` instead, and
`requireEmailVerification` can be turned on once no unverified accounts remain.

**A password reset revokes every other session.** A reset is the recovery path for
an account someone else may hold, so leaving other sessions alive would hand back
the access the reset was meant to remove.

**The three mail-sending endpoints carry their own rate limits** (3, 3 and 5 per
minute). Inheriting the global 100/60s allowance would make them an email-bombing
vector, since each request sends mail to an address the caller chooses.

**Transport.** Resend's HTTP API over `fetch`, so no SDK dependency has to be kept
current. With `EMAIL_API_KEY` unset, messages are written to `.mail/` at the repo
root instead — the bodies carry the verification and reset links, which is how
both flows are exercised locally without a provider account. A rejected send throws
with the provider's status and body rather than failing quietly: a dropped reset
email locks a user out while the request still looks successful.

**Sender, and the sandbox limit.** `EMAIL_FROM` should be an address on a domain
verified at resend.com/domains. Until one is verified, Resend's shared
`onboarding@resend.dev` sender works but delivers **only to the Resend account
owner's own address** — any other recipient is rejected with a 403 that names the
restriction. Forte sends the first verification message after registration
commits. If delivery fails, Forte logs `signup.verification_email.failed`
without the recipient or link. The new account stays signed in and unverified.
The user can request another message from Account after delivery is restored.
Check the sender before inviting users so they can also recover passwords.

**Deletion cascades.** Better Auth removes the `app_user` row; sessions, accounts,
routines, workouts and sets follow through the cascades in 0004 and the ownership
foreign keys. The lifecycle suite counts the dependants after a delete, and checks
that an export contains the owner's rows and nobody else's.

## Exercise library and media

The library is 468 exercises: a small curated set with hand-chosen muscles and
types, plus an imported catalog of 452 with instructions for each. The import
lives entirely in migrations — `0010_exercise_how_to.sql` adds the column and any
vocabulary the source needed, `0011_import_exercise_library.sql` carries the rows.

**The source is input, not source code.** The `exercises/` directory holds 452
`.txt` files, 450 thumbnails and 189 MB of video; it is gitignored. The durable
outputs are the migrations and the copied thumbnails, so a fresh clone has the
whole library without the 200 MB. `scripts/import-exercises.ts` regenerates the
import from that directory when it is present.

Ten source exercises already existed as curated rows. Those collide on slug and
gain only their `how_to` text — the curated muscles and types are left alone.
Other curated rows are near-duplicates of imported ones under different titles
(`Barbell Back Squat` versus `Squat (Barbell)`); `0013_archive_unmatched_catalog.sql`
retires those from the Library by setting `archived_at`, because the imported
library already carries the movement under the source's own name. The rows
themselves are kept and stay readable: existing workouts and routines reference
them, `getVisibleExercise` deliberately does not filter archived rows, and the
foreign keys are `NO ACTION`, so a delete would fail rather than cascade.

**Media is recorded per row as a relative path**, so switching hosts is a
configuration change rather than a data migration.
`exercise_template.media_url` says which exercises actually have a video — the
uploader writes it (`0012_exercise_media_url.sql`) and the page renders a player
only where it is set — and it holds a path relative to the media host, never a
full URL:

| Asset | Where it comes from |
|---|---|
| Thumbnail | `/exercise-media/thumbnails/<slug>.jpg`, committed (8.8 MB) |
| Video | `${NEXT_PUBLIC_MEDIA_BASE_URL}/${media_url}`, e.g. `.../exercise-videos/<slug>.mp4`, Vercel Blob |

`NEXT_PUBLIC_MEDIA_BASE_URL` is only the host and the switch: unset — a
supported state, not a broken one — renders no video element at all, and neither
does an exercise whose `media_url` is null (the 19 curated rows whose titles have
no uploaded file). To populate a new environment, create a **public** Blob store,
connect it to the project, and run `scripts/upload-exercise-videos.ts` with
`BLOB_READ_WRITE_TOKEN` (a token for code running outside Vercel; the app itself
only ever reads public URLs, so it is not needed at runtime and is not part of
the required production set). A full upload rewrites `0012_exercise_media_url.sql`
to match what it published — or run the same script with `--emit-migration` to
rewrite it without uploading — and commit the result.

## The deployed instance

| | |
|---|---|
| Application | `forte` on Vercel, function region `iad1` |
| URLs | https://forte-delta.vercel.app (production), https://forte-herco1.vercel.app |
| Deployment | production, deployed from `main` (no pinned deployment id — that changes on every push) |
| Database | Neon project `forte` — PostgreSQL 18.6, `us-east-2`, pooled endpoint |
| Environment | `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `TRUST_FORWARDED_HEADER=true`, `EMAIL_API_KEY`, `EMAIL_FROM`, `NEXT_PUBLIC_MEDIA_BASE_URL` (bare store host) |

**The Vercel project is linked to the GitHub repository** (`lewdoherz/forte`,
production branch `main`), so pushing to `main` deploys. Establishing that took a
one-time browser step — Vercel → Settings → Authentication → connect GitHub —
because the account was created with email and so had no Git provider attached.
The link is a second, separate action from that connection.

**The email variables are required, and are set** for Production and Preview.
`EMAIL_API_KEY` and `EMAIL_FROM` joined the required set when the account
lifecycle landed, and the project refuses to boot without them: a deployment with
them missing starts and then exits, which is worse than not deploying at all.

`sslmode=verify-full` is set on `DATABASE_URL` deliberately. `pg` currently treats
`require` as `verify-full`, but warns that `pg-connection-string` v3 will adopt
libpq semantics, under which `require` no longer verifies the certificate chain.
Pinning the strict mode keeps the connection verified across that upgrade.

The database is in `us-east-2` and functions run in `iad1`, which is the platform
default; the round trip is a few milliseconds and needs no tuning.

### What was verified against it

Checked over HTTPS against the deployed instance rather than inferred from source:

| Check | Result |
|---|---|
| `/sign-in` | `200`, `text/html` |
| `/manifest.webmanifest` | `200`, `application/manifest+json`; icons 192/512, one maskable |
| `/icon`, `/apple-icon`, `/pwa-icon/512` | `200`, `image/png` — installable over HTTPS |
| Protected route, signed out | `307` → `/sign-in` |
| Unmatched URL | `404`, boundary copy rendered |
| Sign-up / sign-in | `200`, session cookie `__Secure-better-auth.session_token` — `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800` |
| Not-found inside the shell, signed in | shell boundary rendered, primary navigation intact |
| Rate limiting | four `401`s, then `429` — "Too many requests. Please try again later." |
| Per-client buckets | one bucket key per client IP — `<ip>|/sign-in/email` |

The cookie carries the `__Secure-` prefix, which browsers accept only over HTTPS,
alongside `Secure` and `HttpOnly`.

Two things that run surfaced:

- **`notFound()` inside the protected shell answers `200`, not `404`.** The right
  UI and navigation render, but the status is committed before the not-found is
  raised, because the shell's layout awaits the session and active-workout queries
  and therefore streams first. Impact is small — signed-out clients and crawlers
  get the `307` to `/sign-in` and never reach it — but the status is wrong for
  signed-in clients.
- **The rate limiter keys per client IP, as intended.** Requests from two
  different runner addresses produced two distinct buckets, so one client
  tripping the limit cannot lock out others. That is precisely the behaviour
  `TRUST_FORWARDED_HEADER=true` depends on: had the platform header not been
  resolved, every request would have shared a single bucket.

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request to `main`:

- **quality** — install with a frozen lockfile, then typecheck, lint and the production
  build. The build runs with **no environment variables on purpose**: `next build`
  serves no traffic, so `lib/env.ts` exempts the build phase and the build must succeed
  without runtime secrets. If that ever stops being true, this job fails instead of a
  deployment.
- **verify-pglite** — every verification suite against in-memory PGlite, followed by the
  development seed, which proves the seed still works against a database that
  migrations have just created.
- **verify-postgres** — the same suites against a `postgres:18-alpine` service
  container, reached through `TEST_DATABASE_URL`.
- **verify-browser** — the production browser journey against a separate
  `postgres:18-alpine` service. `TEST_DATABASE_URL` is an admin connection; the
  runner creates its own scratch database, migrates/seeds it, exercises the app,
  and drops that database afterward. Local runs without this variable still use
  embedded PostgreSQL. The service avoids the embedded Linux binaries' missing
  `libicuuc.so.60` dependency on current GitHub runners.

**No repository secrets are required.** The suites read `TEST_DATABASE_URL` and never
`DATABASE_URL`, so CI cannot be pointed at a real database.

## Client IP and rate limiting

Rate limiting keys on the client IP, which is read from forwarded headers, so the
deployment's topology must be declared with **exactly one** of:

| Topology | Variable | Why |
|---|---|---|
| A proxy you run appends `X-Forwarded-For` | `TRUSTED_PROXY_CIDRS` | The chain is stripped from the right to the first untrusted hop, so a client cannot prepend a fake address. |
| The platform sets the header itself | `TRUST_FORWARDED_HEADER=true` | The single value is authoritative; no proxy addresses are needed. Vercel documents that it **overwrites** `X-Forwarded-For` and does not forward external IPs "to prevent IP spoofing". |

Getting this wrong is silent in both directions. Without trusted proxy addresses a
single-value `X-Forwarded-For` is accepted from any caller — a fresh value per request
is a fresh bucket, so the limit never binds. And a multi-hop chain is refused
outright — every caller then shares one bucket, so a single abusive client can lock
everyone out of signing in. The server warns at startup when neither is declared, and
when both are; declaring neither is only correct locally, where rate limiting is off.

## Verifying a deployment

```bash
bun run typecheck              # tsc --noEmit
bun run lint                   # eslint
bun run verify:service-worker  # private/static cache behavior
bun run build                  # production build
bun run db:verify              # all verification suites (PGlite by default)
```

Those commands prove the **working tree** compiles, which is not the same as the
**commit** compiling. A tracked file can import a file that was never staged:
every check above resolves it off disk and passes, while the deployment runner —
which receives only the commit — fails to resolve it. Verify the commit itself
before reporting success:

```bash
bun run verify:committed
```

It checks HEAD out into a throwaway `git worktree`, where only committed files
exist, links the existing `node_modules` in (no install), runs typecheck, lint,
the service-worker behavior check, build and `db:verify` there, and removes the
worktree afterwards — including on failure. CI already checks the committed
tree because a runner starts from a fresh clone; this makes that check runnable
locally, before the claim rather than after the deployment.

To run the suites against PostgreSQL instead of PGlite, set
`TEST_DATABASE_URL` to a server you are willing to have a scratch database
created and dropped on:

```bash
TEST_DATABASE_URL="postgresql://user:pass@host:5432/postgres" bun run db:verify
```

The suites deliberately key on `TEST_DATABASE_URL` and never on `DATABASE_URL`,
so tests can never be aimed at a development or production database by accident.
Each suite creates a `forte_verify` scratch database and drops it again when it
finishes, so pointing the suites at a shared server leaves nothing behind.

### Dialect differences found by running against both

- **`bigint` is returned as a string by `pg`, but as a number by PGlite.**
  PostgreSQL's `count(*)` is `bigint` (`int8`), and node-postgres does not parse
  it into a JavaScript number by default, so `count(*)` arrives as `"0"` and
  strict comparisons like `=== 0` fail. Four cascade assertions in the suites
  were silently relying on the PGlite behaviour. Fixed by casting the aggregates
  to `::int` in the query, which is dialect-independent. **Application impact:
  none today** — every `count` Kysely issues is cast explicitly (e.g.
  `count(*)::int` in `lib/workouts.ts`). Any future raw `count` must be cast, or
  compared loosely, or it will behave differently in production.
- Everything else — migrations, enum types, deferrable unique constraints,
  composite foreign keys, `ON DELETE CASCADE`/`NO ACTION`, `set_updated_at()`
  triggers, `gen_random_uuid()`, `jsonb` defaults — behaves identically on both.

No application SQL required a dialect-specific branch.

For a self-contained check with no external Postgres, `bun run
db:verify:postgres` boots a temporary PostgreSQL 18 server (via the
`embedded-postgres` devDependency), migrates it through the real `DATABASE_URL`
path under a production environment, runs every suite against it, and tears it
down. That dependency ships binaries and is **verification tooling only** — the
application never imports it.
