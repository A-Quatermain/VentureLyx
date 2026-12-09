---
title: Two-factor authentication
section: security
module: null
order: 30
summary: An extra code at sign-in for accounts that have it enabled.
---

# Two-factor authentication

## What it does

If your account has two-factor authentication turned on, signing in
asks for a second step after your password: a 6-digit code from an
authenticator app, which changes every 30 seconds.

Repeated failed sign-in attempts lock an account for a short time as a
safety measure, separate from two-factor codes.

## How to...

### Turn it on

Go to **Settings → Security** and select **Set up two-factor
authentication**. Scan the QR code with an authenticator app (Google
Authenticator, Authy, 1Password, and similar all work) — or type in the
short code shown under it if you can't scan. Enter the 6-digit code the
app shows you, then confirm.

Right after you confirm, you'll see **8 recovery codes**. Save them
somewhere safe — a password manager, printed and filed, anywhere but
your email. They're shown exactly once and never displayed again.

### Sign in with a recovery code

If you lose access to your authenticator app, enter one of your
recovery codes instead of the 6-digit code when asked at sign-in. Each
code works once, then it's used up — cross it off your saved list once
you use it.

### Turn it off

Go to **Settings → Security** and select **Disable two-factor
authentication**. You'll need your password and either a current
6-digit code or one of your recovery codes to confirm — turning it off
isn't a one-click action, on purpose.

## Common problems

**I'm not asked for a code at sign-in.** Two-factor isn't enabled on
your account yet — see "Turn it on" above.

**My code is rejected.** Check your authenticator app's clock — codes
are time-based, so a device with the wrong time will generate wrong
codes.

**I've used up all my recovery codes and lost my authenticator app.**
Contact support to regain access to your account.

**I'm locked out after too many failed attempts.** Wait a few minutes
and try again, or contact support if it persists.
