import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAndroidAppState, saveAndroidAppSelection } from '@/lib/androidAppSelection';
import AndroidAppPickerModal from '@/components/AndroidAppPickerModal';
import { useScreenTimeBlocker } from './useScreenTimeBlocker';

const nativeShield = vi.hoisted(() => ({
  setBlockedApps: vi.fn(async ({ packages }: { packages: string[] }) => ({ saved: true, count: packages.length })),
  activateShield: vi.fn(async () => ({ active: true })),
  deactivateShield: vi.fn(async () => ({ active: false })),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true },
  registerPlugin: () => nativeShield,
}));
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); });

describe('Android app selection', () => {
  it('returns per-account saved package counts with no categories', async () => {
    saveAndroidAppSelection('alice', ['com.instagram.android', 'com.google.android.youtube', 'com.instagram.android']);
    const { result } = renderHook(() => useScreenTimeBlocker('alice'));
    expect(await result.current.checkAppSelection('alice')).toEqual({ hasSelection: true, appCount: 2, categoryCount: 0 });
    expect(await result.current.checkAppSelection('bob')).toEqual({ hasSelection: false, appCount: 0, categoryCount: 0 });
  });

  it('saves common and custom packages and resolves the picker before activation', async () => {
    function Harness() {
      const blocker = useScreenTimeBlocker('alice');
      return <>
        <button onClick={async () => { const picked = await blocker.showAppPicker('alice'); if (picked.selected) await blocker.activateAppShield('alice'); }}>Choose apps</button>
        {blocker.androidAppPicker && <AndroidAppPickerModal userId="alice" onSave={p => blocker.finishAndroidAppPicker(p)} onCancel={() => blocker.finishAndroidAppPicker()} />}
      </>;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose apps' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Instagram' }));
    fireEvent.change(screen.getByLabelText('Custom package'), { target: { value: 'com.example.distraction' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add package' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Selection' }));
    await waitFor(() => expect(readAndroidAppState('alice')).toEqual({ packages: ['com.instagram.android', 'com.example.distraction'], active: true }));
    expect(readAndroidAppState('bob').active).toBe(false);
    expect(nativeShield.setBlockedApps).toHaveBeenCalledWith({ packages: ['com.instagram.android', 'com.example.distraction'] });
    expect(nativeShield.activateShield).toHaveBeenCalledWith({ packages: ['com.instagram.android', 'com.example.distraction'] });
  });

  it('forwards packages whenever the Android Shield is activated', async () => {
    saveAndroidAppSelection('alice', ['com.google.android.youtube']);
    const { result } = renderHook(() => useScreenTimeBlocker('alice'));
    await result.current.activate();
    expect(nativeShield.setBlockedApps).toHaveBeenCalledWith({ packages: ['com.google.android.youtube'] });
    expect(nativeShield.activateShield).toHaveBeenCalledWith({ packages: ['com.google.android.youtube'] });
    expect(nativeShield.setBlockedApps.mock.invocationCallOrder[0]).toBeLessThan(nativeShield.activateShield.mock.invocationCallOrder[0]);
  });

  it('keeps deactivation on the ScreenTimeShield bridge', async () => {
    const { result } = renderHook(() => useScreenTimeBlocker('alice'));
    await result.current.deactivate();
    expect(nativeShield.deactivateShield).toHaveBeenCalledTimes(1);
  });

  it('is add-only while the Shield lock is active: saved apps stay, new ones are combined', async () => {
    saveAndroidAppSelection('alice', ['com.instagram.android']);
    const onSave = vi.fn();
    render(<AndroidAppPickerModal userId="alice" onSave={onSave} onCancel={vi.fn()} locked />);
    const instagram = screen.getByRole('checkbox', { name: 'Instagram' });
    expect(instagram).toBeChecked();
    expect(instagram).toBeDisabled();
    fireEvent.click(instagram);
    fireEvent.click(screen.getByRole('checkbox', { name: 'YouTube' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Selection' }));
    const combined = ['com.instagram.android', 'com.google.android.youtube'];
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(combined));
    expect(nativeShield.setBlockedApps).toHaveBeenCalledWith({ packages: combined });
  });

  it('cancel preserves previous selections and resolves selected false', async () => {
    saveAndroidAppSelection('alice', ['com.instagram.android']);
    const { result } = renderHook(() => useScreenTimeBlocker('alice'));
    let picked: Promise<{ selected: boolean; appCount: number; categoryCount: number }> | undefined;
    act(() => { picked = result.current.showAppPicker('alice'); });
    act(() => result.current.finishAndroidAppPicker());
    expect(await picked).toEqual({ selected: false, appCount: 1, categoryCount: 0 });
    expect(readAndroidAppState('alice').packages).toEqual(['com.instagram.android']);
  });

  it('toggles persisted blocking off without clearing selection or another account', async () => {
    saveAndroidAppSelection('alice', ['com.instagram.android']);
    saveAndroidAppSelection('bob', ['com.reddit.frontpage']);
    const { result } = renderHook(() => useScreenTimeBlocker('alice'));
    await result.current.activateAppShield('alice');
    await result.current.activateAppShield('bob');
    await result.current.deactivateAppShield();
    expect(readAndroidAppState('alice')).toEqual({ active: false, packages: ['com.instagram.android'] });
    expect(readAndroidAppState('bob').active).toBe(true);
  });

  it('does not activate an empty selection', async () => {
    const { result } = renderHook(() => useScreenTimeBlocker('alice'));
    expect((await result.current.activateAppShield('alice')).active).toBe(false);
  });
});