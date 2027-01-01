import { AnimatePresence, motion } from 'framer-motion';
import { X, Check, Infinity as InfinityIcon, Brain, BarChart3, Flame, Sparkles, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type { PurchasesPackage } from '@revenuecat/purchases-capacitor';
import {
  setMockPremium,
  fetchOfferingPackages,
  purchasePackage,
  restorePurchases,
} from '@/hooks/usePremium';
import { toast } from 'sonner';
import { useAppStore } from '@/store/useAppStore';

interface PaywallModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional title context, e.g. "Unlock unlimited goals" */
  reason?: string;
  /** Extra feature bullets to highlight (e.g. Shield blocker) — rendered first. */
  extraFeatures?: { label: string; desc: string }[];
}

type Plan = 'annual' | 'monthly';

const BASE_FEATURES = [
  { icon: InfinityIcon, label: 'Unlimited Discipline Goals', desc: 'Build the life you want, no limits.' },
  { icon: Brain, label: 'AI Trigger Analysis', desc: 'Understand the patterns behind your urges.' },
  { icon: BarChart3, label: 'Weekly Recovery Insights', desc: 'See your progress, week after week.' },
];

const PRIVACY_POLICY_URL = 'https://sites.google.com/view/reforgedprivacypolicy/home';
const TERMS_OF_USE_URL = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';

// Fallback display strings, used on web preview (no native packages) or if
// RevenueCat packages haven't loaded yet.
const FALLBACK = {
  annualPrice: '$29.99/yr',
  annualPerMonth: '$2.50/mo',
  monthlyPrice: '$4.99/mo',
  savingsPct: 50,
};

