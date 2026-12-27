# forte native hosted shells

## Routine files

While signed in and online, open **Workout → Manage routines** to import
or export Forte JSON. Choose a version 1 `.forte.json` file and confirm
the selected titles. Android uses the system document picker. iOS uses
the WebView file input and the Files export sheet. No broad storage
permission is required. Older shells can use the hosted site in a browser.
The hosted importer also handles custom exercises. Shared links can be
saved from the public preview after signing in. Once synced, the copies
are available for offline training.

### Android compatibility with older servers

On servers without file controls, Android offers **Import routines** for
built-in exercises only. Check the displayed account and tap **Import selected**.
The app matches catalog slugs and types against the signed-in user's
library and adds copies to the default folder through existing sync. It skips
equivalent routines and rejects invalid files. The server saves each
routine separately. If a request is interrupted, reopen the file to check
which routines were saved before retrying. No workout history is imported.
When the hosted file control is present, it takes precedence.

Run `node mobile/verification/catalog-import.mjs` for browser checks against
an isolated fixture. An optional local routine file path exercises a real
export in the same fixture without contacting a server.

### Build metadata

The Android candidate is 1.3.0-integration.7 build 17. It follows
1.3.0-integration.6 build 16 with the same application ID and signing identity.
Rotating the phone keeps the active editor and unsaved changes in memory.
The offline exercise picker adapts to short landscape windows and the keyboard.
The hosted picker needs the corresponding web update.
The offline calendar previews the next seven days. It can suggest a free date,
undo the last change and copy eligible sessions to the following week once.
A matching hosted update enables the same calendar changes online and improves
account form readiness and recovery on slow connections.
Use a server with invitation-only registration and the shared HTTP password
challenge removed before testing online sign-in. See the
[server rollout order](../DEPLOYMENT.md#server-and-client-rollout).
iOS metadata remains at 1.2.3 build 7. The default host is https://forte.lewsherz.org.
Both platforms include the offline training shell. The web server and database
run separately. The mobile workflow builds only Android on `feature/forte-next`,
`feature/training-calendar` and `integration/forte`.

Plans, weekly targets and exercise favorites are private to the current profile
on this device. They do not sync between devices. Offline trends reflect the
workouts cached on this device. The hosted dashboard and progress pages
require the corresponding web update.

For local verification, run `bun run verify:training` after the web build and
`node scripts/verify-mobile-bundle.mjs --training` after regenerating the
mobile assets. These exercise disposable accounts and browser profiles.

The hosted service must acknowledge `workoutDiscards` for signed-in offline discards to finish syncing. An older server leaves them pending. See [offline logging and verification](../docs/offline-logging.md#v130-local-implementation-and-regression-checks).

## Hong Kong transition

1. **Connect** opens the hosted account sign-in. Existing accounts use their usual credentials. First-time registration needs a single-use invitation for the specified email address.
2. **Work offline** on the sign-in screen opens the bundled training app on updated clients. Airplane-mode launch still works. Use **Connect** to go online again.
3. **Previous workouts** on the offline screen lets upgraded installations review device-local guest workouts from the v1.2.2 host. This view is read-only. It does not import workouts, open an account database, resume an old draft or contact Vercel. A new Hong Kong account cannot claim the previous server’s account data. Preserve the old installation and server recovery options until any outstanding private work has been reconciled.

Install an upgrade over an existing Android installation only after checking the package and original signing certificate. Never uninstall, clear storage or use a locally signed debug build to replace the published app. For a pre-release test, use disposable data and an isolated emulator. Verify an offline cold launch both before and after a successful online sign-in, delayed password entry, cancellation, session expiry, reconnect and database row counts after retries. Run `node mobile/verification/previous-workouts.mjs` with Playwright Chromium installed to check the bilingual guest reader.

## Localization

Native load, retry and authentication-error strings use Android `values`/`values-zh-rCN` and iOS `en.lproj`/`zh-Hans.lproj` platform resources. The device locale selects these strings. The shared web UI has its own EN/zh-CN language setting; changing it does not change the native fallback language.

## Local design preview

Forte Preview on Android is a separate package (`com.lewdoherz.forte.roadmap`). It uses the local debug signing identity, disables WebView debugging and reserves the live `forte://auth/callback` handler for regular Forte. Use email sign-in in Preview. The regular app, its account store and its pending changes stay separate.

On a fresh launch with the Hong Kong host, Preview starts in the embedded training app. **Connect** opens the hosted site, whose design can differ until a web deployment. Preview authentication uses the selected server. While connected to a real account, changes can synchronize to that account. Use a disposable test environment for write tests.

After changing the web UI or sync logic, regenerate the offline package before building either platform. Use the intended `NEXT_PUBLIC_MEDIA_BASE_URL`, build with `bun run build --webpack`, then run `bun run scripts/build-mobile-bundle.ts --skip-next-build` from the repo root. Keep the font license with the static files. Run `bun run verify:recovery`, `bun run verify:service-worker` and `bun run verify:mobile-bundle` in addition to the normal tests. The bundle check opens both packaged HTML files in a fresh Chromium profile with network requests intercepted. It checks the local typeface, exercise picker and workout recovery after reloading. The iOS catalog handler is simulated. Native acceptance still requires WKWebView and a device or simulator.

From `mobile/android`, run `gradlew.bat :app:assemblePreview :app:testPreviewUnitTest` on Windows or `sh ./gradlew :app:assemblePreview :app:testPreviewUnitTest` on macOS or Linux. Check the package ID and signer before installing `app/build/outputs/apk/preview/app-preview.apk`. Never use it as an update to regular Forte.

## Android personal installation

Requires JDK 21, Android SDK platform 36/build-tools 36.0.0, accepted SDK licenses and `ANDROID_HOME`. The official Gradle 8.13 wrapper pins its distribution SHA-256; AGP is 8.13.2. Minimum Android version is 11/API 30. Keep SDK paths and signing secrets outside Git.

From `mobile/android`:

- Debug: `gradlew.bat assembleDebug` on Windows, `sh ./gradlew assembleDebug` on Linux/macOS.
- Release: set `FORTE_KEYSTORE_PATH`, `FORTE_KEYSTORE_PASSWORD`, `FORTE_KEY_ALIAS`, `FORTE_KEY_PASSWORD` through your secret manager/shell, then run `gradlew.bat assembleRelease` or `sh ./gradlew assembleRelease`. Missing signing configuration fails the build; no unsigned fallback is published.
- Own deployment: append `-PforteOrigin=https://your-host.example` (origin only, standard HTTPS port).
- Install Release: `adb install -r app/build/outputs/apk/release/app-release.apk`.

The release workflow reuses the original personal-install signing identity, which is an Android debug certificate. This preserves update compatibility; it is **not a Play distribution identity**. Release WebView inspection is disabled. Never replace the identity or uninstall an existing personal installation merely to work around a signing mismatch.

## iPhone and iPad

Requires macOS, Xcode 15.3+ and an installed simulator runtime. Minimum iOS/iPadOS version is 17.4: the existing offline/auth cleanup uses `Promise.withResolvers`, introduced in [WebKit 17.4](https://webkit.org/blog/15063/webkit-features-in-safari-17-4/).

Open `ios/Forte.xcodeproj` and select the shared Forte scheme. From the repository root:

```sh
xcodebuild -project mobile/ios/Forte.xcodeproj -scheme Forte -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath mobile/ios/build CODE_SIGNING_ALLOWED=NO build
```

`FORTE_HOST=your-host.example` changes both the HTTPS origin and `WKAppBoundDomains`. Physical installation requires the existing owner's Apple Team ID, signing certificate/private key and matching provisioning profile for `com.lewdoherz.forte`, plus device trust/Developer Mode where applicable. An unsigned simulator app runs only in Simulator; an unsigned device app ZIP is **not an installable IPA**. Hosted-wrapper App Store acceptance and guideline 4.8 compliance are not implied by compilation.

## System-browser authentication

Email and password remain ordinary same-origin web authentication, independent of social providers. The sign-in screen exposes password recovery without requiring a provider. Google authorization never runs inside WebView/WKWebView.

For an enabled social provider, Android launches Custom Tabs and iOS uses `ASWebAuthenticationSession`. The app generates a random verifier/state and SHA-256 PKCE challenge. The authenticated browser returns a single-use, 60-second code through `forte://auth/callback`; only the pending app can exchange it over HTTPS, bound to its platform and verifier. The shell installs only the configured host's Secure/HttpOnly session cookie. Session tokens never enter URLs or JavaScript. Cancellation clears the pending flow and sends a nonsecret event to reset the web button without discarding a workout draft.

Account linking opens the normal account page in the system browser. Its cookie jar is separate: authenticate the same Forte account there before linking. Matching email is never sufficient to merge accounts. Missing provider credentials/readiness keep the button and backend provider disabled; see [DEPLOYMENT.md](../DEPLOYMENT.md).

## Automation and artifacts

Run **Native mobile shells** (`mobile.yml`) manually, optionally choosing another hostname. GitHub Secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` supply the existing Android identity; temporary key material is removed after building.

SDK setup installs current `platform-tools`, not Google's retired `tools` package, before installing API 36/build-tools 36.0.0.

- `forte-android-release-signed`: signed personal-install Release APK, verified with `apksigner`.
- `forte-ios-simulator-release`: unsigned Release simulator app ZIP.
- `forte-ios-device-release-UNSIGNED-NOT-INSTALLABLE`: unsigned Release device app ZIP, not an IPA.
- `forte-ios-build-logs`: Xcode build logs.
- `forte-ios-sign-in-smoke` expects Sign in, Email and Password on the hosted form. Retry and load-error screens fail.

The simulator smoke is not authentication, workout, keyboard, physical-device or App Store verification. Consult the release notes for the jobs and runtime checks that actually succeeded for a particular commit.

## Privacy and navigation

- Cookies and website data persist in private app storage; there is no native account database or token-bearing JavaScript bridge. Android disables backups/device transfers and third-party cookies.
- Only the configured HTTPS origin remains inside the shell. Other HTTPS links open externally; unsafe schemes, credential-bearing URLs, HTTP/mixed content and Android file/content access are rejected. TLS failures are never bypassed. The custom auth callback is state/PKCE-bound, not a general navigation bypass.
- Native safe-area/keyboard layout excludes system bars and the software keyboard. Android system Back uses AndroidX `OnBackPressedDispatcher`; activity recreation retains a same-origin route. iOS supports back gestures. Load/server/process failures offer a generic Retry without exposing credentials.
- The bundled offline app and hosted site share account-scoped storage within each origin. A fresh install supports guest training offline. Account authentication and synchronization require connectivity.
- Changing deployment changes the storage origin. Sign-out revokes the web session and clears private web data. Uninstalling removes local data but does not revoke a server session.
- Rest notifications use the native timer bridge. The login and archive add no permissions.

## Android rest alerts

The native alarm, WebView and countdown share a single expiry decision. A new set, a deadline adjustment or a change in alert preferences replaces the scheduled callback. Skip invalidates it. The completion notification uses the existing sound and vibration channels, clears on tap and expires after one minute.

On Xiaomi-family phones a visible workout can also start a silent notification countdown for rests of up to ten minutes. This addresses delayed alarm broadcasts seen while HyperOS froze the app. The non-exported service uses `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE` and `WAKE_LOCK`. Its partial CPU lock covers the rest with one second of timeout margin. It never turns on the screen. The normal system alarm remains scheduled if the service cannot start, the process exits or the rest exceeds ten minutes. No battery restriction changes are required by the code.

From `mobile/android`, run `./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug`. From the repository root, run `bun run scripts/verify-rest-countdown.ts`. These checks do not establish physical delivery.

For device acceptance, use a matching signed build and a fresh test draft. Verify both Home then lock and direct lock in airplane mode. Compare the scheduled deadline with the `ForteRest` event, Android notification 4102 and actual sound and vibration. Check the four output combinations, +15s, Skip and no replay at unlock. Confirm the quiet countdown notification (4105), service and wake lock disappear on expiry or cancellation. Keep account details and raw phone logs out of the repository.

## Workout verification evidence

The local redesign check used an Android 15/API 35 emulator, WebView 124.0.6367.219, a 412 × 842 CSS-pixel WebView and a production-built server with disposable PostgreSQL. Its isolated HTTPS test CA is trusted only by the debug fixture, never by Release configuration.

Actual WebView interactions covered system-browser credential-broker return/session installation, keyboard-open multi-selection with a reachable Add action, manual barbell input, system Back hiding the keyboard then minimizing, draft resume, set-type selection, rest adjustment/reload/Skip, and Play/Pause with explicit timed-set completion. Finish explicitly retained one unchecked set as uncompleted. History showed only the three completed sets: 60 kg × 8, 12 reps and an actually stopped 2-second plank, with 480 kg volume. Deterministic elapsed-time hydration and filter-result scroll reset have browser regressions. Screenshots are in `screenshots/native-review/`.

These fixture checks are distinct from a production-targeted Release APK install and from browser viewport checks in `screenshots/training-review/`. Release notes report production artifact and macOS CI results separately. Real Google/Apple/Facebook/LinkedIn approval and iOS auth return still require verified provider setup; no physical iPhone/iPad result is claimed here.

