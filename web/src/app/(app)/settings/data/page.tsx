'use client';

import { useState } from 'react';
import Link from 'next/link';
import { mutate } from 'swr';
import { ArrowLeft, Export, Trash } from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { OrgProfile, OrgDataExport } from '@/lib/types';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { DeleteOrgConfirmDialog } from '@/components/DeleteOrgConfirmDialog';

const ORG_KEY = '/orgs/current';
const EXPORTS_KEY = '/data-exports';

export default function DataSettingsPage() {
  const role = useRole();
  const isOwner = atLeast(role, 'owner');

  return (
    <div className="p-4">
      <Link href="/settings" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft size={14} weight="bold" /> Settings
      </Link>
      <PageHeader
        eyebrow="Configuration"
        title="Data"
        subtitle="Export everything in your account, or delete this organization."
      />
      <div className="flex max-w-3xl flex-col gap-6">
        {isOwner ? (
          <>
            <ExportDataCard />
            <DeleteOrgCard />
          </>
        ) : (
          <Card className="p-6 text-sm text-muted-foreground">
            Only an owner can export or delete this organization&rsquo;s data.
          </Card>
        )}
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<OrgDataExport['status'], string> = {
  queued: 'Preparing…', running: 'Preparing…', done: 'Ready — check your email', failed: 'Failed',
};

function ExportDataCard() {
  const { data: exports } = useApi<OrgDataExport[]>(EXPORTS_KEY, { refreshInterval: 10_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inProgress = exports?.some((e) => e.status === 'queued' || e.status === 'running') ?? false;

  async function onExport() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(EXPORTS_KEY, { method: 'POST' });
      await mutate(EXPORTS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start the export.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <Export size={18} weight="duotone" className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Export all data</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Builds a ZIP of your contacts, leads, deals, timeline, reviews, campaigns, and settings (secrets
        excluded), and emails you a download link. Usually ready within a few minutes.
      </p>
      <Button onClick={onExport} disabled={busy || inProgress}>
        {inProgress ? 'Export in progress…' : busy ? 'Starting…' : 'Export all data'}
      </Button>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}

      {exports && exports.length > 0 && (
        <div className="mt-4 flex flex-col gap-1.5 border-t border-border pt-4">
          <p className="text-xs font-medium text-muted-foreground">Recent exports</p>
          {exports.map((e) => (
            <div key={e.id} className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">{new Date(e.created_at).toLocaleString()}</span>
              <span className={e.status === 'failed' ? 'text-destructive' : 'text-foreground'}>
                {STATUS_LABEL[e.status]}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function DeleteOrgCard() {
  const { data: org } = useApi<OrgProfile>(ORG_KEY);
  const [open, setOpen] = useState(false);

  async function onConfirm() {
    await apiFetch('/orgs/current/delete', {
      method: 'POST', body: JSON.stringify({ confirmName: org?.name }),
    });
    window.location.href = '/sign-in';
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <Trash size={18} weight="duotone" className="text-destructive" />
        <p className="font-display text-lg font-bold tracking-tight">Delete organization</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Cancels any active subscription and signs your whole team out. Everything is kept for 30 days —
        you&rsquo;ll get a one-time email link to undo this — then it&rsquo;s permanently deleted.
      </p>
      <Button variant="ghost" onClick={() => setOpen(true)} className="text-destructive" disabled={!org}>
        Delete organization
      </Button>
      {org && (
        <DeleteOrgConfirmDialog open={open} onOpenChange={setOpen} orgName={org.name} onConfirm={onConfirm} />
      )}
    </Card>
  );
}
