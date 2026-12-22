/**
 * Venturelyx :: shared organization-delete logic.
 *
 * Pulled out of routes/admin.ts's POST /admin/organizations/:id/delete so
 * a server-side script (a staff member stuck without a working UI
 * button, say) runs the exact same code path — same guardrails, same
 * audit entry shape — rather than a hand-rolled duplicate that could
 * drift from the real route.
 */
import type { Querier } from './db.js';
import { HttpError } from '../plugins/context.js';

export interface DeleteOrgActor {
  /** Null for a server-side script run with no staff session behind it —
   *  never fabricate a user id to make the audit row look like it came
   *  from a real staff action it didn't. */
  actorUserId: string | null;
  actorType: string;
  /** Free-text context for the audit row when there's no real staff user
   *  id to attach — e.g. "server-side script, UI delete button stuck". */
  actorLabel: string | null;
  ip: string | null;
}

export interface DeleteOrgResult {
  deletedOrgId: string;
  rowCounts: Record<string, number>;
  orphanedUserIds: string[];
  stripeCustomerId: string | null;
}

/** Null return means "no such org" — the HTTP route maps that to
 *  reply.callNotFound(); a script caller just reports it directly.
 *  Throws HttpError for the slug-mismatch and active-subscription
 *  refusals, same as every other validation failure in this app.
 *
 *  Deliberately does NOT filter on deleted_at: this is also the final
 *  hard-purge step for the owner-facing 30-day soft-delete grace period
 *  (api/src/scripts/purgeDeletedOrgs.ts), whose entire job is to purge
 *  orgs that already have deleted_at set. The staff admin route this was
 *  pulled out of is the other caller — an org deleted there has never
 *  had deleted_at touched at all, so this never changes that path's
 *  behavior either way. */
export async function deleteOrganization(
  q: Querier, orgId: string, confirmSlug: string, actor: DeleteOrgActor,
): Promise<DeleteOrgResult | null> {
  const org = await q.one<{ id: string; name: string; slug: string }>(
    `SELECT id, name, slug FROM organizations WHERE id = $1`,
    [orgId],
  );
  if (!org) return null;

  if (confirmSlug !== org.slug) {
    throw new HttpError(400, `Confirmation slug didn't match this org's slug ("${org.slug}")`, 'slug_mismatch');
  }

  const activeSub = await q.one(
    `SELECT 1 FROM billing_subscriptions WHERE org_id = $1 AND status IN ('active', 'trialing')`,
    [orgId],
  );
  if (activeSub) {
    throw new HttpError(
      409, 'This org has an active or trialing Stripe subscription — cancel it in Stripe first', 'active_subscription',
    );
  }

  const stripeCustomer = await q.one<{ stripe_customer_id: string }>(
    `SELECT stripe_customer_id FROM billing_customers WHERE org_id = $1`, [orgId],
  );
  const members = await q.rows<{ user_id: string }>(`SELECT user_id FROM memberships WHERE org_id = $1`, [orgId]);

  // Every table with an org_id column, counted before the delete — same
  // approach as a manual audit, just automatic. table_name comes from the
  // Postgres catalog, never request input.
  const tables = await q.rows<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE column_name = 'org_id' AND table_schema = 'public' ORDER BY table_name`,
  );
  const rowCounts: Record<string, number> = {};
  for (const { table_name } of tables) {
    const countRow = await q.one<{ n: string }>(`SELECT count(*)::text AS n FROM "${table_name}" WHERE org_id = $1`, [orgId]);
    const n = Number(countRow!.n);
    if (n > 0) rowCounts[table_name] = n;
  }

  // Same org_id-NULL convention auditAdmin() uses — the row has to
  // survive the DELETE FROM organizations a few lines down, which would
  // cascade it away if it carried this org's own id.
  await q.exec(
    `INSERT INTO audit_log (org_id, actor_user, actor_type, actor_label, action, staff_mode, ip, diff)
     VALUES (NULL, $1, $2, $3, 'admin.organization.delete', true, $4, $5::jsonb)`,
    [
      actor.actorUserId, actor.actorType, actor.actorLabel, actor.ip,
      JSON.stringify({
        org_id: orgId, org_name: org.name, org_slug: org.slug, row_counts: rowCounts,
        member_user_ids: members.map((m) => m.user_id), stripe_customer_id: stripeCustomer?.stripe_customer_id ?? null,
      }),
    ],
  );

  await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgId]);

  return {
    deletedOrgId: orgId,
    rowCounts,
    orphanedUserIds: members.map((m) => m.user_id),
    stripeCustomerId: stripeCustomer?.stripe_customer_id ?? null,
  };
}
