package com.reforged.discipline;

import android.app.AppOpsManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.accessibility.AccessibilityManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.content.SharedPreferences;
import com.getcapacitor.JSArray;
import java.util.HashSet;
import java.util.Set;

/**
 * Android counterpart to the iOS FamilyControls bridge.
 *
 * Real blocking on Android is delivered through:
 *   1. An AccessibilityService that observes foreground browser activity
 *      and intercepts blocked domains.
 *   2. Usage Access (PACKAGE_USAGE_STATS) so we can detect launched apps.
 *
 * Both permissions are user-granted in system Settings (not via a runtime
 * dialog), so this plugin exposes:
 *   - checkPermissions()         -> reports both permission states
 *   - requestAuthorization()     -> unified status mirroring iOS surface
 *   - openAccessibilitySettings()-> system intent into Accessibility menu
 *   - openUsageAccessSettings()  -> system intent into "Apps with usage access"
 */
@CapacitorPlugin(name = "ScreenTimeShield")
public class ScreenTimeShieldPlugin extends Plugin {

    private static final String ACCESSIBILITY_SERVICE_NAME =
            "com.reforged.discipline/.AppBlockerService";

    private boolean hasAccessibilityPermission() {
        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        String shortName = pkg + "/.AppBlockerService";
        String fullName = pkg + "/" + AppBlockerService.class.getName();

        try {
            String list = Settings.Secure.getString(
                    ctx.getContentResolver(),
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            );
            if (!TextUtils.isEmpty(list)) {
                for (String component : list.split(":")) {
                    if (component.equalsIgnoreCase(shortName) || component.equalsIgnoreCase(fullName)) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {
        }

        return false;
    }

    private boolean hasUsageAccessPermission() {
        Context ctx = getContext();
        try {
            AppOpsManager appOps = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                mode = appOps.unsafeCheckOpNoThrow(
                        AppOpsManager.OPSTR_GET_USAGE_STATS,
                        Process.myUid(),
                        ctx.getPackageName()
                );
            } else {
                mode = appOps.checkOpNoThrow(
                        AppOpsManager.OPSTR_GET_USAGE_STATS,
                        Process.myUid(),
                        ctx.getPackageName()
                );
            }
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        try {
            boolean a = hasAccessibilityPermission();
            boolean u = hasUsageAccessPermission();
            JSObject ret = new JSObject();
            ret.put("accessibility", a);
            ret.put("usageAccess", u);
            call.resolve(ret);
        } catch (Exception e) {
            android.util.Log.e("ScreenTimeShield", "checkPermissions failed", e);
            call.reject("checkPermissions failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void requestAuthorization(PluginCall call) {
        boolean a = hasAccessibilityPermission();
        boolean u = hasUsageAccessPermission();
        JSObject ret = new JSObject();
        // Unified status mirrors the iOS surface so JS can branch generically.
        ret.put("status", (a && u) ? "authorized" : "denied");
        ret.put("accessibility", a);
        ret.put("usageAccess", u);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            if (getActivity() != null) {
                getActivity().startActivity(intent);
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to open Accessibility settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openUsageAccessSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            if (getActivity() != null) {
                getActivity().startActivity(intent);
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to open Usage Access settings: " + e.getMessage());
        }
    }

    private static final String PREFS_NAME = "ReforgedPrefs";
    private static final String KEY_SHIELD_ACTIVE = "is_shield_active";
    private static final String KEY_BLOCKED_APPS = "blocked_apps";

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void setBlockedApps(PluginCall call) {
        JSArray packagesArray = call.getArray("packages");
        Set<String> blockedSet = new HashSet<>();

        if (packagesArray != null) {
            try {
                for (int i = 0; i < packagesArray.length(); i++) {
                    String pkg = packagesArray.getString(i);
                    if (pkg != null && !pkg.isEmpty()) {
                        blockedSet.add(pkg);
                    }
                }
            } catch (Exception e) {
                call.reject("Invalid packages array: " + e.getMessage());
                return;
            }
        }

        getPrefs().edit().putStringSet(KEY_BLOCKED_APPS, blockedSet).apply();

        JSObject ret = new JSObject();
        ret.put("saved", true);
        ret.put("count", blockedSet.size());
        call.resolve(ret);
    }

    @PluginMethod
    public void activateShield(PluginCall call) {
        boolean ready = hasAccessibilityPermission() && hasUsageAccessPermission();
        JSObject ret = new JSObject();
        if (!ready) {
            ret.put("active", false);
            ret.put("reason", "permissions_missing");
            call.resolve(ret);
            return;
        }

        // If JS also passes "packages" inside activateShield(), save them too
        JSArray packagesArray = call.getArray("packages");
        SharedPreferences.Editor editor = getPrefs().edit();
        editor.putBoolean(KEY_SHIELD_ACTIVE, true);

        if (packagesArray != null) {
            Set<String> blockedSet = new HashSet<>();
            try {
                for (int i = 0; i < packagesArray.length(); i++) {
                    String pkg = packagesArray.getString(i);
                    if (pkg != null && !pkg.isEmpty()) {
                        blockedSet.add(pkg);
                    }
                }
                editor.putStringSet(KEY_BLOCKED_APPS, blockedSet);
            } catch (Exception ignored) {
            }
        }

        editor.apply();

        ret.put("active", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void deactivateShield(PluginCall call) {
        getPrefs().edit().putBoolean(KEY_SHIELD_ACTIVE, false).apply();

        JSObject ret = new JSObject();
        ret.put("active", false);
        call.resolve(ret);
    }
}
