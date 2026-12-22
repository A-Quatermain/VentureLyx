'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { mutate } from 'swr';
import { useApi } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { SkeletonCard } from '@/components/ui/Skeleton';
import { RenameOrgConfirmDialog } from '@/components/RenameOrgConfirmDialog';
import type { AdminOrganizationDetail } from '@/lib/types';

// Same key convention as api/src/routes/admin.ts's MODULE_KEYS — matches
// organizations.modules' own documented shape (001_platform_core.sql),
// not web/src/lib/modules.ts's hyphenated route-slug keys.
const MODULE_TOGGLES = [
  { key: 'build', label: 'Build' },
  { key: 'source', label: 'Source' },
  { key: 'operate', label: 'Operate' },
  { key: 'scaleseo', label: 'ScaleSEO' },
  { key: 'grow', label: 'Grow' },
  { key: 'ai_team', label: 'AI Team' },
  { key: 'reviews', label: 'Reviews' },
  { key: 'leadsource', label: 'LeadSource' },
  // Add-on flag, not a module of its own: gates this org's use of the
  // platform-wide nationwide-provider key (still no vendor picked — see
  // 067_leadsource_nationwide_provider.sql). An org with its own BYO key
  // doesn't need this at all.
  { key: 'leadsource_nationwide_provider', label: 'LeadSource: nationwide provider (platform key)' },
] as const;

function fmt(d: string): string {
  return new Date(d).toLocaleString();
}

