import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AccessibilityDisclosureModal from './AccessibilityDisclosureModal';
import ReforgedShield from './ReforgedShield';
import { getShieldConfigStorageKey } from '@/lib/shieldSuggestion';

const appState = vi.hoisted(() => ({ listener: undefined as undefined | ((s: { isActive: boolean }) => void) }));
vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn(async (_event: string, cb: (s: { isActive: boolean }) => void) => { appState.listener = cb; return { remove: async () => undefined }; }) },
}));
const PHRASE = 'I am actively choosing to lower my defenses. I accept full responsibility for letting down my guard and delaying my recovery.';
const blocker = vi.hoisted(() => ({
  platform: 'android', isNative: true,
  openUsageAccessSettings: vi.fn(async () => ({})),
  deactivate: vi.fn(async () => ({ active: false })),
  requestAuthorization: vi.fn(async () => ({ status: 'denied', accessibility: false })),
  checkPermissions: vi.fn(async () => ({ status: 'denied', accessibility: false })),
  openAccessibilitySettings: vi.fn(async () => ({})),
  openSystemSettings: vi.fn(async () => ({})),
  checkAppSelection: vi.fn(async () => ({ hasSelection: false, appCount: 0, categoryCount: 0 })),
  showAppPicker: vi.fn(async () => ({ selected: false, appCount: 0, categoryCount: 0 })),
}));
vi.mock('@/hooks/useScreenTimeBlocker', () => ({ useScreenTimeBlocker: () => blocker }));
vi.mock('@/hooks/usePremium', () => ({ usePremium: () => ({ isPremium: true }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'consent-test-user' } }) }));
vi.mock('@/components/PaywallModal', () => ({ default: () => null }));

afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

