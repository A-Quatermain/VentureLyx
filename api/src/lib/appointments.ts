/**
 * Venturelyx :: appointments & booking — shared core used by both the
 * authenticated owner-side routes (routes/appointments.ts) and the public
 * booking page (routes/publicBooking.ts), so the two can never drift on
 * what counts as a valid slot or how a confirmation gets sent.
 *
 * Availability is computed in SQL, not by pulling business hours into
 * Node and looping over JS Dates — Postgres's `timestamp AT TIME ZONE
 * zone` converts a timezone-naive wall-clock time into a real instant
 * correctly for the org's own timezone (organizations.timezone), DST
 * included, without this codebase taking on a date-math dependency.
 */
import { randomUUID } from 'node:crypto';
import type { Querier } from './db.js';
import { sendEmail } from './email.js';
import {
  appointmentConfirmationEmail, appointmentReminderEmail, appointmentCancelledEmail,
} from './emailTemplates.js';
import { buildIcsEvent } from './ics.js';
import { logTimeline } from './timeline.js';

const ICS_ORGANIZER_EMAIL = process.env.EMAIL_FROM_ADDRESS || 'no-reply@venturelyx.com';
const REMINDER_LEAD_HOURS = 24;

export interface BusinessHourRow {
  day_of_week: number;
  opens_at: string | null;  // 'HH:MM:SS' or null (closed)
  closes_at: string | null;
}

export interface AppointmentTypeRow {
  id: string;
  name: string;
  duration_minutes: number;
  buffer_minutes: number;
  active: boolean;
}

export interface AppointmentRow {
  id: string;
  appointment_type_id: string | null;
  party_id: string;
  title: string;
  notes: string | null;
  starts_at: Date;
  ends_at: Date;
  status: string;
  source: string;
  ics_uid: string;
}

export async function getBusinessHours(q: Querier, orgId: string): Promise<BusinessHourRow[]> {
  return q.rows<BusinessHourRow>(
    `SELECT day_of_week, opens_at::text, closes_at::text FROM business_hours
      WHERE org_id = $1 ORDER BY day_of_week`,
    [orgId],
  );
}

/** Replaces the whole week in one go — a partial PATCH of individual days
 *  would need 7 separate upserts for no real benefit, since the owner's
 *  settings page always submits the full week at once anyway. */
export async function setBusinessHours(
  q: Querier, orgId: string,
  hours: { dayOfWeek: number; opensAt: string | null; closesAt: string | null }[],
): Promise<void> {
  await q.exec(`DELETE FROM business_hours WHERE org_id = $1`, [orgId]);
  for (const h of hours) {
    if (h.opensAt == null && h.closesAt == null) continue; // closed that day — no row
    await q.exec(
      `INSERT INTO business_hours (org_id, day_of_week, opens_at, closes_at) VALUES ($1,$2,$3,$4)`,
      [orgId, h.dayOfWeek, h.opensAt, h.closesAt],
    );
  }
}

export async function listAppointmentTypes(
  q: Querier, orgId: string, opts: { activeOnly?: boolean } = {},
): Promise<AppointmentTypeRow[]> {
  return q.rows<AppointmentTypeRow>(
    `SELECT id, name, duration_minutes, buffer_minutes, active FROM appointment_types
      WHERE org_id = $1 ${opts.activeOnly ? 'AND active' : ''}
      ORDER BY name`,
    [orgId],
  );
}

export async function createAppointmentType(
  q: Querier, orgId: string, input: { name: string; durationMinutes: number; bufferMinutes: number },
): Promise<AppointmentTypeRow> {
  return (await q.one<AppointmentTypeRow>(
    `INSERT INTO appointment_types (org_id, name, duration_minutes, buffer_minutes)
     VALUES ($1,$2,$3,$4) RETURNING id, name, duration_minutes, buffer_minutes, active`,
    [orgId, input.name, input.durationMinutes, input.bufferMinutes],
  ))!;
}

export async function updateAppointmentType(
  q: Querier, orgId: string, id: string,
  patch: Partial<{ name: string; durationMinutes: number; bufferMinutes: number; active: boolean }>,
): Promise<AppointmentTypeRow | null> {
  return q.one<AppointmentTypeRow>(
    `UPDATE appointment_types SET
        name = COALESCE($3, name),
        duration_minutes = COALESCE($4, duration_minutes),
        buffer_minutes = COALESCE($5, buffer_minutes),
        active = COALESCE($6, active),
        updated_at = now()
      WHERE org_id = $1 AND id = $2
      RETURNING id, name, duration_minutes, buffer_minutes, active`,
    [orgId, id, patch.name ?? null, patch.durationMinutes ?? null, patch.bufferMinutes ?? null, patch.active ?? null],
  );
}

/**
 * Candidate start times for one appointment type over the next `days`
 * days, in the org's own timezone, excluding the past and anything that
 * overlaps an existing non-cancelled appointment. Slots step by
 * duration+buffer minutes (back-to-back, no gaps beyond the buffer) —
 * simple, predictable, and matches how a solo owner or small team
 * actually works a day, with no per-staff resource model to split
 * against (071_appointments.sql's own header explains why that's out of
 * scope for now).
 */