export default function AdminOrganizationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const key = `/admin/organizations/${id}`;
  const { data: org, isLoading, error } = useApi<AdminOrganizationDetail>(key);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmSlug, setConfirmSlug] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteResult, setDeleteResult] = useState<{ row_counts: Record<string, number>; stripe_customer_id: string | null } | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [legalNameDraft, setLegalNameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameNotice, setRenameNotice] = useState<string | null>(null);
  const [confirmRename, setConfirmRename] = useState(false);

  function startEditingName() {
    if (!org) return;
    setNameDraft(org.name);
    setLegalNameDraft(org.legal_name ?? '');
    setRenameError(null);
    setRenameNotice(null);
    setEditingName(true);
  }

  async function saveName() {
    const result = await apiFetch<{ stripe_synced: boolean | null }>(`/admin/organizations/${id}/name`, {
      method: 'PATCH',
      body: JSON.stringify({ name: nameDraft.trim(), legal_name: legalNameDraft.trim() || null }),
    });
    await mutate(key);
    setEditingName(false);
    if (result.stripe_synced === false) {
      setRenameNotice("Renamed. Stripe billing profile name couldn't be updated right now — it'll sync next time.");
    }
  }

  function onSaveNameClick() {
    if (!org) return;
    setRenameError(null);
    if (nameDraft.trim() !== org.name) {
      setConfirmRename(true);
    } else {
      saveName().catch((err) => setRenameError(err instanceof ApiError ? err.message : 'Could not save.'));
    }
  }

  async function deleteOrg() {
    if (!org) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await apiFetch<{ row_counts: Record<string, number>; stripe_customer_id: string | null }>(
        `/admin/organizations/${id}/delete`,
        { method: 'POST', body: JSON.stringify({ confirmSlug }) },
      );
      setDeleteResult(result);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Could not delete this organization.');
    } finally {
      setDeleting(false);
    }
  }

  async function toggleModule(moduleKey: string, next: boolean) {
    setSaving(moduleKey);
    setSaveError(null);
    try {
      await apiFetch(`/admin/organizations/${id}/modules`, {
        method: 'PATCH',
        body: JSON.stringify({ modules: { [moduleKey]: next } }),
      });
      await mutate(key);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Could not save that change.');
    } finally {
      setSaving(null);
    }
  }

  if (isLoading) return <SkeletonCard />;
  if (error || !org) return <p className="text-sm text-destructive">Could not load this organization.</p>;

  return (
    <div>
      <PageHeader eyebrow="Staff only" title={org.name} subtitle={`${org.slug} · ${org.status}${org.vertical ? ` · ${org.vertical}` : ''}`} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-6 lg:col-span-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display font-bold tracking-tight">Name</h2>
              {org.previous_name && !editingName && (
                <p className="mt-1 text-sm text-muted-foreground">Formerly {org.previous_name}</p>
              )}
            </div>
            {!editingName && <Button variant="ghost" onClick={startEditingName}>Edit name</Button>}
          </div>
          {editingName && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                Name
                <input
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                Legal name
                <input
                  value={legalNameDraft}
                  onChange={(e) => setLegalNameDraft(e.target.value)}
                  placeholder={nameDraft}
                  className="min-h-[42px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </label>
              <div className="flex items-center gap-3 sm:col-span-2">
                <Button onClick={onSaveNameClick} disabled={!nameDraft.trim()}>Save</Button>
                <Button variant="ghost" onClick={() => setEditingName(false)}>Cancel</Button>
              </div>
            </div>
          )}
          {renameError && <p className="mt-2 text-sm text-destructive">{renameError}</p>}
          {renameNotice && <p className="mt-2 text-sm text-muted-foreground">{renameNotice}</p>}
          {org && (
            <RenameOrgConfirmDialog
              open={confirmRename}
              onOpenChange={setConfirmRename}
              oldName={org.name}
              newName={nameDraft.trim()}
              onConfirm={saveName}
            />
          )}
        </Card>

        <Card className="p-6">
          <h2 className="font-display font-bold tracking-tight">Module access</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Manual entitlement for founding clients ahead of Stripe, or any other admin grant outside the
            Stripe webhook&rsquo;s own writes. Enforced on every billable-module route, reads included.
          </p>
          {saveError && <p className="mt-3 text-sm text-destructive">{saveError}</p>}
          <div className="mt-4 flex flex-col gap-2">
            {MODULE_TOGGLES.map((m) => {
              const on = !!org.modules?.[m.key];
              return (
                <label key={m.key} className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                  <span className="text-sm font-medium">{m.label}</span>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={saving === m.key}
                    onChange={(e) => toggleModule(m.key, e.target.checked)}
                    className="h-5 w-5 rounded border-border accent-[hsl(var(--primary))]"
                  />
                </label>
              );
            })}
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="font-display font-bold tracking-tight">Sites</h2>
          {org.sites.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No sites.</p>}
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {org.sites.map((s) => (
              <li key={s.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                <span className="font-mono text-xs text-muted-foreground">{s.id}</span>
                <span className="text-muted-foreground">{s.is_primary ? 'primary' : 'secondary'}{s.in_health_score ? '' : ' · excluded from score'}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-6 lg:col-span-2">
          <h2 className="font-display font-bold tracking-tight">Members</h2>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <th className="py-2">Email</th>
                <th className="py-2">Name</th>
                <th className="py-2">Role</th>
                <th className="py-2">Member since</th>
              </tr>
            </thead>
            <tbody>
              {org.members.map((m) => (
                <tr key={m.id} className="border-b border-border last:border-0">
                  <td className="py-2">{m.email}</td>
                  <td className="py-2">{m.full_name || '—'}</td>
                  <td className="py-2 text-muted-foreground">{m.role}</td>
                  <td className="py-2 text-muted-foreground">{fmt(m.member_since)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card className="p-6 lg:col-span-2 border-destructive/40">
          <h2 className="font-display font-bold tracking-tight text-destructive">Delete organization</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Permanently removes this org and everything scoped to it (deals, parties, campaigns, SEO
            data, sessions — every table with an org_id column). Refused if there&rsquo;s an active or
            trialing Stripe subscription. Never deletes member user accounts, and never touches Stripe —
            a Stripe customer on this org is reported below, not removed.
          </p>
          {deleteResult ? (
            <div className="mt-4 rounded-lg border border-border bg-muted p-3 text-sm">
              <p className="font-medium text-foreground">Deleted.</p>
              <p className="mt-1 text-muted-foreground">
                Rows removed: {Object.entries(deleteResult.row_counts).map(([t, n]) => `${t} (${n})`).join(', ') || 'none'}
              </p>
              {deleteResult.stripe_customer_id && (
                <p className="mt-1 text-muted-foreground">
                  Stripe customer <span className="font-mono">{deleteResult.stripe_customer_id}</span> still exists — delete it in Stripe separately if needed.
                </p>
              )}
              <button
                type="button"
                onClick={() => router.push('/admin/organizations')}
                className="mt-3 text-sm font-medium text-primary hover:underline"
              >
                Back to organizations →
              </button>
            </div>
          ) : (
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="flex flex-1 flex-col gap-1 text-sm text-muted-foreground">
                Type <span className="font-mono text-foreground">{org.slug}</span> to confirm
                <input
                  type="text"
                  value={confirmSlug}
                  onChange={(e) => setConfirmSlug(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-destructive focus:ring-2 focus:ring-destructive/20"
                />
              </label>
              <button
                type="button"
                disabled={deleting || confirmSlug !== org.slug}
                onClick={deleteOrg}
                className="min-h-[38px] rounded-lg bg-destructive px-4 text-sm font-medium text-destructive-foreground disabled:opacity-50"
              >
                {deleting ? 'Deleting…' : 'Delete organization'}
              </button>
            </div>
          )}
          {deleteError && <p className="mt-2 text-sm text-destructive">{deleteError}</p>}
        </Card>
      </div>
    </div>
  );
}
