---
title: Respond to leads faster
section: modules
module: operate
order: 21
summary: Instant owner alerts, an optional auto-reply, the one-tap text button, and how the Lead response score works.
---

# Respond to leads faster

A new lead that waits even 15 minutes for a reply is far less likely to
convert. Operate has three ways to speed that up, plus a score on your
Command Center that tracks how you're actually doing.

## What it does

- **Instant owner alert** — the moment a new lead comes in from your
  website or a Growth Scan, the org owner gets an email with the lead's
  name, source, message, and a direct link to open it. On by default.
- **Auto-reply to the lead** — an optional, short email sent back to the
  lead right away ("we got your message, we'll reach out shortly"), from
  your own edited template. Off by default — you turn it on.
- **Text this lead** — a button on the lead's page that opens your
  phone's own text message app with the lead's number and a prefilled,
  editable message already in it. You review and send it yourself.
  Venturelyx never sends a text on its own behalf — see
  [Calling and texting rules](/help/rules/calling-and-texting).
- **Lead response score** — one of the four components of your Growth
  Score, measuring how quickly leads actually get a first response.

## How to...

### Turn on instant alerts or the auto-reply

Go to Settings → Lead response. Instant alerts are on by default — turn
them off there if you'd rather not get one. To turn on the auto-reply,
flip its toggle, then edit the template. Use `{{business_name}}`
anywhere you want your business name filled in automatically. A preview
below the template shows exactly what the lead will see.

The auto-reply only goes out when all of these are true: the lead came
in with a real email address, you haven't already auto-replied to that
same address in the last 24 hours, and the submission wasn't flagged as
spam. It's sent with **Reply-To** set to the org owner, so when the lead
writes back, it lands in a real inbox — not a no-reply address.

### Text a lead from their page

Open the lead from Operate → Leads (or Customers, once they've been
reached). If they have a phone number on file, you'll see a **Text this
lead** button next to Call and Email. Click it to open your phone's own
texting app with their number and a starter message already filled in —
edit it however you like, then send it yourself from your own number.

### Read the Lead response score

On your Command Center, the Growth Score card expands to show four
numbers: Visibility, Reputation, Sales, and **Lead response**. That last
one blends two things over the trailing 30 days:

- How fast, on the median, a new lead gets its first response (sending
  the auto-reply, texting them, marking the lead as being worked, or
  moving its deal's stage all count as "responded").
- How many of those leads are still waiting more than 15 minutes with no
  response at all.

When the score is low, you'll usually also see a Next Best Action card —
either "N leads waiting — respond now" linking straight to them, or a
nudge to turn on instant alerts or the auto-reply if your average
response time is running slow.

## Common problems

**A lead's response time shows as "—" or never improves.** Leads that
existed before this feature shipped don't have a response time on
record — it was never backfilled, so they show as still waiting even if
you already handled them long ago. This only affects old leads; anything
new is tracked from the moment it comes in.

**The auto-reply didn't go out.** Check the lead has a real email
address, that you haven't already auto-replied to that address in the
last 24 hours, and that the submission wasn't flagged as spam. Every
attempt — sent or failed — is logged on the lead's own timeline.

**I don't see any of this.** These features live inside Operate. See
[Billing & plans](/help/modules/billing) if Operate isn't on your plan.
