import { useState, useEffect, useRef, useCallback } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { SHIELD_CONFIG_EVENT, getShieldConfigStorageKey } from '@/lib/shieldSuggestion';
import { motion, AnimatePresence } from 'framer-motion';
import { Shield, ShieldCheck, Globe, Search, Lock, Sparkles, AlertTriangle, X, Settings as SettingsIcon, LayoutGrid, EyeOff, Clock } from 'lucide-react';
import { toast } from 'sonner';
import { normalizeAndroidPermissions } from '@/lib/androidPermissions';
import { usePremium } from '@/hooks/usePremium';
import { useAuth } from '@/contexts/AuthContext';
import { useScreenTimeBlocker, type PermissionState } from '@/hooks/useScreenTimeBlocker';
import PaywallModal from '@/components/PaywallModal';
import AccessibilityDisclosureModal from '@/components/AccessibilityDisclosureModal';
import AndroidAppPickerModal from '@/components/AndroidAppPickerModal';
import { readAndroidAppState } from '@/lib/androidAppSelection';


const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08 } },
};
const fadeUp = {
  hidden: { opacity: 0, y: 15 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.4, 0, 0.2, 1] as [number, number, number, number] } },
};

/**
 * Reforged Shield — device-level adult content blocker.
 *
 * Premium "Iron Lock" rules:
 *  - Activating prompts for a lock duration (24h / 7d / 30d). Until that
 *    duration elapses, the user CANNOT toggle the shield off directly.
 *  - Disabling while locked requires typing an exact accountability phrase
 *    (case-sensitive, paste disabled), which then starts a 12-hour
 *    cooldown. The shield stays fully active during cooldown and
 *    automatically deactivates when the countdown hits zero.
 */

interface ShieldConfig {
  active: boolean;
  blockWebsites: boolean;
  enforceSafeSearch: boolean;
  blockApps: boolean;
  strictLockHours: number; // legacy quick-pick (informational only)
  lockUntil: number | null; // epoch ms — shield cannot be disarmed before this
  cooldownUntil: number | null; // epoch ms — shield will auto-deactivate at this time
  scheduleEnabled: boolean;
  scheduleStart: string; // "22:00"
  scheduleEnd: string; // "06:00"
}

const DEFAULT_CONFIG: ShieldConfig = {
  active: false,
  blockWebsites: true,
  enforceSafeSearch: true,
  blockApps: false,
  strictLockHours: 0,
  lockUntil: null,
  cooldownUntil: null,
  scheduleEnabled: false,
  scheduleStart: '22:00',
  scheduleEnd: '06:00',
};

const ACCOUNTABILITY_PHRASE =
  'I am actively choosing to lower my defenses. I accept full responsibility for letting down my guard and delaying my recovery.';
const COOLDOWN_MS = 12 * 60 * 60 * 1000;

function formatClock(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Next epoch ms at which the given HH:MM occurs (today or tomorrow). */
function nextOccurrence(hhmm: string, from = Date.now()) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(from);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  return d.getTime();
}


function readConfig(userId?: string | null): ShieldConfig {
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(localStorage.getItem(getShieldConfigStorageKey(userId)) || '{}') };
  } catch {
    return DEFAULT_CONFIG;
  }
}

const LOCK_OPTIONS: { label: string; hours: number }[] = [
  { label: '24 Hours', hours: 24 },
  { label: '7 Days', hours: 24 * 7 },
  { label: '30 Days', hours: 24 * 30 },
];

/** Android reports each permission separately; only an explicit `false` counts as missing. */
const androidPermsMissing = (perm: PermissionState) => perm.accessibility === false || perm.usageAccess === false;

