-- Venturelyx :: pricing-review page stops using the raw deal id as a
-- bearer token.
--
-- GET /pricing-review/:dealId (routes/growthScans.ts) is public, no auth
-- — reached only via Stripe's success_url/cancel_url redirect — but it
-- was keyed directly on deals.id, the real internal primary key. Every
-- other client-facing link in this file (deal_intakes.intake_token_hash)
-- deliberately uses a separate random token instead, exactly so the
-- internal id is never the secret. This gives each checkout session its
-- own hashed token, same idiom, same column shape.
--
-- Scoped to deal_checkout_sessions, not deals: the review page is a
-- redirect target for one specific Stripe Checkout attempt, and this
-- table already has the right lifetime for that (expires_at, synced
-- from Stripe's own session.expires_at — ~24h), not something that
-- needs to stay valid indefinitely like an intake link does.

BEGIN;

ALTER TABLE deal_checkout_sessions
  ADD COLUMN review_token_hash text;

CREATE UNIQUE INDEX ON deal_checkout_sessions (review_token_hash) WHERE review_token_hash IS NOT NULL;

COMMIT;
