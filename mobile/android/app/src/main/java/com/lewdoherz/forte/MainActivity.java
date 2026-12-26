package com.lewdoherz.forte;

import android.Manifest;
import android.app.AlertDialog;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.text.InputType;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.*;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.lifecycle.Lifecycle;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends ComponentActivity {
    private static final int REQUEST_POST_NOTIFICATIONS = 4103;
    private static final String BUNDLE_ROOT = "www";

    private WebView web;
    private FrameLayout root;
    private LinearLayout content;
    private LinearLayout offlineActions;
    private Button connect;
    private Button previous;
    private AlertDialog challenge;
    private AlertDialog archive;
    private int passwordAttempts;
    private boolean openingHome;
    private volatile boolean offlineByChoice;
    private static final boolean PREVIEW = "preview".equals(BuildConfig.BUILD_TYPE);
    private static final boolean FAMILY = NativeAuth.FAMILY_ORIGIN.equals(BuildConfig.FORTE_ORIGIN);
    private LinearLayout error;
    private String lastPage = BuildConfig.FORTE_ORIGIN;
    private final Uri origin = Uri.parse(BuildConfig.FORTE_ORIGIN);
    private NativeAuth auth;
    private boolean browserAway;
    private boolean browserLaunched;
    private boolean notificationRequested;
    private volatile boolean offlineModeForced;
    private volatile boolean resumed;

    // Only user-picked documents. No filesystem access, storage permission,
    // session cookies or server URL is passed across the export bridge.
    private ValueCallback<Uri[]> routineInput;
    private byte[] routineOutput;

    private boolean onRoutinesPage() {
        if (web == null || web.getUrl() == null || offlineByChoice || offlineModeForced) return false;
        Uri page = Uri.parse(web.getUrl());
        return sameOrigin(page) && page.getPath() != null
                && page.getPath().matches("/routines(/[0-9a-fA-F-]{36})?/?");
    }

    private void fileError() {
        Toast.makeText(this, R.string.routine_file_error, Toast.LENGTH_LONG).show();
    }

    private final ActivityResultLauncher<String[]> pickRoutine = registerForActivityResult(
            new ActivityResultContracts.OpenDocument(), uri -> {
                ValueCallback<Uri[]> input = routineInput;
                routineInput = null;
                if (input != null) input.onReceiveValue(uri != null && "content".equals(uri.getScheme())
                        && onRoutinesPage() ? new Uri[]{uri} : null);
            });

    private final ActivityResultLauncher<String> saveRoutine = registerForActivityResult(
            new ActivityResultContracts.CreateDocument("application/json"), uri -> {
                byte[] bytes = routineOutput;
                routineOutput = null;
                if (uri == null) return;
                if (bytes == null || !"content".equals(uri.getScheme())) { fileError(); return; }
                new Thread(() -> {
                    try (OutputStream stream = getContentResolver().openOutputStream(uri, "wt")) {
                        if (stream == null) throw new IOException();
                        stream.write(bytes);
                    } catch (IOException | RuntimeException e) {
                        runOnUiThread(this::fileError);
                    }
                }, "ForteRoutineExport").start();
            });

    private final class RoutineFiles {
        @JavascriptInterface public void save(String contents) {
            if (contents == null || contents.length() > 512 * 1024) return;
            final byte[] bytes = contents.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > 512 * 1024) return;
            try {
                JSONObject file = new JSONObject(contents);
                if (!"forte.routines".equals(file.optString("format")) || file.optInt("version") != 1
                        || file.getJSONArray("routines").length() == 0) return;
            } catch (org.json.JSONException invalid) { return; }
            runOnUiThread(() -> {
                if (!resumed || !onRoutinesPage() || routineOutput != null) return;
                routineOutput = bytes;
                try {
                    saveRoutine.launch("routines.forte.json");
                } catch (RuntimeException unavailable) {
                    routineOutput = null;
                    fileError();
                }
            });
        }
    }

    private final NativeAuth.Listener authListener = success -> {
        if (success) {
            browserAway = false;
            browserLaunched = false;
            offlineModeForced = false;
            if (web == null) createWebView();
            error.setVisibility(View.GONE);
            web.setVisibility(View.VISIBLE);
            web.loadUrl(BuildConfig.FORTE_ORIGIN + "/auth/complete");
        } else {
            notifyAuthCancelled();
        }
    };

    private boolean sameOrigin(Uri url) {
        return safeHttps(url) && origin.getHost().equalsIgnoreCase(url.getHost()) && (url.getPort() == -1 || url.getPort() == 443);
    }

    private boolean safeHttps(Uri url) {
        return "https".equalsIgnoreCase(url.getScheme()) && url.getHost() != null && url.getUserInfo() == null;
    }

    private boolean blocked(Uri url) {
        if (!FAMILY) return false;
        // The archive is local-only. Never let service workers contact the old host either.
        return "forte-delta.vercel.app".equalsIgnoreCase(url.getHost())
                || (origin.getHost().equalsIgnoreCase(url.getHost()) && (!sameOrigin(url) || offlineByChoice));
    }

    private static WebResourceResponse unavailable() {
        return new WebResourceResponse("text/plain", "UTF-8", 503, "Offline",
                java.util.Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0]));
    }

    /** True when the device is in airplane mode or has no active internet-capable network. */
    private boolean isOfflineNow() {
        try {
            if (Settings.Global.getInt(getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) == 1) {
                return true;
            }
        } catch (Exception ignored) {
        }
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network active = cm.getActiveNetwork();
            if (active == null) return true;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return true;
            return !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean hasBundledAsset(String assetPath) {
        try (InputStream ignored = getAssets().open(assetPath)) {
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private WebResourceResponse openBundledResponse(String assetPath, String mimeType) {
        try {
            InputStream stream = getAssets().open(assetPath);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            String encoding = (mimeType.startsWith("text/") || mimeType.contains("javascript") || mimeType.contains("json") || mimeType.contains("svg"))
                    ? "UTF-8"
                    : null;
            return new WebResourceResponse(mimeType, encoding, 200, "OK", headers, stream);
        } catch (IOException ignored) {
            return null;
        }
    }

    private static String mimeTypeFor(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static boolean isOfflineNavigableAppPath(String path) {
        if (path == null || path.isEmpty() || "/".equals(path)) return true;
        return "/offline-app".equals(path)
                || "/workout".equals(path)
                || "/profile".equals(path)
                || "/progress".equals(path)
                || "/account".equals(path)
                || "/routines".equals(path)
                || path.startsWith("/routines/")
                || "/exercises".equals(path)
                || path.startsWith("/exercises/")
                || "/workouts".equals(path)
                || path.startsWith("/workouts/");
    }

    /**
     * Serves bundled exercise media, body heatmaps, built-in catalog, and
     * offline app shell directly on the real `https://<FORTE_HOST>` origin.
     *
     * This keeps IndexedDB, localStorage, and cookies unified across online and
     * offline launches and eliminates network waits on airplane-mode cold launch.
     */
    private WebResourceResponse interceptSameOriginAsset(Uri url, boolean isMainFrame, String method) {
        if (!sameOrigin(url)) return null;
        if (method != null && !"GET".equalsIgnoreCase(method)) return null;
        String path = url.getPath();
        if (path == null) return null;
        if (path.contains("..")) return null;

        // 1. Always serve bundled static catalogue, thumbnails, body heatmaps, audio, and matching chunks locally.
        if (path.startsWith("/_next/static/")) {
            String assetPath = BUNDLE_ROOT + "/next-static/" + path.substring("/_next/static/".length());
            WebResourceResponse bundled = openBundledResponse(assetPath, mimeTypeFor(path));
            if (bundled != null) return bundled;
        }
        if (path.startsWith("/exercise-media/thumbnails/")
                || path.startsWith("/body-heatmap/")
                || path.startsWith("/audio/")
                || "/offline-catalog.json".equals(path)) {
            String assetPath = BUNDLE_ROOT + path;
            WebResourceResponse bundled = openBundledResponse(assetPath, mimeTypeFor(path));
            if (bundled != null) return bundled;
        }

        // 2. Serve the bundled offline-first app shell immediately for `/offline-app`
        //    (explicit fallback after a network error) or for any app route while offline.
        //    Never trap live routes (`/`, `/account`, `/sign-in`, etc.) in offline mode when online.
        if ("/offline-app".equals(path) || (isMainFrame && isOfflineNavigableAppPath(path) && (offlineByChoice || isOfflineNow()))) {
            WebResourceResponse shell = openBundledResponse(BUNDLE_ROOT + "/offline-app.html", "text/html");
            if (shell != null) return shell;
        }

        return null;
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        auth = NativeAuth.get(this);
        RestTimerReceiver.ensureChannels(this);
        if (state != null) {
            String savedPage = state.getString("lastPage");
            if (savedPage != null) {
                Uri savedUri = Uri.parse(savedPage);
                if (sameOrigin(savedUri) && !"/offline-app".equals(savedUri.getPath())) {
                    lastPage = savedPage;
                }
            }
            browserAway = state.getBoolean("browserAway");
            browserLaunched = state.getBoolean("browserLaunched");
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web != null && web.canGoBack()) web.goBack();
                else finish();
            }
        });
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(16, 20, 35));
        setContentView(root);
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        root.addView(content, new FrameLayout.LayoutParams(-1, -1));
        offlineActions = new LinearLayout(this);
        offlineActions.setGravity(android.view.Gravity.CENTER);
        offlineActions.setBackgroundColor(Color.rgb(32, 40, 59));
        offlineActions.setVisibility(View.GONE);
        content.addView(offlineActions);
        connect = offlineButton();
        connect.setText(R.string.connect);
        connect.setOnClickListener(v -> {
            if (isOfflineNow()) {
                Toast.makeText(this, R.string.no_network, Toast.LENGTH_SHORT).show();
                return;
            }
            offlineByChoice = false;
            passwordAttempts = 0;
            web.setNetworkAvailable(true);
            openingHome = true;
            web.loadUrl(BuildConfig.FORTE_ORIGIN);
        });
        offlineActions.addView(connect);
        previous = offlineButton();
        previous.setText(R.string.previous_workouts);
        previous.setOnClickListener(v -> showPreviousWorkouts());
        previous.setVisibility(View.GONE);
        offlineActions.addView(previous);
        if (FAMILY) {
            offlineByChoice = state == null ? PREVIEW : state.getBoolean("offlineByChoice");
            try {
                android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                android.content.SharedPreferences prefs = getSharedPreferences("deployment", MODE_PRIVATE);
                boolean upgraded = prefs.getBoolean("previousInstall", info.firstInstallTime < info.lastUpdateTime);
                if (!prefs.contains("previousInstall")) prefs.edit().putBoolean("previousInstall", upgraded).apply();
                if (upgraded) previous.setVisibility(View.VISIBLE);
            } catch (PackageManager.NameNotFoundException ignored) { }
        }
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        error = new LinearLayout(this);
        error.setOrientation(LinearLayout.VERTICAL);
        error.setGravity(android.view.Gravity.CENTER);
        error.setPadding(32, 32, 32, 32);
        TextView message = new TextView(this);
        message.setText(R.string.load_error);
        message.setTextColor(Color.WHITE);
        message.setTextSize(18);
        error.addView(message);
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setOnClickListener(v -> {
            if (web == null) createWebView();
            offlineModeForced = false;
            error.setVisibility(View.GONE);
            web.setVisibility(View.VISIBLE);
            web.loadUrl(lastPage);
        });
        error.addView(retry);
        root.addView(error, new FrameLayout.LayoutParams(-1, -1));
        error.setVisibility(View.GONE);
        createWebView();
        boolean restored = state != null && BuildConfig.FORTE_ORIGIN.equals(state.getString("origin"))
                && !offlineByChoice && !isOfflineNow() && web.restoreState(state) != null;
        if (restored && !isOfflineNow()) {
            String restoredUrl = web.getUrl();
            if (restoredUrl != null && "/offline-app".equals(Uri.parse(restoredUrl).getPath())) {
                offlineModeForced = false;
                web.loadUrl(lastPage);
            }
        }
        if (!restored) {
            if ((offlineByChoice || isOfflineNow()) && hasBundledAsset(BUNDLE_ROOT + "/offline-app.html")) {
                loadBundledOfflineApp();
            } else {
                offlineModeForced = false;
                openingHome = BuildConfig.FORTE_ORIGIN.equals(lastPage);
                web.loadUrl(lastPage);
            }
        }
        handleCallback(getIntent());
    }

    private Button offlineButton() {
        Button button = new Button(this, null, android.R.attr.borderlessButtonStyle);
        button.setTextColor(Color.rgb(106, 224, 186));
        button.setAllCaps(false);
        return button;
    }

    private void showError() {
        offlineActions.setVisibility(View.GONE);
        if (web != null) web.setVisibility(View.GONE);
        error.setVisibility(View.VISIBLE);
    }

    private String readBundledText(String path) throws IOException {
        try (InputStream input = getAssets().open(path)) {
            return new java.io.BufferedReader(new java.io.InputStreamReader(input, StandardCharsets.UTF_8))
                    .lines().collect(java.util.stream.Collectors.joining("\n"));
        }
    }

    // The hosted routines page can predate the file UI. Install an Android-only
    // enhancement in the main document. Recheck origin in JS after navigation.
    private String catalogImportScript;
    private void supportRoutineFiles(WebView view) {
        if (view != web || view.getUrl() == null || offlineByChoice || offlineModeForced
                || !sameOrigin(Uri.parse(view.getUrl()))) return;
        try {
            if (catalogImportScript == null) {
                catalogImportScript = "(" + readBundledText("catalog-import.js") + ")("
                        + JSONObject.quote(BuildConfig.FORTE_ORIGIN) + ");";
            }
            view.evaluateJavascript(catalogImportScript, null);
        } catch (IOException unavailable) {
            Log.w("Forte", "Bundled routine importer unavailable");
        }
    }

    private void loadBundledOfflineApp() {
        if (web == null || !hasBundledAsset(BUNDLE_ROOT + "/offline-app.html")) {
            showError();
            return;
        }
        offlineModeForced = true;
        error.setVisibility(View.GONE);
        if (FAMILY) offlineActions.setVisibility(View.VISIBLE);
        web.setVisibility(View.VISIBLE);
        // A registered worker can answer a navigation before shouldInterceptRequest.
        // Its credential-free cache warm is rejected by the family gateway. Start
        // from the packaged document with the HTTPS base and original storage.
        String base = BuildConfig.FORTE_ORIGIN + "/offline-app";
        try {
            web.loadDataWithBaseURL(base, readBundledText(BUNDLE_ROOT + "/offline-app.html"), "text/html", "UTF-8", base);
        } catch (IOException failure) {
            showError();
        }
    }

    private void workOffline() {
        if (web == null || isFinishing() || isDestroyed()) return;
        auth.setFamilyPassword(null);
        offlineByChoice = true;
        openingHome = false;
        web.setNetworkAvailable(false);
        String current = web.getUrl();
        if (current != null && "/offline-app".equals(Uri.parse(current).getPath())) {
            offlineActions.setVisibility(View.VISIBLE);
        } else {
            loadBundledOfflineApp();
        }
    }

    private void familyChallenge(WebView view, HttpAuthHandler handler, String host, String realm) {
        String page = view.getUrl();
        if (!FAMILY || view != web || offlineByChoice || challenge != null || isFinishing() || isDestroyed()
                || !origin.getHost().equalsIgnoreCase(host) || !"restricted".equals(realm)
                || (page != null && !sameOrigin(Uri.parse(page)))) {
            handler.cancel();
            return;
        }
        // An app session 401 can evict WebView's HTTP auth cache. Reuse only
        // a still-suitable credential for this protection space, never a rejected one.
        String remembered = auth.familyPassword();
        if (remembered != null && handler.useHttpAuthUsernamePassword()) {
            handler.proceed(NativeAuth.FAMILY_USER, remembered);
            return;
        }
        auth.setFamilyPassword(null);
        if (passwordAttempts >= 3) {
            handler.cancel();
            Toast.makeText(this, R.string.gateway_failed, Toast.LENGTH_LONG).show();
            workOffline();
            return;
        }
        boolean homeChallenge = openingHome;
        EditText password = new EditText(this);
        password.setHint(R.string.family_password);
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setSingleLine(true);
        password.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        password.setSaveEnabled(false);
        challenge = new AlertDialog.Builder(this)
                .setTitle(R.string.family_title)
                .setMessage(passwordAttempts == 0 ? R.string.family_message : R.string.family_retry)
                .setView(password)
                .setPositiveButton(R.string.connect, (dialog, which) -> {
                    challenge = null;
                    String secret = password.getText().toString();
                    password.getText().clear();
                    passwordAttempts++;
                    auth.setFamilyPassword(secret);
                    handler.proceed(NativeAuth.FAMILY_USER, secret);
                    // The service worker may have completed the initial GET with
                    // its offline fallback while the password dialog was up.
                    // Start a new home GET only. Never replay a form or sync POST.
                    if (homeChallenge && !openingHome && !isOfflineNow()) {
                        openingHome = true;
                        view.loadUrl(BuildConfig.FORTE_ORIGIN);
                    }
                })
                .setNegativeButton(R.string.work_offline, (dialog, which) -> dialog.cancel())
                .setOnCancelListener(dialog -> {
                    challenge = null;
                    password.getText().clear();
                    handler.cancel();
                    if (view == web && !isChangingConfigurations()) workOffline();
                }).create();
        challenge.show();
    }

    private void showPreviousWorkouts() {
        if (!FAMILY || archive != null) return;
        String html;
        try {
            html = readBundledText(BUNDLE_ROOT + "/previous-workouts.html");
        } catch (IOException e) {
            Toast.makeText(this, R.string.load_error, Toast.LENGTH_LONG).show();
            return;
        }
        // This separate local document has no native bridge, navigation or network access.
        WebView reader = new WebView(this);
        reader.getSettings().setJavaScriptEnabled(true);
        reader.getSettings().setDomStorageEnabled(true);
        reader.getSettings().setAllowFileAccess(false);
        reader.getSettings().setAllowContentAccess(false);
        reader.getSettings().setBlockNetworkLoads(true);
        reader.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                // loadDataWithBaseURL delivers the document itself as a data URL.
                return "data".equals(request.getUrl().getScheme()) ? null : unavailable();
            }
        });
        archive = new AlertDialog.Builder(this).setTitle(R.string.previous_workouts)
                .setView(reader).setPositiveButton(android.R.string.ok, null)
                .setOnDismissListener(dialog -> {
                    archive = null;
                    if (reader.getParent() instanceof android.view.ViewGroup parent) parent.removeView(reader);
                    reader.destroy();
                }).show();
        reader.loadDataWithBaseURL("https://forte-delta.vercel.app/", html, "text/html", "UTF-8", null);
    }

    private void notifyAuthCancelled() {
        if (web != null && web.getUrl() != null && sameOrigin(Uri.parse(web.getUrl()))) {
            web.evaluateJavascript("window.dispatchEvent(new Event('forte:auth-cancelled'))", null);
        }
    }

    private void openBrowser(Uri url, boolean authentication) {
        try {
            browserLaunched = authentication;
            new androidx.browser.customtabs.CustomTabsIntent.Builder().build().launchUrl(this, url);
        } catch (android.content.ActivityNotFoundException ignored) {
            browserLaunched = false;
            if (authentication) {
                auth.cancel();
                notifyAuthCancelled();
            } else {
                showError();
            }
        }
    }

    private boolean nativeRoute(Uri url) {
        if (!sameOrigin(url)) return false;
        if ("/auth/native/manage".equals(url.getPath())) {
            openBrowser(origin.buildUpon().path("/account").clearQuery().fragment(null).build(), false);
            return true;
        }
        if (!"/auth/native/start".equals(url.getPath())) return false;
        if (PREVIEW) {
            Toast.makeText(this, R.string.preview_email_only, Toast.LENGTH_LONG).show();
            return true;
        }
        if (auth.busy()) return true;
        String provider = url.getQueryParameter("provider");
        if (url.getQueryParameterNames().size() != 1 || url.getQueryParameters("provider").size() != 1
                || !java.util.Arrays.asList("google", "apple", "facebook", "linkedin").contains(provider)) {
            notifyAuthCancelled();
            return true;
        }
        try {
            openBrowser(auth.begin(provider), true);
        } catch (Exception ignored) {
            auth.cancel();
            notifyAuthCancelled();
        }
        return true;
    }

    private void handleCallback(Intent intent) {
        Uri callback = intent == null ? null : intent.getData();
        if (PREVIEW || callback == null) return;
        if (auth.callback(callback)) {
            browserAway = false;
            browserLaunched = false;
        }
        intent.setData(null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleCallback(intent);
    }

    @Override
    protected void onStart() {
        super.onStart();
        auth.attach(authListener);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (!isOfflineNow()) {
            offlineModeForced = false;
        }
        if (browserAway && !auth.busy()) {
            browserAway = false;
            browserLaunched = false;
            auth.cancel();
            notifyAuthCancelled();
        }
    }

    @Override
    protected void onStop() {
        if (browserLaunched && !isChangingConfigurations()) browserAway = true;
        auth.detach(authListener);
        super.onStop();
    }

    private void route(Uri url) {
        if (nativeRoute(url)) return;
        if (sameOrigin(url)) {
            if (!isOfflineNow()) offlineModeForced = false;
            web.loadUrl(url.toString());
        } else if (safeHttps(url)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
            } catch (android.content.ActivityNotFoundException ignored) {
                showError();
            }
        }
    }

    private Vibrator getDeviceVibrator() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm == null ? null : vm.getDefaultVibrator();
        }
        return (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
    }

    private boolean isDndBlocking() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return false;
        int filter = nm.getCurrentInterruptionFilter();
        return filter == NotificationManager.INTERRUPTION_FILTER_NONE
                || filter == NotificationManager.INTERRUPTION_FILTER_ALARMS
                || filter == NotificationManager.INTERRUPTION_FILTER_PRIORITY;
    }

    private String getRingerModeLabel() {
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return "unknown";
        int mode = am.getRingerMode();
        if (mode == AudioManager.RINGER_MODE_SILENT) return "silent";
        if (mode == AudioManager.RINGER_MODE_VIBRATE) return "vibrate";
        return "normal";
    }

    private boolean isNotificationVolumeZero() {
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        return am != null && am.getStreamVolume(AudioManager.STREAM_NOTIFICATION) == 0;
    }

    private void maybeRequestNotificationPermission() {
        if (notificationRequested || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notificationRequested = true;
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQUEST_POST_NOTIFICATIONS);
        }
    }

    private boolean playLocalChimeWav() {
        MediaPlayer player = new MediaPlayer();
        try (AssetFileDescriptor afd = getResources().openRawResourceFd(R.raw.rest_chime)) {
            if (afd == null) {
                player.release();
                return playSystemNotificationFallback();
            }
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            player.setAudioAttributes(attrs);
            player.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            player.setOnCompletionListener(MediaPlayer::release);
            player.setOnErrorListener((mp, what, extra) -> {
                mp.release();
                return true;
            });
            player.prepare();
            player.start();
            return true;
        } catch (Exception ignored) {
            try {
                player.release();
            } catch (Exception ignored2) {
            }
            return playSystemNotificationFallback();
        }
    }

    private boolean playSystemNotificationFallback() {
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            Ringtone ringtone = uri == null ? null : RingtoneManager.getRingtone(getApplicationContext(), uri);
            if (ringtone != null) {
                ringtone.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
                ringtone.play();
                return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private boolean vibrateNotificationPattern() {
        try {
            Vibrator vibrator = getDeviceVibrator();
            if (vibrator == null || !vibrator.hasVibrator()) return false;
            VibrationEffect effect = VibrationEffect.createWaveform(RestTimerReceiver.VIBRATION_PATTERN, -1);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                VibrationAttributes attrs = new VibrationAttributes.Builder()
                        .setUsage(VibrationAttributes.USAGE_NOTIFICATION)
                        .build();
                vibrator.vibrate(effect, attrs);
            } else {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                vibrator.vibrate(effect, attrs);
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * Fires local foreground/preview audio & vibration while strictly respecting
     * Do Not Disturb, Ringer mode, Notification volume, and vibrator presence.
     */
    private String triggerLocalAlertWithReport(boolean sound, boolean vibrate) {
        boolean soundDelivered = false;
        boolean vibrateDelivered = false;
        JSONArray blocked = new JSONArray();

        boolean dnd = isDndBlocking();
        String ringer = getRingerModeLabel();
        boolean volZero = isNotificationVolumeZero();

        if (dnd) {
            blocked.put("dnd");
        } else if ("silent".equals(ringer)) {
            blocked.put("silent");
        } else {
            if (sound) {
                if ("vibrate".equals(ringer)) {
                    blocked.put("vibrate_mode");
                } else if (volZero) {
                    blocked.put("volume_zero");
                } else {
                    soundDelivered = playLocalChimeWav();
                }
            }
            if (vibrate) {
                Vibrator vib = getDeviceVibrator();
                if (vib == null || !vib.hasVibrator()) {
                    blocked.put("no_vibrator");
                } else {
                    vibrateDelivered = vibrateNotificationPattern();
                }
            }
        }

        JSONObject result = new JSONObject();
        try {
            result.put("soundRequested", sound);
            result.put("soundDelivered", soundDelivered);
            result.put("vibrateRequested", vibrate);
            result.put("vibrateDelivered", vibrateDelivered);
            result.put("blockedReasons", blocked);
        } catch (Exception ignored) {
        }
        return result.toString();
    }

    private String buildRestAlertStatusJson(boolean sound, boolean vibrate) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        AlarmManager alarms = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        boolean notificationsEnabled = nm == null || nm.areNotificationsEnabled();
        boolean postGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        boolean channelBlocked = false;
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = nm.getNotificationChannel(RestTimerReceiver.channelIdFor(sound, vibrate));
            if (ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                channelBlocked = true;
            }
        }
        boolean exactAllowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                || (alarms != null && alarms.canScheduleExactAlarms());
        Vibrator vib = getDeviceVibrator();
        boolean hasVibrator = vib != null && vib.hasVibrator();

        JSONObject json = new JSONObject();
        try {
            json.put("platform", "android");
            json.put("notificationsEnabled", notificationsEnabled);
            json.put("postNotificationsGranted", postGranted);
            json.put("channelBlocked", channelBlocked);
            json.put("dndBlocking", isDndBlocking());
            json.put("ringerMode", getRingerModeLabel());
            json.put("notificationVolumeZero", isNotificationVolumeZero());
            json.put("hasVibrator", hasVibrator);
            json.put("exactAlarmsAllowed", exactAllowed);
        } catch (Exception ignored) {
        }
        return json.toString();
    }

    /** Tightly scoped non-token JS interface for rest-timer audio/vibration/background notifications only. */
    private final class RestAlertBridge {
        @JavascriptInterface
        public String getRestAlertStatus(boolean sound, boolean vibrate) {
            return buildRestAlertStatusJson(sound, vibrate);
        }

        @JavascriptInterface
        public String previewRestAlert(boolean sound, boolean vibrate) {
            return triggerLocalAlertWithReport(sound, vibrate);
        }

        @JavascriptInterface
        public String triggerForegroundRestAlert(String key, boolean sound, boolean vibrate) {
            if (!RestTimerReceiver.state(MainActivity.this).claimForeground(key)) {
                JSONObject already = new JSONObject();
                try {
                    already.put("soundRequested", sound);
                    already.put("soundDelivered", false);
                    already.put("vibrateRequested", vibrate);
                    already.put("vibrateDelivered", false);
                    already.put("alreadyAlerted", true);
                    already.put("blockedReasons", new JSONArray());
                } catch (Exception ignored) {
                }
                return already.toString();
            }
            // The WebView can keep ticking behind the lock screen while the
            // countdown service runs. Use the system notification in that case.
            if (!resumed) {
                Log.i("ForteRest", "Background WebView claimed expiry");
                runOnUiThread(() -> {
                    try {
                        RestTimerReceiver.postCompletion(MainActivity.this, sound, vibrate, null, null);
                    } finally {
                        RestAlarm.stop(MainActivity.this);
                    }
                });
                return "{\"notificationRequested\":true}";
            }
            Log.i("ForteRest", "Foreground WebView claimed expiry");
            runOnUiThread(() -> RestAlarm.stop(MainActivity.this));
            return triggerLocalAlertWithReport(sound, vibrate);
        }

        @JavascriptInterface
        public void scheduleRestTimer(String key, long triggerAtMs, boolean sound, boolean vibrate, String title, String body) {
            if (!sound && !vibrate) {
                cancelRestTimer();
                return;
            }
            // Focus can replay the last running snapshot just before the JS expiry tick.
            if (triggerAtMs <= System.currentTimeMillis()) return;
            long generation = RestTimerReceiver.state(MainActivity.this).arm(key);
            if (generation == 0) return;
            runOnUiThread(() -> {
                maybeRequestNotificationPermission();
                RestAlarm.schedule(MainActivity.this, key, generation, triggerAtMs, sound, vibrate,
                        title, body, getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED));
            });
        }

        @JavascriptInterface
        public void cancelRestTimer() {
            RestTimerReceiver.state(MainActivity.this).cancel();
            runOnUiThread(() -> RestAlarm.stop(MainActivity.this));
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    notificationRequested = true;
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQUEST_POST_NOTIFICATIONS);
                } else {
                    openNotificationSettings();
                }
            });
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    startActivity(intent);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void openExactAlarmSettings() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    try {
                        Intent intent = new Intent(
                                Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                Uri.parse("package:" + getPackageName())
                        );
                        startActivity(intent);
                    } catch (Exception ignored) {
                    }
                }
            });
        }
    }

    private void createWebView() {
        web = new WebView(this);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        content.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        if (offlineByChoice) web.setNetworkAvailable(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // The hosted account and social buttons recognize the ForteAndroid/1.x client.
        settings.setUserAgentString(settings.getUserAgentString() + " ForteAndroid/" + BuildConfig.VERSION_NAME);
        settings.setSupportMultipleWindows(true);
        try {
            ServiceWorkerController swc = ServiceWorkerController.getInstance();
            swc.getServiceWorkerWebSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
            swc.setServiceWorkerClient(new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    WebResourceResponse bundled = interceptSameOriginAsset(
                            request.getUrl(),
                            request.isForMainFrame(),
                            request.getMethod()
                    );
                    if (bundled != null) return bundled;
                    if (blocked(request.getUrl())) return unavailable();
                    return super.shouldInterceptRequest(request);
                }
            });
        } catch (Exception ignored) {
            // Older/custom WebView implementation without ServiceWorkerController.
        }
        web.addJavascriptInterface(new RestAlertBridge(), "ForteNativeAlerts");
        web.addJavascriptInterface(new RoutineFiles(), "ForteRoutineFiles");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (offlineByChoice) {
                    if (request.isForMainFrame() && request.hasGesture() && sameOrigin(url)) connect.performClick();
                    return true;
                }
                if (request.isForMainFrame() && nativeRoute(url)) return true;
                if (sameOrigin(url)) {
                    if (!isOfflineNow() && !"/offline-app".equals(url.getPath())) {
                        offlineModeForced = false;
                    }
                    return false;
                }
                if (request.isForMainFrame()) route(url);
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (request.isForMainFrame() && offlineModeForced && "data".equals(url.getScheme())) return null;
                if (!safeHttps(url)) {
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                WebResourceResponse bundled = interceptSameOriginAsset(url, request.isForMainFrame(), request.getMethod());
                if (bundled != null) return bundled;
                if (blocked(url)) return unavailable();
                return null;
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                familyChallenge(view, handler, host, realm);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                Uri parsed = Uri.parse(url);
                if (sameOrigin(parsed) && !"/offline-app".equals(parsed.getPath())) {
                    lastPage = url;
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (view == web) openingHome = false;
                supportRoutineFiles(view);
                if (view == web && FAMILY && view.getUrl() != null) {
                    Uri page = Uri.parse(view.getUrl());
                    if (sameOrigin(page) && !"/offline-app".equals(page.getPath()) && !offlineByChoice && !isOfflineNow()) {
                        offlineActions.setVisibility(View.GONE);
                        if (challenge == null) passwordAttempts = 0;
                    }
                }
                CookieManager.getInstance().flush();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (url != null && sameOrigin(Uri.parse(url))) {
                    CookieManager.getInstance().flush();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError failure) {
                if (request.isForMainFrame() && "data".equals(request.getUrl().getScheme())) {
                    showError();
                } else if (request.isForMainFrame()) {
                    loadBundledOfflineApp();
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (FAMILY && view == web && sameOrigin(request.getUrl()) && response.getStatusCode() == 401
                        && response.getResponseHeaders() != null && response.getResponseHeaders().keySet().stream()
                        .noneMatch(name -> "WWW-Authenticate".equalsIgnoreCase(name))) {
                    // Forte requires a session. The family password already passed.
                    passwordAttempts = 0;
                    return;
                }
                if (!request.isForMainFrame() || view != web) return;
                if (response.getStatusCode() >= 500 && !offlineByChoice) showError();
                if (FAMILY && sameOrigin(request.getUrl()) && response.getStatusCode() == 401
                        && challenge == null && !offlineByChoice && response.getResponseHeaders() != null) {
                    for (Map.Entry<String, String> header : response.getResponseHeaders().entrySet()) {
                        if ("WWW-Authenticate".equalsIgnoreCase(header.getKey())
                                && "Basic realm=\"restricted\"".equalsIgnoreCase(header.getValue())) {
                            workOffline();
                            break;
                        }
                    }
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                content.removeView(view);
                web = null;
                if (challenge != null) challenge.cancel();
                view.destroy();
                showError();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (view != web || !onRoutinesPage() || routineInput != null
                        || params.getMode() != FileChooserParams.MODE_OPEN) return false;
                routineInput = callback;
                try {
                    pickRoutine.launch(new String[]{"application/json", "text/json", "text/plain"});
                } catch (RuntimeException unavailable) {
                    routineInput = null;
                    callback.onReceiveValue(null);
                    fileError();
                }
                return true;
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, android.os.Message message) {
                if (!gesture) return false;
                WebView popup = new WebView(MainActivity.this);
                popup.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView ignored, WebResourceRequest request) {
                        route(request.getUrl());
                        popup.destroy();
                        return true;
                    }
                });
                ((WebView.WebViewTransport) message.obj).setWebView(popup);
                message.sendToTarget();
                return true;
            }
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        String currentPage = web == null ? null : web.getUrl();
        if (currentPage != null) {
            Uri currentUri = Uri.parse(currentPage);
            if (sameOrigin(currentUri) && !"/offline-app".equals(currentUri.getPath())) {
                lastPage = currentPage;
            }
        }
        state.putString("origin", BuildConfig.FORTE_ORIGIN);
        state.putBoolean("offlineByChoice", offlineByChoice);
        state.putString("lastPage", lastPage);
        state.putBoolean("browserAway", browserAway || browserLaunched);
        state.putBoolean("browserLaunched", browserLaunched);
        if (web != null) web.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onPause() {
        resumed = false;
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (routineInput != null) routineInput.onReceiveValue(null);
        routineInput = null;
        routineOutput = null;
        if (archive != null) archive.dismiss();
        if (challenge != null) challenge.cancel();
        if (web != null) {
            content.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
