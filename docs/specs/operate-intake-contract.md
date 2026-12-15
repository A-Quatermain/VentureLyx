# Venturelyx — Operate server-to-server lead intake contract

`POST /v1/operate/intake` is the one route in the API authenticated by a
bearer key instead of the session cookie every other route uses. It exists
so an org's own website backend can keep its existing lead form exactly as
it is today and just forward each submission here instead of to its own
database — no change to the org's site required beyond pointing the form
handler at this URL.

Implementation: `api/src/routes/operateIntake.ts`. Schema: `db/migrations/
039_operate_intake.sql`. Key management: `POST|GET /v1/settings/operate/
intake-keys`, `POST /v1/settings/operate/intake-keys/:id/revoke`
(`api/src/routes/settings.ts`).

## Authentication

```
Authorization: Bearer <key>
```

Keys are created from **Settings → Operate intake keys** (admin role
required) and look like `vxik_<random>`. The raw key is shown **exactly
once**, at creation — only its sha256 hash is stored, so it cannot be
recovered or re-displayed afterward. Losing it means issuing a new one and
updating the website backend's config; the old one can be revoked
independently at any time and takes effect immediately.

A missing or malformed header, an unknown key, or a revoked key all return
the same `401 invalid_key` / `missing_key` response — intentionally
indistinguishable from each other to the caller. They're distinguishable
in our own logs by `key_prefix` (the first 12 characters of the raw key),
never by the raw key itself.

## Module gating

The org the key belongs to must have the **Operate** module enabled
(`organizations.modules.operate = true`) — a key for an org whose Operate
access was never granted, or that lost it, returns `403 module_disabled`.
This is checked directly in the route (it runs entirely outside the normal
session-based request pipeline, so the shared `moduleGate` preHandler
never sees it) and is independent of the key's own revoked/active state —
a perfectly valid key on a de-entitled org still gets rejected.

## Rate limit

60 requests per minute, **per key** (not per org, not per IP) — a Redis
counter keyed on the key's id, replacing the global in-memory limiter for
this route only. Exceeding it returns `429 rate_limited`.

## Request body

```jsonc
{
  "name": "string, 1–200 chars, required",
  "email": "valid email, required — lowercased before matching",
  "phone": "string, up to 40 chars, optional",
  "reference": "string, 1–100 chars, required — the caller's own idempotency key",
  "stage": "string, up to 50 chars, optional — must be a valid stage key for this org's default pipeline",
  "details": "object, optional — free-form key/value data, 8KB max serialized",
  "honeypot": "string, up to 200 chars, optional — see docs/specs/speed-to-lead.md"
}
```

- **`reference`** is the idempotency key: `UNIQUE(org_id, reference)` on
  `operate_intake_log` is the actual guarantee, not application logic that
  could be gotten wrong. Retrying the exact same `reference` always
  returns the same `party_id`/`deal_id` and never creates a second lead or
  a second deal.
- **`details`** merges onto the party's existing custom data rather than
  overwriting it, so a repeat intake hit on an already-known party never
  erases what's already there. Any key in `details` that collides with a
  first-class field (`name`, `email`, `phone`, `reference`, `stage`) is
  silently dropped before merging — the real field always wins.
- **`stage`**, if given, must match a stage key in the org's default
  pipeline (`400 unknown_stage` otherwise). Omitted, it falls back to that
  pipeline's first stage.
- **`honeypot`**, if non-empty, never blocks lead creation — it only
  suppresses the speed-to-lead auto-reply for that one submission (the
  owner alert still fires either way). An org's own site wires this to a
  hidden form field real visitors never fill in. See docs/specs/speed-to-lead.md.

## Response

New lead (first time this `reference` has been seen):

```jsonc
// 201 Created
{ "ok": true, "party_id": "<uuid>", "deal_id": "<uuid>" }
```

Repeat of an already-seen `reference`:

```jsonc
// 200 OK
{ "ok": true, "party_id": "<uuid>", "deal_id": "<uuid>" }
```

Same shape either way — the only signal that it was a repeat is the HTTP
status code, deliberately, so a caller that doesn't check status still
gets back the right identifiers.

## What it does, end to end

1. Validate the bearer key, check the module gate, apply the rate limit.
2. Look up `operate_intake_log` by `(org_id, reference)` — if found,
   return the existing `party_id`/`deal_id` immediately, `200`.
3. Otherwise: find-or-create the party by email (same dedup path
   `growPromote.ts` uses elsewhere), attach the phone number if given,
   merge `details` onto the party's custom data, mark it a lead.
4. Create an open deal in the org's default pipeline at the resolved
   stage, titled `"<name> — website intake"`.
5. Log an `intake.received` timeline event on the party.
6. Record the `(org_id, reference)` pair so a retry short-circuits at
   step 2 — `201`.

## Example

```bash
curl -X POST https://api.venturelyx.com/v1/operate/intake \
  -H "Authorization: Bearer vxik_REPLACE_WITH_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Jordan Rivera",
    "email": "jordan@example.com",
    "phone": "+1-555-0100",
    "reference": "contact-form-20261201-0001",
    "stage": "new",
    "details": {
      "source_page": "/contact",
      "service_interest": "roof-repair"
    }
  }'
```
