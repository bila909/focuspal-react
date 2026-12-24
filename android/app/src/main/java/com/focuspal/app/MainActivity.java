package com.focuspal.app;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FocusGuardPlugin.class);
        super.onCreate(savedInstanceState);

        // Tombol/gestur back: mundur di dalam aplikasi dulu, baru keluar kalau sudah di Home
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge().getWebView().canGoBack()) {
                    getBridge().getWebView().goBack();
                } else {
                    moveTaskToBack(true);
                }
            }
        });
    }

    @Override
    public void onResume() {
        FocusGuardState.isActivityForeground = true;
        FocusGuardState.activityBackgroundedAtMs = 0L;
        super.onResume();
    }

    @Override
    public void onStop() {
        FocusGuardState.isActivityForeground = false;
        FocusGuardState.activityBackgroundedAtMs = System.currentTimeMillis();
        super.onStop();
    }
}