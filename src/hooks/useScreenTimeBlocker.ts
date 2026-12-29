import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { normalizeAndroidPermissions } from '@/lib/androidPermissions';
import { androidSelectionCounts, readAndroidAppState, saveAndroidAppSelection, setAndroidAppBlocking } from '@/lib/androidAppSelection';

/**
 * Unified JS surface for the native blocker bridges:
 *  - iOS: WebBlockerPlugin (FamilyControls / ManagedSettings) — see WebBlockerPlugin.swift + .m
 *  - Android: ScreenTimeShield (AccessibilityService + PACKAGE_USAGE_STATS)
 *
 * On web the implementation falls back to `unsupported` so the UI keeps
 * working inside the Lovable preview.
 */
export type AuthorizationStatus = 'authorized' | 'denied' | 'notDetermined' | 'unsupported';

export interface PermissionState {
  status: AuthorizationStatus;
  familyControls?: boolean;
  accessibility?: boolean;
  usageAccess?: boolean;
  error?: string;
  /** Raw debug payload from the native bridge — surfaced in alerts. */
  raw?: unknown;
}

export interface AppSelectionState {
  hasSelection: boolean;
  appCount: number;
  categoryCount: number;
}

export interface ActivateShieldOptions {
  packages?: string[];
}

/** iOS plugin — must match WebBlockerPlugin.swift's CAPBridgedPlugin declaration */
interface IOSWebBlockerPlugin {
  requestAuthorization(): Promise<{ status: string; error?: string }>;
  checkAuthorization(): Promise<{ status: string; familyControls?: boolean }>;
  activateShield(): Promise<{ active: boolean; reason?: string }>;
  deactivateShield(): Promise<{ active: boolean }>;
  openSettings(): Promise<{ opened?: boolean }>;
  showAppPicker(options: { userId?: string }): Promise<{ selected: boolean; appCount: number; categoryCount: number }>;
  activateAppShield(options: { userId?: string }): Promise<{ active: boolean; reason?: string }>;
  deactivateAppShield(): Promise<{ active: boolean }>;
  checkAppSelection(options: { userId?: string }): Promise<AppSelectionState>;
  isShieldActive(): Promise<{ active: boolean }>;
}


/** Android plugin — matches @CapacitorPlugin(name = "ScreenTimeShield") */
export interface ScreenTimeShieldPlugin {
  requestAuthorization(): Promise<PermissionState>;
  checkPermissions(): Promise<PermissionState>;
  openAccessibilitySettings(): Promise<{ opened?: boolean }>;
  openUsageAccessSettings(): Promise<{ opened?: boolean }>;
  setBlockedApps(options: { packages: string[] }): Promise<{ saved: boolean; count: number }>;
  activateShield(options?: ActivateShieldOptions): Promise<{ active: boolean; reason?: string }>;
  deactivateShield(): Promise<{ active: boolean }>;
}

const screenTimeShieldWeb: ScreenTimeShieldPlugin = {
  requestAuthorization: async () => ({ status: 'unsupported' }),
  checkPermissions: async () => ({ status: 'unsupported' }),
  openAccessibilitySettings: async () => ({ opened: false }),
  openUsageAccessSettings: async () => ({ opened: false }),
  setBlockedApps: async ({ packages }) => ({ saved: true, count: packages.length }),
  activateShield: async () => ({ active: false, reason: 'web' }),
  deactivateShield: async () => ({ active: false }),
};

export const ScreenTimeShield = registerPlugin<ScreenTimeShieldPlugin>('ScreenTimeShield', {
  web: () => Promise.resolve(screenTimeShieldWeb),
});

const platform = Capacitor.getPlatform();

const iosWebBlocker =
  platform === 'ios'
    ? registerPlugin<IOSWebBlockerPlugin>('WebBlockerPlugin')
    : null;

const androidShield = platform === 'android' ? ScreenTimeShield : null;

function normalizeStatus(s: string | undefined): AuthorizationStatus {
  if (s === 'authorized' || s === 'denied' || s === 'notDetermined' || s === 'unsupported') return s;
  return 'unsupported';
}

