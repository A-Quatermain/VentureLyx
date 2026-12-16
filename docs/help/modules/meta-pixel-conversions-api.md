---
title: Send leads to Meta (Facebook/Instagram) ads (optional)
section: modules
module: null
order: 90
summary: Connect your Meta Pixel + Conversions API so new leads, qualified leads, and won deals feed your ad account's optimization.
---

# Send leads to Meta (Facebook/Instagram) ads (optional)

If you run Facebook or Instagram ads, Meta's ad delivery gets smarter the
more it knows about which leads actually turn into customers. This
connects your Meta dataset so Venturelyx reports that back automatically,
server-side — on top of (not instead of) your own browser Pixel. This is
optional and off by default.

## What it does

Once connected (Settings → **Meta Pixel + Conversions API**), three
moments in your Operate pipeline are sent to Meta, each individually
toggleable:

- **New lead → `Lead`** — a new inbound lead from one of your website
  forms or a Growth Scan. Never for an imported list — those aren't a
  real-time ad-response signal, so they're not sent.
- **Lead moved to Qualified → `QualifiedLead`** — the first time a deal
  for that lead reaches your pipeline's Qualified stage.
- **Deal Won → `Purchase`** — with the deal's value and currency, if it
  has one.

Every event carries an event ID matching your own browser Pixel's (when
your site fires one for the same action), so Meta de-duplicates the two
instead of double-counting. Only a SHA-256 hash of the lead's email/phone
is ever sent — never the plaintext address or phone number.

A send that fails (bad token, Meta API outage, etc.) never blocks the
lead itself from being created or alerted on — you'll see the failure on
the integration's own card in Settings, with retries attempted
automatically before it's logged as failed.

## How to...

### Connect your Meta integration

1. In Meta Events Manager, find your **Dataset ID** (sometimes called the
   Pixel ID) and generate a **Conversions API access token** for it.
2. In Venturelyx, go to **Settings** and find the **Meta Pixel +
   Conversions API** card.
3. Paste the Dataset ID and access token, optionally a **test event
   code** (Meta gives you one in the Test Events tab — useful while
   you're setting this up), and choose which of the three events to
   send. Click **Save**. This is admin-gated.
4. Click **Send test event** to confirm Meta accepts it — with a test
   event code set, you'll see it land live in Meta's Test Events tab.

### Stop sending to Meta

Click **Remove** on the integration's card. Nothing already sent is
recalled; this only stops future sends.

## Common problems

**"Send test event" fails.** Usually an expired or mistyped access
token, or a Dataset ID that doesn't match the token's own dataset.
Regenerate the token in Meta Events Manager and re-save.

**Events aren't showing up in Meta.** Check the integration card for a
logged error first. If it shows "Working" but you still don't see
events, confirm you're looking at the right dataset in Events Manager —
a Dataset ID typo sends successfully but to the wrong (or a
nonexistent-to-you) dataset, so there's nothing to see on your side.

**Can I send a lead manually, like from a CSV I'm about to import?**
No, by design — this only fires from a real-time form/Growth-Scan lead,
a Qualified transition, or a Won deal, never from a bulk import.