const PaywallModal = ({ open, onClose, reason, extraFeatures = [] }: PaywallModalProps) => {
  const [plan, setPlan] = useState<Plan>('annual');
  const [packages, setPackages] = useState<PurchasesPackage[]>([]);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const isNative = Capacitor.isNativePlatform();

  const FEATURES = [
    ...extraFeatures.map((f) => ({ icon: Sparkles, ...f })),
    ...BASE_FEATURES,
  ];

  useEffect(() => {
    if (!open || !isNative) return;
    fetchOfferingPackages().then(setPackages);
  }, [open, isNative]);

  const findPackage = (type: 'ANNUAL' | 'MONTHLY'): PurchasesPackage | undefined => {
    return (
      packages.find((p) => p.packageType === type) ??
      packages.find((p) =>
        type === 'ANNUAL' ? /annual|year/i.test(p.identifier) : /month/i.test(p.identifier),
      )
    );
  };

  const annualPkg = useMemo(() => findPackage('ANNUAL'), [packages]);
  const monthlyPkg = useMemo(() => findPackage('MONTHLY'), [packages]);

  // Real pricing, pulled from the actual RevenueCat/App Store products —
  // falls back to static text only when packages aren't available (web preview).
  const pricing = useMemo(() => {
    const annualPrice = annualPkg?.product.priceString ?? FALLBACK.annualPrice;
    const annualPerMonth = annualPkg?.product.pricePerMonthString ?? FALLBACK.annualPerMonth;
    const monthlyPrice = monthlyPkg?.product.priceString ?? FALLBACK.monthlyPrice;

    let savingsPct = FALLBACK.savingsPct;
    if (annualPkg?.product.pricePerMonth != null && monthlyPkg?.product.price != null && monthlyPkg.product.price > 0) {
      const pct = (1 - annualPkg.product.pricePerMonth / monthlyPkg.product.price) * 100;
      if (pct > 0) savingsPct = Math.round(pct);
    }

    return { annualPrice, annualPerMonth, monthlyPrice, savingsPct };
  }, [annualPkg, monthlyPkg]);

  const pickPackage = (): PurchasesPackage | undefined => {
    if (!packages.length) return undefined;
    return plan === 'annual' ? annualPkg ?? packages[0] : monthlyPkg ?? packages[0];
  };

  const handlePurchase = async () => {
    if (busy) return;
    if (!isNative) {
      // Web preview fallback — mock-grant premium so the gate unlocks for testing.
      setMockPremium(true);
      onClose();
      return;
    }
    const pkg = pickPackage();
    if (!pkg) {
      toast.error('No subscription packages available. Please try again later.');
      return;
    }
    setBusy(true);
    try {
      const active = await purchasePackage(pkg);
      if (active) {
        toast.success('Premium unlocked — welcome to the inner circle.');
        if (!useAppStore.getState().hasSeenPremiumTutorial) {
          useAppStore.getState().triggerPremiumTutorialPrompt();
        }
        onClose();
      } else {
        toast.error('Purchase completed but premium is not active yet.');
      }
    } catch (err: any) {
      if (!err?.userCancelled) {
        console.error('[Paywall] purchase failed', err);
        toast.error(err?.message || 'Purchase failed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (busy) return;
    setBusy(true);
    setRestoring(true);
    try {
      const active = await restorePurchases();
      if (active) {
        toast.success('Purchases restored. Premium is active.');
        onClose();
      } else {
        toast('No active subscriptions found.');
      }
    } catch (err: any) {
      console.error('[Paywall] restore failed', err);
      toast.error(err?.message || 'Could not restore purchases. Please try again.');
    } finally {
      setBusy(false);
      setRestoring(false);
    }
  };


  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            className="fixed inset-x-0 bottom-0 z-50 max-h-[92vh] overflow-y-auto rounded-t-3xl border-t border-border bg-background"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 280 }}
            style={{
              backgroundImage:
                'radial-gradient(120% 60% at 50% 0%, hsl(25 95% 53% / 0.18), transparent 60%)',
            }}
          >
            <div className="max-w-md mx-auto px-6 pt-5 pb-8">
              <div className="flex items-center justify-between mb-6">
                <div className="w-10 h-1 rounded-full bg-muted-foreground/30 mx-auto" />
                <button
                  onClick={onClose}
                  aria-label="Close"
                  className="absolute right-5 top-5 text-muted-foreground hover:text-foreground"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="flex flex-col items-center text-center mb-6">
                <div className="relative mb-3">
                  <div className="absolute inset-0 rounded-full bg-primary/40 blur-2xl" />
                  <Flame size={42} className="relative text-primary" strokeWidth={1.5} />
                </div>
                <p className="text-[10px] tracking-[0.35em] uppercase text-primary mb-2">
                  Reforged Premium
                </p>
                <h2 className="font-display text-3xl tracking-wide text-foreground">
                  Forge Without Limits
                </h2>
                {reason && (
                  <p className="text-sm text-muted-foreground mt-2 max-w-xs">{reason}</p>
                )}
              </div>

              <div className="space-y-4 mb-7">
                {FEATURES.map(({ icon: Icon, label, desc }) => (
                  <div key={label} className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center shrink-0">
                      <Icon size={18} className="text-primary" />
                    </div>
                    <div>
                      <p className="text-foreground text-sm font-medium">{label}</p>
                      <p className="text-muted-foreground text-xs">{desc}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-3 mb-5">
                <button
                  onClick={() => setPlan('annual')}
                  className={`w-full rounded-2xl border p-4 text-left transition-all ${
                    plan === 'annual'
                      ? 'border-primary bg-primary/10 shadow-[0_0_24px_-6px_hsl(25_95%_53%/0.6)]'
                      : 'border-border bg-secondary'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-display text-sm tracking-wider text-foreground">ANNUAL</p>
                        <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[9px] tracking-wider uppercase">
                          Save {pricing.savingsPct}%
                        </span>
                      </div>
                      <p className="text-muted-foreground text-xs mt-1">
                        {pricing.annualPrice} · {pricing.annualPerMonth}
                      </p>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                        plan === 'annual' ? 'border-primary bg-primary' : 'border-muted-foreground/40'
                      }`}
                    >
                      {plan === 'annual' && <Check size={12} className="text-primary-foreground" />}
                    </div>
                  </div>
                </button>

                <button
                  onClick={() => setPlan('monthly')}
                  className={`w-full rounded-2xl border p-4 text-left transition-all ${
                    plan === 'monthly'
                      ? 'border-primary bg-primary/10 shadow-[0_0_24px_-6px_hsl(25_95%_53%/0.6)]'
                      : 'border-border bg-secondary'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-display text-sm tracking-wider text-foreground">MONTHLY</p>
                      <p className="text-muted-foreground text-xs mt-1">{pricing.monthlyPrice}</p>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                        plan === 'monthly' ? 'border-primary bg-primary' : 'border-muted-foreground/40'
                      }`}
                    >
                      {plan === 'monthly' && <Check size={12} className="text-primary-foreground" />}
                    </div>
                  </div>
                </button>
              </div>

              <motion.button
                onClick={handlePurchase}
                disabled={busy}
                whileTap={{ scale: 0.97 }}
                className="w-full py-4 rounded-2xl font-display text-lg tracking-wider text-primary-foreground flex items-center justify-center gap-2 disabled:opacity-70"
                style={{
                  background: 'linear-gradient(135deg, hsl(25 95% 53%), hsl(30 100% 60%))',
                  boxShadow: '0 10px 30px -10px hsl(25 95% 53% / 0.6)',
                }}
              >
                {busy && !restoring && <Loader2 size={18} className="animate-spin" />}
                {busy && !restoring
                  ? 'PROCESSING…'
                  : plan === 'annual'
                  ? `START — ${pricing.annualPrice}`
                  : `START — ${pricing.monthlyPrice}`}
              </motion.button>

              <p className="text-center text-[10px] tracking-wider leading-relaxed text-muted-foreground mt-3 px-2">
                {plan === 'annual' ? 'Billed annually' : 'Billed monthly'}. Subscriptions
                automatically renew unless auto-renew is turned off at least 24 hours before
                the end of the current period. Manage or cancel anytime in your App Store
                account settings.
              </p>

              <button
                onClick={handleRestore}
                disabled={busy}
                className="w-full mt-4 py-3 rounded-2xl border border-border bg-secondary text-sm font-medium text-foreground flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {restoring && <Loader2 size={16} className="animate-spin" />}
                {restoring ? 'Restoring…' : 'Restore Purchases'}
              </button>

              <div className="flex items-center justify-center gap-3 mt-4">
                <a
                  href={PRIVACY_POLICY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] text-muted-foreground underline-offset-4 hover:underline hover:text-foreground"
                >
                  Privacy Policy
                </a>
                <span className="text-muted-foreground/40 text-[10px]">·</span>
                <a
                  href={TERMS_OF_USE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] text-muted-foreground underline-offset-4 hover:underline hover:text-foreground"
                >
                  Terms of Use
                </a>
              </div>

            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

export default PaywallModal;