export async function getAvailableSlots(
  q: Querier, orgId: string, appointmentTypeId: string, days = 14,
): Promise<{ startsAt: Date; endsAt: Date }[]> {
  const rows = await q.rows<{ starts_at: Date; ends_at: Date }>(
    `WITH org AS (
       SELECT timezone FROM organizations WHERE id = $1
     ),
     atype AS (
       SELECT duration_minutes, buffer_minutes FROM appointment_types
        WHERE id = $2 AND org_id = $1 AND active
     ),
     step AS (
       SELECT (duration_minutes + buffer_minutes) * interval '1 minute' AS step_interval,
              duration_minutes * interval '1 minute' AS dur_interval
         FROM atype
     ),
     days AS (
       SELECT generate_series(0, $3 - 1) AS offset_days
     ),
     local_days AS (
       SELECT (date_trunc('day', now() AT TIME ZONE org.timezone) + (d.offset_days || ' days')::interval)::date AS local_date,
              org.timezone
         FROM days d, org
     ),
     windows AS (
       SELECT ld.local_date, ld.timezone, bh.opens_at, bh.closes_at
         FROM local_days ld
         JOIN business_hours bh ON bh.org_id = $1 AND bh.day_of_week = extract(dow FROM ld.local_date)::int
        WHERE bh.opens_at IS NOT NULL
     ),
     slots AS (
       -- generate_series has no (time, time, interval) overload — the
       -- series has to run over timestamp (date + time), not time alone
       -- (confirmed live: the time-only form throws "function
       -- generate_series(time, time, interval) does not exist"). AT TIME
       -- ZONE on the result is what then turns each wall-clock instant
       -- into a real timestamptz for the org's own timezone.
       SELECT gs AT TIME ZONE w.timezone AS starts_at,
              (gs AT TIME ZONE w.timezone) + step.dur_interval AS ends_at
         FROM windows w, step,
              generate_series(w.local_date + w.opens_at, w.local_date + w.closes_at - step.dur_interval, step.step_interval) AS gs
     )
     SELECT starts_at, ends_at FROM slots
      WHERE starts_at > now()
        AND NOT EXISTS (
          SELECT 1 FROM appointments a
           WHERE a.org_id = $1 AND a.status != 'cancelled'
             AND tstzrange(a.starts_at, a.ends_at) && tstzrange(slots.starts_at, slots.ends_at)
        )
      ORDER BY starts_at
      LIMIT 200`,
    [orgId, appointmentTypeId, days],
  );
  return rows.map((r) => ({ startsAt: r.starts_at, endsAt: r.ends_at }));
}

export async function createAppointment(
  q: Querier, orgId: string,
  input: {
    partyId: string; appointmentTypeId: string | null; title: string; notes: string | null;
    startsAt: Date; endsAt: Date; source: 'owner' | 'public_booking'; createdBy?: string | null;
  },
): Promise<AppointmentRow> {
  const icsUid = `${randomUUID()}@venturelyx.com`;
  const row = (await q.one<AppointmentRow>(
    `INSERT INTO appointments
       (org_id, appointment_type_id, party_id, title, notes, starts_at, ends_at, source, ics_uid, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id, appointment_type_id, party_id, title, notes, starts_at, ends_at, status, source, ics_uid`,
    [
      orgId, input.appointmentTypeId, input.partyId, input.title, input.notes,
      input.startsAt, input.endsAt, input.source, icsUid, input.createdBy ?? null,
    ],
  ))!;

  await logTimeline(q, {
    orgId, partyId: input.partyId, eventType: 'appointment.booked', module: 'appointments',
    title: `Appointment booked: ${input.title}`,
    actorType: input.source === 'public_booking' ? 'customer' : 'user',
    entityType: 'appointment', entityId: row.id,
    payload: { starts_at: input.startsAt.toISOString(), source: input.source },
  });

  await enqueueReminder(q, orgId, row.id, row.starts_at);
  return row;
}

async function orgEmailContext(q: Querier, orgId: string): Promise<{ name: string; timezone: string }> {
  return (await q.one<{ name: string; timezone: string }>(
    `SELECT name, timezone FROM organizations WHERE id = $1`, [orgId],
  ))!;
}

async function primaryEmailFor(q: Querier, partyId: string): Promise<string | null> {
  const row = await q.one<{ value: string }>(
    `SELECT value FROM party_contacts WHERE party_id = $1 AND channel = 'email'
      ORDER BY is_primary DESC, created_at LIMIT 1`,
    [partyId],
  );
  return row?.value ?? null;
}

