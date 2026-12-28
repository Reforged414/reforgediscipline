import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AccessibilityDisclosureModal from './AccessibilityDisclosureModal';
import ReforgedShield from './ReforgedShield';
import { getShieldConfigStorageKey } from '@/lib/shieldSuggestion';

const blocker = vi.hoisted(() => ({
  platform: 'android', isNative: true,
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
  it('locks the app toggle and picker while Shield app blocking is active', () => {
    localStorage.setItem(getShieldConfigStorageKey('consent-test-user'), JSON.stringify({ active: true, blockApps: true }));
    render(<ReforgedShield />);
    const toggle = screen.getByRole('button', { name: 'Block Distracting Apps' });
    const edit = screen.getByRole('button', { name: 'Edit Selection' });
    expect(toggle).toBeDisabled();
    expect(edit).toBeDisabled();
    fireEvent.click(toggle);
    fireEvent.click(edit);
    expect(blocker.showAppPicker).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(getShieldConfigStorageKey('consent-test-user'))!).blockApps).toBe(true);
  });

  it('checks Android permissions live before app selection or disclosure', async () => {
    render(<ReforgedShield />);
    const label = screen.getByText('Block Distracting Apps');
    const toggle = label.closest('.flex')?.parentElement?.querySelector('button');
    if (!toggle) throw new Error('App blocking toggle not found');
    fireEvent.click(toggle);
    await screen.findByRole('button', { name: 'Agree & Continue' });
    expect(blocker.checkPermissions).toHaveBeenCalledTimes(1);
    expect(blocker.showAppPicker).not.toHaveBeenCalled();
    expect(blocker.openAccessibilitySettings).not.toHaveBeenCalled();
  });
  it('opens app selection without another disclosure when the live check is authorized', async () => {
    blocker.checkPermissions.mockResolvedValueOnce({ status: 'authorized', accessibility: true });
    render(<ReforgedShield />);
    const toggle = screen.getByText('Block Distracting Apps').closest('.flex')?.parentElement?.querySelector('button');
    if (!toggle) throw new Error('App blocking toggle not found');
    fireEvent.click(toggle);
    await waitFor(() => expect(blocker.showAppPicker).toHaveBeenCalledTimes(1));
    expect(blocker.checkPermissions).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Agree & Continue' })).toBeNull();
    expect(blocker.openAccessibilitySettings).not.toHaveBeenCalled();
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
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(blocker.requestAuthorization).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Activate Shield' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agree & Continue' }));
    await waitFor(() => expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(1));
    expect(blocker.requestAuthorization).not.toHaveBeenCalled();
    expect(blocker.checkPermissions).toHaveBeenCalledTimes(1);

    fireEvent.click(await screen.findByRole('button', { name: 'Open Settings' }));
    expect(blocker.openSystemSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Agree & Continue' }));
    expect(blocker.openSystemSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Accessibility' }));
    expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Agree & Continue' }));
    await waitFor(() => expect(blocker.openAccessibilitySettings).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Re-check permissions →' }));
    await waitFor(() => expect(blocker.checkPermissions).toHaveBeenCalledTimes(2));
    expect(blocker.requestAuthorization).not.toHaveBeenCalled();
  });
});