async function requestAuthorizationImpl(): Promise<PermissionState> {
  try {
    if (iosWebBlocker) {
      const res = await iosWebBlocker.requestAuthorization();
      return {
        status: normalizeStatus(res?.status),
        familyControls: res?.status === 'authorized',
        error: res?.error,
        raw: res,
      };
    }
    if (androidShield) {
      const res = await androidShield.requestAuthorization();
      return { ...normalizeAndroidPermissions(res), raw: res };
    }
    return { status: 'unsupported' };
  } catch (e: any) {
    return { status: 'denied', error: e?.message || String(e), raw: e };
  }
}

async function checkPermissionsImpl(): Promise<PermissionState> {
  if (androidShield) {
    // Only the native call is guarded; its result is { accessibility, usageAccess }.
    let res: Partial<PermissionState>;
    try {
      res = await androidShield.checkPermissions();
    } catch (err: any) {
      console.error('checkPermissions error:', err?.message || String(err), err);
      return { status: 'denied', error: err?.message || String(err), raw: err };
    }
    return { ...normalizeAndroidPermissions(res), raw: res };
  }
  if (iosWebBlocker) {
    try {
      const res = await iosWebBlocker.checkAuthorization();
      return {
        status: normalizeStatus(res?.status),
        familyControls: !!res?.familyControls,
        raw: res,
      };
    } catch (err: any) {
      console.error('checkPermissions error:', err?.message || String(err), err);
      return { status: 'denied', error: err?.message || String(err), raw: err };
    }
  }
  return { status: 'unsupported' };
}

async function activateImpl(options: ActivateShieldOptions = {}) {
  if (iosWebBlocker) return iosWebBlocker.activateShield();
  if (androidShield) {
    const packages = options.packages ?? [];
    await androidShield.setBlockedApps({ packages });
    return androidShield.activateShield({ packages });
  }
  return { active: false, reason: 'web' };
}

async function deactivateImpl() {
  if (iosWebBlocker) return iosWebBlocker.deactivateShield();
  if (androidShield) return androidShield.deactivateShield();
  return { active: false };
}

async function openAccessibilityImpl() {
  if (androidShield) return androidShield.openAccessibilitySettings();
  return { opened: false };
}
async function openUsageAccessImpl() {
  if (androidShield) return androidShield.openUsageAccessSettings();
  return { opened: false };
}

async function openSystemSettingsImpl() {
  if (iosWebBlocker) {
    try {
      return await iosWebBlocker.openSettings();
    } catch (e: any) {
      return { opened: false, error: e?.message || String(e) };
    }
  }
  if (androidShield) return androidShield.openAccessibilitySettings();
  return { opened: false };
}

// Android selection is also persisted locally so each account keeps its picker state.
type PickerResult = { selected: boolean; appCount: number; categoryCount: number };
function androidPickerResult(userId: string | undefined, selected: boolean): PickerResult {
  const { appCount, categoryCount } = androidSelectionCounts(userId);
  return { selected, appCount, categoryCount };
}

async function showAppPickerImpl(userId?: string, openAndroidPicker?: (userId?: string) => Promise<PickerResult>): Promise<PickerResult> {
  if (androidShield && openAndroidPicker) return openAndroidPicker(userId);
  if (iosWebBlocker) {
    try {
      return await iosWebBlocker.showAppPicker({ userId });
    } catch (e: any) {
      return { selected: false, appCount: 0, categoryCount: 0 };
    }
  }
  return { selected: false, appCount: 0, categoryCount: 0 };
}

async function activateAppShieldImpl(userId?: string) {
  if (iosWebBlocker) return iosWebBlocker.activateAppShield({ userId });
  if (androidShield) {
    const { packages } = readAndroidAppState(userId);
    if (packages.length === 0) return { active: false, reason: 'no-selection' };
    const result = await activateImpl({ packages });
    if (!result.active) return result;
    return setAndroidAppBlocking(userId, true);
  }
  return { active: false, reason: 'unsupported' };
}

async function deactivateAppShieldImpl(userId?: string) {
  if (iosWebBlocker) return iosWebBlocker.deactivateAppShield();
  if (androidShield) return setAndroidAppBlocking(userId, false);
  return { active: false };
}

