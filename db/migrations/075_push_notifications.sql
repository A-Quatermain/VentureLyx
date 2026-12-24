-- Venturelyx :: 075_push_notifications
--
-- PART 5 of the 2026-12-24 brief: opt-in web push for new lead,
-- high-value lead, and actions waiting for approval.
--
-- One row per subscribed browser/device. endpoint/p256dh/auth_key are
-- the three fields the Push API's PushSubscription.toJSON() gives the
-- client, passed straight through to web-push server-side — never
-- generated or interpreted here.
--
-- Preferences live on the subscription row itself (one device, one set
-- of toggles) rather than a separate per-user table: a user with two
-- devices choosing different notification types for each is a real but
-- rare case, and this keeps "send or don't" a single-row read with no
-- join, which matters because it runs on every lead/approval trigger.

BEGIN;

CREATE TABLE push_subscriptions (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id                  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint                 text NOT NULL UNIQUE,
  p256dh                   text NOT NULL,
  auth_key                 text NOT NULL,
  notify_new_lead          boolean NOT NULL DEFAULT true,
  notify_high_value_lead   boolean NOT NULL DEFAULT true,
  notify_approval_pending  boolean NOT NULL DEFAULT true,
  created_at               timestamptz NOT NULL DEFAULT now(),
  last_used_at             timestamptz
);

CREATE INDEX push_subscriptions_org_user_idx ON push_subscriptions (org_id, user_id);

CALL app.apply_tenant_rls();

-- apply_tenant_rls() grants org-wide read because push_subscriptions has
-- org_id — same mistake sessions almost had (see that table's own
-- comment in 001_platform_core.sql). A push endpoint + keys are
-- effectively a credential for sending that one person's device a
-- notification; a co-worker in the same org must never see or touch
-- them. Replace with a policy that also requires it be your own row.
DROP POLICY IF EXISTS tenant_isolation ON push_subscriptions;
CREATE POLICY push_subscriptions_self ON push_subscriptions
  USING (app.is_staff() OR (org_id = app.current_org() AND user_id = app.current_user_id()))
  WITH CHECK (app.is_staff() OR (org_id = app.current_org() AND user_id = app.current_user_id()));

COMMIT;
