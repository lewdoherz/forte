package com.lewdoherz.forte;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Android operations run on the main looper, including receiver and service callbacks. */
final class RestAlarm {
    private static final int REQUEST_CODE = 4104;

    private RestAlarm() {}

    static void schedule(Context context, String key, long generation, long deadline, boolean sound,
                         boolean vibrate, String title, String body, boolean visible) {
        if (!RestTimerReceiver.state(context).current(key, generation)) return;
        Intent timer = new Intent(context, RestTimerReceiver.class)
                .addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
                .putExtra(RestTimerReceiver.EXTRA_KEY, key)
                .putExtra(RestTimerReceiver.EXTRA_GENERATION, generation)
                .putExtra(RestTimerReceiver.EXTRA_DEADLINE, deadline)
                .putExtra(RestTimerReceiver.EXTRA_SOUND, sound)
                .putExtra(RestTimerReceiver.EXTRA_VIBRATE, vibrate)
                .putExtra(RestTimerReceiver.EXTRA_TITLE, title)
                .putExtra(RestTimerReceiver.EXTRA_BODY, body);
        if (deadline <= System.currentTimeMillis()) {
            RestTimerReceiver.deliver(context, timer, "due at scheduling");
            return;
        }

        RestTimerReceiver.ensureChannels(context);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (notifications != null) notifications.cancel(RestTimerReceiver.NOTIFICATION_ID);

        // Never rewrite the extras of an alarm already in transit on HyperOS.
        PendingIntent alarm = PendingIntent.getBroadcast(context, REQUEST_CODE, timer,
                PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        if (manager != null) scheduleAlarm(manager, deadline, alarm);

        // Keep the system alarm even when the additional timer is running. It
        // survives process loss and is independent of the service's Handler.
        RestCountdownService.update(context, timer, visible);
    }

    private static void scheduleAlarm(AlarmManager manager, long deadline, PendingIntent alarm) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()) {
            try {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadline, alarm);
                return;
            } catch (SecurityException ignored) {
                // Exact alarm access was revoked between checking and scheduling.
            }
        }
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadline, alarm);
    }

    static void stop(Context context) {
        PendingIntent alarm = PendingIntent.getBroadcast(context, REQUEST_CODE,
                new Intent(context, RestTimerReceiver.class),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (alarm != null) {
            AlarmManager manager = context.getSystemService(AlarmManager.class);
            if (manager != null) manager.cancel(alarm);
            alarm.cancel();
        }
        RestCountdownService.stop(context);
    }
}
