package com.lewdoherz.forte;

import java.io.IOException;

/** Decisions shared by WebView navigation and service-worker interception. */
final class OfflineShell {
    private OfflineShell() {}

    enum Route { WEB, PACKAGED, LOCAL_ONLY }

    static Route route(boolean sameOrigin, boolean mainFrame, String method, String path,
                       String query, boolean manualChoiceEnabled, boolean gesture) {
        if (!sameOrigin || !mainFrame || !"GET".equalsIgnoreCase(method)
                || !"/offline-app".equals(path)) return Route.WEB;

        // Opening the dashboard during an outage must allow automatic sync later.
        if (query == null || query.isEmpty() || query.matches("resume=[a-zA-Z0-9_-]+")) {
            return Route.PACKAGED;
        }
        if (manualChoiceEnabled && gesture && "mode=local".equals(query)) return Route.LOCAL_ONLY;
        return Route.WEB;
    }

    static boolean useBundledDocument(boolean mainFrame, String path, boolean offlineRoute) {
        // Never substitute the APK document for a worker's fetch or a Next data request.
        return mainFrame && ("/offline-app".equals(path) || offlineRoute);
    }

    // setNetworkAvailable overrides Chromium's connectivity detection beyond
    // the lifetime of a document. Only the manually selected page is offline.
    // Native request blocking remains in force until Connect. A new document
    // uses Android's normal network events without an artificial online event.
    private static final String LOCAL_MODE =
            "<script>Object.defineProperty(navigator,'onLine',{get:()=>false});"
            + "window.addEventListener('online',e=>e.stopImmediatePropagation(),true)</script>";

    static String document(String html, boolean manual) throws IOException {
        if (!manual) return html;
        int head = html.indexOf("<head>");
        if (head < 0) throw new IOException("Missing offline document head");
        int start = head + "<head>".length();
        return html.substring(0, start) + LOCAL_MODE + html.substring(start);
    }
}
