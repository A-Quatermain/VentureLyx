-- Venturelyx :: 071_appointments
--
-- PART 3 of the standing brief (2026-12-22): appointments & booking, per
-- org. Three tables:
--
--   business_hours      — one row per org per day-of-week (0=Sunday .. 6=
--                          Saturday, matching Postgres's own EXTRACT(DOW)).
--                          A missing row, or one with both times NULL,
--                          means closed that day — there is no separate
--                          "is_open" flag to keep in sync with the times.
--   appointment_types    — "Consultation (30 min)", "Service call (60 min)"
--                          etc. duration_minutes + buffer_minutes together
--                          decide how far apart two bookings of this type
--                          sit (lib/appointments.ts's slot generator steps
--                          by duration+buffer, not duration alone).
--   appointments         — the booked slot itself. party_id is NOT NULL:
--                          every appointment — owner-created or publicly
--                          booked — resolves to a real party first (same
--                          findOrCreateParty() routes/operateIntake.ts
--                          already uses for website-intake leads), so an
--                          appointment is never a bag of loose contact
--                          fields with no CRM record behind it.
--
-- No staff/resource/technician concept exists anywhere in this schema yet
-- (work_orders.assigned_to is the closest thing, and that's field-service
-- dispatch, a different concern) — so "double-booked" here means two
-- appointments overlapping anywhere in the SAME org, full stop. That's the
-- right default for the common case this ships for (an owner-operator or
-- small team sharing one calendar); splitting availability per staff
-- member is a real future feature, not something to half-build now.
--
-- apply_tenant_rls() (006_fix_apply_tenant_rls.sql) handles all three —
-- ordinary per-org data, no public/staff-only override needed. The public
-- booking page itself runs through withPlatform/withTenant exactly the
-- way routes/operateIntake.ts's server-to-server intake does (see
-- routes/publicBooking.ts), never by loosening these policies.

BEGIN;

-- Lets the overlap guard below (an EXCLUDE constraint) use a plain
-- equality column (org_id) alongside a range-overlap operator in the same
-- GiST index — not available from the btree-only indexes every other
-- table in this schema uses, which is why none of them needed this
-- extension until now.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE business_hours (
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  opens_at    time,
  closes_at   time,
  PRIMARY KEY (org_id, day_of_week),
  CHECK ((opens_at IS NULL) = (closes_at IS NULL)),
  CHECK (opens_at IS NULL OR closes_at > opens_at)
);

CREATE TABLE appointment_types (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name             text NOT NULL,
  duration_minutes int NOT NULL CHECK (duration_minutes > 0),
  buffer_minutes   int NOT NULL DEFAULT 0 CHECK (buffer_minutes >= 0),
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON appointment_types (org_id, active);

CREATE TABLE appointments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  appointment_type_id   uuid REFERENCES appointment_types(id) ON DELETE SET NULL,
  party_id              uuid NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  deal_id               uuid REFERENCES deals(id) ON DELETE SET NULL,
  title                 text NOT NULL,
  notes                 text,
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz NOT NULL,
  status                text NOT NULL DEFAULT 'scheduled'
                        CHECK (status IN ('scheduled','showed','no_show','cancelled')),
  source                text NOT NULL DEFAULT 'owner' CHECK (source IN ('owner','public_booking')),
  ics_uid               text NOT NULL,
  confirmation_sent_at  timestamptz,
  reminder_sent_at      timestamptz,
  created_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX ON appointments (org_id, starts_at);
CREATE INDEX ON appointments (org_id, status);
CREATE INDEX ON appointments (party_id);
-- The real double-book guard: no two non-cancelled appointments in the
-- same org may have overlapping [starts_at, ends_at) ranges, enforced by
-- Postgres itself rather than a check-then-insert race in application
-- code (the availability check in lib/appointments.ts and the public
-- booking page's own race between "show available slots" and "someone
-- else books it first" both ultimately rely on THIS, not on their own
-- timing). A race that loses gets a clean constraint violation, which
-- routes/publicBooking.ts turns into "someone just took that time — pick
-- another," not a 500.
ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (org_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
  WHERE (status != 'cancelled');

CALL app.apply_tenant_rls();

COMMIT;
