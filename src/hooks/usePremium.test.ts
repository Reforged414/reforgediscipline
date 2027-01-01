import { beforeEach, describe, expect, it, vi } from 'vitest';

const rc = vi.hoisted(() => ({ native: false, active: {} as Record<string, unknown>, calls: [] as string[] }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => rc.native, getPlatform: () => 'ios' },
}));
vi.mock('@revenuecat/purchases-capacitor', () => ({
  LOG_LEVEL: { WARN: 'WARN' },
  Purchases: {
    setLogLevel: vi.fn(async () => undefined),
    configure: vi.fn(async () => undefined),
    getCustomerInfo: vi.fn(async () => {
      rc.calls.push('getCustomerInfo');
      return { customerInfo: { entitlements: { active: rc.active } } };
    }),
    logIn: vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      rc.calls.push('logIn');
      return {};
    }),
    logOut: vi.fn(async () => undefined),
    restorePurchases: vi.fn(async () => {
      rc.calls.push('restorePurchases');
      return { customerInfo: { entitlements: { active: rc.active } } };
    }),
  },
}));

import { checkPremiumStatus, loginRevenueCat, restorePurchases, PREMIUM_ENTITLEMENT_ID } from './usePremium';

describe('checkPremiumStatus', () => {
  beforeEach(() => {
    localStorage.clear();
    rc.native = false;
    rc.active = {};
    rc.calls = [];
  });

  it('finishes logIn before reading customerInfo after sign-in, without restoring', async () => {
    rc.native = true;
    void loginRevenueCat('user-1');
    expect(await checkPremiumStatus()).toBe(false);
    expect(rc.calls[0]).toBe('logIn');
    expect(rc.calls).toContain('getCustomerInfo');
    expect(rc.calls).not.toContain('restorePurchases');
  });

  it('restore reports no active subscription for an unsubscribed account', async () => {
    rc.native = true;
    expect(await restorePurchases()).toBe(false);
    rc.active = { [PREMIUM_ENTITLEMENT_ID]: {} };
    expect(await restorePurchases()).toBe(true);
  });

  it('is not premium on a native device without the active entitlement', async () => {
    rc.native = true;
    expect(await checkPremiumStatus()).toBe(false);
  });

  it('is premium on a native device only with the active entitlement', async () => {
    rc.native = true;
    rc.active = { [PREMIUM_ENTITLEMENT_ID]: {} };
    expect(await checkPremiumStatus()).toBe(true);
  });

  it('is not premium on web unless the test flag is set', async () => {
    expect(await checkPremiumStatus()).toBe(false);
  });
});
