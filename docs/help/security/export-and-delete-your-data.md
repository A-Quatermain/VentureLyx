---
title: Export or delete your data
section: security
module: null
order: 15
summary: Download everything in your account, delete your own login, or delete the whole organization.
---

# Export or delete your data

Settings > Data (owners) and Settings > Security (everyone) cover the
three ways to take your data out of Venturelyx or remove access to it.

## Export all data

Settings > Data > **Export all data** builds a ZIP of your business
data — contacts, leads, deals, timeline, reviews, campaigns, invoices,
jobs, your team list, and your settings — as a CSV or JSON file per
table, and emails you a link to download it.

- Usually ready within a few minutes; you'll get an email either way
  (including if it fails — nothing is lost if it does).
- The download link works once and expires after 72 hours.
- Internal/operational data (background jobs, crawl logs, raw tracking
  events) and anything encrypted or credential-shaped (API keys, stored
  passwords) is left out on purpose — this is your business data, not a
  database dump.
- Only an owner can request an export, and only one can run at a time
  per business.

## Delete my account (for any team member)

Settings > Security > **Delete my account** removes your own login and
profile from Venturelyx. It does **not** touch any business you were
part of — that data stays, owned by the business, exactly as it was.

- You'll need your password (and a two-factor code, if you have one
  turned on).
- If you're the only owner of a business, you'll need to transfer
  ownership or delete that business first — an account delete can't
  leave a business without an owner.
- This can't be undone.

## Delete organization (for owners)

Settings > Data > **Delete organization** deletes the whole business —
every record, every teammate's access to it, everything.

- You'll need to type the business's exact name to confirm.
- Any active subscription is cancelled immediately (not at the end of
  the billing period).
- Your whole team is signed out right away.
- Everything is kept for **30 days**. You'll get a one-time email link
  that restores the business exactly as it was, any time in that
  window.
- After 30 days, it's permanently and irreversibly purged — there's no
  recovering it after that point, even by contacting support.

## Common problems

**I didn't get the export email.** Check spam, and that your account's
email address is correct under Settings > Security. If it still hasn't
arrived after 15 minutes, try requesting another export.

**I deleted my business by mistake.** Use the restore link from the
confirmation email — it works any time within 30 days of the delete.
If you can't find that email, contact support before the 30 days are
up; after that, the data is gone for good.

**My download link says it's expired or invalid.** Download links work
once and expire after 72 hours. Request a new export from Settings >
Data.
