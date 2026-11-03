import { motion, AnimatePresence } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';

/**
 * Google Play "Prominent Disclosure" — must be shown immediately before
 * requesting Accessibility Service access on Android.
 */
interface Props {
  open: boolean;
  onAgree: () => void;
  onDecline: () => void;
}

const AccessibilityDisclosure = ({ open, onAgree, onDecline }: Props) => (
  <AnimatePresence>
    {open && (
      <motion.div
        className="fixed inset-0 z-[80] flex items-center justify-center px-6 bg-background/80 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.div
          initial={{ scale: 0.92, opacity: 0, y: 16 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.92, opacity: 0, y: 16 }}
          transition={{ type: 'spring', stiffness: 300, damping: 24 }}
          className="w-full max-w-sm rounded-2xl border border-border bg-card p-6"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
              <ShieldCheck size={20} className="text-primary" />
            </div>
            <h3 className="font-display text-lg tracking-wider text-foreground">
              Accessibility Permission
            </h3>
          </div>

          <p className="text-sm text-muted-foreground leading-relaxed mb-6">
            Reforged uses the AccessibilityService API to detect when blocked
            apps or websites are opened so it can enforce your block sessions.
            We do not collect, store, or share any personal or sensitive user
            data.
          </p>

          <div className="flex gap-3">
            <button
              onClick={onDecline}
              className="flex-1 py-3 rounded-xl border border-border bg-secondary text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              Decline
            </button>
            <button
              onClick={onAgree}
              className="flex-1 py-3 rounded-xl bg-primary text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              Agree
            </button>
          </div>
        </motion.div>
      </motion.div>
    )}
  </AnimatePresence>
);

export default AccessibilityDisclosure;
