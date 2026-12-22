'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { apiFetch, ApiError } from '@/lib/api';
import { API_BASE } from '@/lib/config';
import { ensureOrgSelected } from '@/lib/orgSelect';
import type { LoginResponse } from '@/lib/types';
import { Button } from '@/components/ui/Button';

// api/src/routes/oauth.ts's callback redirects errors back here as
// ?oauth_error=<reason> (a top-level browser navigation, not an XHR —
// there's no JSON response to read the message from) — this is purely
// for a human to see; the reason codes are oauth.ts's own, not sentences.
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  not_available: 'That sign-in option is not available right now.',
  state_mismatch: 'That sign-in attempt expired or was invalid. Please try again.',
  expired: 'That sign-in attempt expired. Please try again.',
  exchange_failed: 'Something went wrong signing in. Please try again.',
  email_not_verified: "We couldn't confirm that email is yours yet. Sign in with your password first, or verify your email, then try again.",
  signups_paused: 'New accounts are temporarily paused. Please try again later.',
  server_error: 'Something went wrong signing in. Please try again.',
};

function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [oauthProviders, setOauthProviders] = useState<{ google: boolean; microsoft: boolean }>({
    google: false, microsoft: false,
  });

  useEffect(() => {
    apiFetch<{ google: boolean; microsoft: boolean }>('/auth/oauth/providers')
      .then(setOauthProviders)
      .catch(() => {}); // buttons just stay hidden if this call fails

    const oauthError = searchParams.get('oauth_error');
    if (oauthError) setError(OAUTH_ERROR_MESSAGES[oauthError] ?? 'Something went wrong signing in. Please try again.');
    // Runs once on mount only — re-reading searchParams on every render
    // would be harmless here, but there's nothing to react to after the
    // initial redirect lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      if (res.mfaRequired) {
        router.push('/mfa');
        return;
      }

      const me = await ensureOrgSelected();
      router.push(me.organizations?.length ? '/home' : '/onboarding');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
          Email
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
          <span className="flex items-center justify-between">
            Password
            <Link href="/forgot-password" className="text-xs font-medium text-primary hover:underline">
              Forgot password?
            </Link>
          </span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </label>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <Button type="submit" disabled={busy} className="mt-2 w-full">
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      {(oauthProviders.google || oauthProviders.microsoft) && (
        <>
          <div className="mt-6 flex items-center gap-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>
          <div className="mt-4 flex flex-col gap-2">
            {oauthProviders.google && (
              <Button
                type="button"
                variant="ghost"
                className="flex w-full items-center justify-center gap-2 border border-border"
                onClick={() => { window.location.href = `${API_BASE}/auth/oauth/google/start`; }}
              >
                <GoogleIcon /> Continue with Google
              </Button>
            )}
            {oauthProviders.microsoft && (
              <Button
                type="button"
                variant="ghost"
                className="flex w-full items-center justify-center gap-2 border border-border"
                onClick={() => { window.location.href = `${API_BASE}/auth/oauth/microsoft/start`; }}
              >
                <MicrosoftIcon /> Continue with Microsoft
              </Button>
            )}
          </div>
        </>
      )}
    </>
  );
}

export default function SignInPage() {
  return (
    <main className="grid min-h-screen grid-cols-1 lg:grid-cols-2">
      {/*
        PLACEHOLDER PHOTO — stock still, not real Venturelyx brand
        photography. Swap web/public/images/signin-hero.jpg (same filename)
        for a real photo; see public/video/SOURCES.md. Sign-in keeps a
        still image by design — landing and onboarding use video instead.
      */}
      <div className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12">
        <img
          src="/images/signin-hero.jpg"
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full object-cover"
        />
        {/* Hardcoded to the original indigo/violet values (design_guidelines.json's
            light --primary #4F46E5, Tailwind's violet-950 #2e1065) rather
            than from-primary/to-violet-950 — this photo's tint predates the
            brand-blue token change and must stay indigo/violet regardless of
            what --primary becomes next, not silently follow it. */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#4F46E5]/80 via-[#4F46E5]/40 to-[#2e1065]/85" />

        {/* No logo on this panel by design — logo-full's navy wordmark
            doesn't read against this indigo/purple overlay. Lives on the
            light form side instead, where it's fully legible. */}

        <h1 className="relative max-w-lg font-display text-4xl font-bold leading-tight tracking-tight text-white xl:text-5xl">
          We build businesses, not websites.
        </h1>
      </div>

      <div className="flex items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm">
          {/* Theme-aware pair — this panel is bg-background (light or dark
              depending on theme), unlike the hero panel's fixed dark scrim.
              56px, both breakpoints — this is now the only logo on the page,
              shown here on mobile too since the photo panel is lg:hidden. */}
          <img src="/brand/logo-full.png" alt="Venturelyx" className="h-14 w-auto dark:hidden" />
          <img src="/brand/logo-full-white.png" alt="Venturelyx" className="hidden h-14 w-auto dark:block" />
          <h2 className="mt-6 font-display text-2xl font-bold tracking-tight">Welcome back</h2>
          <p className="mt-1 text-sm text-muted-foreground">Sign in to your Command Center.</p>

          <Suspense fallback={<div className="mt-6 h-[196px]" />}>
            <SignInForm />
          </Suspense>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            New to Venturelyx?{' '}
            <Link href="/register" className="font-medium text-primary hover:underline">
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.9 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.1 29.5 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 15.9 18.9 13 24 13c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.1 29.5 4 24 4c-7.4 0-13.8 4.2-17.7 10.7z" />
      <path fill="#4CAF50" d="M24 44c5.4 0 10.3-2.1 14-5.4l-6.5-5.5C29.4 35 26.8 36 24 36c-5.3 0-9.7-3.1-11.3-7.9l-6.6 5.1C9.9 39.7 16.4 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.2 5.7l6.5 5.5C40.3 36.8 44 31.1 44 24c0-1.3-.1-2.7-.4-3.5z" />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 23 23" aria-hidden>
      <path fill="#f35325" d="M1 1h10v10H1z" />
      <path fill="#81bc06" d="M12 1h10v10H12z" />
      <path fill="#05a6f0" d="M1 12h10v10H1z" />
      <path fill="#ffba08" d="M12 12h10v10H12z" />
    </svg>
  );
}
