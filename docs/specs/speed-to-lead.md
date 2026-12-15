# Venturelyx — Speed-to-lead (Phase A)

Fast responses convert; slow ones don't. This phase adds the minimum
needed to measure and improve how fast a new inbound lead gets a first
real response, without the platform ever sending an SMS or making a call
itself (Florida law — see [Calling and texting rules](/help/rules/calling-and-texting)).

Migration: `db/migrations/053_lead_response_tracking.sql` (the next one
after `052_cron_health_detail.sql` at the time this shipped).

## 1. Data: `first_response_at` / `response_source`

Two nullable columns on `parties`:

```sql
ALTER TABLE parties
  ADD COLUMN first_response_at timestamptz,
  ADD COLUMN response_source   text; -- email_sent | marked_contacted | status_change | sms_draft_opened
```

No backfill, by design — a lead created before this shipped stays
`NULL` forever, not retroactively "caught up." `NULL` means "still
waiting," never "no data." Every place that counts as a response calls
one shared, idempotent setter (`api/src/lib/leadResponse.ts`):

```ts
export async function recordFirstResponse(q: Querier, partyId: string, source: ResponseSource) {
  await q.exec(
    `UPDATE parties SET first_response_at = now(), response_source = $2
      WHERE id = $1 AND first_response_at IS NULL`,
    [partyId, source],
  );
}
```

The `first_response_at IS NULL` guard means only the *first* qualifying
action wins — a lead that gets both an auto-reply and a manual stage
change later keeps whichever happened first, since that's the real
response time. Four call sites, in the order they were wired in:

1. `POST /operate/leads/:id/start-working` → `marked_contacted`
2. `PATCH /operate/pipeline/deals/:id/stage` → `status_change`
3. The auto-reply send (`lib/leadAutoReply.ts`) → `email_sent`
4. `POST /operate/leads/:id/sms-draft-opened` → `sms_draft_opened`

## 2. Instant owner alert

`lib/leadAlert.ts`'s `sendInstantLeadAlert()`, called inline from
`POST /operate/intake` right after a genuinely new lead is created
(`result.created`, i.e. not a replayed `reference`) — not from a job
queue. An inline email send comfortably clears the 60-second target on
its own, and this codebase has no background queue suited to work this
light (`job_queue` exists but is sized for ScaleSEO crawls and Grow
sends, a different weight class).

- **Default ON per org** — `organizations.settings.lead_alerts_enabled`,
  missing key means on, same convention `settings.ai`'s toggles use.
- Recipients: every membership with `role = 'owner'` for the org (not
  just one "the owner" — an org can have more than one).
- Content: lead name, source, message, and a direct link to
  `/operate/customers/:partyId` (parties cover both leads and
  customers; there is no separate lead-only detail route).
- Runs **after** the intake transaction commits, not inside it, and is
  best-effort: a transient SMTP failure here is logged
  (`req.log.error`) but never turns an already-recorded lead into a 500
  for the lead's own website.

## 3. Auto-reply to the lead

`lib/leadAutoReply.ts`'s `maybeSendAutoReply()`, same trigger point and
same best-effort-after-commit treatment as the owner alert.

**Per-org setting, default OFF** — `organizations.settings.lead_auto_reply_enabled`.
Configured from **Settings → Lead response** (`routes/settings.ts`'s
`GET|PATCH /settings/leads`, `web/src/app/(app)/settings/page.tsx`'s
`LeadResponseSettingsCard`): a toggle, a free-text template with a
`{{business_name}}` placeholder, and a live client-side preview.

Guard conditions, all enforced in `maybeSendAutoReply()` itself:

- Only for a lead with a real, validated email (the `/operate/intake`
  schema already requires one).
- **At most one per email address per 24h, per org** — checked directly
  against `email_log` (`template = 'lead_auto_reply' AND to_address = $1
  AND created_at > now() - interval '24 hours'`), counting any attempt
  (sent *or* failed) so a persistently broken SMTP config can't
  retry-storm the same address. No new table for this.
- **Not flagged as spam/honeypot.** See §4.

**No per-org SMTP exists in this codebase.** The bundle's own wording —
"use the org's configured SMTP if set, else the platform transactional
sender" — assumes a per-org SMTP concept that was never actually built.
Checked before writing this: `lib/email.ts`'s `sendEmail()` only
resolves *platform*-level SMTP (`platform_smtp_config` / env vars);
`grow_sender_profiles` holds CAN-SPAM display fields (website, phone,
mailing address), not credentials; `growWorker.ts`'s own
`nodemailer.createTransport` is Grow's shared mailbox-pool sending
infrastructure, not per-org-configurable either. Rather than stub out a
setting that can never actually be set, the auto-reply always sends
through the platform sender, with **Reply-To set to an org owner's
email** (`sendEmail()` gained an optional `replyTo` field for this) —
that's what makes a lead's reply land in a real inbox instead of a
no-reply address, which is the actual thing the bundle's wording was
asking for. Wiring a genuine "bring your own SMTP" setting is future
work, once that feature exists as something an owner can actually turn
on.

