'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { apiFetch, ApiError } from '@/lib/api';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

function RestoreOrganizationForm() {
  const token = useSearchParams().get('token') ?? '';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [orgName, setOrgName] = useState<string | null>(null);

  async function onRestore() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ orgName: string }>('/orgs/restore', {
        method: 'POST', body: JSON.stringify({ token }),
      });
      setOrgName(res.orgName);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return <p className="mt-1 text-sm text-destructive">This restore link is missing its token.</p>;
  }

  if (orgName) {
    return (
      <>
        <p className="mt-4 text-sm text-foreground">
          <span className="font-medium">{orgName}</span> has been restored — everything is back exactly as
          it was. Everyone on your team was signed out and needs to sign in again.
        </p>
        <Link href="/sign-in" className="mt-6 inline-block text-sm font-medium text-primary hover:underline">
          Sign in
        </Link>
      </>
    );
  }

  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">
        Undo this organization&rsquo;s scheduled deletion and restore everything exactly as it was.
      </p>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      <Button onClick={onRestore} disabled={busy} className="mt-4 w-full">
        {busy ? 'Restoring…' : 'Restore this organization'}
      </Button>
    </>
  );
}

export default function RestoreOrganizationPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-sm p-8">
        <p className="font-display text-lg font-bold tracking-tight">Venturelyx</p>
        <Suspense fallback={<p className="mt-4 text-sm text-muted-foreground">Loading…</p>}>
          <RestoreOrganizationForm />
        </Suspense>
      </Card>
    </main>
  );
}
