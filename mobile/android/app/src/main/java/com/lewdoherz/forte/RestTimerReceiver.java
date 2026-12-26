package com.lewdoherz.forte;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.net.Uri;
import android.util.Log;

public final class RestTimerReceiver extends BroadcastReceiver {
    public static final int NOTIFICATION_ID = 4102;
    public static final String EXTRA_KEY = "key";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_SOUND = "sound";
    public static final String EXTRA_VIBRATE = "vibrate";
    static final String EXTRA_GENERATION = "generation";
    static final String EXTRA_DEADLINE = "deadline";
    public static final long[] VIBRATION_PATTERN = new long[]{0, 220, 100, 260};

    private static final String PREFS_NAME = "forte_rest_timer_state";
    private static final String PREF_LAST_ALERTED_KEY = "last_alerted_key";
    private static final String PREF_ACTIVE_KEY = "active_key";
    private static final String PREF_GENERATION = "generation";
    private static RestTimerState state;

    static synchronized RestTimerState state(Context context) {
        if (state == null) {
            SharedPreferences prefs = context.getApplicationContext()
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            state = new RestTimerState(
                    prefs.getLong(PREF_GENERATION, 0),
                    prefs.getString(PREF_ACTIVE_KEY, null),
                    prefs.getString(PREF_LAST_ALERTED_KEY, null),
                    (generation, active, last) -> prefs.edit()
                            .putLong(PREF_GENERATION, generation)
                            .putString(PREF_ACTIVE_KEY, active)
                            .putString(PREF_LAST_ALERTED_KEY, last)
                            .apply());
        }
        return state;
    }

    public static String channelIdFor(boolean sound, boolean vibrate) {
        if (sound && vibrate) return "forte_rest_sv_v2";
        if (sound) return "forte_rest_s_v2";
        if (vibrate) return "forte_rest_v_v2";
        return "forte_rest_quiet_v2";
    }

    public static Uri localChimeUri(Context context) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.rest_chime);
    }

    public static void ensureChannels(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        // Clean up superseded v1 channels that used default ringtone + USAGE_ALARM.
        for (String legacy : new String[]{"forte_rest_sv_v1", "forte_rest_s_v1", "forte_rest_v_v1", "forte_rest_quiet_v1"}) {
            if (manager.getNotificationChannel(legacy) != null) {
                manager.deleteNotificationChannel(legacy);
            }
        }

        Uri soundUri = localChimeUri(context);
        // USAGE_NOTIFICATION respects the phone's Notification volume, Ringer mode, and Do Not Disturb.
        AudioAttributes audio = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        createChannel(manager, channelIdFor(true, true), "Rest timer (sound & vibration)", soundUri, audio, true);
        createChannel(manager, channelIdFor(true, false), "Rest timer (sound only)", soundUri, audio, false);
        createChannel(manager, channelIdFor(false, true), "Rest timer (vibration only)", null, null, true);
        createChannel(manager, channelIdFor(false, false), "Rest timer (silent)", null, null, false);
    }

    private static void createChannel(
            NotificationManager manager,
            String id,
            String name,
            Uri sound,
            AudioAttributes audio,
            boolean vibrate
    ) {
        if (manager.getNotificationChannel(id) != null) return;
        NotificationChannel channel = new NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.enableVibration(vibrate);
        if (vibrate) channel.setVibrationPattern(VIBRATION_PATTERN);
        if (sound != null) channel.setSound(sound, audio);
        else channel.setSound(null, null);
        manager.createNotificationChannel(channel);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        deliver(context, intent, "alarm");
    }

    static void deliver(Context context, Intent intent, String source) {
        String key = intent.getStringExtra(EXTRA_KEY);
        long generation = intent.getLongExtra(EXTRA_GENERATION, 0);
        if (!state(context).claimScheduled(key, generation)) return;
        long delay = System.currentTimeMillis() - intent.getLongExtra(EXTRA_DEADLINE, 0);
        Log.i("ForteRest", source + " claimed expiry, offsetMs=" + delay);
        try {
            postCompletion(context, intent.getBooleanExtra(EXTRA_SOUND, true),
                    intent.getBooleanExtra(EXTRA_VIBRATE, true),
                    intent.getStringExtra(EXTRA_TITLE), intent.getStringExtra(EXTRA_BODY));
        } finally {
            RestAlarm.stop(context);
        }
    }

    static void postCompletion(Context context, boolean sound, boolean vibrate, String title, String body) {
        if (!sound && !vibrate) return;
        if (title == null || title.isEmpty()) title = context.getString(R.string.rest_finished);
        if (body == null || body.isEmpty()) body = context.getString(R.string.rest_ready);

        ensureChannels(context);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return;

        String channelId = channelIdFor(sound, vibrate);
        Notification.Builder builder = new Notification.Builder(context, channelId);

        builder.setSmallIcon(R.drawable.ic_forte)
                .setContentTitle(title)
                .setContentText(body)
                .setAutoCancel(true)
                .setTimeoutAfter(60_000)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(openForte(context));

        try {
            manager.notify(NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS denied on Android 13+; Settings diagnostics guide the user.
        }
    }

    static PendingIntent openForte(Context context) {
        Intent launch = new Intent(context, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE);
    }
}
