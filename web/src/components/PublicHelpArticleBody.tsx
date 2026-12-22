import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';

// Server-rendered sibling of (app)/help/[...slug]/page.tsx's markdown
// styling — deliberately a separate copy rather than a shared import: that
// page is a client component driven by useApi, and coupling the public,
// unauthenticated /resources pages to its internals would mean a change
// meant for the logged-in Help Center could silently change what's SSR'd
// to search crawlers (or vice versa).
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
  p: ({ children }) => <p className="mb-4 text-sm leading-relaxed text-muted-foreground">{children}</p>,
  ul: ({ children }) => <ul className="mb-4 list-inside list-disc space-y-1 text-sm text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="mb-4 list-inside list-decimal space-y-1 text-sm text-muted-foreground">{children}</ol>,
  a: ({ href, children }) => <Link href={href ?? '#'} className="font-medium text-primary hover:underline">{children}</Link>,
  code: ({ children }) => <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{children}</code>,
  pre: ({ children }) => <pre className="mb-4 overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">{children}</pre>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  table: ({ children }) => <table className="mb-4 w-full border-collapse text-sm">{children}</table>,
  th: ({ children }) => <th className="border-b border-border px-2 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b border-border px-2 py-1.5">{children}</td>,
};

export function PublicHelpArticleBody({ body }: { body: string }) {
  return (
    <article>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {body}
      </ReactMarkdown>
    </article>
  );
}
