'use client';

import { useEffect, useState } from 'react';
import { mutate } from 'swr';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

const MEMORY_KEY = '/company-memory';
const PROPOSALS_KEY = '/company-memory/proposals';
const VERSIONS_KEY = '/company-memory/versions';

const FIELD_ORDER = [
  'ideal_customers', 'voice_tone', 'pricing_notes', 'services_pricing',
  'business_hours', 'contact_booking_link', 'licenses_certifications',
  'common_questions', 'words_to_use_avoid', 'differentiators', 'notes',
] as const;
type Field = (typeof FIELD_ORDER)[number];

const FIELD_LABEL: Record<Field, string> = {
  ideal_customers: 'Ideal customers',
  voice_tone: 'Voice and tone',
  pricing_notes: 'Pricing notes',
  services_pricing: 'Services and typical prices',
  business_hours: 'Business hours',
  contact_booking_link: 'Contact / booking link',
  licenses_certifications: 'Licenses and certifications',
  common_questions: 'Common customer questions and objections',
  words_to_use_avoid: 'Words to use / avoid',
  differentiators: 'Differentiators',
  notes: 'Notes',
};

type MemoryFields = Partial<Record<Field, string | null>>;
interface MemoryRow extends MemoryFields {
  org_id: string;
  version: number;
  updated_at: string;
}
interface MemoryResponse {
  memory: MemoryRow | null;
  serviceArea: string | null;
  competitors: string | null;
}
interface Proposal {
  id: string; proposed_fields: MemoryFields; source_feature: string;
  reasoning: string; created_at: string;
}
interface VersionRow {
  id: number; version: number; snapshot: MemoryFields;
  change_source: string; created_at: string;
}

const textareaCls =
  'min-h-[80px] w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function CompanyMemoryPage() {
  const role = useRole();
  const canEdit = atLeast(role, 'admin');
  const { data, isLoading } = useApi<MemoryResponse>(MEMORY_KEY);
  const { data: proposals } = useApi<Proposal[]>(canEdit ? PROPOSALS_KEY : null);
  const { data: versions } = useApi<VersionRow[]>(canEdit ? VERSIONS_KEY : null);

  const [fields, setFields] = useState<MemoryFields>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [showVersions, setShowVersions] = useState(false);

  useEffect(() => {
    if (data?.memory) {
      const next: MemoryFields = {};
      for (const f of FIELD_ORDER) next[f] = data.memory[f] ?? '';
      setFields(next);
    }
  }, [data]);

  async function onSave() {
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      await apiFetch(MEMORY_KEY, { method: 'PUT', body: JSON.stringify(fields) });
      await mutate(MEMORY_KEY);
      await mutate(VERSIONS_KEY);
      setSaved(true);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  async function onResolveProposal(id: string, decision: 'approve' | 'reject') {
    try {
      await apiFetch(`/company-memory/proposals/${id}/${decision}`, { method: 'POST' });
      await mutate(PROPOSALS_KEY);
      await mutate(MEMORY_KEY);
      await mutate(VERSIONS_KEY);
    } catch {
      // The list simply won't update if this fails — the buttons stay
      // clickable so the owner can retry.
    }
  }

  if (isLoading) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="p-4">
      <PageHeader
        eyebrow="Settings"
        title="Company memory"
        subtitle="What every AI assistant across the product knows about this business before it drafts anything."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-6">
          <h2 className="font-display font-bold tracking-tight">Service area &amp; competitors</h2>
          <p className="mt-1 text-sm text-muted-foreground">Read-only here — managed elsewhere, shown for reference.</p>
          <div className="mt-3 space-y-2 text-sm">
            <p><span className="font-medium">Service area:</span> {data?.serviceArea ?? '—'} <a href="/settings" className="text-primary hover:underline">(edit)</a></p>
            <p><span className="font-medium">Competitors:</span> {data?.competitors ?? '—'} <a href="/scaleseo" className="text-primary hover:underline">(edit)</a></p>
          </div>
        </Card>

        {canEdit && proposals && proposals.length > 0 && (
          <Card className="p-6 border-primary/40">
            <h2 className="font-display font-bold tracking-tight">Pending AI suggestions</h2>
            <div className="mt-3 space-y-3">
              {proposals.map((p) => (
                <div key={p.id} className="rounded-lg border border-border p-3 text-sm">
                  <p className="text-xs text-muted-foreground">From {p.source_feature} · {new Date(p.created_at).toLocaleDateString()}</p>
                  <p className="mt-1 italic text-muted-foreground">&ldquo;{p.reasoning}&rdquo;</p>
                  <div className="mt-2 space-y-1">
                    {Object.entries(p.proposed_fields).map(([k, v]) => (
                      <p key={k}><span className="font-medium">{FIELD_LABEL[k as Field] ?? k}:</span> {v}</p>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Button variant="ghost" onClick={() => onResolveProposal(p.id, 'approve')}>Accept</Button>
                    <Button variant="ghost" onClick={() => onResolveProposal(p.id, 'reject')}>Reject</Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card className="p-6 lg:col-span-2">
          <h2 className="font-display font-bold tracking-tight">Profile</h2>
          {!canEdit && <p className="mt-1 text-sm text-muted-foreground">Ask an admin to edit this.</p>}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {FIELD_ORDER.map((f) => (
              <label key={f} className="flex flex-col gap-1 text-sm text-muted-foreground sm:col-span-1">
                {FIELD_LABEL[f]}
                <textarea
                  value={fields[f] ?? ''}
                  onChange={(e) => setFields((prev) => ({ ...prev, [f]: e.target.value }))}
                  disabled={!canEdit}
                  className={textareaCls}
                />
              </label>
            ))}
          </div>
          {canEdit && (
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
              {saved && <span className="text-sm text-success">Saved.</span>}
              {saveError && <span className="text-sm text-destructive">{saveError}</span>}
            </div>
          )}
        </Card>

        {canEdit && versions && versions.length > 0 && (
          <Card className="p-6 lg:col-span-2">
            <button
              type="button"
              onClick={() => setShowVersions((v) => !v)}
              className="font-display font-bold tracking-tight"
            >
              Version history ({versions.length}) {showVersions ? '▾' : '▸'}
            </button>
            {showVersions && (
              <div className="mt-3 space-y-2 text-sm">
                {versions.map((v) => (
                  <details key={v.id} className="rounded-lg border border-border p-2">
                    <summary className="cursor-pointer text-muted-foreground">
                      v{v.version} · {v.change_source} · {new Date(v.created_at).toLocaleString()}
                    </summary>
                    <div className="mt-2 space-y-1 pl-2">
                      {Object.entries(v.snapshot).filter(([, val]) => val).map(([k, val]) => (
                        <p key={k}><span className="font-medium">{FIELD_LABEL[k as Field] ?? k}:</span> {val}</p>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
