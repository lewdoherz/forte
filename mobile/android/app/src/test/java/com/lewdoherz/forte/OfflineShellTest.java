package com.lewdoherz.forte;

import java.io.IOException;
import org.junit.Test;

import static com.lewdoherz.forte.OfflineShell.Route.*;
import static org.junit.Assert.*;

public class OfflineShellTest {
    private static final String PATH = "/offline-app";
    private static final String HTML = "<html><head><script src='start.js'></script></head></html>";

    @Test public void signedInOfflineLinkUsesBundleWithoutPinningNetworkState() {
        assertEquals(PACKAGED, OfflineShell.route(true, true, "GET", PATH, null, true, true));
        assertEquals(PACKAGED, OfflineShell.route(true, true, "GET", PATH, "", false, false));
        assertEquals(PACKAGED, OfflineShell.route(true, true, "GET", PATH, "resume=local-abc_123", true, false));
    }

    @Test public void onlyExplicitChoiceLocksThePageOffline() {
        assertEquals(LOCAL_ONLY, OfflineShell.route(true, true, "GET", PATH, "mode=local", true, true));
        assertEquals(WEB, OfflineShell.route(true, true, "GET", PATH, "mode=local", true, false));
        assertEquals(WEB, OfflineShell.route(true, true, "GET", PATH, "mode=local", false, true));
    }

    @Test public void unrelatedRequestsStayWithWebView() {
        assertEquals(WEB, OfflineShell.route(false, true, "GET", PATH, null, true, true));
        assertEquals(WEB, OfflineShell.route(true, false, "GET", PATH, null, true, true));
        assertEquals(WEB, OfflineShell.route(true, true, "POST", PATH, null, true, true));
        assertEquals(WEB, OfflineShell.route(true, true, "GET", "/sign-in", null, true, true));
        assertEquals(WEB, OfflineShell.route(true, true, "GET", PATH, "resume=x&mode=local", true, true));
    }

    @Test public void warmFetchNeverReceivesPackagedHtml() {
        assertFalse(OfflineShell.useBundledDocument(false, PATH, false));
        assertFalse(OfflineShell.useBundledDocument(false, PATH, true));
        assertTrue(OfflineShell.useBundledDocument(true, PATH, false));
        assertTrue(OfflineShell.useBundledDocument(true, "/workout", true));
        assertFalse(OfflineShell.useBundledDocument(true, "/", false));
    }

    @Test public void manualModeIsScopedToOneDocumentBeforeApplicationStartup() throws IOException {
        String local = OfflineShell.document(HTML, true);
        assertTrue(local.contains("get:()=>false"));
        assertTrue(local.indexOf("navigator") < local.indexOf("start.js"));
        assertEquals(HTML, OfflineShell.document(HTML, false));
    }

    @Test(expected = IOException.class)
    public void invalidLocalDocumentCannotStartAsOnline() throws IOException {
        OfflineShell.document("<body/>", true);
    }
}
