---
title: Verify emails with ZeroBounce (optional)
section: modules
module: null
order: 55
summary: Add your own ZeroBounce key so Grow and LeadSource can check an email is real before you send to it.
---

# Verify emails with ZeroBounce (optional)

Grow (before enrolling a contact you imported) and LeadSource (before
marking a found email "enriched") can both check an address against
[ZeroBounce](https://www.zerobounce.net) — a third-party service that
tells you whether a mailbox is likely to bounce, risky, or confidently
dead. This is optional and off by default.

## What it does

If you've saved your own ZeroBounce key (Settings → **ZeroBounce (email
verification)**), every email Grow or LeadSource would otherwise treat as
"valid" gets a real check against ZeroBounce first:

- **Valid** — enrolled/kept normally.
- **Risky** or **Unknown** — still enrolled/kept, but flagged, and (in
  Grow) **held** rather than sent to right away.
- **Confidently bad** (ZeroBounce says the mailbox doesn't exist or is a
  spamtrap) — the row is rejected, never enrolled.

**Without a key**, verification is skipped entirely — nothing is sent to
ZeroBounce, and nothing is charged. In Grow, every contact that would have
needed a real check is instead marked **unverified** and held, same as a
risky/unknown one, with a note on the import screen pointing back here.
Role addresses, MX, and disposable-domain checks still run either way —
those don't need a key.

ZeroBounce bills your organization directly for each lookup; Venturelyx
doesn't add a fee. One key covers both Grow and LeadSource — there's only
one card to set up, not two.

## How to...

### Add your ZeroBounce key

1. Go to **Settings** and find the **ZeroBounce (email verification)**
   card.
2. Paste your ZeroBounce API key and click **Save**. This is owner-only,
   since it's a billing-relevant credential.
3. Click **Test key** to confirm it works — this also shows your
   remaining ZeroBounce credit balance.
4. To stop using it, click **Remove**. Verification goes back to being
   skipped (held, not rejected) for anything that would have needed it.

### Release contacts that are held in Grow

A Grow contact lands in **held** instead of **active** whenever it wasn't
confirmed valid — no key configured at the time it was imported, a
risky/unknown verdict, or a ZeroBounce call that failed. Held contacts
never send on their own.

1. Open the campaign and click **Release held**.
2. Review how many contacts are held and why.
3. Type a reason and confirm. Released contacts move to active and send
   on the campaign's normal schedule.

Only do this after you've either added a ZeroBounce key (so future
imports verify automatically) or reviewed the held list yourself — that's
the whole point of holding them in the first place.

## Common problems

**Contacts I just imported are all held.** Most likely there's no
ZeroBounce key saved yet — check the import summary for a note linking
back to Settings. Add a key and re-import, or release the held contacts
yourself if you've already checked the list by hand.

**"Test key" says it couldn't test the key.** That's a clean failure, not
a crash — it usually means ZeroBounce's API rejected the key or couldn't
be reached. Double-check the key was copied correctly from your
ZeroBounce dashboard and try again.

**I removed my key — did anything already held get released?** No.
Removing a key only stops new checks; it doesn't change anything already
imported. Held stays held until you release it.
