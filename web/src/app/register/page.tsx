'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiFetch, ApiError } from '@/lib/api';
import type { LoginResponse } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { VideoHero } from '@/components/VideoHero';
import { WaitlistCTA } from '@/components/WaitlistCTA';

const inputCls =
  'min-h-[44px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function RegisterPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // null = still checking, so the paused-signups waitlist swap can happen
  // before the real form ever paints (no flash of a form that's about to
  // disappear) — see routes/admin.ts's PATCH /admin/settings/signups-pause
  // and the companion toggleSignupsPause.ts script for how this flips.
  const [signupsPaused, setSignupsPaused] = useState<boolean | null>(null);

  useEffect(() => {
    apiFetch<{ signupsPaused: boolean }>('/platform-status')
      .then((s) => setSignupsPaused(s.signupsPaused))
      .catch(() => setSignupsPaused(false));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 12) {
      setError('Use at least 12 characters.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch<LoginResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, full_name: fullName }),
      });
      router.push('/onboarding');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen grid-cols-1 lg:grid-cols-2">
      {/* Video hero, same family as onboarding/landing (a prospective
          customer deciding to commit, not a returning one — sign-in keeps
          the still photo by design; see VideoHero.tsx's own comment). */}
      <div className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12">
        <VideoHero
          poster="/video/hero-trades-poster.jpg"
          mp4="/video/hero-trades.mp4"
          webm="/video/hero-trades.webm"
          className="absolute inset-0"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-primary/80 via-primary/40 to-[#001030]/85" />

        <p className="relative font-display text-lg font-bold tracking-tight text-white">Venturelyx</p>

        <div className="relative max-w-lg">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-white xl:text-5xl">
            Paste your website. We&rsquo;ll handle the rest.
          </h1>
          <p className="mt-4 text-base text-white/80">
            7-day free trial — you&rsquo;re only charged if you decide to stay.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm">
          <img src="/brand/logo-full.png" alt="Venturelyx" className="h-14 w-auto dark:hidden" />
          <img src="/brand/logo-full-white.png" alt="Venturelyx" className="hidden h-14 w-auto dark:block" />

          {signupsPaused ? (
            <>
              <h2 className="mt-6 font-display text-2xl font-bold tracking-tight">Taking a short break</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                We&rsquo;re not opening new accounts right now. Leave your email and we&rsquo;ll let you know
                the moment signups reopen.
              </p>
              <div className="mt-6">
                <WaitlistCTA sourcePage="register" interest="signups paused" openByDefault label="Join the waitlist" />
              </div>
            </>
          ) : (
            <>
              <h2 className="mt-6 font-display text-2xl font-bold tracking-tight">Create your account</h2>
              <p className="mt-1 text-sm text-muted-foreground">Start your 7-day free trial.</p>

              <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4">
                <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
                  Full name
                  <input
                    required
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className={inputCls}
                    disabled={signupsPaused === null}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
                  Email
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inputCls}
                    disabled={signupsPaused === null}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-sm font-medium text-muted-foreground">
                  Password
                  <input
                    type="password"
                    required
                    minLength={12}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={inputCls}
                    disabled={signupsPaused === null}
                  />
                  <span className="text-xs text-muted-foreground/70">At least 12 characters.</span>
                </label>

                {error && <p className="text-sm text-destructive">{error}</p>}

                <Button type="submit" disabled={busy || signupsPaused === null} className="mt-2 w-full">
                  {busy ? 'Creating account…' : 'Create account'}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  By signing up you agree to the{' '}
                  <Link href="/terms" className="underline hover:text-foreground">Terms</Link> and{' '}
                  <Link href="/privacy" className="underline hover:text-foreground">Privacy Policy</Link>.
                </p>
              </form>
            </>
          )}

          <p className="mt-6 text-center text-sm text-muted-foreground">
            Already have an account?{' '}
            <Link href="/sign-in" className="font-medium text-primary hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
