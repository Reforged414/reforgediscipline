import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, ExternalLink, Mail, Shield, FileText, Bell, Pencil, LogOut, Trash2, User, RotateCcw, Loader2 } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import pkg from '../../package.json';
import { useAuth } from '@/contexts/AuthContext';
import { useAppStore } from '@/store/useAppStore';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { restorePurchases, usePremium } from '@/hooks/usePremium';
import OrangeToggle from '@/components/ui/OrangeToggle';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

import EditAnswersScreen from './EditAnswersScreen';
import { DebugErrorBoundary } from './DebugErrorBoundary';
import LegalScreen from './LegalScreen';
import ModerationQueue from './community/ModerationQueue';
import { api as communityApi } from '@/lib/community';
import { PRIVACY_POLICY, TERMS_OF_SERVICE } from '@/content/legal';

const SUPPORT_EMAIL = 'reforged.support@gmail.com';

interface Props {
  onBack: () => void;
}

type Subview = 'main' | 'editAnswers' | 'privacy' | 'terms' | 'moderation';

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[10px] tracking-[0.3em] uppercase text-primary font-semibold mb-3 px-1">{children}</p>
);

const Row = ({
  icon: Icon,
  label,
  value,
  onClick,
  destructive,
  trailing,
}: {
  icon?: any;
  label: string;
  value?: string;
  onClick?: () => void;
  destructive?: boolean;
  trailing?: React.ReactNode;
}) => (
  <button
    onClick={onClick}
    disabled={!onClick && !trailing}
    className={`w-full flex items-center gap-3 bg-secondary rounded-xl px-4 py-3.5 text-left ${
      onClick ? 'active:scale-[0.99] transition-transform' : ''
    }`}
  >
    {Icon && (
      <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${destructive ? 'bg-destructive/15' : 'bg-primary/15'}`}>
        <Icon size={16} className={destructive ? 'text-destructive' : 'text-primary'} />
      </div>
    )}
    <div className="flex-1 min-w-0">
      <p className={`text-sm ${destructive ? 'text-destructive' : 'text-foreground'}`}>{label}</p>
      {value && <p className="text-xs text-muted-foreground truncate mt-0.5">{value}</p>}
    </div>
    {trailing ?? (onClick ? <ChevronRight size={18} className="text-muted-foreground" /> : null)}
  </button>
);

const SettingsScreen = ({ onBack }: Props) => {
  const { user, isGuest, signOut } = useAuth();
  const { notificationPrefs, updateNotificationPrefs, resetAllLocalData } = useAppStore();

  const [view, setView] = useState<Subview>('main');
  const [appVersion, setAppVersion] = useState<string>(`Reforged v${pkg.version}`);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    App.getInfo()
      .then((info) => setAppVersion(`Reforged v${info.version} (${info.build})`))
      .catch(() => {});
  }, []);

  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => { if (user) communityApi.isAdmin().then(setIsAdmin); else setIsAdmin(false); }, [user]);

  // Username dialog
  const [usernameOpen, setUsernameOpen] = useState(false);
  const [newUsername, setNewUsername] = useState((user?.user_metadata as any)?.username || '');

  // Email dialog
  const [emailOpen, setEmailOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');

  // Delete dialog
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);

  // Restore purchases
  const { isPremium, refresh: refreshPremium } = usePremium();
  const [restoring, setRestoring] = useState(false);

  const username =
    (user?.user_metadata as any)?.username ||
    (user?.user_metadata as any)?.full_name ||
    user?.email?.split('@')[0] ||
    (isGuest ? 'Guest' : '—');
  const email = user?.email ?? (isGuest ? 'Guest mode' : '—');


  const handleSaveUsername = async () => {
    if (!user) {
      toast({ title: 'Sign in required', description: 'Create an account to change your username.' });
      return;
    }
    const { error } = await supabase.auth.updateUser({ data: { username: newUsername } });
    if (error) {
      toast({ title: 'Could not update username', description: error.message, variant: 'destructive' });
      return;
    }
    await supabase.from('profiles').update({ display_name: newUsername }).eq('user_id', user.id);
    toast({ title: 'Username updated' });
    setUsernameOpen(false);
  };

  const handleSaveEmail = async () => {
    if (!user) {
      toast({ title: 'Sign in required', description: 'Create an account to change your email.' });
      return;
    }
    const { error } = await supabase.auth.updateUser({ email: newEmail });
    if (error) {
      toast({ title: 'Could not update email', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Check your inbox', description: 'Confirm the change from the verification email.' });
    setEmailOpen(false);
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      if (user) {
        const { error } = await supabase.functions.invoke('delete-account');
        if (error) throw error;
      }
      resetAllLocalData();
      localStorage.removeItem('reforged-guest');
      await signOut();
      toast({ title: 'Account deleted' });
    } catch (err: any) {
      toast({ title: 'Delete failed', description: err.message ?? 'Try again later.', variant: 'destructive' });
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  const handleRestore = async () => {
    if (restoring) return;
    setRestoring(true);
    try {
      const active = await restorePurchases();
      await refreshPremium();
      if (active) {
        toast({ title: 'Purchases restored', description: 'Premium is active on this account.' });
      } else {
        toast({ title: 'No active subscriptions found' });
      }
    } catch (err: any) {
      console.error('[Settings] restore failed', err);
      toast({
        title: 'Could not restore purchases',
        description: err?.message ?? 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setRestoring(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut();
      toast({ title: 'Signed out' });
    } catch (err: any) {
      toast({ title: 'Sign out failed', description: err.message ?? 'Try again later.', variant: 'destructive' });
    }
  };

  if (view === 'editAnswers') {
    return <DebugErrorBoundary><EditAnswersScreen onBack={() => setView('main')} /></DebugErrorBoundary>;
  }

  if (view === 'moderation' && isAdmin) {
    return <ModerationQueue onBack={() => setView('main')} />;
  }

  if (view === 'privacy') {
    return <LegalScreen {...PRIVACY_POLICY} onBack={() => setView('main')} />;
  }

  if (view === 'terms') {
    return <LegalScreen {...TERMS_OF_SERVICE} onBack={() => setView('main')} />;
  }

  return (
    <div className="min-h-screen bg-background pb-32">
      <div className="flex items-center gap-3 px-5 pt-6 pb-4">
        <button onClick={onBack} className="text-foreground p-1" aria-label="Back">
          <ArrowLeft size={22} />
        </button>
        <h1 className="font-display text-xl tracking-wider text-foreground">Settings</h1>
      </div>

      {/* ACCOUNT */}
      <div className="px-5 mt-2">
        <SectionLabel>Account</SectionLabel>
        <div className="space-y-2">
          <Row icon={User} label="Username" value={username} />
          <Row icon={Mail} label="Email" value={email} />
          <Row
            icon={Pencil}
            label="Change username"
            onClick={() => {
              setNewUsername(username === '—' ? '' : username);
              setUsernameOpen(true);
            }}
          />
          <Row
            icon={Mail}
            label="Change email"
            onClick={() => {
              setNewEmail('');
              setEmailOpen(true);
            }}
          />
        </div>
      </div>

      <div className="h-px bg-border mx-5 my-6" />

      {/* PREFERENCES */}
      <div className="px-5">
        <SectionLabel>Preferences</SectionLabel>
        <div className="space-y-2">
          <Row icon={Pencil} label="Edit my answers" value="Goals, triggers, severity, last relapse" onClick={() => setView('editAnswers')} />
          <div className="bg-secondary rounded-xl px-4 py-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-primary/15">
                <Bell size={16} className="text-primary" />
              </div>
              <div className="flex-1">
                <p className="text-sm text-foreground">Daily check-in reminder</p>
                <p className="text-xs text-muted-foreground mt-0.5">Get a nudge to keep your streak alive</p>
              </div>
              <OrangeToggle
                enabled={notificationPrefs.dailyCheckInEnabled}
                onToggle={(checked) => updateNotificationPrefs({ dailyCheckInEnabled: checked })}
                aria-label="Daily check-in reminder"
              />
            </div>
            {notificationPrefs.dailyCheckInEnabled && (
              <div className="flex items-center justify-between pl-11 pt-3 mt-3 border-t border-border">
                <span className="text-xs text-muted-foreground">Reminder time</span>
                <input
                  type="time"
                  value={notificationPrefs.dailyCheckInTime}
                  onChange={(e) => updateNotificationPrefs({ dailyCheckInTime: e.target.value })}
                  className="bg-background border border-border rounded-md px-2 py-1 text-sm text-foreground"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="h-px bg-border mx-5 my-6" />

      {/* SUPPORT */}
      <div className="px-5">
        <SectionLabel>Support</SectionLabel>
        <div className="space-y-2">
          {isAdmin && <Row icon={Shield} label="Flagged Content" value="Moderation queue" onClick={() => setView('moderation')} />}
          <Row icon={Shield} label="Privacy Policy" onClick={() => setView('privacy')} />
          <Row icon={FileText} label="Terms of Service" onClick={() => setView('terms')} />
          <Row
            icon={Mail}
            label="Contact / Send Feedback"
            value={SUPPORT_EMAIL}
            onClick={() => {
              window.location.href = `mailto:${SUPPORT_EMAIL}?subject=Reforged%20Feedback`;
            }}
          />
        </div>
      </div>

      <div className="h-px bg-border mx-5 my-6" />

      {/* SUBSCRIPTION */}
      <div className="px-5">
        <SectionLabel>Subscription</SectionLabel>
        <div className="space-y-2">
          <Row
            icon={RotateCcw}
            label={restoring ? 'Restoring…' : 'Restore Purchases'}
            value={isPremium ? 'Premium is active' : 'Recover a subscription you already bought'}
            onClick={restoring ? undefined : handleRestore}
            trailing={restoring ? <Loader2 size={18} className="animate-spin text-muted-foreground" /> : undefined}
          />
        </div>
      </div>

      <div className="h-px bg-border mx-5 my-6" />

      {/* DANGER ZONE */}
      <div className="px-5">
        <SectionLabel>Danger Zone</SectionLabel>
        <div className="space-y-2">
          <Row icon={LogOut} label="Sign out" onClick={handleSignOut} />
          <Row icon={Trash2} label="Delete account" destructive onClick={() => { setDeleteConfirm(''); setDeleteOpen(true); }} />
        </div>
      </div>

      {/* App version */}
      <p className="mt-10 text-center text-[11px] tracking-wide text-muted-foreground/60">
        {appVersion || 'Reforged'}
      </p>

      {/* Username dialog */}
      <Dialog open={usernameOpen} onOpenChange={setUsernameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change username</DialogTitle>
            <DialogDescription>This is how you appear in the app.</DialogDescription>
          </DialogHeader>
          <Input value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="username" />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setUsernameOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveUsername} disabled={!newUsername.trim()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Email dialog */}
      <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change email</DialogTitle>
            <DialogDescription>We'll send a confirmation link to your new address.</DialogDescription>
          </DialogHeader>
          <Input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="you@example.com" />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEmailOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveEmail} disabled={!newEmail.includes('@')}>Send confirmation</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Delete account permanently</DialogTitle>
            <DialogDescription>
              Your account and community data will be permanently deleted. This action cannot be undone.
              Type <span className="font-bold text-foreground">DELETE</span> to confirm.
            </DialogDescription>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Note: Deleting your account does not cancel your active App Store subscription.
              You must manage or cancel it in your Apple ID settings.
            </p>
          </DialogHeader>
          <Input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder="DELETE" />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleteConfirm !== 'DELETE' || deleting}>
              {deleting ? 'Deleting…' : 'Delete forever'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SettingsScreen;
