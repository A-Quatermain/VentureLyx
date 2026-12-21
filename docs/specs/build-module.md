# Build module v1 — company memory + daily cycle + Approval Inbox

Status: beta. Enabled only for `organizations.modules.build = true`, granted
by hand (direct admin toggle, same mechanism as every other module) to a
fixed list of orgs until this is opened up more broadly. Not a billable
module — deliberately absent from `lib/billingEntitlements.ts`'s
`BILLABLE_MODULES`, so no Stripe price, plan, or webhook ever touches it.

## 1. Company memory (already shipped — this module is its first real consumer)

Company memory predates this spec: `company_memory` table
(`db/migrations/049_company_memory.sql`), `api/src/lib/companyMemory.ts`,
backend routes in `api/src/routes/companyMemory.ts`, editor UI at
`/settings/company-memory`, design doc `docs/specs/company-memory.md`. It
already covers everything this task asked for, under slightly different
names:

| Brief asked for | Company memory field |
|---|---|
| services | `services_pricing` |
| service area | not stored here by design — read live via `getServiceAreaSummary()` from `locations`/service-area data, so it can't drift out of sync with the real thing |
| hours | `business_hours` |
| tone of voice | `voice_tone` |
| offers | covered by `pricing_notes` / `differentiators` |
| FAQs | `common_questions` |
| do/don't rules | `words_to_use_avoid` |

Also stored: `ideal_customers`, `contact_booking_link`,
`licenses_certifications`, `notes`. Versioned (`company_memory_versions`,
append-only) and has its own AI-proposal/owner-approval flow
(`company_memory_proposals`) distinct from — and a precedent for — this
module's own approval queue. `directFillFromOnboarding()` seeds it once
from the paste-a-URL onboarding flow (`company_memory_fill` AI feature),
exactly as the brief describes, and refuses to overwrite an existing row.

**"Every AI draft in the platform uses it"** is already true by
construction, not per-feature discipline: `resolveAIContext()`
(`api/src/lib/ai.ts`) renders the memory block once and attaches it to
every `AIContext` it returns; any route builds its system prompt with
`appendCompanyMemory(system, ctx.companyMemory)`. This module's own drafts
(below) go through the same `resolveAIContext()` / `appendCompanyMemory()`
path, so they inherit this for free rather than re-implementing it.

Nothing in section 1 is new code. It's documented here because the daily
cycle and Approval Inbox below are built directly on top of it.

## 2. Data model (new)

One new table, `build_actions` (migration `061_build_module.sql`):

```
id              uuid PK
org_id          uuid  -> organizations
kind            text  'lead_followup' | 'review_request' | 'review_reply'
                      | 'deal_followup' | 'growth_scan_fix'
entity_type     text  'party' | 'review' | 'deal' | 'growth_opportunity'
entity_id       uuid  -- the row this action is about
reason          text  -- why this was proposed, shown in the inbox verbatim
channel         text  'email' | 'sms' | null  -- null for review_reply, growth_scan_fix
draft_subject   text  -- email only
draft_body      text  -- the AI (or templated) draft; owner-editable before send
status          text  'proposed' | 'approved' | 'rejected' | 'snoozed' | 'sent' | 'expired'
snoozed_until   timestamptz
dedupe_key      text  -- '{kind}:{entity_id}', unique while status IN ('proposed','snoozed')
proposed_at     timestamptz
resolved_at     timestamptz
resolved_by     uuid  -> users
created_at, updated_at
```

RLS via `app.apply_tenant_rls()`, same as every other tenant table. The
dedupe constraint means re-running the daily cycle never doubles up a
still-open proposal for the same underlying thing — it only ever appears
again once it's been resolved (sent/rejected/expired) or its snooze has
passed.

No new audit table — every approve/edit/reject/snooze/send writes to the
existing `audit_log` via `lib/auth.ts`'s `audit()`, same as every other
module.

Two small `organizations.settings` jsonb keys (no migration needed, same
convention as `email_verify_active_provider`): `build_digest_last_sent_date`
(guards against sending the morning digest twice the same day).

## 3. Daily cycle

