---
title: How API keys and passwords are stored
section: security
module: null
order: 20
summary: Keys and passwords you give Venturelyx are encrypted and never shown back to you in full.
---

# How API keys and passwords are stored

Some features ask you for a credential that belongs to another service
— an SMTP mailbox password, your own AI provider key, a Brave Search
key for LeadSource, a [ZeroBounce key](/help/modules/verify-emails-zerobounce)
for email verification. Here's what happens to it.

## What it does

Any key or password you enter is encrypted before it's stored. Once
saved, the settings page that collected it only ever shows "set" or
"not set" (or, for a password field, a placeholder) — never the actual
value, even to you. If you need to change one, you enter a new value;
there's no way to reveal the old one, by design.

Your own account password works the same way: nothing anywhere in
Venturelyx, including our own staff tools, can display it. A forgotten
password is reset, not recovered.

## Common problems

**A settings field looks empty even though I already saved a key.**
That's expected — secret fields never pre-fill with the real value.
"Not set" means nothing is saved; a password-style placeholder with no
visible text usually means something is.

**I need to update a key.** Just enter the new value and save — you
don't need to clear the old one first.

**My browser tried to autofill my login password into a key field.**
Secret fields are marked so password managers shouldn't do this, but
browsers vary. Double-check the field before saving if you notice this.
