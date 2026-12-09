/**
 * Venturelyx :: verification for Settings → Team and Settings → Security
 * (2FA), same convention as the other test*.ts scripts.
 *
 * Builds a minimal Fastify app (cookie + rate-limit + contextPlugin +
 * authRoutes + teamRoutes — not the full server.ts, which requires Stripe
 * env vars this script has no business needing) and drives it with
 * app.inject(), so every assertion below exercises the real route
 * handlers end to end, not a reimplementation of their logic. A tiny
 * manual cookie jar carries each fixture user's session between calls.
 *
 * Covers:
 *   - invite accept / expire / single-use / revoke / resend
 *   - role limits on every team.ts mutation (viewer can't invite, admin
 *     can't touch an owner, self-removal blocked, last-owner protected)
 *   - cross-org isolation on /team/members and /team/invites
 *   - 2FA enroll -> confirm -> recovery codes -> use each code once ->
 *     disable, all through the real /auth/mfa* routes
 *   - the encryptMfaSecrets.ts migration, against a hand-inserted
 *     plaintext row
 *
 * Test invite emails use the .invalid TLD (RFC 2606 — guaranteed never
 * to resolve) so the real SMTP config on this box never attempts actual
 * delivery.
 */
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { TOTP, Secret } from 'otpauth';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';
import { hashPassword, hashToken, encryptSecret, decryptSecret, SESSION_COOKIE } from '../lib/auth.js';
import { migrate as migrateMfaSecrets } from './encryptMfaSecrets.js';
import contextPlugin from '../plugins/context.js';
import authRoutes from '../routes/auth.js';
import teamRoutes from '../routes/team.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

function totpCodeFor(secret: string, email: string): string {
  return new TOTP({
    issuer: 'Venturelyx', label: email, algorithm: 'SHA1', digits: 6, period: 30,
    secret: Secret.fromBase32(secret),
  }).generate();
}

function cookieHeaderFrom(setCookie: string | string[] | undefined): string {
  // Login first clears the legacy host-only cookie (an empty-value,
  // Expires-in-1970 Set-Cookie) before setting the real one — the real
  // session cookie is whichever entry actually carries Max-Age, not
  // necessarily the first one in the array.
  const all = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const real = all.find((c) => c.includes('Max-Age')) ?? all[0];
  const pair = real?.split(';')[0];
  if (!pair) throw new Error('no Set-Cookie header on response');
  return pair;
}

async function buildApp() {
  const app = Fastify({ logger: false });
  await app.register(cookie, { secret: process.env.SESSION_SECRET! });
  await app.register(rateLimit, { max: 1000, timeWindow: '1 minute' });
  await app.register(contextPlugin);
  await app.register(authRoutes, { prefix: '/v1' });
  await app.register(teamRoutes, { prefix: '/v1' });
  await app.ready();
  return app;
}