Every send attempt — sent or failed — is logged on the lead's own
timeline (`lead.auto_reply_sent`), not just in `email_log`.

## 4. Honeypot

`POST /operate/intake` gained an optional `honeypot` field (see
`docs/specs/operate-intake-contract.md`). A non-empty value only
suppresses that one submission's auto-reply — it does **not** drop the
lead, and it does **not** suppress the owner alert. Silently discarding
a real lead on a false positive is a worse failure mode than one
unwanted auto-reply, and the owner is in a better position than the
platform to judge a borderline submission. No spam/honeypot detection
existed anywhere in this codebase before this; an org's own website
wires its hidden trap field to this parameter if it wants to use it —
nothing is enforced on Venturelyx's side beyond "pass it through."

## 5. One-tap SMS draft

A **Text this lead** button on the party detail page
(`web/src/app/(app)/operate/customers/[id]/page.tsx`, shown whenever
`party.is_lead` and a phone number is on file) opens an `sms:` URI with
the number and a prefilled, editable body — standard mobile OS handoff
to the device's own messaging app, not a Venturelyx UI. Clicking it also
fires `POST /operate/leads/:id/sms-draft-opened`, which records
`response_source = sms_draft_opened` and a timeline entry. **The
platform sends nothing** — see `rules/calling-and-texting.md`. The
request is fire-and-forget on the client: the `sms:` scheme hands off to
the OS, it doesn't navigate the page away, so there's no race to guard
against.

## 6. Health score: "Lead response"

`lib/growthScore.ts`'s `computeGrowthScore()` gained a fourth component,
alongside Visibility/Reputation/Sales, gated on the same **Operate**
module as Sales:

- **Speed** (60% of the sub-score): median minutes from `first_seen_at`
  to `first_response_at`, over the trailing 30 days, **wall-clock** for
  v1 — business-hours-aware median is a known future improvement, not
  attempted here. 100 at a 15-minute median (the target), decaying
  linearly to 0 by 75 minutes.
- **Backlog** (40%): share of this window's new leads currently waiting
  past 15 minutes with zero response yet.
- Composite weights rebalanced from 0.30/0.30/0.40
  (Visibility/Reputation/Sales) to **0.25/0.25/0.30/0.20**
  (+ Lead response), renormalized across whichever modules are enabled,
  same as every other dimension already did.
- **No show-rate metric** — intentionally out of scope; there's no
  appointment data in this codebase yet.

Both raw numbers (median minutes, leads-waiting-over-15m) are windowed
to the trailing 30 days — the same window the spec's own median
calculation uses — specifically *because* of §1's "no backfill": an
unbounded "unresponded" count would read every org's entire pre-existing
lead history as permanently stuck waiting, since old leads can never get
a non-null `first_response_at` retroactively. This 30-day scoping isn't
spelled out in the original ask; it follows directly from "backfill
nothing" plus keeping the number meaningful.

## 7. Next Best Action

Two deterministic actions, computed client-side in
`web/src/app/(app)/home/page.tsx`'s `leadResponseActions()` from the raw
numbers `/command/summary` already returns (`leadResponse: { medianMinutes,
leadsWaitingOver15m }`) — not a string baked server-side, and not routed
through the (currently unpopulated) `signals` table, which would have
needed a new cron job to write to it:

- **"N leads waiting — respond now"** (`priority: 'high'`) when
  `leadsWaitingOver15m > 0`, linking to `/operate/leads`.
- **"Average response time is X min — turn on instant alerts /
  auto-reply"** (`priority: 'medium'`) when `medianMinutes > 15`,
  linking to `/settings`.

These merge into the same `actions` list the Command Center already
builds from `growth_opportunities` + `signals`, sorted by the same
priority ranking and sliced to the top 3 — not a second, parallel UI.

## 8. Help Center

[Respond to leads faster](/help/modules/respond-to-leads-faster)
(`docs/help/modules/respond-to-leads-faster.md`) covers all of the
above from an owner's point of view. `modules/operate.md`'s intake
contract section also got a short note about `honeypot`.

## Deliberately out of scope here

- **Growth Scan leads** (Part 1) aren't wired into the owner alert or
  auto-reply — a throwaway prospect org created by a scan has no real
  membership/owner to alert. This becomes relevant once Part 1's own
  "record scan leads under Venturelyx's own org" question is resolved.
- **Per-org SMTP** — see §3. Not built; the platform sender + Reply-To
  covers the actual requirement without inventing a setting nobody can
  turn on yet.
- **Business-hours-aware response time** — noted in §6 as explicitly
  deferred, per the original ask.
- **A `signals`-table writer for stale leads** — the table already has a
  `'lead.stale'` example baked into its own schema comment, clearly
  anticipating this, but nothing in this codebase writes to `signals`
  today. Building that writer was more scope than this phase's NBA
  needed; §7's client-side computation covers it without a new cron.
