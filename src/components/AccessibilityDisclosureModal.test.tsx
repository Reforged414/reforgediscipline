import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AccessibilityDisclosureModal from './AccessibilityDisclosureModal';
import ReforgedShield from './ReforgedShield';

const blocker = vi.hoisted(() => ({
  platform: 'android', isNative: true,
  requestAuthorization: vi.fn(async () => ({ status: 'denied', accessibility: false })),
  checkPermissions: vi.fn(async () => ({ status: 'denied', accessibility: false })),
  openAccessibilitySettings: vi.fn(async () => ({})),
  openSystemSettings: vi.fn(async () => ({})),
  checkAppSelection: vi.fn(async () => ({ hasSelection: false, appCount: 0, categoryCount: 0 })),
}));
vi.mock('@/hooks/useScreenTimeBlocker', () => ({ useScreenTimeBlocker: () => blocker }));
vi.mock('@/hooks/usePremium', () => ({ usePremium: () => ({ isPremium: true }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'consent-test-user' } }) }));
vi.mock('@/components/PaywallModal', () => ({ default: () => null }));

afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

describe('Accessibility disclosure consent', () => {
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