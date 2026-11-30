import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogPortal, DialogTitle } from '@/components/ui/dialog';

interface Props {
  open: boolean;
  onAgree: () => void;
  onCancel: () => void;
}

const AccessibilityDisclosureModal = ({ open, onAgree, onCancel }: Props) => (
  <Dialog open={open} modal={false} onOpenChange={(next) => { if (!next) onCancel(); }}>
    {open && <DialogPortal><div className="fixed inset-0 z-[80] bg-background/80 backdrop-blur-sm" /></DialogPortal>}
    <DialogContent
      className="z-[81] w-[calc(100%-2rem)] max-w-sm gap-4 rounded-lg border-border bg-card p-5 text-foreground [&>button]:hidden motion-reduce:animate-none"
      onInteractOutside={(event) => event.preventDefault()}
    >
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15">
          <ShieldCheck size={20} className="text-primary" />
        </div>
        <DialogTitle className="font-display text-xl font-normal leading-tight tracking-normal">
          Accessibility Permission Required
        </DialogTitle>
      </div>
      <DialogDescription asChild>
        <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
          <p>Reforge Discipline uses Android's AccessibilityService API to detect when blocked apps are launched on your device so it can redirect or block access during your active focus sessions.</p>
          <p><strong className="font-medium text-foreground">Your Privacy:</strong> Reforge Discipline does not collect, read, store, or share any personal, financial, or sensitive screen data through this service. All app detection happens locally on your device.</p>
        </div>
      </DialogDescription>
      <div className="flex flex-col gap-2">
        <Button className="h-11 w-full" onClick={onAgree}>Agree &amp; Continue</Button>
        <Button variant="secondary" className="h-11 w-full" onClick={onCancel}>Cancel</Button>
      </div>
    </DialogContent>
  </Dialog>
);

export default AccessibilityDisclosureModal;