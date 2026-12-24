// db/migrations/001_platform_core.sql's own comment on organizations.modules:
// '{"scaleseo": true, "operate": true, "ai_team": false}' — this list exists
// to render/validate the admin toggle UI and to aggregate module usage
// against that same key convention, not to introduce a second one. Kept
// here rather than shared with web/src/lib/modules.ts because that file's
// keys are hyphenated route slugs ('ai-team'), a different, frontend-only
// concern.
// leadsource_nationwide_provider: not a module of its own — an add-on
// flag on top of the leadsource module (LeadSource nationwide-expansion
// task, item 3/4). Staff grants it per org once that org is paying for
// the (still-unpicked) nationwide paid provider; it only gates use of
// the platform-wide key (leadsource_platform_provider_keys,
// 067_leadsource_nationwide_provider.sql) — an org with its own BYO key
// doesn't need this flag at all. Outside BILLABLE_MODULES
// (lib/billingEntitlements.ts) like 'build'/'source' already are, so
// it's untouched by Stripe/the billing webhook, same as those.
export const MODULE_KEYS = ['build', 'source', 'operate', 'scaleseo', 'grow', 'ai_team', 'reviews', 'leadsource', 'leadsource_nationwide_provider'] as const;
