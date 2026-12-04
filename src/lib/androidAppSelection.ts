export const ANDROID_APPS = [
  { name: 'Instagram', packageName: 'com.instagram.android' },
  { name: 'TikTok', packageName: 'com.zhiliaoapp.musically' },
  { name: 'YouTube', packageName: 'com.google.android.youtube' },
  { name: 'Facebook', packageName: 'com.facebook.katana' },
  { name: 'Snapchat', packageName: 'com.snapchat.android' },
  { name: 'Reddit', packageName: 'com.reddit.frontpage' },
  { name: 'X', packageName: 'com.twitter.android' },
  { name: 'Discord', packageName: 'com.discord' },
];

export function validPackageName(value: string) {
  return /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(value);
}

const key = (userId?: string) => `reforged:android-apps:${userId || 'guest'}`;
export function readAndroidAppState(userId?: string): { packages: string[]; active: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(key(userId)) || '{}');
    const packages = Array.isArray(saved.packages)
      ? [...new Set<string>(saved.packages.filter((p: unknown) => typeof p === 'string' && validPackageName(p)))] : [];
    return { packages, active: saved.active === true && packages.length > 0 };
  } catch {
    return { packages: [], active: false };
  }
}

export function saveAndroidAppSelection(userId: string | undefined, packages: string[]) {
  const previous = readAndroidAppState(userId);
  const clean = [...new Set(packages.map(p => p.trim()).filter(validPackageName))];
  localStorage.setItem(key(userId), JSON.stringify({ packages: clean, active: previous.active && clean.length > 0 }));
}

export function setAndroidAppBlocking(userId: string | undefined, active: boolean) {
  const state = readAndroidAppState(userId);
  const next = { ...state, active: active && state.packages.length > 0 };
  localStorage.setItem(key(userId), JSON.stringify(next));
  return { active: next.active, reason: 'local-only' };
}

export function androidSelectionCounts(userId?: string) {
  const { packages } = readAndroidAppState(userId);
  return { hasSelection: packages.length > 0, appCount: packages.length, categoryCount: 0 };
}