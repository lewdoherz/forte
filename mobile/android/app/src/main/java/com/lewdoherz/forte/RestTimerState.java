package com.lewdoherz.forte;

/**
 * One active rest across the WebView, service and alarm receiver. All three
 * run in the app process, but WebView calls arrive on a separate thread.
 */
final class RestTimerState {
    interface Store {
        void save(long generation, String activeKey, String lastAlertedKey);
    }

    private final Store store;
    private long generation;
    private String activeKey;
    private String lastAlertedKey;

    RestTimerState(long generation, String activeKey, String lastAlertedKey, Store store) {
        this.generation = generation;
        this.activeKey = activeKey;
        this.lastAlertedKey = lastAlertedKey;
        this.store = store;
    }

    // A repeated arm can change sound/vibration without changing the deadline.
    // Give it a new generation so an already queued broadcast cannot win.
    synchronized long arm(String key) {
        if (key == null || key.isEmpty() || key.equals(lastAlertedKey)) return 0;
        activeKey = key;
        store.save(++generation, activeKey, lastAlertedKey);
        return generation;
    }

    synchronized void cancel() {
        if (activeKey == null) return;
        activeKey = null;
        store.save(generation, null, lastAlertedKey);
    }

    synchronized boolean current(String key, long expected) {
        return expected != 0 && expected == generation && activeKey != null && activeKey.equals(key);
    }

    synchronized boolean claimScheduled(String key, long expected) {
        if (!current(key, expected)) return false;
        return claim(key);
    }

    synchronized boolean claimForeground(String key) {
        // The existing web client cancels the alarm before reporting expiry.
        // Shortening a rest past zero can also complete without a new alarm.
        if (activeKey != null && !activeKey.equals(key)) return false;
        return claim(key);
    }

    private boolean claim(String key) {
        if (key == null || key.isEmpty() || key.equals(lastAlertedKey)) return false;
        activeKey = null;
        lastAlertedKey = key;
        store.save(generation, null, lastAlertedKey);
        return true;
    }
}
