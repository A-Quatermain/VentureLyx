/**
 * Venturelyx :: public booking page — venturelyx.com (or an org's own
 * site, embedded/linked) lets a prospect book straight onto an org's
 * calendar with no login, no org context yet (same shape as
 * routes/publicLeadsource.ts and routes/operateIntake.ts: org identity
 * resolves from the URL/request itself, not a session). Separate file/
 * registration from routes/appointments.ts for the same reason
 * publicLeadsource.ts is split from leadsource.ts — that file's
 * appointmentsRoutes() puts requireProvisioned + moduleGate as its first
 * lines, which would wrongly gate a route that by definition runs before
 * any org is known.
 *
 * Booking a slot here always resolves to a real party first
 * (findOrCreateParty — the same helper routes/operateIntake.ts uses for
 * website-intake leads) and fires the speed-to-lead alert on a genuinely
 * new party, exactly like that route does: "creates a lead + appointment;
 * speed-to-lead alert fires" is this file living up to the brief's own
 * wording, not a new alerting mechanism.
 */
import { LIVE_ORG_STATUSES } from '../lib/orgStatus.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withPlatform, withTenant } from '../lib/db.js';
import { HttpError } from '../plugins/context.js';
import { checkRateLimit } from '../lib/redis.js';
import { isModuleEnabled } from '../lib/moduleAccess.js';
import { findOrCreateParty } from '../lib/growPromote.js';
import { sendInstantLeadAlert } from '../lib/leadAlert.js';
import {
  getBusinessHours, listAppointmentTypes, getAvailableSlots, createAppointment,
  sendAppointmentConfirmation,
} from '../lib/appointments.js';

async function resolveBookableOrg(slug: string) {
  const org = await withPlatform((q) => q.one<{
    id: string; name: string; timezone: string; modules: Record<string, boolean> | null;
    settings: Record<string, unknown> | null;
  }>(
    `SELECT id, name, timezone, modules, settings FROM organizations
      WHERE slug = $1 AND deleted_at IS NULL AND status IN ${LIVE_ORG_STATUSES}`,
    [slug],
  ));
  if (!org || !isModuleEnabled(org.modules, 'operate', false)) return null;
  return org;
}

