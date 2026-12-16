---
title: Grow
section: modules
module: grow
order: 40
summary: Cold email outreach — mailboxes, sending domains, contacts, campaigns, and why a campaign is slow or paused.
---

# Grow

Grow runs cold email outreach campaigns: it sends from mailboxes you
connect, through domains you authenticate, to contacts you upload, on a
schedule designed to protect your sender reputation rather than blast
everything at once.

## What it does

- **Sending domains** — the domain(s) you send from, with SPF, DKIM, and
  DMARC checked live against real DNS.
- **Mailboxes** — individual send addresses on those domains. Each one
  warms up gradually (a rising daily send limit) instead of sending at
  full volume from day one.
- **Contacts** — the people you're emailing, uploaded by file, checked
  against a real-time email verification service, and matched against
  your suppression list before anything sends.
- **Campaigns** — a sequence of emails (one or more steps, each with its
  own wait period) sent to a campaign's contacts at a daily pace you set.
- **Queue** — bounces, split into ones that are actually dead
  (Permanent) and ones worth trying again or reaching a different way
  (Recoverable).
- **Reports** (Grow → Reports) — a client-facing summary of every
  campaign: contacts, sends, bounces, pace, and why it's slow if it is.

## How to...

### Connect a sending domain

Go to Grow → Sending setup → add your domain and provider. Click
Verify to check SPF, DKIM, and DMARC against your live DNS — each shows
green only once the real record is in place and matches. DMARC can be
edited here (aggregate-report address, and the strict `p=reject` policy
is only offered once SPF and DKIM both already pass).

### Add and warm up a mailbox

Add a mailbox on a verified domain. New mailboxes start on a warmup
schedule — a daily send limit that rises over time rather than jumping
straight to full volume. Changing a mailbox's address restarts its
warmup, since the new address has no sending history yet.

### Upload contacts

Go to Grow → Contacts → Import, upload a file, and map its columns (a
saved mapping from a previous import is suggested automatically when
the columns match). The preview screen shows, before anything is
enrolled: total rows, how many were accepted vs. rejected, how many
were already in the system or in another active campaign, how many hit
your suppression list, and a verification breakdown — valid, risky,
unknown, and role addresses (like `info@`). Rejected rows can be
downloaded as their own CSV with the reason for each.

Verification runs automatically on import — you don't trigger it
separately. It's what sorts contacts into "verified" vs. "unverified"
vs. "held" in Reports. The real per-mailbox check (valid/risky/unknown,
not just a dead domain) needs your own ZeroBounce key — see
[Verify emails with ZeroBounce](/help/modules/verify-emails-zerobounce).
Without one, every contact that would've needed that check is marked
unverified and held instead, same as a risky/unknown one.

### Build and run a campaign

Create a campaign, write its sequence steps (subject, body, and a wait
period before the next step), and set a daily send target. The target
is a ceiling — your actual pace that day is also limited by mailbox
warmup and by the circuit breaker below, whichever is lower.

### Understand why sending is slow or paused

A campaign slows down or pauses for one of these reasons, all shown in
plain language on its Reports page:

- **Unverified contacts** — not yet checked, so not yet safe to send to.
- **Held contacts** — came back risky or unknown from verification.
- **Circuit breaker** — if hard-bounce or spam-complaint rates cross a
  safety threshold over a rolling window, the campaign halts sending
  until it's manually reviewed and resumed.
- **Mailbox warmup or recovered-health cap** — a mailbox that's still
  warming up, or stepped down after bounce trouble, sends less per day
  until it's back to full capacity.
- **Daily target below the remaining list** — a low target on a large
  remaining list just takes longer; Reports shows an estimated finish
  date at the current pace.

### Work the Recoverable bounce bucket

Go to Grow → Queue. Bounces split into **Permanent** (the address is
dead — already auto-removed, nothing to do) and **Recoverable** (a
temporary block, a greylist, or an unclear bounce — worth a second
try). Select Recoverable rows and click Resend to try again through the
same channel; a resend is refused if the contact's since been
suppressed, the sending domain's auth no longer checks out, or that
contact's already hit the 2-resend limit for this campaign.

If your business has an alternate channel turned on (Settings), a
recoverable block or soft bounce also gets an AI-drafted short note
ready to review under the Fallback Drafts panel — nothing sends until
you click Send on each one. This reaches a contact you already know,
through a different channel — it's not a way around a block, and never
retries automatically.

### Read a campaign's report

Go to Grow → Reports for the org-wide summary and a card per campaign.
Open a campaign for the full breakdown: contacts by status, sends and
bounces (hard vs. soft), replies, unsubscribes, current pace and
estimated finish date, each mailbox's bounce rate against the safe
limit, and a day-by-day sends/bounces chart. Owners and admins can
download a PDF of the whole report or a CSV with one row per contact.

## Common problems

**A campaign isn't sending anything.** Check its Reports page's "why
it's paused or slow" list first — it names the actual blocker
(unverified contacts, a tripped circuit breaker, or a daily target set
low).

**A mailbox's send volume dropped on its own.** Its bounce rate likely
crossed the safe threshold recently, stepping its daily cap down while
it recovers. Reports shows the current cap next to the safe limit for
every mailbox.

**Contacts are stuck as "unverified."** Most often there's no ZeroBounce
key saved (Settings), so the real per-mailbox check never ran — add a key,
or open the campaign and click **Release held** once you've reviewed the
list yourself. They won't send on their own until one of those happens.

**I don't see Grow at all.** It isn't turned on for your business yet.
See [Billing & plans](/help/modules/billing) to add it.
