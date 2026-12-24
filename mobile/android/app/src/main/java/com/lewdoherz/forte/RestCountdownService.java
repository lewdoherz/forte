package com.lewdoherz.forte;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

/**
 * HyperOS froze the training process across exact alarm deadlines. Keep a visible
 * countdown only during an active rest, with one native callback independent of
 * both the broadcast queue and the WebView. Never keep the display awake.
 */
public final class RestCountdownService extends Service {
    private static final String CHANNEL = "forte_rest_countdown_v1";
    private static final int COUNTDOWN_ID = 4105;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock lock;

    static void update(Context context, Intent timer, boolean visible) {
        if (!RestTimerPolicy.supportsCountdown(Build.MANUFACTURER, Build.BRAND)) return;
        long remaining = timer.getLongExtra(RestTimerReceiver.EXTRA_DEADLINE, 0) - System.currentTimeMillis();
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!visible || !RestTimerPolicy.bounded(remaining) || manager == null
                || !manager.areNotificationsEnabled()) {
            stop(context);
            return;
        }

        String completionId = RestTimerReceiver.channelIdFor(
                timer.getBooleanExtra(RestTimerReceiver.EXTRA_SOUND, true),
                timer.getBooleanExtra(RestTimerReceiver.EXTRA_VIBRATE, true));
        NotificationChannel completion = manager.getNotificationChannel(completionId);
        if (completion == null || completion.getImportance() == NotificationManager.IMPORTANCE_NONE) {
            stop(context);
            return;
        }
        NotificationChannel channel = new NotificationChannel(CHANNEL,
                context.getString(R.string.rest_countdown), NotificationManager.IMPORTANCE_LOW);
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
        NotificationChannel countdown = manager.getNotificationChannel(CHANNEL);
        if (countdown == null || countdown.getImportance() == NotificationManager.IMPORTANCE_NONE) {
            stop(context);
            return;
        }
        try {
            // Only start from a visible activity and promote immediately in onStartCommand.
            // A rapid Skip may stop a pending start before promotion. startForegroundService
            // would impose a promotion deadline even for that canceled start.
            context.startService(new Intent(context, RestCountdownService.class)
                    .putExtras(timer));
        } catch (IllegalStateException | SecurityException denied) {
            // The activity may have gone into the background during set completion.
            Log.w("ForteRest", "Countdown unavailable. Keeping the scheduled alarm.");
            stop(context);
        }
    }

    static void stop(Context context) {
        if (RestTimerPolicy.supportsCountdown(Build.MANUFACTURER, Build.BRAND)) {
            context.stopService(new Intent(context, RestCountdownService.class));
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || !RestTimerReceiver.state(this).current(
                intent.getStringExtra(RestTimerReceiver.EXTRA_KEY),
                intent.getLongExtra(RestTimerReceiver.EXTRA_GENERATION, 0))) {
            stopSelfResult(startId);
            return START_NOT_STICKY;
        }
        clearCountdown();
        long deadline = intent.getLongExtra(RestTimerReceiver.EXTRA_DEADLINE, 0);
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_forte)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setContentTitle(getString(R.string.rest_countdown))
                .setContentIntent(RestTimerReceiver.openForte(this))
                .setWhen(deadline)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setOnlyAlertOnce(true)
                .setOngoing(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        try {
            startForeground(COUNTDOWN_ID, builder.build());
        } catch (IllegalStateException | SecurityException denied) {
            Log.w("ForteRest", "Cannot promote countdown. Keeping the scheduled alarm.");
            stopSelfResult(startId);
            return START_NOT_STICKY;
        }

        Log.i("ForteRest", "Foreground countdown started");
        long remaining = deadline - System.currentTimeMillis();
        long limit = SystemClock.elapsedRealtime() + remaining + 1_000;
        if (RestTimerPolicy.bounded(remaining)) {
            // Handler time pauses during CPU sleep. A timed partial lock covers
            // just this rest and expires even if cleanup is interrupted.
            try {
                PowerManager power = getSystemService(PowerManager.class);
                lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "forte:rest-countdown");
                lock.setReferenceCounted(false);
                lock.acquire(remaining + 1_000);
            } catch (SecurityException denied) {
                Log.w("ForteRest", "CPU wake lock denied. Keeping the scheduled alarm.");
            }
        }
        checkDeadline(intent, deadline, limit, startId);
        return START_NOT_STICKY;
    }

    private void checkDeadline(Intent intent, long deadline, long limit, int startId) {
        long remaining = deadline - System.currentTimeMillis();
        if (RestTimerPolicy.waitForDeadline(remaining, limit - SystemClock.elapsedRealtime())) {
            handler.postDelayed(() -> checkDeadline(intent, deadline, limit, startId), remaining);
            return;
        }
        try {
            // If the wall clock moved back, the RTC alarm still owns the deadline.
            if (remaining <= 0) RestTimerReceiver.deliver(this, intent, "countdown");
        } finally {
            clearCountdown();
            stopSelfResult(startId);
        }
    }

    private void clearCountdown() {
        handler.removeCallbacksAndMessages(null);
        if (lock != null && lock.isHeld()) lock.release();
        lock = null;
    }

    @Override
    public void onDestroy() {
        clearCountdown();
        Log.i("ForteRest", "Foreground countdown stopped");
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
