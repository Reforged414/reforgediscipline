import type { PermissionState } from '@/hooks/useScreenTimeBlocker';

/**
 * Android's native checkPermissions() returns only { accessibility, usageAccess }.
 * The two booleans decide the status; a `status` field is optional and never required.
 */
export function normalizeAndroidPermissions(res: Partial<PermissionState> | null | undefined): PermissionState {
  const accessibility = typeof res?.accessibility === 'boolean' ? res.accessibility : undefined;
  const usageAccess = typeof res?.usageAccess === 'boolean' ? res.usageAccess : undefined;
  let status: PermissionState['status'] = res?.status ?? 'denied';
  if (accessibility === false || usageAccess === false) status = 'denied';
  else if (accessibility === true && usageAccess === true) status = 'authorized';
  return { ...(res ?? {}), status, accessibility, usageAccess };
}
