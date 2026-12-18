package com.focuspal.app;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import java.lang.ref.WeakReference;

public final class FocusGuardState {

    private static final String PREFS = "focus_guard_prefs";
    private static final String KEY_DID_ENABLE_DND = "did_enable_dnd";
    private static final String KEY_PREV_FILTER = "prev_interruption_filter";
    private static final String KEY_PENDING_REASON = "pending_reason";
    private static final String KEY_PENDING_APP = "pending_app";

    public static volatile boolean isFocusActive = false;
    public static volatile boolean isActivityForeground = true;
    public static volatile long activityBackgroundedAtMs = 0L;
    public static volatile long sessionStartTimeMs = 0L;
    public static volatile long focusEndTimeMs = 0L;
    public static volatile long pinPromptGraceUntilMs = 0L;
    public static volatile boolean wasPinned = false;

    private static WeakReference<FocusGuardPlugin> pluginRef = new WeakReference<>(null);

    private FocusGuardState() {}

    public static void setPlugin(FocusGuardPlugin plugin) {
        pluginRef = new WeakReference<>(plugin);
    }

    public static FocusGuardPlugin getPlugin() {
        return pluginRef.get();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static boolean hasDndPermission(Context context) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.isNotificationPolicyAccessGranted();
    }

    public static boolean hasUsagePermission(Context context) {
        AppOpsManager appOps = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
        if (appOps == null) return false;
        int mode;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            mode = appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.getPackageName()
            );
        } else {
            mode = appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.getPackageName()
            );
        }
        if (mode == AppOpsManager.MODE_DEFAULT) {
            return context.checkCallingOrSelfPermission(Manifest.permission.PACKAGE_USAGE_STATS)
                == PackageManager.PERMISSION_GRANTED;
        }
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    public static boolean hasNotificationPermission(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasOverlayPermission(Context context) {
        return Settings.canDrawOverlays(context);
    }

    public static boolean enableDnd(Context context) {
        if (!hasDndPermission(context)) return false;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return false;
        try {
            SharedPreferences sp = prefs(context);
            if (!sp.getBoolean(KEY_DID_ENABLE_DND, false)) {
                int currentFilter = nm.getCurrentInterruptionFilter();
                sp.edit()
                    .putInt(KEY_PREV_FILTER, currentFilter)
                    .putBoolean(KEY_DID_ENABLE_DND, true)
                    .apply();
            }
            nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_NONE);
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    public static void restoreDnd(Context context) {
        SharedPreferences sp = prefs(context);
        if (!sp.getBoolean(KEY_DID_ENABLE_DND, false)) return;
        if (!hasDndPermission(context)) {
            sp.edit().putBoolean(KEY_DID_ENABLE_DND, false).apply();
            return;
        }
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                int prev = sp.getInt(KEY_PREV_FILTER, NotificationManager.INTERRUPTION_FILTER_ALL);
                nm.setInterruptionFilter(prev);
            } catch (SecurityException ignored) {}
        }
        sp.edit().putBoolean(KEY_DID_ENABLE_DND, false).apply();
    }

    public static void stopLockTaskSafely(Activity activity) {
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            try {
                ActivityManager am = (ActivityManager) activity.getSystemService(Context.ACTIVITY_SERVICE);
                if (am != null && am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE) {
                    activity.stopLockTask();
                }
            } catch (Exception ignored) {}
        });
        wasPinned = false;
    }

    public static void recordInterruption(Context context, String reason, String appName) {
        prefs(context)
            .edit()
            .putString(KEY_PENDING_REASON, reason)
            .putString(KEY_PENDING_APP, appName != null ? appName : "")
            .apply();
    }

    public static String[] consumeInterruption(Context context) {
        SharedPreferences sp = prefs(context);
        String reason = sp.getString(KEY_PENDING_REASON, null);
        if (reason == null) return null;
        String appName = sp.getString(KEY_PENDING_APP, "");
        sp.edit().remove(KEY_PENDING_REASON).remove(KEY_PENDING_APP).apply();
        return new String[] { reason, appName };
    }

    public static void clearInterruption(Context context) {
        prefs(context).edit().remove(KEY_PENDING_REASON).remove(KEY_PENDING_APP).apply();
    }

    public static String resolveAppLabel(Context context, String packageName) {
        if (packageName == null || packageName.isEmpty()) return "";
        try {
            PackageManager pm = context.getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(packageName, 0);
            CharSequence label = pm.getApplicationLabel(info);
            return label != null ? label.toString() : packageName;
        } catch (Exception ignored) {
            return packageName;
        }
    }
}
