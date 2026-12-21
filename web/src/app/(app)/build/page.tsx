'use client';

import { useState } from 'react';
import { mutate } from 'swr';
import { Clock, CheckCircle, X, PencilSimple, EnvelopeSimple, ChatCircle } from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { BuildAction } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { SkeletonCard } from '@/components/ui/Skeleton';

const INBOX_KEY = '/build/inbox';

const KIND_LABEL: Record<BuildAction['kind'], string> = {
  lead_followup: 'Lead follow-up',
  review_request: 'Ask for a review',
  review_reply: 'Reply to a review',
  deal_followup: 'Deal follow-up',
  growth_scan_fix: 'Growth Scan fix',
};

export default function BuildPage() {
  const role = useRole();
  const canAct = atLeast(role, 'staff');
  const { data: actions, isLoading, error } = useApi<BuildAction[]>(INBOX_KEY);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Build</p>
        <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">Approval Inbox</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Every night, Build looks at leads waiting for a reply, completed jobs never asked for a review,
          reviews without a reply, deals that have gone quiet, and open Growth Scan fixes — and drafts
          an action for each, with the reason it was proposed. Nothing here is sent until you approve it.
          Edit a draft before sending, or reject or snooze anything that isn&apos;t worth acting on. Company
          memory (<a href="/settings/company-memory" className="text-primary underline">Settings &gt; Company memory</a>)
          is what every draft below is grounded in — keep it current and these get better.
        </p>
      </div>

      {isLoading ? (
        <SkeletonCard />
      ) : error ? (
        <Card className="p-4">
          <p className="text-sm text-destructive">
            {error instanceof Error ? error.message : 'Could not load the Approval Inbox.'}
          </p>
        </Card>
      ) : !actions || actions.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 p-10 text-center">
          <CheckCircle size={32} className="text-success" />
          <p className="font-medium">Nothing waiting for approval</p>
          <p className="text-sm text-muted-foreground">Build runs every night — check back tomorrow morning.</p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {actions.map((action) => (
            <ActionRow key={action.id} action={action} canAct={canAct} />
          ))}
        </div>
      )}
    </div>
  );
}

function ActionRow({ action, canAct }: { action: BuildAction; canAct: boolean }) {
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(action.draft_subject ?? '');
  const [body, setBody] = useState(action.draft_body ?? '');
  const [busy, setBusy] = useState<'approve' | 'edit' | 'reject' | 'snooze' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [smsHref, setSmsHref] = useState<string | null>(null);

  async function withBusy(kind: typeof busy, fn: () => Promise<void>) {
    setBusy(kind);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  async function onApprove() {
    await withBusy('approve', async () => {
      const edited = editing ? { draft_subject: subject || null, draft_body: body } : {};
      const result = await apiFetch<BuildAction & { smsTo: string | null }>(
        `/build/inbox/${action.id}/approve`, { method: 'PATCH', body: JSON.stringify(edited) },
      );
      if (result.smsTo) {
        setSmsHref(`sms:${result.smsTo}?body=${encodeURIComponent(editing ? body : (action.draft_body ?? ''))}`);
      } else {
        await mutate(INBOX_KEY);
      }
    });
  }

  async function onSaveEdit() {
    await withBusy('edit', async () => {
      await apiFetch(`/build/inbox/${action.id}/edit`, {
        method: 'PATCH', body: JSON.stringify({ draft_subject: subject || null, draft_body: body }),
      });
      setEditing(false);
      await mutate(INBOX_KEY);
    });
  }

  async function onReject() {
    await withBusy('reject', async () => {
      await apiFetch(`/build/inbox/${action.id}/reject`, { method: 'POST' });
      await mutate(INBOX_KEY);
    });
  }

  async function onSnooze() {
    await withBusy('snooze', async () => {
      await apiFetch(`/build/inbox/${action.id}/snooze`, { method: 'POST', body: JSON.stringify({ days: 3 }) });
      await mutate(INBOX_KEY);
    });
  }

  async function onSmsOpened() {
    setSmsHref(null);
    await apiFetch(`/build/inbox/${action.id}/sms-opened`, { method: 'POST' }).catch(() => {});
    await mutate(INBOX_KEY);
  }

  return (
    <Card className="p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">{KIND_LABEL[action.kind]}</span>
          {action.channel && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              {action.channel === 'email' ? <EnvelopeSimple size={13} /> : <ChatCircle size={13} />}
              {action.channel}
            </span>
          )}
        </div>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{action.reason}</p>

      {smsHref ? (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p className="mb-2">Approved — nothing is sent automatically. Open your phone&apos;s Messages app to actually send it:</p>
          <a href={smsHref} onClick={onSmsOpened} className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-muted">
            Open text message
          </a>
        </div>
      ) : editing ? (
        <div className="flex flex-col gap-2">
          {action.channel === 'email' && (
            <input
              value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            />
          )}
          <textarea
            value={body} onChange={(e) => setBody(e.target.value)} rows={5}
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <Button onClick={onSaveEdit} disabled={busy === 'edit'}>{busy === 'edit' ? 'Saving…' : 'Save'}</Button>
            <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-muted/20 p-3 text-sm">
          {action.draft_subject && <p className="mb-1 font-medium">{action.draft_subject}</p>}
          <p className="whitespace-pre-wrap text-muted-foreground">{action.draft_body || '(no draft content)'}</p>
        </div>
      )}

      {canAct && !smsHref && !editing && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button onClick={onApprove} disabled={busy !== null} className="inline-flex items-center gap-1.5">
            <CheckCircle size={16} weight="bold" /> {busy === 'approve' ? 'Approving…' : 'Approve'}
          </Button>
          <Button variant="ghost" onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5">
            <PencilSimple size={16} /> Edit
          </Button>
          <Button variant="ghost" onClick={onReject} disabled={busy !== null} className="inline-flex items-center gap-1.5">
            <X size={16} /> {busy === 'reject' ? 'Rejecting…' : 'Reject'}
          </Button>
          <Button variant="ghost" onClick={onSnooze} disabled={busy !== null} className="inline-flex items-center gap-1.5">
            <Clock size={16} /> {busy === 'snooze' ? 'Snoozing…' : 'Snooze 3 days'}
          </Button>
        </div>
      )}
      {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
    </Card>
  );
}
