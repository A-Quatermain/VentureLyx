'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, ApiError } from '@/lib/api';
import { getStoredAttribution } from '@/lib/attribution';
import type { CreateOrgResponse, SeoHealthDetail } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { BusinessProfileForm, type BusinessProfileValues } from '@/components/BusinessProfileForm';
import { ServiceAreaForm, BLANK_SERVICE_AREA, realCities, type ServiceAreaValues } from '@/components/ServiceAreaForm';
import { VideoHero } from '@/components/VideoHero';

type Step = 'form' | 'crawling' | 'done' | 'memory' | 'checklist';

interface ChecklistStatus {
  websiteFormConnected: boolean;
  scaleSeoSiteAdded: boolean;
  leadSourceAreaPicked: boolean;
}

const MEMORY_FIELD_ORDER = [
  'ideal_customers', 'voice_tone', 'pricing_notes', 'services_pricing',
  'business_hours', 'contact_booking_link', 'licenses_certifications',
  'common_questions', 'words_to_use_avoid', 'differentiators', 'notes',
] as const;
type MemoryField = (typeof MEMORY_FIELD_ORDER)[number];
const MEMORY_FIELD_LABEL: Record<MemoryField, string> = {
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
type MemoryFields = Partial<Record<MemoryField, string | null>>;

const BLANK_PROFILE: BusinessProfileValues = { name: '', website_url: '', vertical: '', service_area: '' };

// Where they work is optional at this step (matches "Skip for now" further
// down) — filled in here if they have it handy, in Settings otherwise.
function hasServiceAreaInput(v: ServiceAreaValues): boolean {
  return v.mode === 'cities' ? realCities(v.cities).length > 0 : v.address_line1.trim() !== '' && v.radiusMiles.trim() !== '';
}

// Same split treatment as sign-in — video panel left (sign-in uses a still
// photo instead), wizard content right.
function OnboardingLayout({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <main className="grid min-h-screen grid-cols-1 lg:grid-cols-2">
      <div className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12">
        <VideoHero
          poster="/video/hero-trades-poster.jpg"
          mp4="/video/hero-trades.mp4"
          webm="/video/hero-trades.webm"
          className="absolute inset-0"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-primary/80 via-primary/40 to-[#001030]/85" />

        <p className="relative font-display text-lg font-bold tracking-tight text-white">Venturelyx</p>

        <h1 className="relative max-w-lg font-display text-4xl font-bold leading-tight tracking-tight text-white xl:text-5xl">
          We build businesses, not websites.
        </h1>
      </div>

      <div className="flex items-center justify-center bg-background p-6">
        <div className={`w-full text-center ${wide ? 'max-w-lg' : 'max-w-sm'}`}>{children}</div>
      </div>
    </main>
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<BusinessProfileValues>(BLANK_PROFILE);
  const [serviceArea, setServiceArea] = useState<ServiceAreaValues>(BLANK_SERVICE_AREA);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step>('form');
  const [siteId, setSiteId] = useState<string | null>(null);
  const [health, setHealth] = useState<number | null>(null);
  const [memoryFields, setMemoryFields] = useState<MemoryFields | null>(null);
  const [memorySaving, setMemorySaving] = useState(false);
  const [checklist, setChecklist] = useState<ChecklistStatus | null>(null);
  const [finishing, setFinishing] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const attribution = getStoredAttribution();
      const org = await apiFetch<CreateOrgResponse>('/orgs', {
        method: 'POST',
        body: JSON.stringify({
          name: profile.name,
          website_url: profile.website_url.trim() || null,
          vertical: profile.vertical.trim() || null,
          service_area: profile.service_area.trim() || null,
          utm_source: attribution?.utm_source ?? null,
          utm_medium: attribution?.utm_medium ?? null,
          utm_campaign: attribution?.utm_campaign ?? null,
        }),
      });

      // Best-effort — the owner can always set this in Settings later, and a
      // failure here shouldn't block onboarding from completing.
      if (hasServiceAreaInput(serviceArea)) {
        try {
          const body =
            serviceArea.mode === 'cities'
              ? {
                  mode: 'cities' as const,
                  cities: realCities(serviceArea.cities).map((c) => ({
                    name: c.name, region: c.region.trim() || null, isPrimary: c.isPrimary,
                  })),
                }
              : {
                  mode: 'radius' as const,
                  address_line1: serviceArea.address_line1,
                  address_line2: serviceArea.address_line2 || null,
                  city: serviceArea.city,
                  region: serviceArea.region || null,
                  postal_code: serviceArea.postal_code || null,
                  radiusMiles: Number(serviceArea.radiusMiles),
                };
          await apiFetch('/service-area', { method: 'PUT', body: JSON.stringify(body) });
        } catch {
          // Swallowed on purpose — see comment above.
        }
      }

      // Same best-effort treatment: a brand-new org has nothing to lose by
      // trying, and nothing breaks onboarding if the fetch/draft fails —
      // the owner fills Company Memory by hand in Settings either way.
      if (profile.website_url.trim()) {
        try {
          const filled = await apiFetch<MemoryFields>('/company-memory/fill-from-url', {
            method: 'POST', body: JSON.stringify({ url: profile.website_url.trim() }),
          });
          setMemoryFields(filled);
        } catch {
          // Swallowed on purpose — see comment above.
        }
      }

      if (org.crawlQueued && org.siteId) {
        setSiteId(org.siteId);
        setStep('crawling');
      } else {
        router.push('/home');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  // seo_scores only gets a row once a crawl finishes (GET /seo/health/:siteId
  // returns score: null until then) — poll until it lands rather than
  // guessing a fixed delay.
  useEffect(() => {
    if (step !== 'crawling' || !siteId) return;
    let cancelled = false;

    async function poll() {
      try {
        const detail = await apiFetch<SeoHealthDetail>(`/seo/health/${siteId}`);
        if (cancelled) return;
        if (detail.score?.health != null) {
          setHealth(detail.score.health);
          setStep('done');
        }
      } catch {
        // Transient — the next tick tries again.
      }
    }

    poll();
    const id = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [step, siteId]);

  useEffect(() => {
    if (step !== 'done') return;
    const t = setTimeout(() => {
      if (memoryFields) setStep('memory');
      else goToChecklist();
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, memoryFields]);

  async function goToChecklist() {
    try {
      const status = await apiFetch<{ checklist: ChecklistStatus }>('/onboarding/status');
      setChecklist(status.checklist);
    } catch {
      setChecklist({ websiteFormConnected: false, scaleSeoSiteAdded: false, leadSourceAreaPicked: false });
    }
    setStep('checklist');
  }

  async function onContinueFromMemory() {
    setMemorySaving(true);
    try {
      await apiFetch('/company-memory', { method: 'PUT', body: JSON.stringify(memoryFields ?? {}) });
    } catch {
      // Best-effort — the owner can always fix this in Settings afterward.
    } finally {
      setMemorySaving(false);
      await goToChecklist();
    }
  }

  async function onFinishOnboarding() {
    setFinishing(true);
    try {
      await apiFetch('/onboarding/dismiss', { method: 'POST' });
    } catch {
      // Best-effort — worst case the checklist just shows again next time.
    } finally {
      router.push('/home');
    }
  }

  if (step === 'crawling' || step === 'done') {
    return (
      <OnboardingLayout>
        <p className="font-display text-lg font-bold tracking-tight lg:hidden">Venturelyx</p>
        {step === 'crawling' ? (
          <>
            <div className="mt-6 flex justify-center gap-1.5" aria-hidden>
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="h-2 w-2 animate-pulse rounded-full bg-primary"
                  style={{ animationDelay: `${i * 150}ms` }}
                />
              ))}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">Scanning your site…</p>
            <p className="mt-1 text-xs text-muted-foreground/70">
              This usually takes a minute or two. Feel free to move on — it'll keep running.
            </p>
          </>
        ) : (
          <>
            <p data-numeric className="mt-4 font-mono text-4xl font-semibold tabular-nums">
              {health}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">Your starting SEO health score</p>
          </>
        )}
        <button
          onClick={() => (memoryFields ? setStep('memory') : goToChecklist())}
          className="mt-6 text-sm font-medium text-primary hover:underline"
        >
          {step === 'done' ? 'Continue →' : 'Skip for now →'}
        </button>
      </OnboardingLayout>
    );
  }

  if (step === 'memory' && memoryFields) {
    return (
      <OnboardingLayout wide>
        <div className="text-left">
          <p className="font-display text-lg font-bold tracking-tight lg:hidden">Venturelyx</p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight">Here&rsquo;s what we found on your site</h2>
          <p className="mt-1 text-sm text-muted-foreground">Edit anything before continuing — this feeds every AI assistant across Venturelyx.</p>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {MEMORY_FIELD_ORDER.map((f) => (
              <label key={f} className="flex flex-col gap-1 text-sm text-muted-foreground">
                {MEMORY_FIELD_LABEL[f]}
                <textarea
                  value={memoryFields[f] ?? ''}
                  onChange={(e) => setMemoryFields((prev) => ({ ...prev, [f]: e.target.value }))}
                  className="min-h-[70px] w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </label>
            ))}
          </div>

          <div className="mt-6 flex items-center gap-4">
            <Button onClick={onContinueFromMemory} disabled={memorySaving} className="flex-1">
              {memorySaving ? 'Saving…' : 'Continue'}
            </Button>
            <button
              onClick={goToChecklist}
              disabled={memorySaving}
              className="text-sm font-medium text-muted-foreground hover:underline"
            >
              Skip for now
            </button>
          </div>
        </div>
      </OnboardingLayout>
    );
  }

  if (step === 'checklist') {
    const items: Array<{ key: keyof ChecklistStatus; label: string; href: string; done: boolean }> = [
      {
        key: 'websiteFormConnected', label: 'Connect your website form to Operate',
        href: '/settings', done: checklist?.websiteFormConnected ?? false,
      },
      {
        key: 'scaleSeoSiteAdded', label: 'Add your site to ScaleSEO',
        href: '/scaleseo', done: checklist?.scaleSeoSiteAdded ?? false,
      },
      {
        key: 'leadSourceAreaPicked', label: 'Pick your LeadSource area',
        href: '/source', done: checklist?.leadSourceAreaPicked ?? false,
      },
    ];
    return (
      <OnboardingLayout wide>
        <div className="text-left">
          <p className="font-display text-lg font-bold tracking-tight lg:hidden">Venturelyx</p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight">A few things to finish when you can</h2>
          <p className="mt-1 text-sm text-muted-foreground">None of this blocks you — skip it and come back anytime from each module.</p>

          <div className="mt-6 space-y-2">
            {items.map((item) => (
              <a
                key={item.key}
                href={item.href}
                className={`flex items-center justify-between rounded-lg border border-border px-4 py-3 text-sm transition-colors hover:bg-muted ${item.done ? 'opacity-60' : ''}`}
              >
                <span>{item.label}</span>
                <span className={item.done ? 'text-success' : 'text-muted-foreground'}>{item.done ? 'Done ✓' : '→'}</span>
              </a>
            ))}
          </div>

          <div className="mt-6 flex items-center gap-4">
            <Button onClick={onFinishOnboarding} disabled={finishing} className="flex-1">
              {finishing ? 'Finishing…' : 'Go to Command Center'}
            </Button>
          </div>
        </div>
      </OnboardingLayout>
    );
  }

  return (
    <OnboardingLayout wide>
      <div className="text-left">
        <p className="font-display text-lg font-bold tracking-tight lg:hidden">Venturelyx</p>
        <h2 className="mt-1 font-display text-2xl font-bold tracking-tight">Tell us about your business</h2>

        <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4">
          <BusinessProfileForm values={profile} onChange={setProfile} />

          <div className="border-t border-border pt-4">
            <p className="mb-3 text-sm font-medium">Where do you work? (optional)</p>
            <ServiceAreaForm values={serviceArea} onChange={setServiceArea} />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button type="submit" disabled={busy} className="mt-2 w-full">
            {busy ? 'Creating…' : 'Continue'}
          </Button>
        </form>
      </div>
    </OnboardingLayout>
  );
}
