package com.focuspal.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FocusGuardPlugin.class);
        super.onCreate(savedInstanceState);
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
