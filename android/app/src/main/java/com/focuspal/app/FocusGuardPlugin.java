package com.focuspal.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "FocusGuard",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class FocusGuardPlugin extends Plugin {

    @Override
    public void load() {
        FocusGuardState.setPlugin(this);
    }

    @PluginMethod
    public void getPermissionsStatus(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("hasDndPermission", FocusGuardState.hasDndPermission(ctx));
        ret.put("hasUsagePermission", FocusGuardState.hasUsagePermission(ctx));
        ret.put("hasNotificationPermission", FocusGuardState.hasNotificationPermission(ctx));
        ret.put("hasOverlayPermission", FocusGuardState.hasOverlayPermission(ctx));
        ret.put("isFocusActive", FocusGuardState.isFocusActive);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsCallback");
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", FocusGuardState.hasNotificationPermission(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void openDndSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openUsageAccessSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        Intent intent = new Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + getContext().getPackageName())
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void startFocusMode(PluginCall call) {
        Context ctx = getContext();
        Activity activity = getActivity();

        int durationSeconds = call.getInt("durationSeconds", 0);
        boolean enablePinning = Boolean.TRUE.equals(call.getBoolean("enablePinning", true));

        FocusGuardState.clearInterruption(ctx);
        FocusGuardState.sessionStartTimeMs = System.currentTimeMillis();
        FocusGuardState.focusEndTimeMs = durationSeconds > 0
            ? FocusGuardState.sessionStartTimeMs + (durationSeconds * 1000L)
            : 0L;
        FocusGuardState.wasPinned = false;
        FocusGuardState.pinPromptGraceUntilMs = System.currentTimeMillis() + (enablePinning ? 6000L : 1500L);
        FocusGuardState.isFocusActive = true;

        boolean dndEnabled = FocusGuardState.enableDnd(ctx);

        Intent serviceIntent = new Intent(ctx, FocusGuardService.class);
        serviceIntent.setAction(FocusGuardService.ACTION_START);
        ContextCompat.startForegroundService(ctx, serviceIntent);

        boolean pinningRequested = false;
        if (enablePinning && activity != null) {
            pinningRequested = true;
            activity.runOnUiThread(() -> {
                try {
                    activity.startLockTask();
                } catch (Exception ignored) {}
            });
        }

        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("dndEnabled", dndEnabled);
        ret.put("pinningRequested", pinningRequested);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopFocusMode(PluginCall call) {
        Context ctx = getContext();
        Activity activity = getActivity();

        FocusGuardState.isFocusActive = false;
        FocusGuardState.focusEndTimeMs = 0L;
        FocusGuardState.clearInterruption(ctx);
        FocusGuardState.restoreDnd(ctx);
        FocusGuardState.stopLockTaskSafely(activity);

        Intent stopIntent = new Intent(ctx, FocusGuardService.class);
        stopIntent.setAction(FocusGuardService.ACTION_STOP);
        ctx.stopService(stopIntent);

        call.resolve();
    }

    @PluginMethod
    public void consumePendingInterruption(PluginCall call) {
        String[] data = FocusGuardState.consumeInterruption(getContext());
        JSObject ret = new JSObject();
        if (data != null) {
            ret.put("interrupted", true);
            ret.put("reason", data[0]);
            ret.put("appName", data[1]);
        } else {
            ret.put("interrupted", false);
        }
        call.resolve(ret);
    }

    public void notifyInterrupted(String reason, String appName) {
        JSObject data = new JSObject();
        data.put("reason", reason != null ? reason : "left_app");
        data.put("appName", appName != null ? appName : "");
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> notifyListeners("focusInterrupted", data, true));
        } else {
            notifyListeners("focusInterrupted", data, true);
        }
    }
}
