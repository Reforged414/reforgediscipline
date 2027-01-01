package com.reforged.discipline;

import android.accessibilityservice.AccessibilityService;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.graphics.drawable.GradientDrawable;
import android.util.TypedValue;

import java.util.Collections;
import java.util.Set;

public class AppBlockerService extends AccessibilityService {

    private WindowManager windowManager;
    private View overlayView;
    private boolean isOverlayShowing = false;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        Log.d("AppBlockerService", "Service connected");
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        if (event.getEventType() == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            CharSequence pkgCharSeq = event.getPackageName();
            if (pkgCharSeq == null) return;
            String packageName = pkgCharSeq.toString();

            Log.d("AppBlockerService", "Opened: " + packageName
                    + " | shield=" + isShieldActive()
                    + " | blocked=" + isAppBlocked(packageName));

            if (isShieldActive() && isAppBlocked(packageName)) {
                showBlockOverlay(packageName);
            }
        }
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        );
    }

    private void showBlockOverlay(String packageName) {
        if (isOverlayShowing || windowManager == null) return;

        // Minimal full-screen matte black container
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        layout.setBackgroundColor(Color.parseColor("#070708"));
        layout.setPadding(dp(32), dp(48), dp(32), dp(48));

        // Subtle orange accent bar
        android.view.View accentBar = new android.view.View(this);
        GradientDrawable barBg = new GradientDrawable();
        barBg.setColor(Color.parseColor("#F97316"));
        barBg.setCornerRadius(dp(999));
        accentBar.setBackground(barBg);
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(dp(44), dp(3));
        barParams.gravity = Gravity.CENTER_HORIZONTAL;
        barParams.bottomMargin = dp(28);
        accentBar.setLayoutParams(barParams);

        // Title (Editorial Serif — TNR/Playfair vibe, built into Android)
        TextView title = new TextView(this);
        title.setText("Blocked by Reforged Shield");
        title.setTextColor(Color.parseColor("#FAFAFA"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28);
        title.setTypeface(Typeface.SERIF, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        title.setLineSpacing(dp(4), 1.0f);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        titleParams.bottomMargin = dp(14);
        title.setLayoutParams(titleParams);

        // Subtitle (Clean, understated sans-serif)
        TextView subtitle = new TextView(this);
        subtitle.setText("Stay focused. Turn off the Shield in Reforged Discipline if you need access.");
        subtitle.setTextColor(Color.parseColor("#9CA3AF"));
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        subtitle.setTypeface(Typeface.SANS_SERIF, Typeface.NORMAL);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setLineSpacing(dp(4), 1.05f);
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        subParams.bottomMargin = dp(44);
        subParams.leftMargin = dp(8);
        subParams.rightMargin = dp(8);
        subtitle.setLayoutParams(subParams);

        // Rounded Reforged Orange pill button
        Button homeBtn = new Button(this);
        homeBtn.setText("Go Back Home");
        homeBtn.setAllCaps(false);
        homeBtn.setTextColor(Color.parseColor("#070708"));
        homeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        homeBtn.setTypeface(Typeface.SANS_SERIF, Typeface.BOLD);
        homeBtn.setStateListAnimator(null);

        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.parseColor("#F97316"));
        btnBg.setCornerRadius(dp(999));
        homeBtn.setBackground(btnBg);
        homeBtn.setPadding(dp(36), dp(14), dp(36), dp(14));

        LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                dp(50)
        );
        btnParams.gravity = Gravity.CENTER_HORIZONTAL;
        homeBtn.setLayoutParams(btnParams);

        homeBtn.setOnClickListener(v -> {
            hideBlockOverlay();
            performGlobalAction(GLOBAL_ACTION_HOME);
        });

        layout.addView(accentBar);
        layout.addView(title);
        layout.addView(subtitle);
        layout.addView(homeBtn);

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_FULLSCREEN,
                PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.CENTER;

        try {
            windowManager.addView(layout, params);
            overlayView = layout;
            isOverlayShowing = true;
        } catch (Exception e) {
            Log.e("AppBlockerService", "Failed to show overlay", e);
        }
    }

    private void hideBlockOverlay() {
        if (overlayView != null && windowManager != null) {
            try {
                windowManager.removeView(overlayView);
            } catch (Exception e) {
                Log.e("AppBlockerService", "Failed to remove overlay", e);
            }
            overlayView = null;
            isOverlayShowing = false;
        }
    }

    @Override
    public void onInterrupt() {
        hideBlockOverlay();
        Log.d("AppBlockerService", "Service interrupted");
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        hideBlockOverlay();
    }

    private boolean isShieldActive() {
        SharedPreferences prefs = getSharedPreferences("ReforgedPrefs", MODE_PRIVATE);
        return prefs.getBoolean("is_shield_active", false);
    }

    private boolean isAppBlocked(String packageName) {
        if ("com.reforged.discipline".equals(packageName)) return false;
        SharedPreferences prefs = getSharedPreferences("ReforgedPrefs", MODE_PRIVATE);
        Set<String> blockedList = prefs.getStringSet("blocked_apps", Collections.emptySet());
        return blockedList != null && blockedList.contains(packageName);
    }
}