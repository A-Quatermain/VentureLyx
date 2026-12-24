// Plain-English "what this means and how to fix it" for every issue code
// workers/seo/scoring.py's RULES table can produce — a fixed, finite
// vocabulary (verified against that file directly, not guessed), so this
// is a real lookup, not best-effort pattern matching on freeform text.
//
// `who` mostly follows that file's own `auto_fixable` flag: the codes it
// marks auto_fixable are short, well-defined text (a title, a meta
// description, alt text) that the real AI Page Builder already drafts —
// marked 'ai' here for that reason, not a guess. The rest are judgment
// calls based on what the fix actually requires: a quick manual edit
// ('diy'), or a template/server/hosting change a developer would do
// ('pro'). thin_content is 'ai' despite not being auto_fixable because
// drafting a fuller page body is exactly what the AI Page Builder is for.
export type WhoCanDo = 'diy' | 'ai' | 'pro';

export interface IssueGuidance {
  customerImpact: string;
  whyItMatters: string;
  steps: string[];
  timeEstimate: string;
  who: WhoCanDo;
}

export const WHO_LABEL: Record<WhoCanDo, string> = {
  diy: 'You can do this yourself',
  ai: 'AI can draft it — you approve',
  pro: 'Needs a developer or your web person',
};

export const ISSUE_GUIDANCE: Record<string, IssueGuidance> = {
  broken_internal_link: {
    customerImpact: 'Someone clicks a link on your own site and lands on an error page instead of what they were looking for.',
    whyItMatters: "It looks unpolished, and search engines treat dead links as a sign a site isn't well maintained.",
    steps: ['Open the page the link is on.', 'Update the link to point to the right page, or remove it if that page is gone for good.'],
    timeEstimate: 'A few minutes per link',
    who: 'diy',
  },
  page_error: {
    customerImpact: "The page doesn't load at all for visitors.",
    whyItMatters: "A page that won't load can't bring in a single customer, and search engines will eventually stop showing it.",
    steps: ['Share this with your hosting provider or web developer — it usually means the server, not the content, is the problem.', 'Confirm the page loads again after the fix.'],
    timeEstimate: 'Can be quick, or a day if it needs a hosting fix',
    who: 'pro',
  },
  server_error: {
    customerImpact: 'Visitors see a generic error page instead of your content.',
    whyItMatters: "No visitor can act on a page that's throwing an error, and it can shake trust in the rest of the site.",
    steps: ['Share this with your hosting provider or web developer — a server error is not something fixable from a page editor.', 'Re-check the page once they confirm a fix.'],
    timeEstimate: 'Usually same-day once reported',
    who: 'pro',
  },
  noindex_page: {
    customerImpact: "This page is invisible in Google — someone searching for exactly what's on it won't find it.",
    whyItMatters: "If this wasn't on purpose, it's a page's worth of visibility given up for free.",
    steps: ["Open the page's SEO settings (most website builders have a “hide from search engines” toggle).", 'Turn it off, unless this page was deliberately hidden (a thank-you page, for example).'],
    timeEstimate: 'A couple of minutes',
    who: 'diy',
  },
  missing_title: {
    customerImpact: 'This is the clickable blue headline people see for your page in Google results — right now it’s blank or generic.',
    whyItMatters: "It's the first thing a potential customer reads before ever reaching your site. A missing one hurts both ranking and click-through.",
    steps: ['Venturelyx can draft a title for this page in AI Page Builder.', 'Review it and publish it to the page.'],
    timeEstimate: 'A few minutes once drafted',
    who: 'ai',
  },
  missing_h1: {
    customerImpact: 'The page has no clear main heading telling a visitor what it’s about.',
    whyItMatters: 'Both visitors and search engines use this heading to quickly understand the page — without one it reads as unfinished.',
    steps: ['Add one clear heading near the top of the page stating what it’s about.'],
    timeEstimate: 'A few minutes',
    who: 'diy',
  },
  duplicate_title: {
    customerImpact: 'Two of your pages show the exact same headline in search results, so it’s unclear which one is relevant.',
    whyItMatters: 'Search engines get confused about which page to rank too, which can hurt both.',
    steps: ['Open each of the two pages.', 'Give each one its own specific title describing what’s unique about it.'],
    timeEstimate: 'A few minutes per page',
    who: 'diy',
  },
  missing_meta_desc: {
    customerImpact: 'This is the couple of sentences under your page’s headline in Google results — right now it’s blank, so Google shows a random snippet instead.',
    whyItMatters: 'A good one is a mini advertisement for your page; a missing one is a missed chance to earn the click.',
    steps: ['Venturelyx can draft one for this page in AI Page Builder.', 'Review it and publish it.'],
    timeEstimate: 'A few minutes once drafted',
    who: 'ai',
  },
  duplicate_meta_desc: {
    customerImpact: 'Two pages show the identical summary text in search results.',
    whyItMatters: 'It makes the two pages look interchangeable to searchers and search engines, when they’re probably not.',
    steps: ['Venturelyx can draft a distinct description for each page.', 'Review and publish both.'],
    timeEstimate: 'A few minutes once drafted',
    who: 'ai',
  },
  title_too_long: {
    customerImpact: 'Your page’s headline gets cut off with “…” in search results.',
    whyItMatters: 'Whatever message was in the cut-off part never reaches the searcher.',
    steps: ['Venturelyx can draft a shorter version that keeps the key message.', 'Review and publish it.'],
    timeEstimate: 'A few minutes once drafted',
    who: 'ai',
  },
  title_too_short: {
    customerImpact: 'The headline doesn’t say enough to convince someone searching to click.',
    whyItMatters: 'A short, vague title competes poorly against competitors whose titles clearly state what they offer.',
    steps: ['Venturelyx can draft a more complete title.', 'Review and publish it.'],
    timeEstimate: 'A few minutes once drafted',
    who: 'ai',
  },
  meta_desc_too_long: {
    customerImpact: 'Your page’s summary text gets cut off in search results.',
    whyItMatters: 'Same as a cut-off title — the end of your pitch to a potential customer never gets seen.',
    steps: ['Venturelyx can draft a tighter version.', 'Review and publish it.'],
    timeEstimate: 'A few minutes once drafted',
    who: 'ai',
  },
  multiple_h1: {
    customerImpact: 'The page has more than one “main heading,” which can look visually inconsistent.',
    whyItMatters: 'It also confuses search engines about what the page is actually about.',
    steps: ['Keep one clear main heading.', 'Change the others to a smaller subheading style.'],
    timeEstimate: 'A few minutes',
    who: 'diy',
  },
  images_missing_alt: {
    customerImpact: 'Someone using a screen reader (common for visually impaired visitors) can’t tell what these images show.',
    whyItMatters: 'It’s both an accessibility gap and a missed ranking signal — Google uses this text to understand images.',
    // Not AI-draftable honestly: the crawler only stores a per-page COUNT of
    // alt-less images (seo_pages.images_no_alt), never which images or what
    // they show — there's nothing real to ground a draft in.
    steps: ['Open the page and find each image with no description text.', 'Add a short, specific description of what the image actually shows (not just "image" or the filename).'],
    timeEstimate: 'A few minutes per image',
    who: 'diy',
  },
  thin_content: {
    customerImpact: 'This page doesn’t say much — a visitor may not find enough information to make a decision.',
    whyItMatters: 'Thin pages tend to rank poorly and give a potential customer little reason to trust or choose you.',
    steps: ['Venturelyx’s AI Page Builder can draft a fuller first version of the page for you to edit.', 'Review it, add any specifics only you’d know, and publish.'],
    timeEstimate: '20–30 minutes to review and publish once drafted',
    who: 'ai',
  },
  duplicate_content: {
    customerImpact: 'Two pages on your site say basically the same thing.',
    whyItMatters: 'Search engines may only show one of them (and might pick the wrong one), and it can look like filler to a visitor comparing pages.',
    steps: ['Decide which page should stay as the “real” one.', 'Ask your web person to rewrite or remove the other, especially if the duplication comes from a page template.'],
    timeEstimate: 'Quick if it’s one page; needs developer time if it’s templated',
    who: 'pro',
  },
  redirect_chain: {
    customerImpact: 'A link bounces through several pages before landing where it’s supposed to — slower, and occasionally breaks.',
    whyItMatters: 'Each hop adds load time and makes search engines less confident which page is the real destination.',
    steps: ['A web developer updates the redirect to point straight to the final page instead of chaining through others.'],
    timeEstimate: 'Usually quick for a developer with access to the site’s redirect rules',
    who: 'pro',
  },
  slow_page: {
    customerImpact: 'The page takes noticeably long to load — visitors on mobile or a slow connection may give up and leave.',
    whyItMatters: 'Slow pages lose visitors before they see your content, and search engines factor speed into rankings.',
    steps: ['A web developer checks image sizes, plugins, and hosting — the most common causes.'],
    timeEstimate: 'From a quick image-compression fix to a bigger hosting conversation',
    who: 'pro',
  },
  missing_canonical: {
    customerImpact: 'Not something a visitor sees directly.',
    whyItMatters: 'It tells search engines which version of a page’s URL is the “real” one to rank — without it, near-identical URLs can quietly split your ranking strength.',
    // Not an AI drafting task — the canonical value is almost always just
    // this page's own clean URL, a one-line technical fact, not content.
    steps: ['Ask your web person to add a canonical tag pointing to this page’s own URL (most website builders have a field for this).'],
    timeEstimate: 'A few minutes for a developer',
    who: 'pro',
  },
  broken_external_link: {
    customerImpact: 'A link to another website on your page no longer works.',
    whyItMatters: 'Minor on its own, but enough of these make a page look outdated and unmaintained.',
    steps: ['Update the link, or remove it if the other site is gone.'],
    timeEstimate: 'A couple of minutes',
    who: 'diy',
  },
  no_schema: {
    customerImpact: 'Not something a visitor sees directly.',
    whyItMatters: 'This is extra structured information that helps Google show richer results for your page (like star ratings or hours directly in search) — without it, you’re invisible to those richer formats.',
    steps: ['Venturelyx can draft the structured data for this page type.', 'A developer adds it to the page template.'],
    timeEstimate: 'A few minutes to draft, then a quick add by a developer',
    who: 'ai',
  },
  missing_local_business_schema: {
    customerImpact: 'Not something a visitor sees directly — but it’s exactly the kind of fact a search engine or an AI assistant looks for to confirm you’re a real, local business.',
    whyItMatters: 'Without it, Google and AI answers have to guess your name, address, phone, and hours from page text instead of reading them directly — some skip a business that doesn’t make this easy.',
    steps: ['Venturelyx can draft LocalBusiness structured data from your business details.', 'A developer (or Venturelyx, where supported) adds it to the site.'],
    timeEstimate: 'A few minutes to draft, then a quick add by a developer',
    who: 'ai',
  },
  incomplete_local_business_schema: {
    customerImpact: 'Not something a visitor sees directly.',
    whyItMatters: 'The structured data is there, but missing a required detail (like address, phone, or hours) — search engines may ignore the whole block rather than use a partial one.',
    steps: ['Venturelyx can draft the missing fields.', 'A developer adds them to the existing structured data.'],
    timeEstimate: 'A few minutes to draft, then a quick add by a developer',
    who: 'ai',
  },
  missing_faq_schema: {
    customerImpact: 'Not something a visitor sees directly.',
    whyItMatters: 'FAQ structured data is one of the clearest signals an AI assistant uses to quote a direct answer from your site instead of a competitor’s.',
    steps: ['Venturelyx can draft FAQ structured data from the questions your service pages already answer.', 'A developer adds it to the page template.'],
    timeEstimate: 'A few minutes to draft, then a quick add by a developer',
    who: 'ai',
  },
  inconsistent_phone_number: {
    customerImpact: 'A customer calls the number on one page and it’s not the number your team actually answers.',
    whyItMatters: 'Search engines and AI answers treat a mismatched phone number across your own site as a trust problem — it can suppress how confidently they show your business at all.',
    steps: ['Pick the one correct number.', 'A developer finds and updates every page showing a different one — this usually means a shared template or an old copy-paste, not one-off typos.'],
    timeEstimate: 'Depends on how many pages are affected — a developer should search the whole site, not just the obvious ones',
    who: 'pro',
  },
  weak_qa_structure: {
    customerImpact: 'A visitor — or an AI assistant reading the page — has to dig through company-description text instead of getting a direct answer near the top.',
    whyItMatters: 'AI answers tend to quote pages that open with a plain answer and use question-style headings; pages written as general company copy get passed over.',
    steps: ['Venturelyx’s AI Page Builder can redraft a page’s opening to lead with a direct answer and question-style subheadings.', 'Review it and publish.'],
    timeEstimate: '20–30 minutes to review and publish once drafted',
    who: 'ai',
  },
};

