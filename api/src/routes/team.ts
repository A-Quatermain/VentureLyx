/**
 * Venturelyx :: Settings → Team — list/manage members and pending invites.
 *
 * Invite creation itself lives in routes/auth.ts (/auth/invites, already
 * tested and shipped) — this file only adds what was missing around it:
 * listing, resend/revoke, role changes, and member removal.
 *
 * Ownership guard, applied uniformly to role changes and removal: an
 * 'owner' can only be acted on by another 'owner' (an admin can't demote
 * or remove one), and the last remaining owner can never be demoted or
 * removed — an org must always keep at least one. Promoting someone TO
 * owner isn't offered here, matching /auth/invites' own role enum (which
 * also excludes 'owner') — ownership transfer is sensitive enough to
 * deserve its own explicit flow, not a line in a role dropdown.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, hashToken, newSessionToken } from '../lib/auth.js';
import { sendEmail } from '../lib/email.js';
import { orgInviteEmail } from '../lib/emailTemplates.js';
import { HttpError } from '../plugins/context.js';

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';
const INVITE_TOKEN_TTL_DAYS = 7;

const assignableRole = z.enum(['admin', 'manager', 'staff', 'viewer']);

export default async function teamRoutes(app: FastifyInstance) {
  app.get('/team/members', async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows<{
        id: string; user_id: string; email: string; full_name: string | null;
        role: string; accepted_at: string | null; created_at: string;
      }>(
        `SELECT m.id, m.user_id, u.email, u.full_name, m.role, m.accepted_at, m.created_at
           FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.org_id = $1
          ORDER BY (m.role = 'owner') DESC, u.full_name, u.email`,
        [req.ctx.orgId],
      ),
    );
  });

  app.get('/team/invites', async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows<{
        id: string; email: string; role: string; expires_at: string;
        created_at: string; invited_by_name: string | null;
      }>(
        `SELECT i.id, i.email, i.role, i.expires_at, i.created_at, u.full_name AS invited_by_name
           FROM org_invites i LEFT JOIN users u ON u.id = i.invited_by
          WHERE i.org_id = $1 AND i.accepted_at IS NULL
          ORDER BY i.created_at DESC`,
        [req.ctx.orgId],
      ),
    );
  });

  app.post('/team/invites/:id/resend', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    await req.db(async (q) => {
      const invite = await q.one<{ email: string; role: string }>(
        `SELECT email, role FROM org_invites WHERE id = $1 AND org_id = $2 AND accepted_at IS NULL`,
        [id, req.ctx.orgId],
      );
      if (!invite) throw new HttpError(404, 'Invite not found', 'not_found');

      const org = await q.one<{ name: string }>(`SELECT name FROM organizations WHERE id = $1`, [req.ctx.orgId]);
      const token = newSessionToken();
      await q.exec(
        `UPDATE org_invites SET token_hash = $2, expires_at = now() + ($3 || ' days')::interval, created_at = now()
          WHERE id = $1`,
        [id, hashToken(token), INVITE_TOKEN_TTL_DAYS],
      );
      const { subject, html, text } = orgInviteEmail(
        org!.name, sess.full_name, `${APP_BASE_URL}/invite/accept?token=${token}`,
      );
      await sendEmail(q, { to: invite.email, subject, html, text, template: 'org_invite', orgId: req.ctx.orgId! });
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'team.invite_resent', ip: req.ip,
        entityType: 'org_invites', entityId: id, diff: { email: invite.email },
      });
    });
    return { ok: true };
  });

  app.post('/team/invites/:id/revoke', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    await req.db(async (q) => {
      const invite = await q.one<{ email: string; role: string }>(
        `DELETE FROM org_invites WHERE id = $1 AND org_id = $2 AND accepted_at IS NULL
          RETURNING email, role`,
        [id, req.ctx.orgId],
      );
      if (!invite) throw new HttpError(404, 'Invite not found', 'not_found');
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'team.invite_revoked', ip: req.ip,
        entityType: 'org_invites', entityId: id, diff: { email: invite.email, role: invite.role },
      });
    });
    return { ok: true };
  });

  app.patch('/team/members/:id', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ role: assignableRole }).parse(req.body);

    await req.db(async (q) => {
      const target = await q.one<{ user_id: string; role: string }>(
        `SELECT user_id, role FROM memberships WHERE id = $1 AND org_id = $2`,
        [id, req.ctx.orgId],
      );
      if (!target) throw new HttpError(404, 'Member not found', 'not_found');

      if (target.role === 'owner') {
        if (req.role !== 'owner') throw new HttpError(403, 'Only an owner can change another owner', 'forbidden');
        const owners = await q.one<{ n: number }>(
          `SELECT count(*)::int AS n FROM memberships WHERE org_id = $1 AND role = 'owner'`,
          [req.ctx.orgId],
        );
        if ((owners?.n ?? 0) <= 1) {
          throw new HttpError(400, 'An org must always have at least one owner', 'last_owner');
        }
      }

      await q.exec(`UPDATE memberships SET role = $2 WHERE id = $1`, [id, body.role]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'team.role_changed', ip: req.ip,
        entityType: 'memberships', entityId: id, diff: { from: target.role, to: body.role },
      });
    });
    return { ok: true };
  });

  app.delete('/team/members/:id', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    await req.db(async (q) => {
      const target = await q.one<{ user_id: string; role: string; email: string }>(
        `SELECT m.user_id, m.role, u.email FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.id = $1 AND m.org_id = $2`,
        [id, req.ctx.orgId],
      );
      if (!target) throw new HttpError(404, 'Member not found', 'not_found');
      if (target.user_id === sess.user_id) {
        throw new HttpError(400, 'You cannot remove yourself from the team', 'self_removal');
      }
      if (target.role === 'owner') {
        if (req.role !== 'owner') throw new HttpError(403, 'Only an owner can remove another owner', 'forbidden');
        const owners = await q.one<{ n: number }>(
          `SELECT count(*)::int AS n FROM memberships WHERE org_id = $1 AND role = 'owner'`,
          [req.ctx.orgId],
        );
        if ((owners?.n ?? 0) <= 1) {
          throw new HttpError(400, 'An org must always have at least one owner', 'last_owner');
        }
      }

      await q.exec(`DELETE FROM memberships WHERE id = $1`, [id]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'team.member_removed', ip: req.ip,
        entityType: 'memberships', entityId: id, diff: { email: target.email, role: target.role },
      });
    });
    return { ok: true };
  });
}