export default async function publicBookingRoutes(app: FastifyInstance) {
  app.get('/public/book/:orgSlug', async (req) => {
    const { orgSlug } = req.params as { orgSlug: string };
    const allowed = await checkRateLimit(`public_book_view:${req.ip}`, 60, 60);
    if (!allowed) throw new HttpError(429, 'Too many requests — try again shortly.', 'rate_limited');

    const org = await resolveBookableOrg(orgSlug);
    if (!org) throw new HttpError(404, 'Booking page not found', 'not_found');

    const [hours, types] = await withPlatform((q) => Promise.all([
      getBusinessHours(q, org.id),
      listAppointmentTypes(q, org.id, { activeOnly: true }),
    ]));

    return {
      org: { name: org.name, timezone: org.timezone },
      service_area_notes: (org.settings?.appointment_service_area_notes as string | undefined) ?? null,
      business_hours: hours,
      appointment_types: types,
    };
  });

  app.get('/public/book/:orgSlug/slots', async (req) => {
    const { orgSlug } = req.params as { orgSlug: string };
    const query = z.object({ appointment_type_id: z.string().uuid() }).parse(req.query);
    const allowed = await checkRateLimit(`public_book_slots:${req.ip}`, 60, 60);
    if (!allowed) throw new HttpError(429, 'Too many requests — try again shortly.', 'rate_limited');

    const org = await resolveBookableOrg(orgSlug);
    if (!org) throw new HttpError(404, 'Booking page not found', 'not_found');

    const slots = await withPlatform((q) => getAvailableSlots(q, org.id, query.appointment_type_id));
    return { slots: slots.map((s) => ({ starts_at: s.startsAt, ends_at: s.endsAt })) };
  });

  const bookInput = z.object({
    appointment_type_id: z.string().uuid(),
    starts_at: z.coerce.date(),
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().toLowerCase().email().max(320),
    phone: z.string().trim().max(40).optional(),
    notes: z.string().trim().max(2000).optional(),
  });

  app.post('/public/book/:orgSlug', async (req, reply) => {
    const { orgSlug } = req.params as { orgSlug: string };
    const allowed = await checkRateLimit(`public_book:${req.ip}`, 10, 60 * 60);
    if (!allowed) throw new HttpError(429, 'Too many booking attempts — try again later.', 'rate_limited');

    const body = bookInput.parse(req.body);
    const org = await resolveBookableOrg(orgSlug);
    if (!org) throw new HttpError(404, 'Booking page not found', 'not_found');

    const type = await withPlatform((q) => q.one<{ name: string; duration_minutes: number }>(
      `SELECT name, duration_minutes FROM appointment_types
        WHERE id = $1 AND org_id = $2 AND active`,
      [body.appointment_type_id, org.id],
    ));
    if (!type) throw new HttpError(400, 'That appointment type is no longer available.', 'invalid_type');

    const endsAt = new Date(body.starts_at.getTime() + type.duration_minutes * 60_000);
    if (body.starts_at.getTime() <= Date.now()) {
      throw new HttpError(400, 'That time has already passed — pick another.', 'slot_in_past');
    }

    let result: { appointmentId: string; partyId: string; created: boolean };
    try {
      result = await withTenant({ orgId: org.id, userId: null, isStaff: false }, async (q) => {
        const existingParty = await q.one<{ id: string }>(
          `SELECT p.id FROM party_contacts pc JOIN parties p ON p.id = pc.party_id
            WHERE pc.channel = 'email' AND lower(pc.value) = lower($1) AND p.deleted_at IS NULL LIMIT 1`,
          [body.email],
        );
        const party = await findOrCreateParty(q, body.email, body.name);
        if (body.phone) {
          await q.exec(
            `INSERT INTO party_contacts (org_id, party_id, channel, value, is_primary)
             VALUES (app.current_org(), $1, 'phone', $2, false)
             ON CONFLICT (org_id, party_id, channel, value) DO NOTHING`,
            [party.id, body.phone],
          );
        }
        if (!existingParty) {
          await q.exec(`UPDATE parties SET is_lead = true, last_activity_at = now() WHERE id = $1`, [party.id]);
        }
        const appointment = await createAppointment(q, org.id, {
          partyId: party.id, appointmentTypeId: body.appointment_type_id,
          title: `${type.name} — ${body.name}`, notes: body.notes ?? null,
          startsAt: body.starts_at, endsAt, source: 'public_booking',
        });
        return { appointmentId: appointment.id, partyId: party.id, created: !existingParty };
      });
    } catch (err) {
      // The EXCLUDE constraint (071_appointments.sql) is the real guard
      // against two bookers landing on the same slot — this is what a
      // lost race looks like from here: a clean 409, not a 500.
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('appointments_no_overlap')) {
        throw new HttpError(409, 'Someone just booked that time — pick another slot.', 'slot_taken');
      }
      throw err;
    }

    await withTenant({ orgId: org.id, userId: null, isStaff: false }, async (q) => {
      const appt = await q.one<{
        id: string; appointment_type_id: string | null; party_id: string; title: string;
        notes: string | null; starts_at: Date; ends_at: Date; status: string; source: string; ics_uid: string;
      }>(
        `SELECT id, appointment_type_id, party_id, title, notes, starts_at, ends_at, status, source, ics_uid
           FROM appointments WHERE id = $1`,
        [result.appointmentId],
      );
      if (appt) await sendAppointmentConfirmation(q, org.id, appt).catch((err) => req.log.error({ err }, 'confirmation email failed'));

      if (result.created) {
        await sendInstantLeadAlert(q, org.id, {
          partyId: result.partyId, name: body.name, source: 'Appointment booking',
          message: body.notes ?? null,
        }).catch((err) => req.log.error({ err }, 'instant lead alert failed'));
      }
    });

    reply.code(201);
    return { ok: true, appointment_id: result.appointmentId };
  });
}
