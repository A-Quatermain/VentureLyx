'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';

/** Settings > Data's "Delete organization" — unlike RenameOrgConfirmDialog
 *  (which confirms two already-known values), this makes the owner type
 *  the org's current name from scratch, since there's nothing else to
 *  compare it against for an action this irreversible-feeling. */
export function DeleteOrgConfirmDialog({
  open,
  onOpenChange,
  orgName,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgName: string;
  onConfirm: () => Promise<void>;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete this organization.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) { setError(null); setTyped(''); } onOpenChange(next); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete organization</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-foreground">
          This cancels any active subscription and signs out your whole team immediately. Everything is kept
          for 30 days — you&rsquo;ll get a one-time email link to restore it — then it&rsquo;s permanently and
          irreversibly deleted.
        </p>
        <p className="mt-3 text-sm font-medium">
          Type <span className="font-mono text-destructive">{orgName}</span> to confirm:
        </p>
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          autoComplete="off"
        />
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button variant="attention" onClick={handleConfirm} disabled={busy || typed !== orgName}>
            {busy ? 'Deleting…' : 'Delete organization'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
