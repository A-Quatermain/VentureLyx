'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { MagnifyingGlass, Lock } from '@phosphor-icons/react';
import { useApi } from '@/lib/useApi';
import type { HelpArticleMeta, HelpSearchHit, HelpSection, MeResponse } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHeader } from '@/components/Primitives';
import { MODULE_TIER } from '@/components/ModuleDisabledPage';

const SECTION_LABEL: Record<HelpSection, string> = {
  'getting-started': 'Getting started',
  modules: 'Modules',
  security: 'Security & privacy',
  rules: 'Rules you must follow',
  faq: 'FAQ',
};

const SECTION_ORDER: HelpSection[] = ['getting-started', 'modules', 'security', 'rules', 'faq'];

function slugToHref(slug: string) {
  return `/help/${slug}`;
}

function NotOnPlanTag({ moduleKey, orgModules }: { moduleKey: string | null; orgModules: Record<string, boolean> }) {
  if (!moduleKey || orgModules[moduleKey] === true || !MODULE_TIER[moduleKey]) return null;
  return (
    <span className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      <Lock size={10} weight="bold" /> Not on your plan
    </span>
  );
}

export default function HelpCenterPage() {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { data: articles, isLoading } = useApi<HelpArticleMeta[]>('/help/articles');
  const { data: me } = useApi<MeResponse>('/auth/me');
  const { data: searchResults } = useApi<HelpSearchHit[]>(debounced.length >= 2 ? `/help/search?q=${encodeURIComponent(debounced)}` : null);

  const orgModules = (me?.organizations?.find((o) => o.id === me.currentOrgId)?.modules as Record<string, boolean> | undefined) ?? {};

  function onQueryChange(v: string) {
    setQuery(v);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => setDebounced(v), 250);
  }

  const bySection = useMemo(() => {
    const map = new Map<HelpSection, HelpArticleMeta[]>();
    for (const a of articles ?? []) {
      if (!map.has(a.section)) map.set(a.section, []);
      map.get(a.section)!.push(a);
    }
    return map;
  }, [articles]);

  return (
    <div>
      <PageHeader eyebrow="Help" title="Help Center" subtitle="How Venturelyx works, written from what's actually built." />

      <div className="relative mb-8 max-w-xl">
        <MagnifyingGlass size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search help articles…"
          className="w-full rounded-lg border border-border bg-surface py-2.5 pl-9 pr-3 text-sm outline-none focus:border-primary"
        />
      </div>

      {debounced.length >= 2 ? (
        <div>
          <h2 className="mb-3 text-sm font-medium text-muted-foreground">
            {searchResults ? `${searchResults.length} result(s) for "${debounced}"` : 'Searching…'}
          </h2>
          <div className="space-y-2">
            {(searchResults ?? []).map((hit) => (
              <Link key={hit.slug} href={slugToHref(hit.slug)}>
                <Card className="p-4 hover:bg-muted/40">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-xs font-medium uppercase tracking-wide text-primary">{SECTION_LABEL[hit.section]}</span>
                    <span className="font-display font-bold">{hit.title}</span>
                  </div>
                  <p className="text-sm text-muted-foreground">{hit.snippet}</p>
                </Card>
              </Link>
            ))}
            {searchResults && searchResults.length === 0 && (
              <p className="text-sm text-muted-foreground">No articles match that search.</p>
            )}
          </div>
        </div>
      ) : isLoading ? (
        <Skeleton className="h-64 w-full rounded-xl bg-muted" />
      ) : (
        <div className="space-y-10">
          {SECTION_ORDER.filter((s) => bySection.has(s)).map((section) => (
            <div key={section}>
              <h2 className="mb-3 font-display text-lg font-bold tracking-tight">{SECTION_LABEL[section]}</h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {bySection.get(section)!.map((a) => (
                  <Link key={a.slug} href={slugToHref(a.slug)}>
                    <Card className="flex h-full flex-col p-4 hover:bg-muted/40">
                      <div className="mb-1 flex items-start justify-between gap-2">
                        <span className="font-display font-bold">{a.title}</span>
                        <NotOnPlanTag moduleKey={a.module} orgModules={orgModules} />
                      </div>
                      <p className="text-sm text-muted-foreground">{a.summary}</p>
                    </Card>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
