import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ANDROID_APPS, readAndroidAppState, validPackageName } from '@/lib/androidAppSelection';

export default function AndroidAppPickerModal({ userId, onSave, onCancel }: {
  userId?: string; onSave: (packages: string[]) => void; onCancel: () => void;
}) {
  const [packages, setPackages] = useState(() => readAndroidAppState(userId).packages);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const customs = packages.filter(p => !ANDROID_APPS.some(app => app.packageName === p));
  const toggle = (pkg: string) => setPackages(prev => prev.includes(pkg) ? prev.filter(p => p !== pkg) : [...prev, pkg]);
  const addCustom = () => {
    const value = custom.trim();
    if (!validPackageName(value)) { setError('Enter a valid package name, such as com.example.app.'); return; }
    setPackages(prev => prev.includes(value) ? prev : [...prev, value]);
    setCustom(''); setError('');
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) onCancel(); }}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg">
        <DialogHeader>
          <DialogTitle className="tracking-normal">Select Distracting Apps</DialogTitle>
          <DialogDescription>{packages.length} selected</DialogDescription>
        </DialogHeader>
        <div className="max-h-[40dvh] overflow-y-auto divide-y divide-border">
          {[...ANDROID_APPS, ...customs.map(packageName => ({ name: packageName, packageName }))].map(app => (
            <label key={app.packageName} className="flex items-center gap-3 py-3 cursor-pointer">
              <Checkbox checked={packages.includes(app.packageName)} onCheckedChange={() => toggle(app.packageName)} aria-label={app.name} />
              <span className="min-w-0 flex-1"><span className="block text-sm text-foreground break-all">{app.name}</span>
                <span className="block text-xs text-muted-foreground break-all">{app.packageName}</span></span>
            </label>
          ))}
        </div>
        <form onSubmit={e => { e.preventDefault(); addCustom(); }} className="space-y-2">
          <label htmlFor="android-custom-package" className="text-sm text-foreground">Custom package</label>
          <div className="flex gap-2">
            <Input id="android-custom-package" value={custom} onChange={e => { setCustom(e.target.value); setError(''); }} placeholder="com.example.app" autoCapitalize="none" autoCorrect="off" className="min-w-0" />
            <Button type="submit" variant="outline" size="icon" aria-label="Add package"><Plus size={18} /></Button>
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </form>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={() => onSave(packages)}>Save Selection</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}