// Mirrors api/src/routes/ai.ts's TITLE_META_CODES/SCHEMA_CODES exactly — the
// only issue codes with enough real per-page data (seo_pages' own title/
// meta_description/h1/schema_types) to ground an honest AI draft. Every
// other auto_fixable code gets a "How to fix" button that expands the
// guidance above instead of claiming to draft something.
export const AI_DRAFTABLE_CODES = new Set([
  'missing_title', 'title_too_long', 'title_too_short',
  'missing_meta_desc', 'duplicate_meta_desc', 'meta_desc_too_long',
  'no_schema', 'missing_local_business_schema', 'incomplete_local_business_schema', 'missing_faq_schema',
]);

// The subset of AI_DRAFTABLE_CODES whose draft is a JSON-LD code block
// (api/src/routes/ai.ts's buildSeoSchemaPrompt) rather than "Title: ..." /
// "Meta description: ..." lines (buildSeoTitleMetaPrompt) — which prompt
// built the draft decides how to parse it back out for the Apply button.
export const SCHEMA_DRAFT_CODES = new Set([
  'no_schema', 'missing_local_business_schema', 'incomplete_local_business_schema', 'missing_faq_schema',
]);

export const FALLBACK_GUIDANCE: IssueGuidance = {
  customerImpact: 'This affects how search engines and visitors experience this page.',
  whyItMatters: 'Fixing it is a straightforward way to keep the site in good technical health.',
  steps: ['Review the example page and detail above.', 'Ask your web person if you’re not sure what changed.'],
  timeEstimate: 'Varies',
  who: 'pro',
};