async function checkAppSelectionImpl(userId?: string): Promise<AppSelectionState> {
  if (androidShield) return androidSelectionCounts(userId);
  if (iosWebBlocker) {
    try {
      return await iosWebBlocker.checkAppSelection({ userId });
    } catch (e: any) {
      return { hasSelection: false, appCount: 0, categoryCount: 0 };
    }
  }
  return { hasSelection: false, appCount: 0, categoryCount: 0 };
}

async function isShieldActiveImpl(): Promise<boolean> {
  if (iosWebBlocker) {
    try {
      const res = await iosWebBlocker.isShieldActive();
      return !!res?.active;
    } catch {
      return false;
    }
  }
  return false;
}

export async function ensureBlockerPermissions(): Promise<PermissionState> {
  const result = await requestAuthorizationImpl();
  if (platform === 'android' && result.status !== 'authorized') {
    if (result.accessibility === false) {
      await openAccessibilityImpl().catch(() => undefined);
    } else if (result.usageAccess === false) {
      await openUsageAccessImpl().catch(() => undefined);
    }
  }
  return result;
}

/**
 * Standalone check usable outside React components (e.g. in AuthContext before sign-out).
 */
export async function checkShieldActive(): Promise<boolean> {
  return isShieldActiveImpl();
}

export function useScreenTimeBlocker(userId?: string) {
  const [androidAppPicker, setAndroidAppPicker] = useState<{ userId?: string } | null>(null);
  const pendingPicker = useRef<{ userId?: string; resolve: (result: PickerResult) => void } | null>(null);
  const finishAndroidAppPicker = useCallback((packages?: string[]) => {
    const pending = pendingPicker.current;
    if (!pending) return;
    // Persist before resolving: callers can immediately read the saved counts.
    if (packages) saveAndroidAppSelection(pending.userId, packages);
    pending.resolve(androidPickerResult(pending.userId, packages !== undefined));
    pendingPicker.current = null;
    setAndroidAppPicker(null);
  }, []);
  useEffect(() => () => {
    const pending = pendingPicker.current;
    pending?.resolve(androidPickerResult(pending.userId, false));
    pendingPicker.current = null;
  }, [userId]);
  useEffect(() => { setAndroidAppPicker(null); }, [userId]);
  const openAndroidPicker = useCallback((pickerUserId?: string) => {
    const previous = pendingPicker.current;
    previous?.resolve(androidPickerResult(previous.userId, false));
    return new Promise<PickerResult>(resolve => {
      pendingPicker.current = { userId: pickerUserId, resolve };
      setAndroidAppPicker({ userId: pickerUserId });
    });
  }, []);
  const requestAuthorization = useCallback(() => ensureBlockerPermissions(), []);
  const checkPermissions = useCallback(() => checkPermissionsImpl(), []);
  const openAccessibilitySettings = useCallback(() => openAccessibilityImpl(), []);
  const openUsageAccessSettings = useCallback(() => openUsageAccessImpl(), []);
  const openSystemSettings = useCallback(() => openSystemSettingsImpl(), []);
  const activate = useCallback((options: ActivateShieldOptions = {}) => activateImpl({
    ...options,
    packages: options.packages ?? (platform === 'android' ? readAndroidAppState(userId).packages : undefined),
  }), [userId]);
  const deactivate = useCallback(() => deactivateImpl(), []);

  const showAppPicker = useCallback((pickerUserId?: string) => showAppPickerImpl(pickerUserId ?? userId, openAndroidPicker), [userId, openAndroidPicker]);
  const activateAppShield = useCallback((userId?: string) => activateAppShieldImpl(userId), []);
  const deactivateAppShield = useCallback(() => deactivateAppShieldImpl(userId), [userId]);
  const checkAppSelection = useCallback((userId?: string) => checkAppSelectionImpl(userId), []);
  const isShieldActive = useCallback(() => isShieldActiveImpl(), []);

  return {
    androidAppPicker,
    finishAndroidAppPicker,
    isNative: Capacitor.isNativePlatform(),
    platform,
    requestAuthorization,
    checkPermissions,
    openAccessibilitySettings,
    openUsageAccessSettings,
    openSystemSettings,
    activate,
    deactivate,
    showAppPicker,
    activateAppShield,
    deactivateAppShield,
    checkAppSelection,
    isShieldActive,
  };
}