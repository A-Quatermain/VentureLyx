---
title: Add a lead form to your website
section: modules
module: operate
order: 22
summary: Build a hosted lead form, embed it on your own site, and have submissions flow straight into Operate.
---

# Add a lead form to your website

Operate can build you a lead form in a minute — no developer needed —
and every submission becomes a lead the same way a direct website
intake does: instant owner alert, high-value detection, and a Meta Lead
event if you've connected that.

## What it does

- **A hosted page** for every form, at its own link
  (`app.venturelyx.com/f/your-business/contact-us`) — share it directly,
  or use it while your own site is still in progress.
- **An embed snippet** for your own website, in two flavors: a simple
  `<iframe>` (copy, paste, done), or a small JavaScript snippet that
  renders the form inline so it reads more like a native part of your
  page.
- **Built-in fields** — every form always collects name, email, phone,
  and a message. Add your own on top: budget, service type, timeline,
  or anything else, as short text, long text, or a dropdown.
- **Spam protection** — a hidden honeypot field and submission rate
  limiting are always on. Cloudflare Turnstile is available as an extra
  layer, per form, if your account has it configured.
- **The same lead pipeline** — a submission creates (or updates) a lead
  exactly the way a direct website intake does: the instant owner alert,
  the high-value threshold, your Meta Pixel's Lead event if it's
  connected, and the auto-reply if you've turned that on.

## How to...

### Build a form

Go to Operate → Forms → New form. Name it, add any extra fields you
want beyond the built-in four, and set your success message (or a
redirect URL to send people to instead — handy if you already have a
"thank you" page). Turn on Turnstile if you want the extra spam check.

### Add it to your website

Open the form in the list and click **Get embed code**. Pick one:

- **Iframe** — paste it anywhere in your site's HTML. Simplest option,
  works everywhere.
- **JavaScript** — paste the `<div>` and `<script>` pair where you want
  the form to appear. It renders inline (no iframe), so it tends to look
  more like a natural part of the page.

### See your submissions

Every submission shows up as a lead in Operate → Leads, same as any
other website intake — the form's own list in Operate → Forms also
shows a running submission count.

## Common problems

**A submission didn't create a lead, or an alert didn't go out.** Check
the form is still "Active" (not disabled) in Operate → Forms, and that
instant alerts are turned on — see
[Respond to leads faster](/help/modules/respond-to-leads-faster).

**The embedded form doesn't show up on my site.** Make sure the whole
snippet was pasted, including the `<script>` tag, and that nothing else
on the page is removing unrecognized `<div>`s. The iframe option is the
simplest fallback if your site's setup is unusual.

**I don't see Forms in Operate.** This feature lives inside Operate —
see [Billing & plans](/help/modules/billing) if Operate isn't on your
plan.
