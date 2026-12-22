import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { FaqJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';
import { INTERNAL_API_BASE } from '@/lib/config';

const PATH = '/features/leadsource';
const TITLE = 'LeadSource';

// Same reasoning as app/resources/page.tsx: INTERNAL_API_BASE is
// runtime-only and unset during the Docker build, so without this, Next
// statically generates this page once at build time and bakes in
// whichever states were live that moment — permanently. LeadSource
// nationwide-expansion task, item 5: never claim a state that isn't
// live, and the only way to guarantee that on a page Next can otherwise
// cache forever is to read the real list on every request.
export const dynamic = 'force-dynamic';

interface StateName { state: string; name: string }
interface StatesResponse { live: StateName[]; coming_soon: StateName[] }

async function fetchStates(): Promise<StatesResponse> {
  // Florida is the one state true even if the API can't be reached —
  // it's been live the whole time this page has existed, so a fetch
  // failure should degrade to "old copy," never to a false claim about
  // some other state.
  const fallback: StatesResponse = { live: [{ state: 'FL', name: 'Florida' }], coming_soon: [] };
  if (!INTERNAL_API_BASE) return fallback;
  try {
    const res = await fetch(`${INTERNAL_API_BASE}/public/leadsource/states`, { cache: 'no-store' });
    if (!res.ok) return fallback;
    return (await res.json()) as StatesResponse;
  } catch {
    return fallback;
  }
}

function listJoin(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

export async function generateMetadata(): Promise<Metadata> {
  const { live } = await fetchStates();
  const description = `Find businesses that just registered with the state in ${listJoin(live.map((s) => s.name))} and reach out before anyone else does — real public filing data only, never a guessed contact.`;
  return {
    title: `${TITLE} — ${SITE_NAME}`,
    description,
    alternates: { canonical: `${SITE_URL}${PATH}` },
    openGraph: { title: `${TITLE} — ${SITE_NAME}`, description, url: `${SITE_URL}${PATH}`, type: 'article' },
    twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description },
  };
}

const FEATURES = [
  { title: 'Real public filings', copy: 'New corporations, LLCs, and (where the state publishes them) fictitious name/DBA registrations — business name, legal structure, principal address, and filing date, straight from each state’s own public record.' },
  { title: 'Never a guessed email', copy: 'If a lead shows an email or phone, it came from the public filing record itself. The only thing LeadSource guesses is an industry label, and it’s always marked "(guessed)."' },
  { title: 'Filter by county, city, or plain English', copy: 'Set the counties or cities you serve, filing type, and how recently a business filed — or just describe what you’re looking for and let AI suggest the filters, with you still clicking Run search.' },
  { title: 'Export to CSV', copy: 'Business name, address, phone, email, legal type, and the guessed industry, clearly labeled — ready for your own outreach.' },
];

export default async function LeadSourcePage() {
  const { live, coming_soon: comingSoon } = await fetchStates();
  const liveNames = live.map((s) => s.name);
  const liveList = listJoin(liveNames);

  const faq = [
    {
      q: 'Does LeadSource invent contact information?',
      a: 'No. Every email or phone shown came from the public filing record itself. If a filing didn’t include one, LeadSource doesn’t make one up.',
    },
    {
      q: 'Does LeadSource cover my state?',
      a: comingSoon.length > 0
        ? `Today, LeadSource covers ${liveList}. ${listJoin(comingSoon.map((s) => s.name))} ${comingSoon.length === 1 ? 'is' : 'are'} next. If your service area is outside a covered state, the Search tab tells you so.`
        : `Today, LeadSource covers ${liveList}. If your service area is outside a covered state, the Search tab tells you so.`,
    },
  ];

  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="Feature"
      title="Reach new businesses before anyone else"
      subhead={`LeadSource finds businesses that just registered with the state in ${liveList}, in the counties or cities you pick — real filing data only.`}
      bandTitle="Start finding new businesses in your area"
      bandSubhead="LeadSource is part of Grow. Start a free trial to try it."
    >
      <FaqJsonLd items={faq} />
      <div className="grid gap-4 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-xl border border-border bg-surface p-6 shadow-sm">
            <h3 className="font-display font-bold tracking-tight">{f.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.copy}</p>
          </div>
        ))}
      </div>

      <section className="mt-10">
        <h2 className="font-display text-lg font-bold tracking-tight">Where LeadSource is live</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {live.map((s) => (
            <span key={s.state} className="rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">
              {s.name}
            </span>
          ))}
          {comingSoon.map((s) => (
            <span key={s.state} className="rounded-full bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground">
              {s.name} (coming soon)
            </span>
          ))}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="font-display text-xl font-bold tracking-tight">Questions</h2>
        <div className="mt-4 flex flex-col gap-3">
          {faq.map((f) => (
            <details key={f.q} className="group rounded-xl border border-border bg-surface p-5 shadow-sm">
              <summary className="cursor-pointer list-none font-display font-semibold tracking-tight marker:content-none">
                {f.q}
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </MarketingContentPage>
  );
}
