'use client';

import { useState } from 'react';
import { mutate } from 'swr';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { LeadForm, LeadFormField } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHeader } from '@/components/Primitives';

const FIELD_TYPES = [
  { value: 'text', label: 'Short text' },
  { value: 'textarea', label: 'Long text' },
  { value: 'select', label: 'Dropdown' },
] as const;

function blankField(): LeadFormField {
  return { key: '', label: '', type: 'text', required: false };
}

function FieldEditor({
  field, onChange, onRemove,
}: { field: LeadFormField; onChange: (f: LeadFormField) => void; onRemove: () => void }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="grid grid-cols-[1fr,1fr,auto] gap-2">
        <div>
          <label className="text-xs text-muted-foreground">Label</label>
          <input className="w-full rounded-lg border border-border px-2 py-1.5 text-sm" placeholder="Budget"
            value={field.label}
            onChange={(e) => {
              const label = e.target.value;
              const key = field.key || label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
              onChange({ ...field, label, key });
            }} />
        </div>
        <div>
          <label className="text-xs text-muted-foreground">Type</label>
          <select className="w-full rounded-lg border border-border px-2 py-1.5 text-sm" value={field.type}
            onChange={(e) => onChange({ ...field, type: e.target.value as LeadFormField['type'] })}>
            {FIELD_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div className="flex items-end">
          <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={onRemove}>Remove</Button>
        </div>
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={field.required} onChange={(e) => onChange({ ...field, required: e.target.checked })} />
        Required
      </label>
      {field.type === 'select' && (
        <div className="mt-2">
          <label className="text-xs text-muted-foreground">Options (one per line)</label>
          <textarea className="w-full rounded-lg border border-border px-2 py-1.5 text-sm" rows={3}
            value={(field.options ?? []).join('\n')}
            onChange={(e) => onChange({ ...field, options: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} />
        </div>
      )}
    </div>
  );
}

function FormEditor({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState('');
  const [successMessage, setSuccessMessage] = useState("Thanks! We'll be in touch shortly.");
  const [redirectUrl, setRedirectUrl] = useState('');
  const [turnstile, setTurnstile] = useState(false);
  const [fields, setFields] = useState<LeadFormField[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/forms', {
        method: 'POST',
        body: JSON.stringify({
          name, success_message: successMessage, redirect_url: redirectUrl.trim() || null,
          turnstile_enabled: turnstile, fields,
        }),
      });
      setName(''); setSuccessMessage("Thanks! We'll be in touch shortly."); setRedirectUrl(''); setTurnstile(false); setFields([]);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create this form.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-5">
      <h3 className="mb-3 font-medium">New form</h3>
      <div className="space-y-3">
        <div>
          <label className="text-xs text-muted-foreground">Form name</label>
          <input className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="Contact us"
            value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <p className="text-xs text-muted-foreground">
          Every form always collects name, email, phone, and a message — add any extra fields below.
        </p>
        <div className="space-y-2">
          {fields.map((f, i) => (
            <FieldEditor key={i} field={f}
              onChange={(nf) => setFields((fs) => fs.map((x, idx) => (idx === i ? nf : x)))}
              onRemove={() => setFields((fs) => fs.filter((_, idx) => idx !== i))} />
          ))}
        </div>
        <Button variant="ghost" className="text-xs" onClick={() => setFields((fs) => [...fs, blankField()])}>
          + Add a custom field
        </Button>
        <div>
          <label className="text-xs text-muted-foreground">Success message</label>
          <input className="w-full rounded-lg border border-border px-3 py-2 text-sm"
            value={successMessage} onChange={(e) => setSuccessMessage(e.target.value)} />
        </div>
        <div>
          <label className="text-xs text-muted-foreground">Redirect URL (optional — instead of the success message)</label>
          <input className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="https://example.com/thank-you"
            value={redirectUrl} onChange={(e) => setRedirectUrl(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={turnstile} onChange={(e) => setTurnstile(e.target.checked)} />
          Require Cloudflare Turnstile spam check
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={save} disabled={saving || !name.trim()}>{saving ? 'Creating…' : 'Create form'}</Button>
      </div>
    </Card>
  );
}

function FormRow({ form, onChange }: { form: LeadForm; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<'iframe' | 'script' | null>(null);

  async function toggleStatus() {
    try {
      await apiFetch(`/forms/${form.id}`, {
        method: 'PATCH', body: JSON.stringify({ status: form.status === 'active' ? 'disabled' : 'active' }),
      });
      onChange();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not update this form.');
    }
  }

  function copy(kind: 'iframe' | 'script') {
    navigator.clipboard.writeText(kind === 'iframe' ? form.iframe : form.script).then(() => {
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    });
  }

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-medium">{form.name}</span>
          <span className="ml-2 text-xs text-muted-foreground">
            {form.submission_count ?? 0} submission{form.submission_count === 1 ? '' : 's'}
            {form.status === 'disabled' && ' · Disabled'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" className="px-3 py-1 text-xs" onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide embed' : 'Get embed code'}
          </Button>
          <Button variant="ghost" className="px-3 py-1 text-xs" onClick={toggleStatus}>
            {form.status === 'active' ? 'Disable' : 'Enable'}
          </Button>
        </div>
      </div>
      {open && (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Hosted page</p>
            <a href={form.hosted_url} target="_blank" rel="noreferrer" className="text-sm text-primary hover:underline">
              {form.hosted_url}
            </a>
          </div>
          <div>
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-muted-foreground">Embed as an iframe</p>
              <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => copy('iframe')}>
                {copied === 'iframe' ? 'Copied!' : 'Copy'}
              </Button>
            </div>
            <pre className="mt-1 overflow-x-auto rounded-lg bg-muted p-2 text-xs">{form.iframe}</pre>
          </div>
          <div>
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-muted-foreground">Embed inline with JavaScript (matches your site's own look better)</p>
              <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => copy('script')}>
                {copied === 'script' ? 'Copied!' : 'Copy'}
              </Button>
            </div>
            <pre className="mt-1 overflow-x-auto rounded-lg bg-muted p-2 text-xs">{form.script}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

export default function LeadFormsPage() {
  const role = useRole();
  const canEdit = atLeast(role, 'staff');
  const { data, isLoading } = useApi<{ forms: LeadForm[] }>('/forms');

  async function refresh() {
    await mutate('/forms');
  }

  return (
    <div>
      <PageHeader eyebrow="Operate · Forms" title="Lead forms"
        subtitle="A hosted page and an embed snippet for your website, for each form you build." />
      <div className="space-y-4">
        <Card className="p-5">
          <h3 className="mb-3 font-medium">Your forms</h3>
          {isLoading ? <Skeleton className="h-24 w-full" /> : (
            <div className="space-y-2">
              {(data?.forms ?? []).map((f) => <FormRow key={f.id} form={f} onChange={refresh} />)}
              {(data?.forms ?? []).length === 0 && <p className="text-sm text-muted-foreground">No forms yet.</p>}
            </div>
          )}
        </Card>
        {canEdit && <FormEditor onSaved={refresh} />}
      </div>
    </div>
  );
}
