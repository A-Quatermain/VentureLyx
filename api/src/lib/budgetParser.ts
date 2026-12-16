/**
 * Venturelyx :: budget range parsing for lead intake (routes/operateIntake.ts).
 *
 * Two inputs: a structured `budget` field (a website form that's been
 * updated to send one), or a free-text "budget: ..." line still buried
 * inside an unstructured message/details field — the backward-compatible
 * case this whole feature exists for (an org's existing website form
 * that's never going to add a dedicated budget field).
 */

export interface BudgetRange { min: number; max: number | null; }

function parseMoney(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  const kMatch = cleaned.match(/^\$?([\d.]+)\s*k$/i);
  if (kMatch) return Math.round(parseFloat(kMatch[1]!) * 1000);
  const plain = cleaned.match(/^\$?([\d.]+)$/);
  if (plain) return Math.round(parseFloat(plain[1]!));
  return null;
}

// "$10,000-$50,000", "10k-50k", "$10k to $50k", "15000" (single value).
const RANGE_RE = /\$?[\d.,]+\s*k?\s*(?:-|to|–|—)\s*\$?[\d.,]+\s*k?/i;
const SINGLE_RE = /\$?[\d.,]+\s*k?/i;

export function parseBudgetText(text: string): BudgetRange | null {
  const rangeMatch = text.match(RANGE_RE);
  if (rangeMatch) {
    const parts = rangeMatch[0].split(/-|to|–|—/i).map((p) => parseMoney(p));
    if (parts.length === 2 && parts[0] != null && parts[1] != null) {
      const [a, b] = parts as [number, number];
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }
  const singleMatch = text.match(SINGLE_RE);
  if (singleMatch) {
    const value = parseMoney(singleMatch[0]);
    if (value != null) return { min: value, max: value };
  }
  return null;
}

/** Scans free text for a line mentioning "budget" and parses the money
 *  range out of that line specifically — never the whole message, so a
 *  phone number or address elsewhere in the text can't be mistaken for
 *  a budget figure. */
export function findBudgetInText(text: string): BudgetRange | null {
  for (const line of text.split(/\r?\n/)) {
    if (/budget/i.test(line)) {
      const parsed = parseBudgetText(line);
      if (parsed) return parsed;
    }
  }
  return null;
}

export type StructuredBudgetInput = string | { min: number; max?: number | null };

/** Structured `budget` field first (explicit beats inferred), falling
 *  back to scanning every string value in `details` for a "budget:"
 *  line — the ITLocalBiz-today case this exists for. */
export function resolveBudget(
  structured: StructuredBudgetInput | undefined,
  details: Record<string, unknown> | undefined,
): BudgetRange | null {
  if (typeof structured === 'object' && structured !== null) {
    return { min: structured.min, max: structured.max ?? structured.min };
  }
  if (typeof structured === 'string') {
    const parsed = parseBudgetText(structured);
    if (parsed) return parsed;
  }
  if (details) {
    for (const value of Object.values(details)) {
      if (typeof value === 'string') {
        const found = findBudgetInText(value);
        if (found) return found;
      }
    }
  }
  return null;
}
