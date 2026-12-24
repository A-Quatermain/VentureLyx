'use client';

import { use, useEffect, useRef, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import type { LeadFormField } from '@/lib/types';

interface PublicFormPage {
  org: { name: string };
  form: { name: string; fields: LeadFormField[]; success_message: string; redirect_url: string | null };
  turnstile_site_key: string | null;
}

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, opts: { sitekey: string }) => void };
  }
}

function useTurnstile(siteKey: string | null, containerRef: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!siteKey) return;
    const key = siteKey;
    function renderWidget() {
      if (containerRef.current && window.turnstile) window.turnstile.render(containerRef.current, { sitekey: key });
    }
    if (window.turnstile) { renderWidget(); return; }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    script.async = true;
    script.onload = renderWidget;
    document.head.appendChild(script);
  }, [siteKey, containerRef]);
}

export default function PublicFormPage({ params }: { params: Promise<{ orgSlug: string; formSlug: string }> }) {
  const { orgSlug, formSlug } = use(params);
  const [page, setPage] = useState<PublicFormPage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [website, setWebsite] = useState(''); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const submissionId = useRef(`${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const turnstileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    apiFetch<PublicFormPage>(`/public/forms/${orgSlug}/${formSlug}`)
      .then(setPage)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'This form could not be loaded.'));
  }, [orgSlug, formSlug]);

  useTurnstile(page?.turnstile_site_key ?? null, turnstileRef);

  function set(key: string, v: string) {
    setValues((prev) => ({ ...prev, [key]: v }));
  }

  async function submit() {
    if (!values.name || !values.email) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const turnstileToken = (document.querySelector('input[name="cf-turnstile-response"]') as HTMLInputElement | null)?.value;
      const customFields: Record<string, string> = {};
      for (const f of page?.form.fields ?? []) {
        if (values[f.key] !== undefined) customFields[f.key] = values[f.key]!;
      }
      const res = await apiFetch<{ success_message: string; redirect_url: string | null }>(
        `/public/forms/${orgSlug}/${formSlug}`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: values.name, email: values.email, phone: values.phone, message: values.message,
            fields: customFields, website, submission_id: submissionId.current,
            turnstile_token: turnstileToken,
          }),
        },
      );
      if (res.redirect_url) { window.location.href = res.redirect_url; return; }
      setDone(res.success_message);
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md p-6 text-center text-sm text-muted-foreground">{loadError}</Card>
      </main>
    );
  }

  if (!page) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </main>
    );
  }

  if (done) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md p-6 text-center">
          <p className="text-sm text-foreground">{done}</p>
        </Card>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md p-6">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{page.org.name}</p>
        <h1 className="mt-1 font-display text-xl font-bold tracking-tight">{page.form.name}</h1>

        <form
          onSubmit={(e) => { e.preventDefault(); submit(); }}
          className="mt-5 flex flex-col gap-4"
        >
          <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
            Name
            <input required value={values.name ?? ''} onChange={(e) => set('name', e.target.value)}
              className="min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
            Email
            <input required type="email" value={values.email ?? ''} onChange={(e) => set('email', e.target.value)}
              className="min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
            Phone (optional)
            <input value={values.phone ?? ''} onChange={(e) => set('phone', e.target.value)}
              className="min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
            Message (optional)
            <textarea rows={3} value={values.message ?? ''} onChange={(e) => set('message', e.target.value)}
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
          </label>

          {page.form.fields.map((f) => (
            <label key={f.key} className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
              {f.label}{f.required && ' *'}
              {f.type === 'textarea' ? (
                <textarea required={f.required} rows={3} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
              ) : f.type === 'select' ? (
                <select required={f.required} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}
                  className="min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20">
                  <option value="" />
                  {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input required={f.required} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}
                  className="min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
              )}
            </label>
          ))}

          {/* Honeypot: invisible to a real visitor, irresistible to a bot. */}
          <input type="text" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off"
            style={{ position: 'absolute', left: '-9999px' }} aria-hidden />

          {page.turnstile_site_key && <div ref={turnstileRef} />}

          {submitError && <p className="text-sm text-destructive">{submitError}</p>}

          <Button type="submit" disabled={submitting} className="mt-2 w-full">
            {submitting ? 'Sending…' : 'Submit'}
          </Button>
        </form>
      </Card>
    </main>
  );
}