describe('Accessibility disclosure consent', () => {
  it('locks the app toggle but keeps Edit Selection open (add-only) while Shield app blocking is active', async () => {
    localStorage.setItem(getShieldConfigStorageKey('consent-test-user'), JSON.stringify({ active: true, blockApps: true }));
    render(<ReforgedShield />);
    const toggle = screen.getByRole('button', { name: 'Block Distracting Apps' });
    const edit = screen.getByRole('button', { name: 'Edit Selection' });
    expect(toggle).toBeDisabled();
    expect(edit).toBeEnabled();
    fireEvent.click(toggle);
    expect(blocker.showAppPicker).not.toHaveBeenCalled();
    fireEvent.click(edit);
    await waitFor(() => expect(blocker.showAppPicker).toHaveBeenCalledTimes(1));
    expect(JSON.parse(localStorage.getItem(getShieldConfigStorageKey('consent-test-user'))!).blockApps).toBe(true);
  });

  it('accepts the native { accessibility, usageAccess } result with no status field and activates cleanly', async () => {
    blocker.checkPermissions.mockResolvedValue({ accessibility: true, usageAccess: true } as any);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<ReforgedShield />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate Shield' }));
    await screen.findByText('Choose your lock duration.');
    expect(screen.queryByText('System permissions required')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Agree & Continue' })).toBeNull();
    expect(blocker.openAccessibilitySettings).not.toHaveBeenCalled();
    expect(blocker.openUsageAccessSettings).not.toHaveBeenCalled();
    expect(errors.mock.calls.filter((c) => c[0] === 'checkPermissions error:')).toHaveLength(0);
    errors.mockRestore();
    blocker.checkPermissions.mockImplementation(async () => ({ status: 'denied', accessibility: false }));
  });

  it('checks permissions on mount and on resume, and stops prompting once both are granted', async () => {
    render(<ReforgedShield />);
    await waitFor(() => expect(blocker.checkPermissions).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Activate Shield' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Agree & Continue' }));
    await waitFor(() => expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(1));
    await screen.findByText('System permissions required');

    // The user grants both in Settings and comes back.
    blocker.checkPermissions.mockResolvedValue({ status: 'authorized', accessibility: true, usageAccess: true } as any);
    appState.listener!({ isActive: true });
    await waitFor(() => expect(screen.queryByText('System permissions required')).toBeNull());
    await screen.findByText('Choose your lock duration.');
    fireEvent.click(screen.getByRole('button', { name: 'Activate Shield' }));
    await waitFor(() => expect(blocker.checkPermissions).toHaveBeenCalledTimes(4));
    expect(screen.queryByRole('button', { name: 'Agree & Continue' })).toBeNull();
    expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(1);
    expect(blocker.openUsageAccessSettings).not.toHaveBeenCalled();
    blocker.checkPermissions.mockImplementation(async () => ({ status: 'denied', accessibility: false }));
  });

  it('never turns the Android Shield off without the typed statement and cooldown', async () => {
    const key = getShieldConfigStorageKey('consent-test-user');
    localStorage.setItem(key, JSON.stringify({ active: true, lockUntil: null }));
    render(<ReforgedShield />);
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Shield' }));
    const confirm = await screen.findByRole('button', { name: 'Confirm · Start 12h Cooldown' });
    expect(confirm).toBeDisabled();
    expect(blocker.deactivate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('Type the statement here…'), { target: { value: PHRASE } });
    fireEvent.click(confirm);
    const saved = JSON.parse(localStorage.getItem(key)!);
    expect(saved.active).toBe(true);
    expect(saved.cooldownUntil - Date.now()).toBeGreaterThan(11.9 * 60 * 60 * 1000);
    expect(blocker.deactivate).not.toHaveBeenCalled();
  });

  it('turns the Android Shield off only when the cooldown has run out', async () => {
    const key = getShieldConfigStorageKey('consent-test-user');
    localStorage.setItem(key, JSON.stringify({ active: true, cooldownUntil: Date.now() - 1000 }));
    render(<ReforgedShield />);
    await waitFor(() => expect(blocker.deactivate).toHaveBeenCalled());
    await waitFor(() => expect(JSON.parse(localStorage.getItem(key)!).active).toBe(false));
  });

  it('checks Android permissions live before app selection or disclosure', async () => {
    render(<ReforgedShield />);
    const label = screen.getByText('Block Distracting Apps');
    const toggle = label.closest('.flex')?.parentElement?.querySelector('button');
    if (!toggle) throw new Error('App blocking toggle not found');
    fireEvent.click(toggle);
    await screen.findByRole('button', { name: 'Agree & Continue' });
    expect(blocker.checkPermissions).toHaveBeenCalledTimes(2);
    expect(blocker.showAppPicker).not.toHaveBeenCalled();
    expect(blocker.openAccessibilitySettings).not.toHaveBeenCalled();
  });
  it('opens app selection without another disclosure when the live check is authorized', async () => {
    blocker.checkPermissions.mockResolvedValue({ status: 'authorized', accessibility: true, usageAccess: true } as any);
    render(<ReforgedShield />);
    const toggle = screen.getByText('Block Distracting Apps').closest('.flex')?.parentElement?.querySelector('button');
    if (!toggle) throw new Error('App blocking toggle not found');
    fireEvent.click(toggle);
    await waitFor(() => expect(blocker.showAppPicker).toHaveBeenCalledTimes(1));
    expect(blocker.checkPermissions).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Agree & Continue' })).toBeNull();
    expect(blocker.openAccessibilitySettings).not.toHaveBeenCalled();
    blocker.checkPermissions.mockImplementation(async () => ({ status: 'denied', accessibility: false }));
  });
  it('opens settings only after explicit agreement', () => {
    const openSettings = vi.fn();
    const cancel = vi.fn();
    render(<AccessibilityDisclosureModal open onAgree={openSettings} onCancel={cancel} />);
    expect(openSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Agree & Continue' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('cancels without opening settings', () => {
    const openSettings = vi.fn();
    const cancel = vi.fn();
    render(<AccessibilityDisclosureModal open onAgree={openSettings} onCancel={cancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(openSettings).not.toHaveBeenCalled();
  });

  it('gates Shield authorization and every settings retry behind agreement', async () => {
    render(<ReforgedShield />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate Shield' }));
    expect(blocker.requestAuthorization).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(blocker.requestAuthorization).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Activate Shield' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Agree & Continue' }));
    await waitFor(() => expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(1));
    expect(blocker.requestAuthorization).not.toHaveBeenCalled();
    expect(blocker.checkPermissions).toHaveBeenCalledTimes(3);

    fireEvent.click(await screen.findByRole('button', { name: 'Open Settings' }));
    expect(blocker.openSystemSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Agree & Continue' }));
    expect(blocker.openSystemSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Accessibility' }));
    expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Agree & Continue' }));
    await waitFor(() => expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Re-check permissions →' }));
    await waitFor(() => expect(blocker.checkPermissions).toHaveBeenCalledTimes(4));
    expect(blocker.requestAuthorization).not.toHaveBeenCalled();
  });
});