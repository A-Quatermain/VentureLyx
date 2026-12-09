import Link from 'next/link';
import { Lock } from '@phosphor-icons/react/ssr';
import { MODULE_TIER } from './ModuleDisabledPage';

// A help article about a module still reads fully — explaining what Grow
// does is exactly what should convince someone to turn it on — this just
// marks that the org viewing it doesn't have it yet, with where to fix that.
export function HelpModuleBadge({ moduleKey, orgModules }: { moduleKey: string | null; orgModules: Record<string, boolean> }) {
  if (!moduleKey) return null;
  if (orgModules[moduleKey] === true) return null;
  const entry = MODULE_TIER[moduleKey];
  if (!entry) return null;

  return (
    <Link
      href="/settings#billing"
      className="mb-6 flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm hover:bg-muted"
    >
      <Lock size={14} weight="bold" className="text-muted-foreground" />
      <span className="font-medium">Not on your plan</span>
      <span className="text-muted-foreground">— included in {entry.tier} ({entry.price})</span>
      <span className="ml-auto font-medium text-primary">Upgrade →</span>
    </Link>
  );
}
