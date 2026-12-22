'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, ApiError } from '@/lib/api';
import { ensureOrgSelected } from '@/lib/orgSelect';
import type { MeResponse } from '@/lib/types';

/**
 * api/src/routes/oauth.ts's callback lands the browser here after setting
 * the session cookie — a server-side redirect carries no JSON body to
 * branch on, so this re-derives exactly what the password sign-in page's
 * own onSubmit already derives from the same GET /auth/me response:
 * whether MFA is still owed (checked first — /auth/org and most other
 * routes 401 on an mfa-unsatisfied session) and, once satisfied, which
 * org (if any) to land in.
 */
export default function OAuthCompletePage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const me = await apiFetch<MeResponse>('/auth/me');
        if (!me.authenticated) {
          router.replace('/sign-in?oauth_error=server_error');
          return;
        }
        if (me.user?.mfaEnabled && !me.mfaSatisfied) {
          router.replace('/mfa');
          return;
        }
        const resolved = await ensureOrgSelected();
        router.replace(resolved.organizations?.length ? '/home' : '/onboarding');
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Something went wrong signing in.');
      }
    })();
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <p className="text-sm text-muted-foreground">
        {error ? (
          <>
            {error}{' '}
            <a href="/sign-in" className="font-medium text-primary hover:underline">
              Back to sign in
            </a>
          </>
        ) : 'Finishing sign-in…'}
      </p>
    </main>
  );
}
