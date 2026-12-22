/**
 * Venturelyx :: Appointments & booking, owner/staff side. Part 3 of the
 * 2026-12-22 brief. Sold as part of the existing Operate module (no new
 * billable module, no Stripe/pricing change — appointments is a feature
 * of the CRM/ops product orgs already pay for or don't) — same moduleGate
 * call routes/operate.ts itself uses.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, requireProvisioned } from '../plugins/context.js';
import { moduleGate } from '../lib/moduleAccess.js';
import { findOrCreateParty } from '../lib/growPromote.js';
import {
  getBusinessHours, setBusinessHours, listAppointmentTypes, createAppointmentType,
  updateAppointmentType, createAppointment, sendAppointmentConfirmation, cancelAppointment,
  setAppointmentStatus,
} from '../lib/appointments.js';
import { buildIcsEvent } from '../lib/ics.js';

const businessHoursInput = z.object({
  hours: z.array(z.object({
    day_of_week: z.number().int().min(0).max(6),
    opens_at: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).nullable(),
    closes_at: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).nullable(),
  })).length(7),
});

const appointmentTypeInput = z.object({
  name: z.string().trim().min(1).max(120),
  duration_minutes: z.number().int().min(5).max(480),
  buffer_minutes: z.number().int().min(0).max(240).default(0),
});

const appointmentTypePatch = appointmentTypeInput.partial().extend({ active: z.boolean().optional() });

const createAppointmentInput = z.object({
  party_id: z.string().uuid().optional(),
  email: z.string().trim().toLowerCase().email().optional(),
  name: z.string().trim().min(1).max(200).optional(),
  appointment_type_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(2000).nullable().optional(),
  starts_at: z.coerce.date(),
  ends_at: z.coerce.date(),
}).refine((v) => v.party_id || v.email, { message: 'party_id or email is required' })
  .refine((v) => v.ends_at > v.starts_at, { message: 'ends_at must be after starts_at' });

export default async function appointmentsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireProvisioned);
  app.addHook('preHandler', moduleGate('operate', false));

  // ---- Business hours ------------------------------------------------
  app.get('/appointments/business-hours', async (req) => {
    req.requireRole('viewer');
    const hours = await req.db((q) => getBusinessHours(q, req.ctx.orgId!));
    return { hours };
  });

  app.put('/appointments/business-hours', async (req) => {
    req.requireRole('staff');
    const body = businessHoursInput.parse(req.body);
    for (const h of body.hours) {
      if ((h.opens_at == null) !== (h.closes_at == null)) {
        throw new HttpError(400, 'opens_at and closes_at must both be set, or both be null', 'invalid_hours');
      }
    }
    await req.db((q) => setBusinessHours(q, req.ctx.orgId!, body.hours.map((h) => ({
      dayOfWeek: h.day_of_week, opensAt: h.opens_at, closesAt: h.closes_at,
    }))));
    return { ok: true };
  });

  // ---- Appointment types ----------------------------------------------
  app.get('/appointments/types', async (req) => {
    req.requireRole('viewer');
    const types = await req.db((q) => listAppointmentTypes(q, req.ctx.orgId!));
    return { types };
  });

  app.post('/appointments/types', async (req, reply) => {
    req.requireRole('staff');
    const body = appointmentTypeInput.parse(req.body);
    const type = await req.db((q) => createAppointmentType(q, req.ctx.orgId!, {
      name: body.name, durationMinutes: body.duration_minutes, bufferMinutes: body.buffer_minutes,
    }));
    reply.code(201);
    return { type };
  });

  app.patch('/appointments/types/:id', async (req) => {
    req.requireRole('staff');
    const { id } = req.params as { id: string };
    const body = appointmentTypePatch.parse(req.body);
    const type = await req.db((q) => updateAppointmentType(q, req.ctx.orgId!, id, {
      name: body.name, durationMinutes: body.duration_minutes,
      bufferMinutes: body.buffer_minutes, active: body.active,
    }));
    if (!type) throw new HttpError(404, 'Appointment type not found', 'not_found');
    return { type };
  });

  // ---- Appointments -----------------------------------------------------
  app.get('/appointments', async (req) => {
    req.requireRole('viewer');
    const query = z.object({
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
    }).parse(req.query);
    const from = query.from ?? new Date(Date.now() - 7 * 86_400_000);
    const to = query.to ?? new Date(Date.now() + 30 * 86_400_000);
    const rows = await req.db((q) => q.rows(
      `SELECT a.id, a.title, a.notes, a.starts_at, a.ends_at, a.status, a.source,
              at.name AS type_name, p.id AS party_id, p.display_name AS party_name,
              (SELECT value FROM party_contacts WHERE party_id = p.id AND channel = 'email'
                 ORDER BY is_primary DESC, created_at LIMIT 1) AS party_email,
              (SELECT value FROM party_contacts WHERE party_id = p.id AND channel = 'phone'
                 ORDER BY is_primary DESC, created_at LIMIT 1) AS party_phone
         FROM appointments a
         JOIN parties p ON p.id = a.party_id
    LEFT JOIN appointment_types at ON at.id = a.appointment_type_id
        WHERE a.starts_at >= $1 AND a.starts_at <= $2
        ORDER BY a.starts_at`,
      [from, to],
    ));
    return { appointments: rows };
  });

  // Owner-created appointment — e.g. booking a walk-in or phone caller
  // straight onto the calendar, same findOrCreateParty() the public
  // booking page uses, so both paths produce the exact same CRM record
  // shape.
  app.post('/appointments', async (req, reply) => {
    req.requireRole('staff');
    const body = createAppointmentInput.parse(req.body);
    const orgId = req.ctx.orgId!;

    let appointment;
    try {
      appointment = await req.db(async (q) => {
        let partyId = body.party_id ?? null;
        if (!partyId) {
          const party = await findOrCreateParty(q, body.email!, body.name ?? null);
          partyId = party.id;
        }
        return createAppointment(q, orgId, {
          partyId, appointmentTypeId: body.appointment_type_id ?? null, title: body.title,
          notes: body.notes ?? null, startsAt: body.starts_at, endsAt: body.ends_at,
          source: 'owner', createdBy: req.session!.user_id,
        });
      });
    } catch (err) {
      // Same EXCLUDE constraint the public booking page relies on
      // (071_appointments.sql) — an owner can double-book by mistake just
      // as easily as two public bookers can race for the same slot.
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('appointments_no_overlap')) {
        throw new HttpError(409, 'This time overlaps an existing appointment.', 'slot_taken');
      }
      throw err;
    }

    await req.db((q) => sendAppointmentConfirmation(q, orgId, appointment))
      .catch((err) => req.log.error({ err }, 'appointment confirmation email failed'));

    reply.code(201);
    return { appointment };
  });

  app.post('/appointments/:id/status', async (req) => {
    req.requireRole('staff');
    const { id } = req.params as { id: string };
    const body = z.object({ status: z.enum(['showed', 'no_show']) }).parse(req.body);
    const row = await req.db((q) => setAppointmentStatus(q, req.ctx.orgId!, id, body.status));
    if (!row) throw new HttpError(404, 'Appointment not found', 'not_found');
    return { appointment: row };
  });

  app.post('/appointments/:id/cancel', async (req) => {
    req.requireRole('staff');
    const { id } = req.params as { id: string };
    const row = await req.db((q) => cancelAppointment(q, req.ctx.orgId!, id));
    if (!row) throw new HttpError(404, 'Appointment not found or already cancelled', 'not_found');
    return { appointment: row };
  });

  // Lets the owner add the appointment to their own calendar app too —
  // same .ics builder the confirmation email attaches.
  app.get('/appointments/:id/ics', async (req, reply) => {
    req.requireRole('viewer');
    const { id } = req.params as { id: string };
    const row = await req.db((q) => q.one<{
      title: string; notes: string | null; starts_at: Date; ends_at: Date; ics_uid: string;
    }>(
      `SELECT title, notes, starts_at, ends_at, ics_uid FROM appointments WHERE id = $1`,
      [id],
    ));
    if (!row) throw new HttpError(404, 'Appointment not found', 'not_found');
    const org = await req.db((q) => q.one<{ name: string }>(
      `SELECT name FROM organizations WHERE id = app.current_org()`,
    ));
    const ics = buildIcsEvent({
      uid: row.ics_uid, title: row.title, description: row.notes ?? undefined,
      startsAt: row.starts_at, endsAt: row.ends_at,
      organizerEmail: process.env.EMAIL_FROM_ADDRESS || 'no-reply@venturelyx.com',
      organizerName: org?.name ?? 'Venturelyx',
    });
    reply.header('content-type', 'text/calendar; charset=utf-8');
    reply.header('content-disposition', 'attachment; filename="appointment.ics"');
    return ics;
  });
}
