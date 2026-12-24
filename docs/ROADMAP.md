# Venturelyx — Roadmap

## Rules that must not be relitigated

Each of these was learned the expensive way.

1. **`SET LOCAL x = $1` is a syntax error.** SET takes no bind parameters.
   Use `set_config(name, value, true)`.
2. **The GUC is `app.user_id`, never `app.current_user`** — reserved keyword,
   the statement will not parse.
3. **Every view needs `WITH (security_invoker = true)`** or it runs as its
   owner and bypasses RLS entirely, returning every tenant's rows.
4. **`POSTGRES_PASSWORD` is set once at init and never rotated** — it is baked
   into the data directory.
5. **Applied migrations are immutable.** Write a new one.
6. **Normalise URLs for identity, request them as linked.** Stripping a
   trailing slash before fetching turned a healthy site into 16 phantom
   broken pages.
7. **Commit immediately after a fix.** Two fixes were silently reverted in one
   day by copying files over already-patched ones.
8. **Secrets never enter a chat, a ticket, or a terminal transcript.**
9. **Everything runs on acxnet07 (192.168.1.234).** Not acxnet02, not .156.

---

## Current state

| Layer | Status |
|---|---|
| PostgreSQL 17 · Redis · MinIO | healthy |
| 44 tables, 43 RLS policies, verified | live |
| Nightly verified backups, 03:15 UTC | working |
| ScaleSEO crawler (Python worker) | crawling live sites |
| API — Fastify, auth + 2FA, RBAC, tenant context | live |
| Caddy + Cloudflare Tunnel | `api.venturelyx.com` public |

Four businesses, nine sites. WIP sites (`in_health_score = false`) are crawled
but excluded from the brand's headline score.

---

## Next: Command Center (`web/`)

Next.js, "Daylight Ledger" design system — tokens are defined as CSS variables
in `mockups/venturelyx-command.html`, which is a complete navigable prototype
of every screen.

1. Sign-in → 2FA → org switcher
2. Home: Next Move card, revenue by channel, signals, module rail
3. ScaleSEO: health gauge, grouped issues, page table — real crawl data
4. Module shells: Build · Source · Operate · Grow · AI Team
5. Deploy; `app.venturelyx.com` stops returning 502

**Org switcher behaviour:** land in the last-used business, but the switcher
lists all businesses *with* their health scores — the portfolio view is one tap
away rather than a separate destination. Single-business clients never see the
complexity; multi-business owners get what they need.

API routes live in `api/src/routes/`. `GET /v1/auth/me` returns the user's
organizations. Tenancy is enforced by Postgres RLS, not by application code —
queries carry no `org_id` filter and must not add one.

---

## Backlog

- Off-box backups (dumps currently share a disk with the database) — sized
  2026-12-24: the code already supports a config-only switch
  (`BACKUP_SYNC_ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET` in `infra/.env.example`,
  no code change needed), just needs a real destination picked. Deferred at
  the user's request; nothing else to do until then.
- Rank tracking: vendor picked 2026-12-24 — DataForSEO (pay-as-you-go,
  cheapest per-check rate at this feature's near-zero current volume,
  strongest location targeting; see `api/src/lib/rankCheck.ts`'s own header
  for the comparison). The worker (`scripts/checkRankings.ts`) is built and
  dormant until `DATAFORSEO_LOGIN`/`DATAFORSEO_PASSWORD` are set — needs a
  real DataForSEO account + $50 prepaid balance (a human has to create and
  pay for that, not something to do on someone's behalf from here) before
  it does anything. Two things in `rankCheck.ts` are flagged UNVERIFIED
  until a real account exists to test against: whether the API's domain
  field includes a "www." prefix, and the exact `location_name` string
  format for a US city — both handled defensively in code rather than
  guessed, see that file's own comment.
- Google Search Console / GA4 import (awaits OAuth in the credential vault) —
  GSC import is done (`routes/integrations.ts`); GA4 is still just a code
  comment ("GA4 and GBP later"), confirmed 2026-12-24.
- Auto-fix flow: `seo_issues.auto_fixable` is set but nothing acts on it —
  partly stale: 10 of 13 auto-fixable issue codes already get a real,
  grounded AI-drafted fix (`/ai/seo-issue-fix/stream`), and as of 2026-12-24
  that draft can be saved into `content_pages` (`seo/content-pages` now
  carries `schema_jsonld` too). It still can't go live automatically —
  `content_pages` has no public render route, and each business's real site
  is external to Venturelyx, so "copy it onto the real page" stays manual
  regardless of how much more is built here.
- **AI Lead Generation** under Grow — outbound prospecting, distinct from
  today's inbound capture. Needs a compliance layer first (consent, suppression
  lists, opt-out: CAN-SPAM, TCPA, GDPR)
- ~~Agency layer — cross-client view for Venturelyx staff~~ — the small,
  real version shipped 2026-12-24: `/agency` ("Portfolio"), a cross-org
  attention view for anyone in more than one org (not staff-gated — same
  membership mechanism a multi-business owner already uses). The bigger
  ambition (multiple staff, each with their own client roster and
  permissions, a client-facing "managed by Venturelyx" distinction) is
  still open and has no schema concept today — revisit only if Venturelyx
  actually hires into this.
- ~~Stripe billing and self-serve signup~~ — done (checkout, webhooks, trial
  onboarding all live), confirmed stale 2026-12-24.
- ~~AI Team runtime: one agent loop, one tool registry, six configured
  personas~~ — never built, and the user decided 2026-12-24 to leave it that
  way rather than build it: `/ai-team` is a launcher + per-feature model/cost
  admin console over 7 separately-built one-shot drafting endpoints (plus one
  disclosed placeholder), not a shared agent loop or tool registry — the only
  "tool" anywhere in the codebase is the model providers' own built-in web
  search. Revisit only if the user raises it again; don't re-propose the
  bigger build unprompted.
- `seed_sites.py` still holds the old six-org list and would recreate the org
  splits if re-run
- ~~`migrate.sh` should skip-and-warn on a checksum mismatch rather than
  aborting the whole run~~ — fixed 2026-12-24: a drifted already-applied file
  is now skipped with a warning (and a non-zero exit at the end) rather than
  aborting the whole run. The duration-column bug this line also mentioned was
  already fixed separately (`%s%N` + explicit division, see the script's own
  comment) — turned out stale too.
