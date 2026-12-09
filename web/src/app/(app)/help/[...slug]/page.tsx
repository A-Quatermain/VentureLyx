'use client';

import { useParams } from 'next/navigation';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';
import { ArrowLeft } from '@phosphor-icons/react';
import { useApi } from '@/lib/useApi';
import type { HelpArticle, MeResponse } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { HelpModuleBadge } from '@/components/HelpModuleBadge';

// Must match api/src/lib/helpDocs.ts's slugify() exactly, or a TOC link
// points at a heading id the markdown renderer never created.
function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-');
}

function flattenText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(flattenText).join('');
  return '';
}

function headingComponent(level: 2 | 3) {
  const Tag = level === 2 ? 'h2' : 'h3';
  return function Heading({ children }: { children?: React.ReactNode }) {
    const text = flattenText(children);
    const id = slugify(text);
    const cls = level === 2
      ? 'mb-3 mt-8 font-display text-xl font-bold tracking-tight'
      : 'mb-2 mt-6 font-display text-base font-bold tracking-tight';
    return <Tag id={id} className={cls}>{children}</Tag>;
  };
}

const markdownComponents: Components = {
  h1: ({ children }) => <h1 className="mb-4 font-display text-2xl font-bold tracking-tight">{children}</h1>,
  h2: headingComponent(2),
  h3: headingComponent(3),
  p: ({ children }) => <p className="mb-4 text-sm leading-relaxed text-foreground">{children}</p>,
  ul: ({ children }) => <ul className="mb-4 list-inside list-disc space-y-1 text-sm text-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="mb-4 list-inside list-decimal space-y-1 text-sm text-foreground">{children}</ol>,
  a: ({ href, children }) => <Link href={href ?? '#'} className="font-medium text-primary hover:underline">{children}</Link>,
  code: ({ children }) => <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{children}</code>,
  pre: ({ children }) => <pre className="mb-4 overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">{children}</pre>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  img: ({ src, alt }) => <img src={src} alt={alt ?? ''} className="mb-4 rounded-lg border border-border" />,
  table: ({ children }) => <table className="mb-4 w-full border-collapse text-sm">{children}</table>,
  th: ({ children }) => <th className="border-b border-border px-2 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b border-border px-2 py-1.5">{children}</td>,
};

export default function HelpArticlePage() {
  const params = useParams<{ slug: string[] }>();
  const slug = (params.slug ?? []).join('/');
  const { data: article, isLoading, error } = useApi<HelpArticle>(slug ? `/help/articles/${slug}` : null);
  const { data: me } = useApi<MeResponse>('/auth/me');
  const orgModules = (me?.organizations?.find((o) => o.id === me.currentOrgId)?.modules as Record<string, boolean> | undefined) ?? {};

  if (isLoading) {
    return (
      <div className="p-4">
        <Skeleton className="mb-8 h-10 w-64 rounded-lg bg-muted" />
        <Skeleton className="h-96 w-full rounded-xl bg-muted" />
      </div>
    );
  }
  if (error || !article) {
    return (
      <div className="p-4">
        <Link href="/help" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <ArrowLeft size={14} weight="bold" /> Help Center
        </Link>
        <Card className="p-6 text-sm text-muted-foreground">That article doesn&apos;t exist.</Card>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_220px]">
      <div className="max-w-2xl">
        <Link href="/help" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <ArrowLeft size={14} weight="bold" /> Help Center
        </Link>
        <HelpModuleBadge moduleKey={article.module} orgModules={orgModules} />
        <article>
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {article.body}
          </ReactMarkdown>
        </article>
      </div>

      {article.toc.length > 1 && (
        <aside className="hidden lg:block">
          <div className="sticky top-20">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">On this page</p>
            <nav className="space-y-1.5 text-sm">
              {article.toc.map((t) => (
                <a
                  key={t.id}
                  href={`#${t.id}`}
                  className={`block text-muted-foreground hover:text-foreground ${t.level === 3 ? 'pl-3' : ''}`}
                >
                  {t.text}
                </a>
              ))}
            </nav>
          </div>
        </aside>
      )}
    </div>
  );
}
