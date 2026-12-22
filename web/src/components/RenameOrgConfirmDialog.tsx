'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';

/** Shared by Settings' Business card and the staff admin org detail page —
 *  same confirmation either way, just a different save action underneath.
 *  Org id/slug never change on a rename; this dialog only ever asks about
 *  the name. */
export function RenameOrgConfirmDialog({
  open,
  onOpenChange,
  oldName,
  newName,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  oldName: string;
  newName: string;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not rename.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) setError(null); onOpenChange(next); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename business</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-foreground">
          Rename <span className="font-medium">{oldName}</span> to <span className="font-medium">{newName}</span>?
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          This updates the name everywhere it&apos;s shown — the app, emails, and reports. Your account URL and
          internal IDs don&apos;t change.
        </p>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={handleConfirm} disabled={busy}>{busy ? 'Renaming…' : 'Rename'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
