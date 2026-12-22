'use client';

import { useState } from 'react';
import Link from 'next/link';
import { mutate } from 'swr';
import { ArrowLeft, ShieldCheck, Trash } from '@phosphor-icons/react';
import { useApi } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { MeResponse, MfaSetupResponse, MfaConfirmResponse } from '@/lib/types';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

export default function SecurityPage() {
  const { data: me } = useApi<MeResponse>('/auth/me');
  const mfaEnabled = me?.user?.mfaEnabled ?? false;

  return (
    <div className="p-4">
      <Link href="/settings" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft size={14} weight="bold" /> Settings
      </Link>
      <PageHeader
        eyebrow="Configuration"
        title="Security"
        subtitle="Two-factor authentication for your own login."
      />
      <div className="flex max-w-3xl flex-col gap-6">
        {mfaEnabled === undefined ? null : mfaEnabled ? <DisableMfaCard /> : <SetUpMfaCard />}
        <DeleteAccountCard mfaEnabled={mfaEnabled} />
      </div>
    </div>
  );
}

function SetUpMfaCard() {
  const [step, setStep] = useState<'start' | 'confirm' | 'codes'>('start');
  const [setup, setSetup] = useState<MfaSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onStart() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<MfaSetupResponse>('/auth/mfa/setup', { method: 'POST' });
      setSetup(res);
      setStep('confirm');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start two-factor setup.');
    } finally {
      setBusy(false);
    }
  }

  async function onConfirm() {
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<MfaConfirmResponse>('/auth/mfa/confirm', {
        method: 'POST', body: JSON.stringify({ code: code.trim() }),
      });
      setRecoveryCodes(res.recoveryCodes);
      setStep('codes');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That code is not right. Try the next one.');
    } finally {
      setBusy(false);
    }
  }

  async function onDone() {
    await mutate('/auth/me');
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <ShieldCheck size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Two-factor authentication</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Not set up — turning this on means a code from your phone is needed every time you sign in, on top
        of your password.
      </p>

      {step === 'start' && (
        <>
          <Button onClick={onStart} disabled={busy}>{busy ? 'Starting…' : 'Set up two-factor authentication'}</Button>
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        </>
      )}

      {step === 'confirm' && setup && (
        <div className="flex flex-col gap-4">
          <div>
            <p className="mb-2 text-sm font-medium">1. Scan this with an authenticator app</p>
            <img src={setup.qrDataUri} alt="Two-factor setup QR code" width={200} height={200} className="rounded-lg border border-border" />
            <p className="mt-2 text-xs text-muted-foreground">
              Can&rsquo;t scan? Enter this code manually: <code className="rounded bg-muted px-1.5 py-0.5">{setup.secret}</code>
            </p>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">2. Enter the 6-digit code it shows</p>
            <div className="flex items-center gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                maxLength={10}
                className="w-32 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
              <Button onClick={onConfirm} disabled={busy || !code.trim()}>{busy ? 'Confirming…' : 'Confirm'}</Button>
            </div>
            {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
          </div>
        </div>
      )}

      {step === 'codes' && (
        <div>
          <p className="mb-2 text-sm font-medium text-success">Two-factor authentication is on.</p>
          <p className="mb-3 text-xs text-muted-foreground">
            Save these recovery codes somewhere safe — each one works once, if you ever lose access to your
            authenticator app. They won&rsquo;t be shown again.
          </p>
          <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-warning/40 bg-warning/5 p-3 font-mono text-sm">
            {recoveryCodes.map((c) => <span key={c}>{c}</span>)}
          </div>
          <Button className="mt-4" onClick={onDone}>I&rsquo;ve saved these codes</Button>
        </div>
      )}
    </Card>
  );
}

function DisableMfaCard() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onDisable() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/auth/mfa/disable', { method: 'POST', body: JSON.stringify({ password, code: code.trim() }) });
      await mutate('/auth/me');
      setOpen(false);
      setPassword('');
      setCode('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not disable two-factor authentication.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <ShieldCheck size={18} className="text-success" />
        <p className="font-display text-lg font-bold tracking-tight">Two-factor authentication</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        On — a code from your authenticator app is required every time you sign in.
      </p>

      {!open ? (
        <Button variant="ghost" onClick={() => setOpen(true)} className="text-destructive">
          Disable two-factor authentication
        </Button>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <p className="text-sm font-medium">Confirm your password and a current code (or a recovery code)</p>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="123456 or recovery code"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex items-center gap-2">
            <Button variant="attention" onClick={onDisable} disabled={busy || !password || !code.trim()}>
              {busy ? 'Disabling…' : 'Disable'}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function DeleteAccountCard({ mfaEnabled }: { mfaEnabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onDelete() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/auth/delete-account', {
        method: 'POST',
        body: JSON.stringify({ password, code: code.trim() || undefined }),
      });
      window.location.href = '/sign-in';
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete your account.');
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <Trash size={18} className="text-destructive" />
        <p className="font-display text-lg font-bold tracking-tight">Delete my account</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Removes your personal login and profile. Any business you&rsquo;re part of keeps its own data —
        this only removes your own access to it.
      </p>

      {!open ? (
        <Button variant="ghost" onClick={() => setOpen(true)} className="text-destructive">
          Delete my account
        </Button>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <p className="text-sm font-medium">
            Confirm your password{mfaEnabled ? ' and a current code (or a recovery code)' : ''} to delete your
            account. This can&rsquo;t be undone.
          </p>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          {mfaEnabled && (
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456 or recovery code"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            />
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex items-center gap-2">
            <Button
              variant="attention"
              onClick={onDelete}
              disabled={busy || !password || (!!mfaEnabled && !code.trim())}
            >
              {busy ? 'Deleting…' : 'Permanently delete my account'}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
