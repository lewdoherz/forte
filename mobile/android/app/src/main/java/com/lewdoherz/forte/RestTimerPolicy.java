package com.lewdoherz.forte;

final class RestTimerPolicy {
    // Includes all built-in durations (up to five minutes) and extensions.
    // Longer custom rests retain the existing system alarm without a long CPU lock.
    private static final long MAX_COUNTDOWN_MS = 10 * 60_000L;

    private RestTimerPolicy() {}

    static boolean supportsCountdown(String manufacturer, String brand) {
        return "Xiaomi".equalsIgnoreCase(manufacturer) || "Redmi".equalsIgnoreCase(brand)
                || "POCO".equalsIgnoreCase(brand);
    }

    static boolean bounded(long remaining) {
        return remaining > 0 && remaining <= MAX_COUNTDOWN_MS;
    }

    static boolean waitForDeadline(long remaining, long remainingBudget) {
        return bounded(remaining) && remaining <= remainingBudget;
    }
}
