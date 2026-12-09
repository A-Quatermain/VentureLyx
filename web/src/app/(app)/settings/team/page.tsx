'use client';

import { useState } from 'react';
import Link from 'next/link';
import { mutate } from 'swr';
import { ArrowLeft, UsersThree } from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { TeamMember, TeamInvite, MeResponse } from '@/lib/types';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

const MEMBERS_KEY = '/team/members';
const INVITES_KEY = '/team/invites';

const ASSIGNABLE_ROLES = ['admin', 'manager', 'staff', 'viewer'] as const;
type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner', admin: 'Admin', manager: 'Manager', staff: 'Staff', viewer: 'Viewer',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function TeamPage() {
  const role = useRole();
  const canManage = atLeast(role, 'admin');
  const { data: me } = useApi<MeResponse>('/auth/me');
  const { data: members, isLoading: membersLoading } = useApi<TeamMember[]>(MEMBERS_KEY);
  const { data: invites, isLoading: invitesLoading } = useApi<TeamInvite[]>(INVITES_KEY);

  return (
    <div className="p-4">
      <Link href="/settings" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft size={14} weight="bold" /> Settings
      </Link>
      <PageHeader
        eyebrow="Configuration"
        title="Team"
        subtitle="Who has access to this business, and what they can do."
      />

      <div className="flex max-w-3xl flex-col gap-6">
        {canManage && <InviteCard />}

        <Card className="p-6">
          <div className="mb-1 flex items-center gap-2">
            <UsersThree size={18} className="text-primary" />
            <p className="font-display text-lg font-bold tracking-tight">Members</p>
          </div>
          {membersLoading ? (
            <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
          ) : (
            <div className="mt-3 flex flex-col gap-1.5">
              {(members ?? []).map((m) => (
                <MemberRow key={m.id} member={m} canManage={canManage} myUserId={me?.user?.id} />
              ))}
            </div>
          )}
        </Card>

        {canManage && (
          <Card className="p-6">
            <p className="mb-1 font-display text-lg font-bold tracking-tight">Pending invites</p>
            {invitesLoading ? (
              <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
            ) : (invites ?? []).length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No pending invites.</p>
            ) : (
              <div className="mt-3 flex flex-col gap-1.5">
                {(invites ?? []).map((i) => <InviteRow key={i.id} invite={i} />)}
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

function RoleBadge({ role }: { role: string }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
      {ROLE_LABEL[role] ?? role}
    </span>
  );
}

function InviteCard() {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AssignableRole>('viewer');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onInvite() {
    if (!email.trim()) return;
    setSending(true);
    setError(null);
    try {
      await apiFetch('/auth/invites', { method: 'POST', body: JSON.stringify({ email: email.trim(), role }) });
      setEmail('');
      setSent(true);
      setTimeout(() => setSent(false), 3000);
      await mutate(INVITES_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send this invite.');
    } finally {
      setSending(false);
    }
  }

  return (
    <Card className="p-6">
      <p className="mb-1 font-display text-lg font-bold tracking-tight">Invite a teammate</p>
      <p className="mb-4 text-xs text-muted-foreground">
        They get an email with a link to set up their account. The invite expires in 7 days and can only be
        used once.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">Email</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="teammate@example.com"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">Role</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as AssignableRole)}
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          >
            {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </div>
        <Button onClick={onInvite} disabled={sending || !email.trim()}>
          {sending ? 'Sending…' : 'Send invite'}
        </Button>
      </div>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      {sent && <p className="mt-2 text-sm text-success">Invite sent.</p>}
    </Card>
  );
}

function MemberRow({ member, canManage, myUserId }: { member: TeamMember; canManage: boolean; myUserId?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSelf = member.user_id === myUserId;

  async function onRoleChange(newRole: AssignableRole) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/team/members/${member.id}`, { method: 'PATCH', body: JSON.stringify({ role: newRole }) });
      await mutate(MEMBERS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not change this role.');
    } finally {
      setBusy(false);
    }
  }

  async function onRemove() {
    if (!confirm(`Remove ${member.full_name ?? member.email} from this business?`)) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/team/members/${member.id}`, { method: 'DELETE' });
      await mutate(MEMBERS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove this member.');
      setBusy(false);
    }
  }

  const canEditThisRow = canManage && !isSelf;

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">
          {member.full_name ?? member.email} {isSelf && <span className="text-xs text-muted-foreground">(you)</span>}
        </p>
        <p className="truncate text-xs text-muted-foreground">{member.email}</p>
        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {canEditThisRow && member.role !== 'owner' ? (
          <select
            value={member.role}
            disabled={busy}
            onChange={(e) => onRoleChange(e.target.value as AssignableRole)}
            className="rounded-lg border border-border bg-surface px-2 py-1.5 text-xs"
          >
            {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        ) : (
          <RoleBadge role={member.role} />
        )}
        {canEditThisRow && member.role !== 'owner' && (
          <Button variant="ghost" onClick={onRemove} disabled={busy} className="min-h-0 px-2.5 py-1.5 text-xs text-destructive">
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}

function InviteRow({ invite }: { invite: TeamInvite }) {
  const [busy, setBusy] = useState<'resend' | 'revoke' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  async function onResend() {
    setBusy('resend');
    setError(null);
    try {
      await apiFetch(`/team/invites/${invite.id}/resend`, { method: 'POST' });
      setResent(true);
      setTimeout(() => setResent(false), 3000);
      await mutate(INVITES_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not resend this invite.');
    } finally {
      setBusy(null);
    }
  }

  async function onRevoke() {
    if (!confirm(`Revoke the invite to ${invite.email}?`)) return;
    setBusy('revoke');
    setError(null);
    try {
      await apiFetch(`/team/invites/${invite.id}/revoke`, { method: 'POST' });
      await mutate(INVITES_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not revoke this invite.');
      setBusy(null);
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{invite.email}</p>
        <p className="truncate text-xs text-muted-foreground">
          {ROLE_LABEL[invite.role] ?? invite.role} · invited {formatDate(invite.created_at)}
          {invite.invited_by_name && ` by ${invite.invited_by_name}`} · expires {formatDate(invite.expires_at)}
        </p>
        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {resent && <span className="text-xs text-success">Resent.</span>}
        <Button variant="ghost" onClick={onResend} disabled={busy !== null} className="min-h-0 px-2.5 py-1.5 text-xs">
          {busy === 'resend' ? 'Resending…' : 'Resend'}
        </Button>
        <Button variant="ghost" onClick={onRevoke} disabled={busy !== null} className="min-h-0 px-2.5 py-1.5 text-xs text-destructive">
          {busy === 'revoke' ? 'Revoking…' : 'Revoke'}
        </Button>
      </div>
    </div>
  );
}