function formatRemaining(ms: number) {
  if (ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

const ReforgedShield = () => {
  const { isPremium } = usePremium();
  const { user } = useAuth();
  const blocker = useScreenTimeBlocker(user?.id);
  const [config, setConfig] = useState<ShieldConfig>(() => readConfig(user?.id));
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [durationPickerOpen, setDurationPickerOpen] = useState(false);
  const [ironLockOpen, setIronLockOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [permError, setPermError] = useState<PermissionState | null>(null);
  const [appCount, setAppCount] = useState(0);
  const [appBusy, setAppBusy] = useState(false);
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  // Prominent Disclosure (Google Play requirement) — shown right before any
  // Accessibility Service permission request on Android.
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const pendingDisclosureAction = useRef<(() => void) | null>(null);

  const showDisclosureThen = (action: () => void) => {
    pendingDisclosureAction.current = action;
    setDisclosureOpen(true);
  };
  const handleDisclosureAgree = () => {
    setDisclosureOpen(false);
    const action = pendingDisclosureAction.current;
    pendingDisclosureAction.current = null;
    action?.();
  };
  const handleDisclosureDecline = () => {
    setDisclosureOpen(false);
    pendingDisclosureAction.current = null;
    afterAndroidGrant.current = null;
  };

  // ── Android permission state ─────────────────────────────────────────────
  // `checkPermissions()` is the single source of truth: it runs on mount, on
  // every resume and before every action that needs the permissions.
  const [androidPermsGranted, setAndroidPermsGranted] = useState(false);
  const afterAndroidGrant = useRef<(() => void) | null>(null);
  const shieldActiveRef = useRef(config.active);
  shieldActiveRef.current = config.active;

  /** `surface` shows the prompt for a missing permission; background checks only refresh one already shown (or a revoked permission while Shield is on). */
  const refreshAndroidPermissions = useCallback(async (surface: boolean): Promise<PermissionState> => {
    let raw: PermissionState;
    try {
      raw = await blocker.checkPermissions();
    } catch (err: any) {
      console.error('checkPermissions error:', err?.message || String(err), err);
      raw = { status: 'denied', error: err?.message || String(err) };
    }
    // Native Android returns { accessibility, usageAccess }; the booleans alone decide.
    const perm = normalizeAndroidPermissions(raw);
    if (androidPermsMissing(perm)) {
      setAndroidPermsGranted(false);
      setPermError((prev) => (surface || prev || shieldActiveRef.current ? perm : prev));
    } else if (perm.status === 'authorized') {
      // Both granted: dismiss every prompt and continue whatever was waiting.
      setAndroidPermsGranted(true);
      setPermError(null);
      setDisclosureOpen(false);
      pendingDisclosureAction.current = null;
      const next = afterAndroidGrant.current;
      afterAndroidGrant.current = null;
      next?.();
    }
    return perm;
  }, [blocker.checkPermissions]);

  useEffect(() => {
    if (blocker.platform !== 'android') return;
    void refreshAndroidPermissions(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshAndroidPermissions(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    let cancelled = false;
    let handle: { remove: () => Promise<void> } | undefined;
    Promise.resolve(CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void refreshAndroidPermissions(false);
    }))
      .then((h) => { if (cancelled) void h.remove(); else handle = h; })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void handle?.remove();
    };
  }, [blocker.platform, refreshAndroidPermissions]);

  /** Sends the user to Settings only for the permission that is actually missing. */
  const requestMissingAndroidPermission = (perm: PermissionState) => {
    if (perm.accessibility === false) {
      showDisclosureThen(() => void openAndroidAccessibilitySettings());
    } else if (perm.usageAccess === false) {
      void blocker.openUsageAccessSettings().catch(() => undefined);
    }
  };

  /** Live check before an Android action. Returns true when both permissions are granted. */
  const ensureAndroidPermissions = async (onGranted: () => void): Promise<boolean> => {
    afterAndroidGrant.current = null;
    const perm = await refreshAndroidPermissions(true);
    if (androidPermsMissing(perm)) {
      afterAndroidGrant.current = onGranted;
      requestMissingAndroidPermission(perm);
      return false;
    }
    if (perm.status !== 'authorized') {
      console.error('checkPermissions error:', perm.error || 'unexpected result', JSON.stringify(perm.raw ?? perm));
      toast.error('Could not check Android permissions. Try again.');
      return false;
    }
    return true;
  };

  const openAndroidAccessibilitySettings = async () => {
    setBusy(true);
    try {
      // Consent has been explicit: invoke the native ACTION_ACCESSIBILITY_SETTINGS intent.
      // The result is read by the resume check once the user comes back.
      await blocker.openAccessibilitySettings();
    } catch (e: any) {
      setPermError({ status: 'denied', error: e?.message || String(e) });
      toast.error('Could not open Android Accessibility Settings.');
    } finally {
      setBusy(false);
    }
  };

  // tick clock so countdown UI updates smoothly
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, []);

  // re-read config when another screen deep-links a schedule suggestion
  useEffect(() => {
    const sync = () => setConfig(readConfig(user?.id));
    window.addEventListener(SHIELD_CONFIG_EVENT, sync);
    return () => window.removeEventListener(SHIELD_CONFIG_EVENT, sync);
  }, []);

  // reload config when the signed-in account changes, so Shield state
  // (including the cooldown) is scoped per-account rather than per-device
  useEffect(() => {
    setConfig(readConfig(user?.id));
  }, [user?.id]);

  // Hydrate selection whenever the signed-in account changes.
  useEffect(() => {
    let cancelled = false;
    blocker
      .checkAppSelection(user?.id)
      .then((s) => { if (!cancelled) setAppCount(s.appCount + s.categoryCount); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [user?.id, blocker.checkAppSelection]);



  // auto-deactivate when cooldown elapses
  useEffect(() => {
    if (config.active && config.cooldownUntil && now >= config.cooldownUntil) {
      (async () => {
        const ok = await deactivateShield();
        if (ok) {
          update({ active: false, lockUntil: null, cooldownUntil: null });
          toast('Cooldown complete. Shield deactivated.');
        }
      })();
    }
  }, [now, config.active, config.cooldownUntil]);

  const update = (patch: Partial<ShieldConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(getShieldConfigStorageKey(user?.id), JSON.stringify(next));
      return next;
    });
  };

  const isLocked = !!config.lockUntil && now < config.lockUntil;
  const inCooldown = !!config.cooldownUntil && now < config.cooldownUntil;
  const appSelectionLocked = config.active && config.blockApps;
  // Android can still add apps while locked (never remove); iOS has no add-only picker.
  const appEditLocked = appSelectionLocked && blocker.platform !== 'android';
  const explainAppSelectionLock = () => toast(
    blocker.platform === 'android'
      ? 'Turn off Shield to stop app blocking or remove apps. You can still add apps.'
      : 'Turn off Shield before changing blocked apps.',
  );

  const activateShield = async (_cfg: ShieldConfig): Promise<boolean> => {
    try {
      const packages = blocker.platform === 'android' ? readAndroidAppState(user?.id).packages : undefined;
      const result = await blocker.activate({ packages });
      return !blocker.isNative || result.active;
    } catch {
      toast.error('Could not activate Shield. Check device permissions and try again.');
      return false;
    }
  };
  const deactivateShield = async (): Promise<boolean> => {
    try {
      const result = await blocker.deactivate();
      return !blocker.isNative || !result.active;
    } catch {
      toast.error('Could not deactivate Shield. Try again.');
      return false;
    }
  };

  const handleMasterToggle = async () => {
    if (busy) return;
    if (!config.active) {
      if (!isPremium) {
        setPaywallOpen(true);
        return;
      }
      // Premium: request native blocker permissions BEFORE engaging.
      if (blocker.isNative) {
        const requestPerms = async () => {
          setBusy(true);
          let perm: PermissionState;
          try {
            perm = await blocker.requestAuthorization();
          } catch (e: any) {
            perm = { status: 'denied', error: e?.message || String(e) };
          }
          setBusy(false);
          if (perm.status !== 'authorized' && perm.status !== 'unsupported') {
            setPermError(perm);
            return;
          }
          setPermError(null);
          setDurationPickerOpen(true);
        };
        // Android: only prompt (behind the Prominent Disclosure) when a permission is really missing.
        if (blocker.platform === 'android') {
          setBusy(true);
          const granted = await ensureAndroidPermissions(() => setDurationPickerOpen(true));
          setBusy(false);
          if (granted) setDurationPickerOpen(true);
        } else {
          await requestPerms();
        }
        return;
      }
      setDurationPickerOpen(true);
      return;
    }
    // Trying to turn OFF
    if (inCooldown) {
      toast.error('Cooldown active. Shield will deactivate when the timer ends.');
      return;
    }
    // Android never turns off directly: typed statement + cooldown, every time.
    if (isLocked || blocker.platform === 'android') {
      setIronLockOpen(true);
      return;
    }
    // Not locked — straight off
    setBusy(true);
    const ok = await deactivateShield();
    setBusy(false);
    if (ok) {
      update({ active: false, lockUntil: null, cooldownUntil: null });
      toast('Shield deactivated.');
    }
  };

  const confirmActivation = async (hours: number) => {
    setBusy(true);
    const lockUntil = Date.now() + hours * 60 * 60 * 1000;
    const ok = await activateShield({ ...config, active: true, lockUntil });
    setBusy(false);
    if (ok) {
      update({ active: true, lockUntil, cooldownUntil: null, strictLockHours: hours });
      setDurationPickerOpen(false);
      toast.success('Iron Lock engaged. Shield active.');
    }
  };

  const startCooldown = () => {
    update({ cooldownUntil: Date.now() + COOLDOWN_MS });
    setIronLockOpen(false);
    toast('12-hour cooldown started. Shield remains active.');
  };

  // ── App blocking ─────────────────────────────────────────────────────────
  const handleAppBlockToggle = async (v: boolean) => {
    if (appSelectionLocked) { explainAppSelectionLock(); return; }
    if (appBusy) return;
    if (v && blocker.platform === 'android') {
      if (!isPremium) {
        setPaywallOpen(true);
        return;
      }
      // Always check live permissions, including after returning from Settings.
      if (!(await ensureAndroidPermissions(() => void applyAppBlockToggle(true)))) return;
    }
    await applyAppBlockToggle(v);
  };

  const applyAppBlockToggle = async (v: boolean) => {
    if (appBusy) return;
    if (!isPremium) {
      setPaywallOpen(true);
      return;
    }
    setAppBusy(true);
    try {
      if (!v) {
        await blocker.deactivateAppShield();
        update({ blockApps: false });
      } else {
        let selection = await blocker.checkAppSelection(user?.id);
        if (!selection.hasSelection) {
          const picked = await blocker.showAppPicker(user?.id);
          if (!picked.selected) {
            toast('No apps selected.');
            return;
          }
          selection = await blocker.checkAppSelection(user?.id);
        }
        if (!selection.hasSelection) {
          setAppCount(0);
          toast('No apps selected.');
          return;
        }
        const res = await blocker.activateAppShield(user?.id);
        if (!res.active) {
          toast.error('Could not activate app blocking.');
          return;
        }
        setAppCount(selection.appCount + selection.categoryCount);
        update({ blockApps: true });
        toast.success(blocker.platform === 'android' ? 'App blocking preference saved.' : 'Distracting apps blocked.');
      }
    } catch {
      toast.error('Could not update app blocking. Try again.');
    } finally {
      setAppBusy(false);
    }
  };

  const editAppSelection = async () => {
    if (appEditLocked) { explainAppSelectionLock(); return; }
    if (appBusy) return;
    if (!isPremium) {
      setPaywallOpen(true);
      return;
    }
    setAppBusy(true);
    try {
      const picked = await blocker.showAppPicker(user?.id);
      if (!picked.selected) return;
      const selection = await blocker.checkAppSelection(user?.id);
      setAppCount(selection.appCount + selection.categoryCount);
      if (!selection.hasSelection) {
        await blocker.deactivateAppShield();
        update({ blockApps: false });
      } else if (config.blockApps) {
        await blocker.activateAppShield(user?.id);
      }
      toast.success('Selection updated.');
    } catch {
      toast.error('Could not update blocked apps. Try again.');
    } finally {
      setAppBusy(false);
    }
  };

  // ── Schedule: auto-activate the enabled protection layers ────────────────
  const scheduleFiredRef = useRef<number | null>(null);
  const nextScheduled = config.scheduleEnabled ? nextOccurrence(config.scheduleStart, now) : null;

  useEffect(() => {
    if (!config.scheduleEnabled) {
      scheduleFiredRef.current = null;
      return;
    }
    const due = nextOccurrence(config.scheduleStart, now) - 24 * 60 * 60 * 1000;
    // due = the most recent occurrence of the start time
    if (now - due >= 0 && now - due < 60_000 && scheduleFiredRef.current !== due) {
      scheduleFiredRef.current = due;
      (async () => {
        if (!isPremium) return;
        if (config.blockWebsites) await blocker.activate().catch(() => undefined);
        if (config.blockApps) await blocker.activateAppShield(user?.id).catch(() => undefined);
        if (!config.active) {
          await activateShield({ ...config, active: true });
          update({ active: true });
        }
        toast('Scheduled Shield activated.');
      })();
    }
  }, [now, config.scheduleEnabled, config.scheduleStart, config.blockWebsites, config.blockApps]);


  return (
    <motion.div
      className="min-h-screen bg-background px-5 pt-12 pb-44"
      variants={stagger}
      initial="hidden"
      animate="show"
    >
      <motion.div variants={fadeUp} className="flex items-center justify-between mb-8">
        <h1 className="font-display text-xl tracking-widest text-primary">SHIELD</h1>
        {isPremium && (
          <span className="flex items-center gap-1 text-[9px] tracking-widest uppercase text-primary">
            <Sparkles size={10} /> Premium
          </span>
        )}
      </motion.div>

      <motion.p variants={fadeUp} className="text-center text-[10px] text-muted-foreground tracking-[0.3em] uppercase mb-2">
        Reforged Shield
      </motion.p>
      <motion.h2 variants={fadeUp} className="text-center font-display text-3xl tracking-wider text-foreground mb-2">
        Device Protection
      </motion.h2>
      <motion.p variants={fadeUp} className="text-center text-sm text-muted-foreground mb-10 max-w-xs mx-auto">
        Block adult content across your entire device. One switch, total discipline.
      </motion.p>

      {/* Master toggle */}
      <motion.div variants={fadeUp} className="flex flex-col items-center mb-10">
        <motion.button
          onClick={handleMasterToggle}
          aria-label={config.active ? 'Deactivate Shield' : 'Activate Shield'}
          disabled={busy}
          whileTap={{ scale: 0.96 }}
          animate={config.active ? { scale: [1, 1.05, 1] } : { scale: 1 }}
          transition={config.active ? { duration: 0.45, ease: 'easeOut' } : { type: 'spring', stiffness: 300, damping: 14 }}
          className="relative w-48 h-48 rounded-full flex items-center justify-center"
        >
          <AnimatePresence>
            {config.active && (
              <motion.div
                key="glow"
                className="absolute inset-0 rounded-full bg-primary/40 blur-3xl"
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: [1, 1.08, 1], opacity: 1 }}
                exit={{ scale: 0.7, opacity: 0 }}
                transition={{ scale: { duration: 2.6, repeat: Infinity, ease: 'easeInOut' }, opacity: { duration: 0.4 } }}
              />
            )}
          </AnimatePresence>
          <div
            className={`relative w-44 h-44 rounded-full flex items-center justify-center border-2 overflow-hidden transition-colors ${
              config.active ? 'border-primary' : 'border-border bg-secondary'
            }`}
            style={
              config.active
                ? { boxShadow: '0 0 60px -10px hsl(25 95% 53% / 0.7), inset 0 0 30px hsl(25 95% 53% / 0.2)' }
                : undefined
            }
          >
            {/* Radial wipe fill on activation */}
            <AnimatePresence>
              {config.active && (
                <motion.div
                  key="fill"
                  className="absolute inset-0 rounded-full bg-primary/20"
                  initial={{ clipPath: 'circle(0% at 50% 50%)', opacity: 0.6 }}
                  animate={{ clipPath: 'circle(75% at 50% 50%)', opacity: 1 }}
                  exit={{ clipPath: 'circle(0% at 50% 50%)', opacity: 0 }}
                  transition={{ duration: 0.4, ease: [0.4, 0, 0.2, 1] }}
                />
              )}
            </AnimatePresence>
            <motion.div
              key={config.active ? 'on' : 'off'}
              className="relative"
              initial={{ scale: 0.7, opacity: 0, rotate: -20 }}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 240, damping: 16 }}
            >
              {config.active ? (
                <ShieldCheck size={64} className="text-primary" strokeWidth={1.5} />
              ) : (
                <Shield size={64} className="text-muted-foreground" strokeWidth={1.5} />
              )}
            </motion.div>
          </div>
        </motion.button>


        <motion.p
          key={config.active ? 'active-label' : 'inactive-label'}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className={`mt-6 font-display text-sm tracking-[0.25em] uppercase ${
            config.active ? 'text-primary' : 'text-muted-foreground'
          }`}
        >
          {config.active ? 'Shield Active · Adult Content Blocked' : 'Activate Device Protection'}
        </motion.p>
        <p className="text-[11px] text-muted-foreground mt-2">
          {config.active ? 'Tap to deactivate' : 'Tap the shield to enable'}
        </p>

        {/* Iron Lock status pill */}
        {config.active && (isLocked || inCooldown) && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className={`mt-5 px-4 py-2 rounded-full border text-[11px] tracking-widest uppercase flex items-center gap-2 ${
              inCooldown
                ? 'border-destructive/60 bg-destructive/10 text-destructive'
                : 'border-primary/50 bg-primary/10 text-primary'
            }`}
          >
            <Lock size={12} />
            {inCooldown ? (
              <span className="flex items-center gap-1">
                Cooldown · <TickingRemaining ms={config.cooldownUntil! - now} />
              </span>
            ) : (
              <span className="flex items-center gap-1">
                Iron Lock · <TickingRemaining ms={config.lockUntil! - now} /> left
              </span>
            )}
          </motion.div>

        )}
      </motion.div>

      {/* Inline permission error banner */}
      <AnimatePresence>
        {permError && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="mb-6 rounded-xl border border-destructive/50 bg-destructive/10 p-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle size={18} className="text-destructive shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-destructive mb-1">
                  {blocker.platform === 'ios'
                    ? 'Screen Time authorization required'
                    : 'System permissions required'}
                </p>
                <p className="text-xs text-muted-foreground mb-3">
                  {blocker.platform === 'ios'
                    ? 'Reforged needs Screen Time authorization to block adult content across browsers and apps. Approve the prompt to engage the Shield.'
                    : 'Reforged needs Accessibility and Usage Access permissions to block adult content across browsers. Toggle Reforged on in each menu below.'}
                </p>
                {blocker.platform === 'android' && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => showDisclosureThen(() => void openAndroidAccessibilitySettings())}
                      disabled={permError.accessibility === true}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                        permError.accessibility
                          ? 'border-border bg-secondary text-muted-foreground'
                          : 'border-destructive/50 bg-destructive/15 text-destructive'
                      }`}
                    >
                      <SettingsIcon size={12} />
                      Accessibility {permError.accessibility ? '✓' : ''}
                    </button>
                    <button
                      onClick={() => blocker.openUsageAccessSettings()}
                      disabled={permError.usageAccess === true}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                        permError.usageAccess
                          ? 'border-border bg-secondary text-muted-foreground'
                          : 'border-destructive/50 bg-destructive/15 text-destructive'
                      }`}
                    >
                      <SettingsIcon size={12} />
                      Usage Access {permError.usageAccess ? '✓' : ''}
                    </button>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => {
                      const openSettings = () => void blocker.openSystemSettings().catch(() => undefined);
                      if (blocker.platform !== 'android') openSettings();
                      else if (permError.accessibility === true && permError.usageAccess === false) void blocker.openUsageAccessSettings().catch(() => undefined);
                      else showDisclosureThen(openSettings);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-primary/50 bg-primary/15 text-primary"
                  >
                    <SettingsIcon size={12} />
                    Open Settings
                  </button>
                  <button
                    onClick={async () => {
                      if (blocker.platform === 'android') { await refreshAndroidPermissions(true); return; }
                      const next = await blocker.checkPermissions();
                      if (next.status === 'authorized') setPermError(null);
                      else setPermError(next);
                    }}
                    className="text-[11px] tracking-widest uppercase text-primary"
                  >
                    Re-check permissions →
                  </button>
                </div>

              </div>
              <button onClick={() => setPermError(null)} className="text-muted-foreground">
                <X size={16} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>


      {/* Sub-toggles */}
      <motion.p variants={fadeUp} className="text-[10px] text-muted-foreground tracking-[0.3em] uppercase mb-3">
        Protection Layers
      </motion.p>
      <motion.div variants={fadeUp} className="space-y-3 mb-6">
        <SubToggle
          icon={<Globe size={18} />}
          label="Block Adult Websites"
          desc="Network-level domain filtering"
          enabled={config.blockWebsites}
          onToggle={(v) => update({ blockWebsites: v })}
          disabled={config.active && (isLocked || inCooldown)}
        />
        <SubToggle
          icon={<Search size={18} />}
          label="Enforce Google SafeSearch"
          desc="Locks SafeSearch on across Google"
          enabled={config.enforceSafeSearch}
          onToggle={(v) => update({ enforceSafeSearch: v })}
          disabled={config.active && (isLocked || inCooldown)}
        />
        <div>
          <SubToggle
            icon={<LayoutGrid size={18} />}
            label="Block Distracting Apps"
            desc={appSelectionLocked ? (appEditLocked ? 'Turn off Shield to change blocked apps' : 'Add-only while Shield is active') : 'Shields the apps you select'}
            enabled={config.blockApps}
            onToggle={handleAppBlockToggle}
            disabled={appBusy || appSelectionLocked}
            onDisabledClick={appSelectionLocked ? explainAppSelectionLock : undefined}
            trailing={
              config.blockApps ? (
                <button
                  onClick={editAppSelection}
                  data-lock-exempt={appEditLocked ? undefined : ''}
                  disabled={appBusy || appEditLocked}
                  className="text-[10px] tracking-widest uppercase text-primary shrink-0 disabled:opacity-50"
                >
                  Edit Selection
                </button>
              ) : undefined
            }
          />
          <AnimatePresence>
            {config.blockApps && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="text-[11px] text-primary/80 mt-1.5 ml-4"
              >
                {appCount} apps {blocker.platform === 'android' ? 'selected' : 'blocked'}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </motion.div>

      {/* Private browsing info */}
      <motion.div
        variants={fadeUp}
        className="flex items-center gap-3 rounded-xl border border-border bg-secondary/50 px-4 py-3 mb-6"
      >
        <div className="w-9 h-9 rounded-xl bg-muted flex items-center justify-center text-muted-foreground shrink-0">
          <EyeOff size={16} />
        </div>
        <div className="min-w-0">
          <p className="text-sm text-foreground">Private Browsing Disabled</p>
          <p className="text-xs text-muted-foreground">
            Safari's private mode is automatically disabled while Shield is active, closing an easy bypass.
          </p>
        </div>
      </motion.div>

      {/* Schedule */}
      <motion.p variants={fadeUp} className="text-[10px] text-muted-foreground tracking-[0.3em] uppercase mb-3">
        Schedule
      </motion.p>
      <motion.div variants={fadeUp} className="bg-secondary rounded-xl p-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center text-primary shrink-0">
            <Clock size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm text-foreground">Auto-activate Shield</p>
            <button
              onClick={() => setTimePickerOpen(true)}
              className="text-xs text-primary tracking-wide"
            >
              {formatClock(config.scheduleStart)} – {formatClock(config.scheduleEnd)}
            </button>
          </div>
          <button
            onClick={() => update({ scheduleEnabled: !config.scheduleEnabled })}
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
              config.scheduleEnabled ? 'bg-primary' : 'bg-background border border-border'
            }`}
            aria-pressed={config.scheduleEnabled}
          >
            <motion.span
              layout
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
              className={`absolute top-0.5 ${config.scheduleEnabled ? 'right-0.5' : 'left-0.5'} w-5 h-5 rounded-full bg-foreground`}
            />
          </button>
        </div>
        <AnimatePresence>
          {config.scheduleEnabled && nextScheduled && (
            <motion.p
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="text-[11px] text-muted-foreground mt-3 pl-12"
            >
              Next activation in <TickingRemaining ms={nextScheduled - now} /> ·{' '}
              {formatClock(config.scheduleStart)}
            </motion.p>
          )}
        </AnimatePresence>
      </motion.div>


      <motion.p variants={fadeUp} className="text-[10px] text-muted-foreground tracking-[0.3em] uppercase mb-3">
        Iron Lock
      </motion.p>
      <motion.div variants={fadeUp} className="bg-secondary rounded-xl p-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center">
            <Lock size={18} className="text-primary" />
          </div>
          <div className="flex-1">
            <p className="text-sm text-foreground font-medium">Commitment Lock</p>
            <p className="text-xs text-muted-foreground">
              Choose a lock duration when you activate the Shield. Disabling early requires a written accountability statement and a 12-hour cooldown.
            </p>
          </div>
        </div>
      </motion.div>

      <PaywallModal
        open={paywallOpen}
        onClose={() => setPaywallOpen(false)}
        reason="Reforged Shield is a Premium feature. Block adult content system-wide."
        extraFeatures={[{ label: 'System-Wide Adult Content Blocker', desc: 'Stop temptation at the source — across every app.' }]}
      />

      <AccessibilityDisclosureModal
        open={disclosureOpen}
        onAgree={handleDisclosureAgree}
        onCancel={handleDisclosureDecline}
      />

      {blocker.androidAppPicker && (
        <AndroidAppPickerModal
          key={blocker.androidAppPicker.userId || 'guest'}
          userId={blocker.androidAppPicker.userId}
          onSave={packages => blocker.finishAndroidAppPicker(packages)}
          onCancel={() => blocker.finishAndroidAppPicker()}
          locked={appSelectionLocked}
        />
      )}

      <DurationPickerModal
        open={durationPickerOpen}
        onClose={() => !busy && setDurationPickerOpen(false)}
        onConfirm={confirmActivation}
        busy={busy}
      />

      <IronLockOverlay
        open={ironLockOpen}
        onClose={() => setIronLockOpen(false)}
        onConfirm={startCooldown}
        remainingLockMs={config.lockUntil ? config.lockUntil - now : 0}
      />

      <TimeRangeModal
        open={timePickerOpen}
        start={config.scheduleStart}
        end={config.scheduleEnd}
        onClose={() => setTimePickerOpen(false)}
        onSave={(start, end) => {
          update({ scheduleStart: start, scheduleEnd: end });
          setTimePickerOpen(false);
        }}
      />
    </motion.div>
  );
};

/** Smoothly ticking countdown — the trailing unit fades/slides on each change. */
const TickingRemaining = ({ ms }: { ms: number }) => {
  const text = formatRemaining(ms);
  const parts = text.split(' ');
  const head = parts.slice(0, -1).join(' ');
  const tail = parts[parts.length - 1];
  return (
    <span className="inline-flex items-baseline gap-1 tabular-nums">
      {head && <span>{head}</span>}
      <span className="relative inline-block overflow-hidden">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={tail}
            initial={{ y: 8, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -8, opacity: 0, position: 'absolute' }}
            transition={{ duration: 0.28, ease: [0.4, 0, 0.2, 1] }}
            className="inline-block"
          >
            {tail}
          </motion.span>
        </AnimatePresence>
      </span>
    </span>
  );
};

/** Simple 24h time-range picker sheet. */
const TimeRangeModal = ({
  open,
  start,
  end,
  onClose,
  onSave,
}: {
  open: boolean;
  start: string;
  end: string;
  onClose: () => void;
  onSave: (start: string, end: string) => void;
}) => {
  const [s, setS] = useState(start);
  const [e, setE] = useState(end);
  useEffect(() => {
    if (open) {
      setS(start);
      setE(end);
    }
  }, [open, start, end]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="w-full max-w-md bg-card border border-border rounded-t-3xl sm:rounded-3xl p-6"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 280, damping: 30 }}
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-display text-lg tracking-widest text-primary">SCHEDULE</h3>
              <button onClick={onClose} className="text-muted-foreground">
                <X size={20} />
              </button>
            </div>
            <div className="space-y-4 mb-6">
              <label className="flex items-center justify-between">
                <span className="text-sm text-foreground">Start</span>
                <input
                  type="time"
                  value={s}
                  onChange={(ev) => setS(ev.target.value)}
                  className="bg-secondary border border-border rounded-lg px-3 py-2 text-sm text-foreground"
                />
              </label>
              <label className="flex items-center justify-between">
                <span className="text-sm text-foreground">End</span>
                <input
                  type="time"
                  value={e}
                  onChange={(ev) => setE(ev.target.value)}
                  className="bg-secondary border border-border rounded-lg px-3 py-2 text-sm text-foreground"
                />
              </label>
            </div>
            <button
              onClick={() => onSave(s, e)}
              className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-display tracking-widest text-sm"
            >
              SAVE
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

interface SubToggleProps {
  icon: React.ReactNode;
  label: string;
  desc: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  disabled?: boolean;
  onDisabledClick?: () => void;
  trailing?: React.ReactNode;
}

const SubToggle = ({ icon, label, desc, enabled, onToggle, disabled, onDisabledClick, trailing }: SubToggleProps) => (
  <div
    onClickCapture={disabled && onDisabledClick ? (event) => {
      if ((event.target as HTMLElement).closest('[data-lock-exempt]')) return;
      event.preventDefault();
      event.stopPropagation();
      onDisabledClick();
    } : undefined}
    className={`flex items-center gap-3 bg-secondary rounded-xl px-4 py-3 transition-opacity ${
      disabled ? 'opacity-50' : ''
    }`}
  >
    <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center text-primary shrink-0">
      {icon}
    </div>
    <div className="flex-1 min-w-0">
      <p className="text-sm text-foreground">{label}</p>
      <p className="text-xs text-muted-foreground truncate">{desc}</p>
    </div>
    {trailing}

    <button
      onClick={() => !disabled && onToggle(!enabled)}
      disabled={disabled}
      className={`relative w-11 h-6 rounded-full transition-colors ${
        enabled ? 'bg-primary' : 'bg-background border border-border'
      }`}
      aria-pressed={enabled}
      aria-label={label}
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
        className={`absolute top-0.5 ${enabled ? 'right-0.5' : 'left-0.5'} w-5 h-5 rounded-full bg-foreground`}
      />
    </button>
  </div>
);

// ─── Duration Picker ────────────────────────────────────────────────────────
const DurationPickerModal = ({
  open,
  onClose,
  onConfirm,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (hours: number) => void;
  busy: boolean;
}) => {
  const [selected, setSelected] = useState<number>(24);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="w-full max-w-md bg-card border border-border rounded-t-3xl sm:rounded-3xl p-6"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 280, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-display text-lg tracking-widest text-primary">IRON LOCK</h3>
              <button onClick={onClose} className="text-muted-foreground" disabled={busy}>
                <X size={20} />
              </button>
            </div>
            <p className="text-sm text-foreground mb-1">Choose your lock duration.</p>
            <p className="text-xs text-muted-foreground mb-5">
              Once engaged, the Shield cannot be turned off until this period ends — or until you complete an accountability statement and a 12-hour cooldown.
            </p>
            <div className="space-y-2 mb-6">
              {LOCK_OPTIONS.map((opt) => (
                <button
                  key={opt.hours}
                  onClick={() => setSelected(opt.hours)}
                  className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border transition-all ${
                    selected === opt.hours
                      ? 'border-primary bg-primary/15 text-foreground'
                      : 'border-border bg-secondary text-muted-foreground'
                  }`}
                >
                  <span className="font-display tracking-wider">{opt.label}</span>
                  <Lock size={16} className={selected === opt.hours ? 'text-primary' : ''} />
                </button>
              ))}
            </div>
            <button
              onClick={() => onConfirm(selected)}
              disabled={busy}
              className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-display tracking-widest uppercase disabled:opacity-60"
            >
              {busy ? 'Engaging…' : 'Engage Iron Lock'}
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

