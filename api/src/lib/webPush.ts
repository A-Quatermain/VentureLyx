/**
 * Venturelyx :: opt-in web push (Part 5 of the 2026-12-24 brief) — new
 * lead, high-value lead, and actions waiting for approval.
 *
 * Dormant until VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY are configured, same
 * "exists but does nothing" posture as lib/turnstile.ts: every route
 * here works with no env vars set, sendPushToOrgUsers just never has
 * anything to send. Generate a real pair with
 * `node -e "console.log(require('web-push').generateVAPIDKeys())"` and
 * set them (plus VAPID_SUBJECT, a mailto: or https: contact URL the
 * push services may use to reach the sender) — never guessed or
 * auto-generated at boot, since a key that silently regenerates on
 * every deploy would invalidate every existing subscription.
 */
// web-push is CJS-only with no default export (just a handful of named
// `exports.x = ...` functions) — a default import type-checks under
// esModuleInterop but throws at runtime under Node's native ESM loader,
// which this package (package.json "type": "module") actually uses.
import * as webpush from 'web-push';
import { withPlatform } from './db.js';

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT ?? 'mailto:support@venturelyx.com';

export const PUSH_CONFIGURED = !!(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);

if (PUSH_CONFIGURED) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
} else {
  console.warn('VAPID keys not configured — web push is dormant (subscribe/preferences routes work, nothing ever sends)');
}

export function getVapidPublicKey(): string | null {
  return PUSH_CONFIGURED ? VAPID_PUBLIC_KEY! : null;
}

export type PushKind = 'new_lead' | 'high_value_lead' | 'approval_pending';

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

// Static, one query per kind — never built by interpolating a column
// name, even though every value here is internal-only.
const SUBSCRIBERS_QUERY: Record<PushKind, string> = {
  new_lead: `SELECT id, endpoint, p256dh, auth_key FROM push_subscriptions WHERE org_id = $1 AND notify_new_lead = true`,
  high_value_lead: `SELECT id, endpoint, p256dh, auth_key FROM push_subscriptions WHERE org_id = $1 AND notify_high_value_lead = true`,
  approval_pending: `SELECT id, endpoint, p256dh, auth_key FROM push_subscriptions WHERE org_id = $1 AND notify_approval_pending = true`,
};

// Always its own withPlatform call, never the caller's tenant-scoped q
// — fanning a notification out to every org member who opted in is a
// cross-member read by nature (075_push_notifications.sql's own
// push_subscriptions_self policy deliberately restricts a normal
// member to their own row, exactly so the app's regular per-org routes
// can't leak one person's push endpoint/keys to a co-worker). The
// real callers here (lib/leadAlert.ts, lib/buildActions.ts's morning
// digest) run under withTenant({isStaff:false}) per the brief's own
// "never isStaff for per-org work" rule, which this policy would
// otherwise block entirely for exactly this reason — every query
// below is still explicitly filtered to the one orgId passed in, same
// "withPlatform + explicit org filter" shape routes/operateIntake.ts
// and routes/publicForms.ts already use for the same kind of
// no-single-user, acting-for-the-whole-org operation.
export async function sendPushToOrgUsers(orgId: string, kind: PushKind, payload: PushPayload): Promise<void> {
  if (!PUSH_CONFIGURED) return;

  await withPlatform(async (q) => {
    const subs = await q.rows<{ id: string; endpoint: string; p256dh: string; auth_key: string }>(
      SUBSCRIBERS_QUERY[kind], [orgId],
    );
    if (subs.length === 0) return;

    await Promise.all(subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
          JSON.stringify(payload),
        );
        await q.exec(`UPDATE push_subscriptions SET last_used_at = now() WHERE id = $1`, [sub.id]);
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        // web-push's own docs: 404/410 means the browser/OS has
        // permanently dropped this subscription (uninstalled, permission
        // revoked, storage cleared) — the signal to stop trying, not a
        // transient failure worth logging as one.
        if (statusCode === 404 || statusCode === 410) {
          await q.exec(`DELETE FROM push_subscriptions WHERE id = $1`, [sub.id]);
        } else {
          console.error(`web push send failed (org ${orgId}, kind ${kind}):`, err);
        }
      }
    }));
  });
}
