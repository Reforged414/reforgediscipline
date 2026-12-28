import { useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ANDROID_APPS, readAndroidAppState, validPackageName } from '@/lib/androidAppSelection';
import { ScreenTimeShield } from '@/hooks/useScreenTimeBlocker';

export default function AndroidAppPickerModal({ userId, onSave, onCancel, locked = false }: {
  userId?: string; onSave: (packages: string[]) => void; onCancel: () => void; locked?: boolean;
}) {
  // While Shield is active (`locked`) the picker is add-only: saved apps stay checked and cannot be removed.
  const [saved] = useState(() => readAndroidAppState(userId).packages);
  const [packages, setPackages] = useState(saved);
  const isLockedApp = (pkg: string) => locked && saved.includes(pkg);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const explainLock = () => toast('Turn off Shield to remove a blocked app.');
  const customs = packages.filter(p => !ANDROID_APPS.some(app => app.packageName === p));
  const toggle = (pkg: string) => {
    if (isLockedApp(pkg)) { explainLock(); return; }
    setPackages(prev => prev.includes(pkg) ? prev.filter(p => p !== pkg) : [...prev, pkg]);
  };
  const addCustom = () => {
    const value = custom.trim();
    if (!validPackageName(value)) { setError('Enter a valid package name, such as com.example.app.'); return; }
    setPackages(prev => prev.includes(value) ? prev : [...prev, value]);
    setCustom(''); setError('');
  };
  const save = async () => {
    // Saved apps are always kept while locked, whatever the checkbox state says.
    const combinedPackages = locked ? [...new Set([...saved, ...packages])] : packages;
    setSaving(true);
    try {
      const result = await ScreenTimeShield.setBlockedApps({ packages: combinedPackages });
      if (!result.saved) {
        toast.error('Could not update blocked apps. Try again.');
        return;
      }
      onSave(combinedPackages);
    } catch {
      toast.error('Could not update blocked apps. Try again.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onCancel(); }}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg">
        <DialogHeader>
          <DialogTitle className="tracking-normal">Select Distracting Apps</DialogTitle>
          <DialogDescription>{packages.length} selected</DialogDescription>
        </DialogHeader>
        {locked && <p className="text-xs text-primary">Shield is active. Blocked apps are locked — you can only add more.</p>}
        <div className="max-h-[40dvh] overflow-y-auto divide-y divide-border">
          {[...ANDROID_APPS, ...customs.map(packageName => ({ name: packageName, packageName }))].map(app => {
            const appLocked = isLockedApp(app.packageName);
            return (
            <label key={app.packageName} onClick={appLocked ? explainLock : undefined} className={`flex items-center gap-3 py-3 ${appLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
              <Checkbox checked={appLocked || packages.includes(app.packageName)} onCheckedChange={() => toggle(app.packageName)} aria-label={app.name} disabled={appLocked || saving} />
              <span className="min-w-0 flex-1"><span className="block text-sm text-foreground break-all">{app.name}</span>
                <span className="block text-xs text-muted-foreground break-all">{app.packageName}</span></span>
            </label>
            );
          })}
        </div>
        <form onSubmit={e => { e.preventDefault(); addCustom(); }} className="space-y-2">
          <label htmlFor="android-custom-package" className="text-sm text-foreground">Custom package</label>
          <div className="flex gap-2">
            <Input id="android-custom-package" value={custom} disabled={saving} onChange={e => { setCustom(e.target.value); setError(''); }} placeholder="com.example.app" autoCapitalize="none" autoCorrect="off" className="min-w-0" />
            <Button type="submit" variant="outline" size="icon" aria-label="Add package" disabled={saving}><Plus size={18} /></Button>
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </form>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save Selection'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}