export async function sendAppointmentConfirmation(
  q: Querier, orgId: string, appointment: AppointmentRow,
): Promise<void> {
  const email = await primaryEmailFor(q, appointment.party_id);
  if (!email) return;
  const org = await orgEmailContext(q, orgId);
  const rendered = appointmentConfirmationEmail({
    orgName: org.name, title: appointment.title, startsAt: appointment.starts_at,
    timezone: org.timezone, notes: appointment.notes,
  });
  const ics = buildIcsEvent({
    uid: appointment.ics_uid, title: `${appointment.title} — ${org.name}`,
    description: appointment.notes ?? undefined, startsAt: appointment.starts_at,
    endsAt: appointment.ends_at, organizerEmail: ICS_ORGANIZER_EMAIL, organizerName: org.name,
    attendeeEmail: email,
  });
  await sendEmail(q, {
    to: email, orgId, template: 'appointment_confirmation', ...rendered,
    attachments: [{ filename: 'appointment.ics', content: ics, contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }],
  });
  await q.exec(`UPDATE appointments SET confirmation_sent_at = now() WHERE id = $1`, [appointment.id]);
}

export async function sendAppointmentReminder(
  q: Querier, orgId: string, appointment: AppointmentRow,
): Promise<void> {
  const email = await primaryEmailFor(q, appointment.party_id);
  if (!email) return;
  const org = await orgEmailContext(q, orgId);
  const rendered = appointmentReminderEmail({
    orgName: org.name, title: appointment.title, startsAt: appointment.starts_at, timezone: org.timezone,
  });
  await sendEmail(q, { to: email, orgId, template: 'appointment_reminder', ...rendered });
  await q.exec(`UPDATE appointments SET reminder_sent_at = now() WHERE id = $1`, [appointment.id]);
}

export async function cancelAppointment(q: Querier, orgId: string, appointmentId: string): Promise<AppointmentRow | null> {
  const row = await q.one<AppointmentRow>(
    `UPDATE appointments SET status = 'cancelled', updated_at = now()
      WHERE org_id = $1 AND id = $2 AND status NOT IN ('cancelled')
      RETURNING id, appointment_type_id, party_id, title, notes, starts_at, ends_at, status, source, ics_uid`,
    [orgId, appointmentId],
  );
  if (!row) return null;
  await cancelReminder(q, appointmentId);
  const email = await primaryEmailFor(q, row.party_id);
  if (email) {
    const org = await orgEmailContext(q, orgId);
    const rendered = appointmentCancelledEmail({
      orgName: org.name, title: row.title, startsAt: row.starts_at, timezone: org.timezone,
    });
    await sendEmail(q, { to: email, orgId, template: 'appointment_cancelled', ...rendered });
  }
  await logTimeline(q, {
    orgId, partyId: row.party_id, eventType: 'appointment.cancelled', module: 'appointments',
    title: `Appointment cancelled: ${row.title}`, actorType: 'user',
    entityType: 'appointment', entityId: row.id,
  });
  return row;
}

export async function setAppointmentStatus(
  q: Querier, orgId: string, appointmentId: string, status: 'showed' | 'no_show',
): Promise<AppointmentRow | null> {
  const row = await q.one<AppointmentRow>(
    `UPDATE appointments SET status = $3, updated_at = now()
      WHERE org_id = $1 AND id = $2 AND status != 'cancelled'
      RETURNING id, appointment_type_id, party_id, title, notes, starts_at, ends_at, status, source, ics_uid`,
    [orgId, appointmentId, status],
  );
  if (row) {
    await logTimeline(q, {
      orgId, partyId: row.party_id, eventType: `appointment.${status}`, module: 'appointments',
      title: `Appointment marked ${status === 'showed' ? 'showed' : 'no-show'}: ${row.title}`,
      actorType: 'user', entityType: 'appointment', entityId: row.id,
    });
  }
  return row;
}

// --- 24h reminder job scheduling (consumed by worker/growWorker.ts) --------

const REMINDER_DEDUPE = (appointmentId: string) => `appointment.reminder_24h:${appointmentId}`;

export async function enqueueReminder(q: Querier, orgId: string, appointmentId: string, startsAt: Date): Promise<void> {
  const runAfter = new Date(startsAt.getTime() - REMINDER_LEAD_HOURS * 60 * 60_000);
  // Less than 24h away already (a same-day or next-day booking) — no
  // point enqueuing a reminder whose fire time is already in the past;
  // the confirmation email the booker just got is the only notice they
  // need in that case.
  if (runAfter.getTime() <= Date.now()) return;
  await q.exec(
    `INSERT INTO job_queue (org_id, kind, payload, run_after, dedupe_key)
     VALUES ($1, 'appointment.reminder_24h', $2::jsonb, $3, $4)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND state IN ('queued','running') DO NOTHING`,
    [orgId, JSON.stringify({ appointment_id: appointmentId }), runAfter, REMINDER_DEDUPE(appointmentId)],
  );
}

/** Reschedule (time changed) or cancel (appointment cancelled) both need
 *  this: drop whatever reminder job is still queued before either
 *  re-enqueuing at the new time or leaving it gone for good. A job
 *  already claimed/running loses this race harmlessly — it still checks
 *  the appointment's live status before sending (see growWorker.ts). */
export async function cancelReminder(q: Querier, appointmentId: string): Promise<void> {
  await q.exec(
    `DELETE FROM job_queue WHERE kind = 'appointment.reminder_24h' AND dedupe_key = $1 AND state = 'queued'`,
    [REMINDER_DEDUPE(appointmentId)],
  );
}