// ─── Iron Lock Accountability Overlay ───────────────────────────────────────
const IronLockOverlay = ({
  open,
  onClose,
  onConfirm,
  remainingLockMs,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  remainingLockMs: number;
}) => {
  const [typed, setTyped] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  const matches = typed === ACCOUNTABILITY_PHRASE;

  // Block paste / drop so the user must type each character.
  const blockPaste = (e: React.ClipboardEvent | React.DragEvent) => {
    e.preventDefault();
    toast.error('Pasting is disabled. Type the statement out.');
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 backdrop-blur-md px-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.div
            className="w-full max-w-md rounded-3xl border-2 p-6"
            style={{
              borderColor: 'hsl(0 72% 42%)',
              background: 'linear-gradient(180deg, hsl(0 50% 8%) 0%, hsl(0 35% 5%) 100%)',
              boxShadow: '0 0 80px -10px hsl(0 80% 40% / 0.6), inset 0 0 40px hsl(0 80% 40% / 0.1)',
            }}
            initial={{ scale: 0.92, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.92, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2" style={{ color: 'hsl(0 90% 65%)' }}>
                <AlertTriangle size={20} />
                <span className="font-display tracking-[0.3em] text-sm uppercase">{remainingLockMs > 0 ? 'Iron Lock Active' : 'Shield Active'}</span>
              </div>
              <button onClick={onClose} style={{ color: 'hsl(0 60% 70%)' }}>
                <X size={20} />
              </button>
            </div>

            {remainingLockMs > 0 && (
              <p className="text-[11px] tracking-widest uppercase mb-2" style={{ color: 'hsl(0 70% 70%)' }}>
                Lock remaining: {formatRemaining(remainingLockMs)}
              </p>
            )}
            <h3 className="font-display text-2xl tracking-wider mb-3" style={{ color: 'hsl(0 0% 98%)' }}>
              Are you certain?
            </h3>
            <p className="text-sm mb-5" style={{ color: 'hsl(0 30% 85%)' }}>
              To lower your defenses, type the following statement exactly. Pasting is disabled.
            </p>

            <div
              className="rounded-xl p-4 mb-4 text-sm leading-relaxed"
              style={{
                background: 'hsl(0 40% 10%)',
                border: '1px solid hsl(0 50% 25%)',
                color: 'hsl(0 20% 92%)',
                fontFamily: 'ui-serif, Georgia, serif',
              }}
            >
              “{ACCOUNTABILITY_PHRASE}”
            </div>

            <textarea
              ref={textareaRef}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onPaste={blockPaste}
              onDrop={blockPaste}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              rows={5}
              placeholder="Type the statement here…"
              className="w-full rounded-xl p-3 text-sm resize-none focus:outline-none"
              style={{
                background: 'hsl(0 30% 6%)',
                border: `1px solid ${matches ? 'hsl(0 80% 55%)' : 'hsl(0 40% 20%)'}`,
                color: 'hsl(0 0% 98%)',
              }}
            />

            <div className="mt-2 flex items-center justify-between text-[11px]">
              <span style={{ color: 'hsl(0 30% 70%)' }}>
                {typed.length}/{ACCOUNTABILITY_PHRASE.length} characters
              </span>
              <span style={{ color: matches ? 'hsl(0 80% 65%)' : 'hsl(0 30% 60%)' }}>
                {matches ? 'Statement verified' : 'Exact match required'}
              </span>
            </div>

            <button
              onClick={onConfirm}
              disabled={!matches}
              className="w-full mt-5 py-3 rounded-xl font-display tracking-widest uppercase transition-all"
              style={{
                background: matches ? 'hsl(0 72% 45%)' : 'hsl(0 30% 18%)',
                color: matches ? 'hsl(0 0% 100%)' : 'hsl(0 20% 55%)',
                cursor: matches ? 'pointer' : 'not-allowed',
                boxShadow: matches ? '0 10px 30px -10px hsl(0 80% 40% / 0.7)' : 'none',
              }}
            >
              Confirm · Start 12h Cooldown
            </button>

            <p className="mt-3 text-[11px] text-center" style={{ color: 'hsl(0 30% 65%)' }}>
              The Shield will remain fully active during the 12-hour cooldown.
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default ReforgedShield;