`api/src/scripts/buildDailyCycle.ts`, one run covers every org with
`modules.build = true` and `status = 'active'`. For each org, five signal
sources become proposed `build_actions` rows (capped at 5 new proposals per
kind per org per run, oldest/highest-priority first, to keep the inbox a
daily trickle rather than a flood on day one):

1. **Leads waiting for a reply** — `parties p` where `p.is_lead`,
   `p.reply_tag IS NULL`, and a `timeline_events` row exists with
   `event_type = 'grow.reply'` for that party (the same definition
   `/operate/leads`'s "needs attention" sort already uses). `kind =
   'lead_followup'`.
2. **Completed jobs with no review request** — `work_orders wo JOIN
   parties p` where `wo.status = 'complete' AND p.last_review_request_at
   IS NULL` — the exact query behind the existing "N completed jobs with
   no review request" Next Best Action (`routes/data.ts`). `kind =
   'review_request'`.
3. **Reviews without a reply** — `reviews WHERE response_status = 'none'`.
   `kind = 'review_reply'`.
4. **Stale open deals** — `deals WHERE status = 'open' AND updated_at <
   now() - interval '14 days'`. Fixed threshold for v1 (not an admin
   setting like `platform_settings.stale_prospect_days`, which governs a
   different, platform-wide thing — Venturelyx's own prospect sweep, not a
   customer org's deals). `kind = 'deal_followup'`.
5. **Open Growth Scan opportunities** — `growth_opportunities WHERE
   status = 'open'`, highest `score` first. `kind = 'growth_scan_fix'`.

### Drafting

- `growth_scan_fix` needs no AI call — the opportunity's own `rationale`
  *is* the draft; `reason` is its `title`. Zero cost, always proposed.
- `review_request` reuses the existing non-AI template
  (`reviews.ts`'s `defaultDraft()`) — the manual "Ask for a review" flow
  already drafts this way and the owner edits before sending, so the
  daily cycle doesn't spend AI budget duplicating it.
- `lead_followup` and `deal_followup` call `/ai/followup-assistant`'s own
  prompt builder (`buildFollowupPrompt`, exported from `routes/ai.ts`)
  against feature `followup_assistant`.
- `review_reply` calls `/ai/review-response`'s own prompt builder
  (`buildReviewResponsePrompt`) against feature `review_response`.

Both AI-backed kinds check `resolveAIContext(...).capExceeded` **once per
org per feature**, before drafting any of that kind's candidates. If the
org's cap (org-wide or that feature's own) is already hit, that kind is
skipped entirely for this run — nothing is proposed with a placeholder
draft, and nothing is spent. It's picked up on a later run once spend
resets; the signal itself doesn't go stale in the meantime (the underlying
row — the lead, the deal, the review — is still sitting there unaddressed,
so there's always a next chance to propose it). `growth_scan_fix` and
`review_request` are unaffected by the cap since neither spends anything.

Channel for `lead_followup`/`deal_followup`/`review_request`: email if the
party has an email contact, else SMS if they have a phone, else the
candidate is skipped this run (nothing to send it through).

### Morning digest

After an org's cycle runs, if it has any `build_actions` with `status =
'proposed'` (not just ones created this run — the running total waiting),
and `organizations.settings.build_digest_last_sent_date` isn't already
today's date, email every `owner`-role member a digest: "N actions waiting
for approval" with a link to `/build`. Sent through the existing
`sendEmail()` mail path (new `EmailTemplate` value `'build_digest'`) — on
staging this lands in Mailpit, same as everything else `lib/email.ts`
sends.

Not wired to crontab by this change until verified end-to-end on staging;
see the deploy note in `buildDailyCycle.ts`'s own header for the exact
crontab line, timed well outside business hours.

## 4. Approval Inbox

One page, `/build` (`web/src/app/(app)/build/page.tsx`, replacing its
current "Soon" placeholder). Lists every `build_actions` row with `status
= 'proposed'` (snoozes whose `snoozed_until` has passed are flipped back
to `proposed` lazily on read) for the org, each showing its `reason`, the
entity it's about, and the editable draft.

Per row:
- **Approve** — `PATCH /build/inbox/:id/approve`, optional edited
  `draft_subject`/`draft_body` in the body. Executes the action for that
  `kind` (below), then marks `sent` (or, for an SMS-channel action,
  `approved` — see next point).
- **Edit** — saves `draft_subject`/`draft_body` without executing
  anything; status stays `proposed`.
- **Reject** — `POST /build/inbox/:id/reject`. For `growth_scan_fix` this
  also sets the underlying `growth_opportunities.status = 'dismissed'`
  (the first thing in this codebase to ever act on that status — nothing
  wrote it before). For every other kind, rejecting only closes the
  `build_actions` row; it never touches the lead/deal/review itself.
- **Snooze** — `POST /build/inbox/:id/snooze`, default 3 days.

**Nothing leaves the platform without approval.** Approving an
email-channel action sends it through the existing `sendEmail()` path
immediately — same as a human clicking "send" anywhere else in the app.
Approving an SMS-channel action does **not** send anything automatically:
it opens an `sms:<phone>?body=<encoded draft>` link on the owner's own
phone (identical construction to the existing "Ask for a review" drawer
and the Operate lead `sms:` button), and only a follow-up
`POST /build/inbox/:id/sms-opened` (fired once that link is actually
clicked, mirroring the existing `onSmsOpened` pattern) marks the action
`sent`. No code path in this module calls an SMS API; there isn't one to
call.

Per-kind execution on Approve:
- `lead_followup` / `deal_followup`: email → `sendEmail()` with template
  `'build_action'`, logged to `timeline_events`. SMS → hand-off only, as
  above.
- `review_request`: reuses `reviews.ts`'s own send logic end to end
  (exported as `sendReviewRequest()`), so the 90-day cooldown re-check,
  `parties.last_review_request_at` update, and timeline log all happen
  exactly as they do from the manual "Ask for a review" drawer — this
  module is a second caller of that function, not a parallel
  implementation of it.
- `review_reply`: `UPDATE reviews SET response_body, response_status =
  'published', responded_at, responded_by`.
- `growth_scan_fix`: `UPDATE growth_opportunities SET status =
  'accepted'`.

Every approve/edit/reject/snooze/sms-opened call writes an `audit_log`
row (`action: 'build.action.<verb>'`, `entityType: 'build_actions'`).

## 5. Module gating

- `organizations.modules.build` (already a reserved key in
  `routes/admin.ts`'s `MODULE_KEYS`, previously unused). `moduleGate('build',
  false)` on every `/build/*` route — default off.
- `web/src/components/AppShell.tsx`'s nav entry gets `moduleKey: 'build'`
  (was `null`, meaning "always Soon regardless of toggle"). An org without
  the flag now sees "Off" (locked, same as any other disabled module)
  rather than "Soon" — correct, since the module now actually exists.
- `web/src/lib/modules.ts`'s public marketing listing: `status: 'beta'`.
- Beta allowlist: no allowlist mechanism exists in this codebase (checked
  — only single-org and bulk-all-orgs admin toggles exist). For v1, the
  five named orgs get `modules.build = true` the same way any admin grant
  would, individually, by org id. No new allowlist machinery is built for
  this — five orgs doesn't justify it, and the existing per-org toggle is
  exactly the right size for "flip it on for my own orgs."

## 6. Help Center

`docs/help/modules/build.md`, `module: build`, discovered automatically by
`lib/helpDocs.ts` same as every other article; `AppShell.tsx`'s
`HELP_ROUTE_MAP` gets a `{ prefix: '/build', slug: 'modules/build' }` entry.

## 7. Safety rules carried over from the rest of the platform

- Hard rule honored: no pricing, plan, Stripe product, or trial-term
  change anywhere in this module; `build` is explicitly excluded from
  `BILLABLE_MODULES`.
- No automated SMS or calls: every SMS path in this module is a hand-off
  `sms:` link the owner taps themselves, never an API send.
- Nothing is sent to a real external recipient without an explicit
  Approve click in the inbox.
- Every send still goes through the existing `sendEmail()`/`email_log`
  path, so staging testing (via the Mailpit catcher added in Part B) and
  prod behave identically in every way except where the mail actually
  lands.
- AI spend still respects each org's monthly cap and per-feature caps,
  checked the same way (`resolveAIContext().capExceeded`) every other AI
  feature in the app already does.