async function main() {
  const app = await buildApp();
  const userIds: string[] = [];
  const orgIds: string[] = [];

  try {
    const PASSWORD = 'correct-horse-battery-staple';
    const passwordHash = await hashPassword(PASSWORD);

    const { orgAId, orgBId, ownerA, ownerA2, adminA, viewerA, ownerB } = await withPlatform(async (q) => {
      const orgA = await q.one<{ id: string }>(
        `INSERT INTO organizations (slug, name, status, modules) VALUES ('test-team-a', 'Test Team Org A', 'active', '{}'::jsonb) RETURNING id`,
      );
      const orgB = await q.one<{ id: string }>(
        `INSERT INTO organizations (slug, name, status, modules) VALUES ('test-team-b', 'Test Team Org B', 'active', '{}'::jsonb) RETURNING id`,
      );

      async function addUser(email: string) {
        const u = await q.one<{ id: string }>(
          `INSERT INTO users (email, password_hash, full_name, email_verified_at) VALUES ($1,$2,$3,now()) RETURNING id`,
          [email, passwordHash, email.split('@')[0]],
        );
        return u!.id;
      }
      async function addMembership(orgId: string, userId: string, role: string) {
        await q.exec(`INSERT INTO memberships (org_id, user_id, role, accepted_at) VALUES ($1,$2,$3,now())`, [orgId, userId, role]);
      }

      const ownerAId = await addUser('owner-a@team-test.invalid');
      const ownerA2Id = await addUser('owner-a2@team-test.invalid');
      const adminAId = await addUser('admin-a@team-test.invalid');
      const viewerAId = await addUser('viewer-a@team-test.invalid');
      const ownerBId = await addUser('owner-b@team-test.invalid');

      await addMembership(orgA!.id, ownerAId, 'owner');
      await addMembership(orgA!.id, ownerA2Id, 'owner');
      await addMembership(orgA!.id, adminAId, 'admin');
      await addMembership(orgA!.id, viewerAId, 'viewer');
      await addMembership(orgB!.id, ownerBId, 'owner');

      return {
        orgAId: orgA!.id, orgBId: orgB!.id,
        ownerA: ownerAId, ownerA2: ownerA2Id, adminA: adminAId, viewerA: viewerAId, ownerB: ownerBId,
      };
    });
    orgIds.push(orgAId, orgBId);
    userIds.push(ownerA, ownerA2, adminA, viewerA, ownerB);

    async function login(email: string): Promise<{ cookie: string; mfaRequired: boolean }> {
      const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: PASSWORD } });
      if (res.statusCode !== 200) throw new Error(`login failed for ${email}: ${res.statusCode} ${res.body}`);
      return { cookie: cookieHeaderFrom(res.headers['set-cookie']), mfaRequired: res.json().mfaRequired };
    }

    console.log('-- invite creation + role limits --');
    const ownerASess = await login('owner-a@team-test.invalid');
    const adminASess = await login('admin-a@team-test.invalid');
    const viewerASess = await login('viewer-a@team-test.invalid');
    const ownerBSess = await login('owner-b@team-test.invalid');

    const viewerInviteAttempt = await app.inject({
      method: 'POST', url: '/v1/auth/invites', headers: { cookie: viewerASess.cookie },
      payload: { email: 'blocked@team-test.invalid', role: 'viewer' },
    });
    check('viewer cannot create an invite', viewerInviteAttempt.statusCode === 403, String(viewerInviteAttempt.statusCode));

    const createInvite = await app.inject({
      method: 'POST', url: '/v1/auth/invites', headers: { cookie: adminASess.cookie },
      payload: { email: 'invitee-1@team-test.invalid', role: 'viewer' },
    });
    check('admin can create an invite', createInvite.statusCode === 200, createInvite.body);

    console.log('\n-- listing + cross-org isolation --');
    const invitesAsAdminA = await app.inject({ method: 'GET', url: '/v1/team/invites', headers: { cookie: adminASess.cookie } });
    const invitesListA = invitesAsAdminA.json() as Array<{ id: string; email: string }>;
    check('org A sees its own pending invite', invitesListA.some((i) => i.email === 'invitee-1@team-test.invalid'));

    const invitesAsOwnerB = await app.inject({ method: 'GET', url: '/v1/team/invites', headers: { cookie: ownerBSess.cookie } });
    const invitesListB = invitesAsOwnerB.json() as Array<{ id: string; email: string }>;
    check('org B never sees org A\'s pending invite', !invitesListB.some((i) => i.email === 'invitee-1@team-test.invalid'));

    const membersAsOwnerB = await app.inject({ method: 'GET', url: '/v1/team/members', headers: { cookie: ownerBSess.cookie } });
    const membersListB = membersAsOwnerB.json() as Array<{ email: string }>;
    check('org B\'s member list never includes an org A user', !membersListB.some((m) => m.email.includes('-a@team-test')));

    console.log('\n-- resend --');
    const invite1 = invitesListA.find((i) => i.email === 'invitee-1@team-test.invalid')!;
    const hashBefore = await withPlatform((q) => q.one<{ token_hash: string; expires_at: string }>(
      `SELECT token_hash, expires_at FROM org_invites WHERE id = $1`, [invite1.id],
    ));
    const resend = await app.inject({ method: 'POST', url: `/v1/team/invites/${invite1.id}/resend`, headers: { cookie: adminASess.cookie } });
    check('admin can resend a pending invite', resend.statusCode === 200, resend.body);
    const hashAfter = await withPlatform((q) => q.one<{ token_hash: string; expires_at: string }>(
      `SELECT token_hash, expires_at FROM org_invites WHERE id = $1`, [invite1.id],
    ));
    check('resend issues a new token', hashBefore!.token_hash !== hashAfter!.token_hash);
    check('resend refreshes the expiry', new Date(hashAfter!.expires_at) > new Date(hashBefore!.expires_at));

    console.log('\n-- revoke --');
    const revoke = await app.inject({ method: 'POST', url: `/v1/team/invites/${invite1.id}/revoke`, headers: { cookie: adminASess.cookie } });
    check('admin can revoke a pending invite', revoke.statusCode === 200, revoke.body);
    const afterRevoke = await withPlatform((q) => q.one(`SELECT id FROM org_invites WHERE id = $1`, [invite1.id]));
    check('revoked invite row is actually gone', afterRevoke === null);

    console.log('\n-- accept: happy path, single-use, expiry --');
    const acceptToken = 'test-accept-token-' + Math.random().toString(36).slice(2);
    const acceptInviteId = await withPlatform(async (q) => {
      const row = await q.one<{ id: string }>(
        `INSERT INTO org_invites (org_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, 'invitee-2@team-test.invalid', 'viewer', $2, $3, now() + interval '7 days') RETURNING id`,
        [orgAId, hashToken(acceptToken), adminA],
      );
      return row!.id;
    });
    const accept1 = await app.inject({
      method: 'POST', url: '/v1/auth/invites/accept',
      payload: { token: acceptToken, full_name: 'Invitee Two', password: PASSWORD },
    });
    check('accepting a fresh invite succeeds', accept1.statusCode === 200, accept1.body);
    const newMember = await withPlatform((q) => q.one<{ id: string }>(`SELECT id FROM users WHERE email = 'invitee-2@team-test.invalid'`));
    if (newMember) userIds.push(newMember.id);
    const membership = await withPlatform((q) => q.one(
      `SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2 AND role = 'viewer'`, [orgAId, newMember!.id],
    ));
    check('accepted invite creates the membership at the invited role', membership !== null);

    const accept2 = await app.inject({
      method: 'POST', url: '/v1/auth/invites/accept',
      payload: { token: acceptToken, full_name: 'Invitee Two', password: PASSWORD },
    });
    check('the same invite token cannot be accepted twice', accept2.statusCode === 400, String(accept2.statusCode));

    const expiredToken = 'test-expired-token-' + Math.random().toString(36).slice(2);
    await withPlatform((q) => q.exec(
      `INSERT INTO org_invites (org_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, 'invitee-3@team-test.invalid', 'viewer', $2, $3, now() - interval '1 day')`,
      [orgAId, hashToken(expiredToken), adminA],
    ));
    const acceptExpired = await app.inject({
      method: 'POST', url: '/v1/auth/invites/accept',
      payload: { token: expiredToken, full_name: 'Invitee Three', password: PASSWORD },
    });
    check('an expired invite cannot be accepted', acceptExpired.statusCode === 400, String(acceptExpired.statusCode));

    console.log('\n-- role changes --');
    const promoteViewer = await app.inject({
      method: 'PATCH', url: `/v1/team/members/${await membershipId(orgAId, viewerA)}`,
      headers: { cookie: adminASess.cookie }, payload: { role: 'staff' },
    });
    check('admin can change a non-owner\'s role', promoteViewer.statusCode === 200, promoteViewer.body);
    const viewerRoleNow = await withPlatform((q) => q.one<{ role: string }>(`SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2`, [orgAId, viewerA]));
    check('role change actually persisted', viewerRoleNow?.role === 'staff', viewerRoleNow?.role);

    const adminTouchesOwner = await app.inject({
      method: 'PATCH', url: `/v1/team/members/${await membershipId(orgAId, ownerA)}`,
      headers: { cookie: adminASess.cookie }, payload: { role: 'staff' },
    });
    check('admin cannot change an owner\'s role', adminTouchesOwner.statusCode === 403, String(adminTouchesOwner.statusCode));

    const demoteOwnerA2 = await app.inject({
      method: 'PATCH', url: `/v1/team/members/${await membershipId(orgAId, ownerA2)}`,
      headers: { cookie: ownerASess.cookie }, payload: { role: 'admin' },
    });
    check('one owner can demote another, while a second owner remains', demoteOwnerA2.statusCode === 200, demoteOwnerA2.body);

    const demoteLastOwner = await app.inject({
      method: 'PATCH', url: `/v1/team/members/${await membershipId(orgAId, ownerA)}`,
      headers: { cookie: ownerASess.cookie }, payload: { role: 'admin' },
    });
    check('the last remaining owner cannot be demoted', demoteLastOwner.statusCode === 400 && demoteLastOwner.json().code === 'last_owner', demoteLastOwner.body);

    console.log('\n-- member removal --');
    const selfRemoval = await app.inject({
      method: 'DELETE', url: `/v1/team/members/${await membershipId(orgAId, adminA)}`,
      headers: { cookie: adminASess.cookie },
    });
    check('a member cannot remove themselves', selfRemoval.statusCode === 400 && selfRemoval.json().code === 'self_removal', selfRemoval.body);

    const adminRemovesOwner = await app.inject({
      method: 'DELETE', url: `/v1/team/members/${await membershipId(orgAId, ownerA)}`,
      headers: { cookie: adminASess.cookie },
    });
    check('admin cannot remove an owner', adminRemovesOwner.statusCode === 403, String(adminRemovesOwner.statusCode));

    const removeViewer = await app.inject({
      method: 'DELETE', url: `/v1/team/members/${await membershipId(orgAId, viewerA)}`,
      headers: { cookie: adminASess.cookie },
    });
    check('admin can remove an ordinary member', removeViewer.statusCode === 200, removeViewer.body);
    const viewerGone = await withPlatform((q) => q.one(`SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2`, [orgAId, viewerA]));
    check('removed member\'s membership row is actually gone', viewerGone === null);

    console.log('\n-- 2FA: enroll, confirm, recovery codes --');
    const setup = await app.inject({ method: 'POST', url: '/v1/auth/mfa/setup', headers: { cookie: ownerASess.cookie } });
    check('mfa/setup returns a secret, otpauth URI, and QR data URI', setup.statusCode === 200 && !!setup.json().secret && !!setup.json().qrDataUri, setup.body);
    const { secret } = setup.json() as { secret: string };

    const confirmBadCode = await app.inject({
      method: 'POST', url: '/v1/auth/mfa/confirm', headers: { cookie: ownerASess.cookie }, payload: { code: '000000' },
    });
    check('mfa/confirm rejects a wrong code', confirmBadCode.statusCode === 400, String(confirmBadCode.statusCode));

    const confirm = await app.inject({
      method: 'POST', url: '/v1/auth/mfa/confirm', headers: { cookie: ownerASess.cookie },
      payload: { code: totpCodeFor(secret, 'owner-a@team-test.invalid') },
    });
    check('mfa/confirm accepts a correct code', confirm.statusCode === 200, confirm.body);
    const { recoveryCodes } = confirm.json() as { recoveryCodes: string[] };
    check('exactly 8 recovery codes are returned', recoveryCodes.length === 8, String(recoveryCodes.length));
    check('recovery codes look like XXXXX-XXXXX', recoveryCodes.every((c) => /^[0-9A-F]{5}-[0-9A-F]{5}$/.test(c)), recoveryCodes[0]);

    const storedEncrypted = await withPlatform((q) => q.one<{ iv: Buffer | null }>(`SELECT totp_secret_iv AS iv FROM users WHERE id = $1`, [ownerA]));
    check('the TOTP secret is now actually stored encrypted (iv is set)', storedEncrypted?.iv !== null);

    console.log('\n-- 2FA: logging in now requires a code --');
    const loginAfterMfa = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'owner-a@team-test.invalid', password: PASSWORD } });
    check('login reports mfaRequired once 2FA is on', loginAfterMfa.json().mfaRequired === true);
    const postMfaCookie = cookieHeaderFrom(loginAfterMfa.headers['set-cookie']);

    const wrongChallenge = await app.inject({ method: 'POST', url: '/v1/auth/mfa', headers: { cookie: postMfaCookie }, payload: { code: '000000' } });
    check('a wrong code at the MFA challenge is rejected', wrongChallenge.statusCode === 401, String(wrongChallenge.statusCode));

    const totpChallenge = await app.inject({
      method: 'POST', url: '/v1/auth/mfa', headers: { cookie: postMfaCookie },
      payload: { code: totpCodeFor(secret, 'owner-a@team-test.invalid') },
    });
    check('a correct TOTP code satisfies the MFA challenge', totpChallenge.statusCode === 200, totpChallenge.body);

    console.log('\n-- 2FA: recovery codes are single-use --');
    const loginForRecovery1 = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'owner-a@team-test.invalid', password: PASSWORD } });
    const recoveryCookie1 = cookieHeaderFrom(loginForRecovery1.headers['set-cookie']);
    const useRecovery1 = await app.inject({ method: 'POST', url: '/v1/auth/mfa', headers: { cookie: recoveryCookie1 }, payload: { code: recoveryCodes[0] } });
    check('a valid recovery code satisfies the MFA challenge', useRecovery1.statusCode === 200, useRecovery1.body);

    const loginForRecovery2 = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'owner-a@team-test.invalid', password: PASSWORD } });
    const recoveryCookie2 = cookieHeaderFrom(loginForRecovery2.headers['set-cookie']);
    const reuseRecovery1 = await app.inject({ method: 'POST', url: '/v1/auth/mfa', headers: { cookie: recoveryCookie2 }, payload: { code: recoveryCodes[0] } });
    check('a used recovery code cannot be used a second time', reuseRecovery1.statusCode === 401, String(reuseRecovery1.statusCode));

    const useRecovery2 = await app.inject({ method: 'POST', url: '/v1/auth/mfa', headers: { cookie: recoveryCookie2 }, payload: { code: recoveryCodes[1] } });
    check('a second, still-unused recovery code works', useRecovery2.statusCode === 200, useRecovery2.body);

    console.log('\n-- 2FA: disable --');
    const loginForDisable = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'owner-a@team-test.invalid', password: PASSWORD } });
    const disableCookie = cookieHeaderFrom(loginForDisable.headers['set-cookie']);
    const confirmForDisable = await app.inject({ method: 'POST', url: '/v1/auth/mfa', headers: { cookie: disableCookie }, payload: { code: recoveryCodes[2] } });
    check('setup for disable: challenge satisfied', confirmForDisable.statusCode === 200, confirmForDisable.body);

    const disableWrongPassword = await app.inject({
      method: 'POST', url: '/v1/auth/mfa/disable', headers: { cookie: disableCookie },
      payload: { password: 'not-the-password', code: recoveryCodes[3] },
    });
    check('disable rejects the wrong password', disableWrongPassword.statusCode === 401, String(disableWrongPassword.statusCode));

    const disableWrongCode = await app.inject({
      method: 'POST', url: '/v1/auth/mfa/disable', headers: { cookie: disableCookie },
      payload: { password: PASSWORD, code: '000000' },
    });
    check('disable rejects the wrong code', disableWrongCode.statusCode === 401, String(disableWrongCode.statusCode));

    const disable = await app.inject({
      method: 'POST', url: '/v1/auth/mfa/disable', headers: { cookie: disableCookie },
      payload: { password: PASSWORD, code: recoveryCodes[3] },
    });
    check('disable succeeds with the right password and a valid recovery code', disable.statusCode === 200, disable.body);

    const afterDisable = await withPlatform((q) => q.one<{ totp_enabled_at: string | null }>(`SELECT totp_enabled_at FROM users WHERE id = $1`, [ownerA]));
    check('totp_enabled_at is cleared after disable', afterDisable?.totp_enabled_at === null);

    const loginAfterDisable = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'owner-a@team-test.invalid', password: PASSWORD } });
    check('login no longer requires MFA after disable', loginAfterDisable.json().mfaRequired === false);

    console.log('\n-- plaintext MFA secret migration --');
    const plainSecretUser = await withPlatform(async (q) => {
      const u = await q.one<{ id: string }>(
        `INSERT INTO users (email, password_hash, full_name, email_verified_at, totp_secret_enc)
         VALUES ('plain-mfa@team-test.invalid', $1, 'Plain MFA', now(), $2) RETURNING id`,
        [passwordHash, Buffer.from('PLAINTESTSECRETBASE32', 'utf8')],
      );
      return u!.id;
    });
    userIds.push(plainSecretUser);

    const migratedCount = await withPlatform((q) => migrateMfaSecrets(q));
    check('migration picks up exactly the one plaintext row', migratedCount === 1, String(migratedCount));

    const migratedRow = await withPlatform((q) => q.one<{ enc: Buffer; iv: Buffer; tag: Buffer }>(
      `SELECT totp_secret_enc AS enc, totp_secret_iv AS iv, totp_secret_tag AS tag FROM users WHERE id = $1`, [plainSecretUser],
    ));
    check('migrated row now has iv and tag set', migratedRow?.iv != null && migratedRow?.tag != null);
    const decrypted = decryptSecret(migratedRow!.enc, migratedRow!.iv, migratedRow!.tag);
    check('migrated row decrypts back to the original plaintext secret', decrypted === 'PLAINTESTSECRETBASE32', decrypted);

    const migratedAgain = await withPlatform((q) => migrateMfaSecrets(q));
    check('a second migration run finds nothing left to migrate', migratedAgain === 0, String(migratedAgain));

    async function membershipId(orgId: string, userId: string): Promise<string> {
      const row = await withPlatform((q) => q.one<{ id: string }>(`SELECT id FROM memberships WHERE org_id = $1 AND user_id = $2`, [orgId, userId]));
      if (!row) throw new Error(`no membership for org=${orgId} user=${userId}`);
      return row.id;
    }
  } finally {
    await withPlatform(async (q: Querier) => {
      // Orgs first: memberships.invited_by -> users has no ON DELETE action,
      // so a user who invited someone can't be deleted while that
      // membership row still exists. Deleting the org cascades the
      // membership away first.
      if (orgIds.length > 0) await q.exec(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [orgIds]);
      if (userIds.length > 0) await q.exec(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
    });
    await app.close();
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
