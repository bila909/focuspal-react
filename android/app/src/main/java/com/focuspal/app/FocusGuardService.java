package com.focuspal.app;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class FocusGuardService extends Service {

    public static final String ACTION_START = "com.focuspal.app.ACTION_START_GUARD";
    public static final String ACTION_STOP = "com.focuspal.app.ACTION_STOP_GUARD";

    private static final String CHANNEL_RUNNING = "focus_guard_running";
    private static final String CHANNEL_ALERT = "focus_guard_alert";
    private static final int NOTIFICATION_ID_RUNNING = 1001;
    private static final int NOTIFICATION_ID_ALERT = 1002;
    private static final long POLL_INTERVAL_MS = 600L;

    private static final Set<String> IGNORED_SYSTEM_PACKAGES = new HashSet<>(
        Arrays.asList(
            "com.android.systemui",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller"
        )
    );

    private final Handler handler = new Handler(Looper.getMainLooper());
    private long lastUsageQueryMs = 0L;

    private final Runnable monitorRunnable = new Runnable() {
        @Override
        public void run() {
            if (!FocusGuardState.isFocusActive) {
                stopSelfCleanly();
                return;
            }
            checkFocusIntegrity();
            if (FocusGuardState.isFocusActive) {
                handler.postDelayed(this, POLL_INTERVAL_MS);
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        lastUsageQueryMs = Math.max(FocusGuardState.sessionStartTimeMs, System.currentTimeMillis() - 1000L);
        Notification notification = buildRunningNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID_RUNNING,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            );
        } else {
            startForeground(NOTIFICATION_ID_RUNNING, notification);
        }

        handler.removeCallbacks(monitorRunnable);
        handler.postDelayed(monitorRunnable, POLL_INTERVAL_MS);
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(monitorRunnable);
        super.onDestroy();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (FocusGuardState.isFocusActive) {
            FocusGuardState.isFocusActive = false;
            FocusGuardState.recordInterruption(this, "app_closed", "");
            FocusGuardState.restoreDnd(this);
            showCancelledNotification("");
        }
        stopSelfCleanly();
        super.onTaskRemoved(rootIntent);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void checkFocusIntegrity() {
        long now = System.currentTimeMillis();

        // Let the timer finish normally if time already ran out
        if (FocusGuardState.focusEndTimeMs > 0 && now >= FocusGuardState.focusEndTimeMs) {
            return;
        }

        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        boolean screenOn = pm == null || pm.isInteractive();
        boolean locked = km != null && km.isKeyguardLocked();

        // Turning off or locking the phone to study must NOT cancel the session
        if (!screenOn || locked) {
            return;
        }

        // Check if Screen Pinning became active, or was unpinned mid-session
        ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) {
            int lockState = am.getLockTaskModeState();
            if (lockState != ActivityManager.LOCK_TASK_MODE_NONE) {
                FocusGuardState.wasPinned = true;
            } else if (FocusGuardState.wasPinned && now > FocusGuardState.pinPromptGraceUntilMs) {
                if (!FocusGuardState.isActivityForeground) {
                    triggerViolation("unpinned", "");
                    return;
                }
            }
        }

        // 1. Primary detection: UsageStatsManager detects exact foreground app opened
        if (FocusGuardState.hasUsagePermission(this)) {
            String openedPackage = detectOtherForegroundPackage(now);
            if (openedPackage != null) {
                String appLabel = FocusGuardState.resolveAppLabel(this, openedPackage);
                triggerViolation("opened_other_app", appLabel);
                return;
            }
        }

        // 2. Fallback detection: user left FocusPal while screen is on & unlocked
        if (!FocusGuardState.isActivityForeground
            && now > FocusGuardState.pinPromptGraceUntilMs
            && FocusGuardState.activityBackgroundedAtMs > 0
            && (now - FocusGuardState.activityBackgroundedAtMs) > 1200L) {
            triggerViolation("left_app", "");
        }
    }

    @Nullable
    private String detectOtherForegroundPackage(long now) {
        UsageStatsManager usm = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
        if (usm == null) return null;

        long from = Math.max(FocusGuardState.sessionStartTimeMs, lastUsageQueryMs - 2000L);
        UsageEvents events = usm.queryEvents(from, now);
        if (events == null) return null;

        UsageEvents.Event event = new UsageEvents.Event();
        String latestOtherPackage = null;
        long latestEventTime = lastUsageQueryMs;

        while (events.hasNextEvent()) {
            events.getNextEvent(event);
            int type = event.getEventType();
            boolean isForegroundEvent = type == UsageEvents.Event.MOVE_TO_FOREGROUND
                || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    && type == UsageEvents.Event.ACTIVITY_RESUMED);

            if (!isForegroundEvent || event.getTimeStamp() <= FocusGuardState.sessionStartTimeMs) {
                continue;
            }

            if (event.getTimeStamp() > latestEventTime) {
                latestEventTime = event.getTimeStamp();
            }

            String pkg = event.getPackageName();
            if (pkg == null || pkg.equals(getPackageName())) {
                latestOtherPackage = null;
                continue;
            }

            if (IGNORED_SYSTEM_PACKAGES.contains(pkg)) {
                continue;
            }

            // Ignore brief launcher/system transition during screen-pinning prompt
            if (now <= FocusGuardState.pinPromptGraceUntilMs) {
                continue;
            }

            latestOtherPackage = pkg;
        }

        lastUsageQueryMs = latestEventTime;
        return latestOtherPackage;
    }

    private void triggerViolation(String reason, String appName) {
        if (!FocusGuardState.isFocusActive) return;
        FocusGuardState.isFocusActive = false;

        FocusGuardState.recordInterruption(this, reason, appName);
        FocusGuardState.restoreDnd(this);

        FocusGuardPlugin plugin = FocusGuardState.getPlugin();
        if (plugin != null) {
            Activity activity = plugin.getActivity();
            FocusGuardState.stopLockTaskSafely(activity);
            plugin.notifyInterrupted(reason, appName);
        }

        showCancelledNotification(appName);

        // If Display Over Other Apps permission is granted, pull user back to Failed screen
        if (Settings.canDrawOverlays(this)) {
            Intent backIntent = new Intent(this, MainActivity.class);
            backIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            try {
                startActivity(backIntent);
            } catch (Exception ignored) {}
        }

        stopSelfCleanly();
    }

    private void stopSelfCleanly() {
        handler.removeCallbacks(monitorRunnable);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel running = new NotificationChannel(
            CHANNEL_RUNNING,
            "Sesi Fokus Berjalan",
            NotificationManager.IMPORTANCE_LOW
        );
        running.setDescription("Menjaga sesi fokus tetap aktif dan memantau aplikasi lain.");
        nm.createNotificationChannel(running);

        NotificationChannel alert = new NotificationChannel(
            CHANNEL_ALERT,
            "Peringatan Sesi Dibatalkan",
            NotificationManager.IMPORTANCE_HIGH
        );
        alert.setDescription("Notifikasi saat sesi fokus dibatalkan karena membuka aplikasi lain.");
        nm.createNotificationChannel(alert);
    }

    private Notification buildRunningNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_RUNNING)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("FocusPal sedang fokus")
            .setContentText("Notifikasi dibungkam. Jangan buka aplikasi lain!")
            .setOngoing(true)
            .setContentIntent(pi)
            .build();
    }

    private void showCancelledNotification(String appName) {
        if (!FocusGuardState.hasNotificationPermission(this)) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            this,
            1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String body = (appName != null && !appName.isEmpty())
            ? "Kamu membuka " + appName + ". Timer dibatalkan dan tidak dapat hadiah."
            : "Kamu keluar dari FocusPal. Timer dibatalkan dan tidak dapat hadiah.";

        Notification alert = new NotificationCompat.Builder(this, CHANNEL_ALERT)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Sesi Fokus Dibatalkan 😢")
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build();

        nm.notify(NOTIFICATION_ID_ALERT, alert);
    }
}
