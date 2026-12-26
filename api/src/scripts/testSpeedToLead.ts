/**
 * Venturelyx :: speed-to-lead (docs/specs/speed-to-lead.md) — repeatable
 * smoke test.
 *
 *   node dist/scripts/testSpeedToLead.js
 *
 * Same convention as testOperateIntake.ts: real HTTP against the real
 * Bearer-key /operate/intake route (the one real trigger for the owner
 * alert and auto-reply), and direct withTenant calls for the
 * session-cookie-authenticated bits (sms-draft-opened, start-working,
 * settings) — same reason testLeadSourceSearch.ts does the same for its
 * own session-gated routes: a standalone script can't easily drive those
 * through Fastify. Two disposable test orgs, torn down at the end, never
 * touching a real org. Mail sends go to @smoketest.example and are
 * expected to FAIL delivery in this environment (no real SMTP) — this
 * only checks that a send was attempted and logged, not that it reached
 * an inbox.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, withTenant, shutdown, type Querier } from '../lib/db.js';
import { hashIntakeKey } from '../routes/operateIntake.js';
import { recordFirstResponse } from '../lib/leadResponse.js';

const BASE_URL = process.env.OPERATE_INTAKE_TEST_BASE_URL ?? 'http://127.0.0.1:3000/v1';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function createTestOrg(q: Querier, name: string): Promise<string> {
  const org = await q.one<{ id: string }>(
    `INSERT INTO organizations (slug, name, status, modules)
     VALUES ($1, $2, 'active', '{"operate": true}'::jsonb) RETURNING id`,
    [`test-${randomBytes(4).toString('hex')}`, name],
  );
  return org!.id;
}

async function createOwner(q: Querier, orgId: string, email: string): Promise<string> {
  const user = await q.one<{ id: string }>(
    `INSERT INTO users (email, full_name, password_hash) VALUES ($1, 'Smoke Owner', 'x') RETURNING id`,
    [email],
  );
  await q.exec(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')`, [orgId, user!.id]);
  return user!.id;
}

async function createIntakeKey(q: Querier, orgId: string, label: string): Promise<string> {
  const rawKey = `vxik_${randomBytes(24).toString('base64url')}`;
  await q.exec(
    `INSERT INTO operate_intake_keys (org_id, key_hash, key_prefix, label) VALUES ($1,$2,$3,$4)`,
    [orgId, hashIntakeKey(rawKey), rawKey.slice(0, 12), label],
  );
  return rawKey;
}

async function post(key: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${BASE_URL}/operate/intake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { status: res.status, json };
}

async function emailLogCount(q: Querier, orgId: string, template: string, to: string): Promise<number> {
  const row = await q.one<{ n: string }>(
    `SELECT count(*)::text AS n FROM email_log WHERE org_id = $1 AND template = $2 AND to_address = $3`,
    [orgId, template, to],
  );
  return Number(row?.n ?? '0');
}

async function main() {
  console.log(`Speed-to-lead smoke test — ${BASE_URL}\n`);

  const ownerEmail = `owner-${randomBytes(4).toString('hex')}@smoketest.example`;
  const { orgId, key } = await withPlatform(async (q) => {
    const orgId = await createTestOrg(q, 'Speed-to-Lead Test Org');
    await createOwner(q, orgId, ownerEmail);
    const key = await createIntakeKey(q, orgId, 'smoke-test');
    return { orgId, key };
  });

  try {
    // 1. Default settings: instant alerts ON, auto-reply OFF.
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const row = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      check('default settings: no lead_alerts_enabled key means ON', row?.settings?.lead_alerts_enabled === undefined);
      check('default settings: no lead_auto_reply_enabled key means OFF', row?.settings?.lead_auto_reply_enabled === undefined);
    });

    // 2. A fresh inbound lead with auto-reply still OFF: owner alert fires,
    // auto-reply does not, first_response_at stays null.
    const leadEmail1 = `lead1-${randomBytes(4).toString('hex')}@smoketest.example`;
    const ref1 = `smoke-${randomBytes(4).toString('hex')}`;
    const r1 = await post(key, { name: 'Jane Smoke', email: leadEmail1, reference: ref1, phone: '555-010-0001', details: { message: 'Need a quote' } });
    check('intake -> 201', r1.status === 201, `got ${r1.status}`);
    await new Promise((r) => setTimeout(r, 300)); // alert/auto-reply run after the transaction, not awaited by the response

    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const alertCount = await emailLogCount(q, orgId, 'lead_owner_alert', ownerEmail);
      check('owner alert attempted when auto-reply is off', alertCount === 1, `count=${alertCount}`);
      const autoReplyCount = await emailLogCount(q, orgId, 'lead_auto_reply', leadEmail1);
      check('no auto-reply sent while the org setting is off', autoReplyCount === 0, `count=${autoReplyCount}`);
      const party = await q.one<{ first_response_at: string | null; response_source: string | null }>(
        `SELECT first_response_at, response_source FROM parties WHERE id = $1`, [r1.json.party_id],
      );
      check('first_response_at still null (nothing has responded yet)', party?.first_response_at == null);
    });

    // 3. Turn auto-reply on, with the default template, and submit a second lead.
    await withTenant({ orgId, userId: null, isStaff: false }, (q) =>
      q.exec(
        `UPDATE organizations SET settings = settings || '{"lead_auto_reply_enabled": true}'::jsonb
          WHERE id = app.current_org()`,
      ),
    );
    const leadEmail2 = `lead2-${randomBytes(4).toString('hex')}@smoketest.example`;
    const ref2 = `smoke-${randomBytes(4).toString('hex')}`;
    const r2 = await post(key, { name: 'Alex Smoke', email: leadEmail2, reference: ref2 });
    check('second intake -> 201', r2.status === 201, `got ${r2.status}`);
    await new Promise((r) => setTimeout(r, 300));

    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const autoReplyCount = await emailLogCount(q, orgId, 'lead_auto_reply', leadEmail2);
      check('auto-reply attempted once auto-reply is on', autoReplyCount === 1, `count=${autoReplyCount}`);
      const party = await q.one<{ first_response_at: string | null; response_source: string | null }>(
        `SELECT first_response_at, response_source FROM parties WHERE id = $1`, [r2.json.party_id],
      );
      check('first_response_at set by the auto-reply', party?.first_response_at != null);
      check('response_source = email_sent', party?.response_source === 'email_sent', String(party?.response_source));
    });

    // 4. Same lead email again (new reference, new submission): must NOT
    // auto-reply a second time within 24h, per org, per address.
    const ref2b = `smoke-${randomBytes(4).toString('hex')}`;
    const r2b = await post(key, { name: 'Alex Smoke Again', email: leadEmail2, reference: ref2b });
    check('repeat-email intake -> 201 (still a real new lead/reference)', r2b.status === 201, `got ${r2b.status}`);
    await new Promise((r) => setTimeout(r, 300));
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const autoReplyCount = await emailLogCount(q, orgId, 'lead_auto_reply', leadEmail2);
      check('still only one auto-reply in 24h for the same address', autoReplyCount === 1, `count=${autoReplyCount}`);
    });

    // 5. Honeypot filled in: owner alert still fires, auto-reply does not.
    const leadEmail3 = `lead3-${randomBytes(4).toString('hex')}@smoketest.example`;
    const ref3 = `smoke-${randomBytes(4).toString('hex')}`;
    const r3 = await post(key, { name: 'Bot Smoke', email: leadEmail3, reference: ref3, honeypot: 'filled-in-by-a-bot' });
    check('honeypot-filled intake still -> 201 (the lead itself is still recorded)', r3.status === 201, `got ${r3.status}`);
    await new Promise((r) => setTimeout(r, 300));
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const autoReplyCount = await emailLogCount(q, orgId, 'lead_auto_reply', leadEmail3);
      check('no auto-reply when honeypot is filled in', autoReplyCount === 0, `count=${autoReplyCount}`);
      const alertCount = await emailLogCount(q, orgId, 'lead_owner_alert', ownerEmail);
      // One per created submission so far: lead1, lead2, lead2b (repeat
      // email, still a new reference/submission), lead3 (honeypot).
      check('owner still gets alerted even on a honeypot hit (owner judges it)', alertCount === 4, `count=${alertCount}`);
    });

    // 6. SMS draft opened — records response_source without ever sending anything.
    await withTenant({ orgId, userId: null, isStaff: false }, (q) => recordFirstResponse(q, r1.json.party_id as string, 'sms_draft_opened'));
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const party = await q.one<{ response_source: string | null }>(`SELECT response_source FROM parties WHERE id = $1`, [r1.json.party_id]);
      check('sms_draft_opened recorded on lead 1', party?.response_source === 'sms_draft_opened', String(party?.response_source));
    });

    // 7. Idempotency: a second response signal on an already-responded
    // lead must NOT overwrite the first one's source.
    await withTenant({ orgId, userId: null, isStaff: false }, (q) => recordFirstResponse(q, r1.json.party_id as string, 'marked_contacted'));
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const party = await q.one<{ response_source: string | null }>(`SELECT response_source FROM parties WHERE id = $1`, [r1.json.party_id]);
      check('first response wins — still sms_draft_opened, not overwritten', party?.response_source === 'sms_draft_opened', String(party?.response_source));
    });

    // 8. Health score inputs: median + waiting count over the trailing 30 days.
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      const stats = await q.one<{ median_minutes: string | null; responded_30d: number; waiting_over_15m: number }>(
        `SELECT
           (SELECT percentile_cont(0.5) WITHIN GROUP (
              ORDER BY EXTRACT(EPOCH FROM (first_response_at - first_seen_at)) / 60
            ) FROM parties
             WHERE is_lead AND deleted_at IS NULL AND first_response_at IS NOT NULL
               AND first_seen_at >= now() - interval '30 days')::text AS median_minutes,
           (SELECT count(*) FROM parties
             WHERE is_lead AND deleted_at IS NULL AND first_response_at IS NOT NULL
               AND first_seen_at >= now() - interval '30 days')::int AS responded_30d,
           (SELECT count(*) FROM parties
             WHERE is_lead AND deleted_at IS NULL AND first_response_at IS NULL
               AND first_seen_at >= now() - interval '30 days'
               AND first_seen_at < now() - interval '15 minutes')::int AS waiting_over_15m`,
      );
      // lead1 (sms_draft_opened in step 6) and lead2 (email_sent in step 3)
      // have responded — lead2b is the SAME party as lead2 (same email),
      // not a third one, and lead3 (honeypot) never got a response.
      check('2 distinct leads have responded in the 30-day window', stats?.responded_30d === 2, `got ${stats?.responded_30d}`);
      check('none are old enough yet to count as waiting past 15m', stats?.waiting_over_15m === 0, `got ${stats?.waiting_over_15m}`);
    });
  } finally {
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [orgId]));
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

// Explicit exit: importing the route opens a Redis connection that would
// otherwise keep the process alive forever.
main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
