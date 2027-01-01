import { beforeEach, describe, expect, it, vi } from 'vitest';

const rc = vi.hoisted(() => ({ native: false, active: {} as Record<string, unknown> }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => rc.native, getPlatform: () => 'ios' },
}));
vi.mock('@revenuecat/purchases-capacitor', () => ({
  LOG_LEVEL: { WARN: 'WARN' },
  Purchases: {
    setLogLevel: vi.fn(async () => undefined),
    configure: vi.fn(async () => undefined),
    getCustomerInfo: vi.fn(async () => ({ customerInfo: { entitlements: { active: rc.active } } })),
  },
}));

import { checkPremiumStatus, PREMIUM_ENTITLEMENT_ID } from './usePremium';

describe('checkPremiumStatus', () => {
  beforeEach(() => {
    localStorage.clear();
    rc.native = false;
    rc.active = {};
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
