/**
 * Venturelyx :: VAULT_KEY rotation. One-off, run once, NOT a test script.
 *
 * Re-encrypts every row across the three tables that use
 * encryptSecret/decryptSecret (lib/auth.ts) with a new key, so the old
 * key can be retired without making any of that data permanently
 * undecryptable:
 *   - integrations.credential_enc/iv/tag   (Google OAuth tokens, and
 *     BYO AI provider keys stored as provider='byo' rows in this same
 *     table — see routes/settings.ts)
 *   - platform_smtp_config.credential_enc/iv/tag  (admin SMTP password,
 *     singleton row, id=1)
 *   - leadsource_provider_keys.key_enc/iv/tag     (BYO Brave Search key)
 *
 * (users.totp_secret_enc/recovery_codes_enc are NOT touched — confirmed
 * separately that routes/auth.ts reads those as plain UTF-8, not through
 * decryptSecret, so VAULT_KEY never applied to them in the first place.
 * That's a separate, already-flagged gap, not something this rotation
 * needs to carry.)
 *
 * Deliberately reads the OLD key from VAULT_KEY and the NEW key from a
 * second env var, NEW_VAULT_KEY — never from infra/.env, which still
 * holds the old key at this point and must keep doing so until this
 * script has been run and verified. Nothing here ever logs a decrypted
 * plaintext or either key's value; only row counts and provider/host
 * labels (never secret) are printed.
 *
 * Runs everything in ONE transaction. Every re-encrypted row is
 * immediately decrypted again with the NEW key and compared byte-for-
 * byte against the plaintext this same run just decrypted with the OLD
 * key, before anything commits — any mismatch, or any row that fails to
 * decrypt with the old key in the first place, throws and the whole
 * transaction rolls back untouched. Nothing partially migrates.
 *
 * Usage:
 *   NEW_VAULT_KEY=<64 hex chars> npx tsx src/scripts/rotateVaultKey.ts
 * (VAULT_KEY is read from the environment the normal way — it's
 * whatever's already live, i.e. still the old key at this point.)
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { withPlatform, type Querier } from '../lib/db.js';

function parseKey(name: string): Buffer {
  const hex = process.env[name] ?? '';
  if (hex.length !== 64) throw new Error(`${name} must be 64 hex characters (32 bytes) — got ${hex.length}`);
  return Buffer.from(hex, 'hex');
}

function decrypt(key: Buffer, enc: Buffer, iv: Buffer, tag: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]);
}

function encrypt(key: Buffer, plain: Buffer): { enc: Buffer; iv: Buffer; tag: Buffer } {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain), c.final()]);
  return { enc, iv, tag: c.getAuthTag() };
}

/** Re-encrypts one row's (enc, iv, tag) and immediately verifies the
 *  round-trip before returning — never returns a value this run hasn't
 *  already proven decrypts correctly under the new key. */
function reencrypt(oldKey: Buffer, newKey: Buffer, enc: Buffer, iv: Buffer, tag: Buffer): { enc: Buffer; iv: Buffer; tag: Buffer } {
  const plain = decrypt(oldKey, enc, iv, tag);
  const result = encrypt(newKey, plain);
  const roundTrip = decrypt(newKey, result.enc, result.iv, result.tag);
  if (!roundTrip.equals(plain)) throw new Error('round-trip verification mismatch — aborting, nothing will commit');
  return result;
}

interface Counts { integrations: number; smtp: number; leadsource: number }

async function migrate(q: Querier, oldKey: Buffer, newKey: Buffer): Promise<Counts> {
  const counts: Counts = { integrations: 0, smtp: 0, leadsource: 0 };

  const integrationRows = await q.rows<{
    id: string; provider: string; credential_enc: Buffer; credential_iv: Buffer; credential_tag: Buffer;
  }>(`SELECT id, provider, credential_enc, credential_iv, credential_tag FROM integrations WHERE credential_enc IS NOT NULL`);
  for (const row of integrationRows) {
    const { enc, iv, tag } = reencrypt(oldKey, newKey, row.credential_enc, row.credential_iv, row.credential_tag);
    await q.exec(
      `UPDATE integrations SET credential_enc = $2, credential_iv = $3, credential_tag = $4 WHERE id = $1`,
      [row.id, enc, iv, tag],
    );
    counts.integrations++;
    console.log(`  integrations: re-encrypted provider=${row.provider} id=${row.id}`);
  }

  const smtpRow = await q.one<{ credential_enc: Buffer; credential_iv: Buffer; credential_tag: Buffer; host: string | null }>(
    `SELECT credential_enc, credential_iv, credential_tag, host FROM platform_smtp_config WHERE id = 1 AND credential_enc IS NOT NULL`,
  );
  if (smtpRow) {
    const { enc, iv, tag } = reencrypt(oldKey, newKey, smtpRow.credential_enc, smtpRow.credential_iv, smtpRow.credential_tag);
    await q.exec(
      `UPDATE platform_smtp_config SET credential_enc = $1, credential_iv = $2, credential_tag = $3 WHERE id = 1`,
      [enc, iv, tag],
    );
    counts.smtp = 1;
    console.log(`  platform_smtp_config: re-encrypted host=${smtpRow.host ?? '(unset)'}`);
  }

  const leadsourceRows = await q.rows<{
    id: string; org_id: string; key_enc: Buffer; key_iv: Buffer; key_tag: Buffer; key_last4: string;
  }>(`SELECT id, org_id, key_enc, key_iv, key_tag, key_last4 FROM leadsource_provider_keys WHERE revoked_at IS NULL`);
  for (const row of leadsourceRows) {
    const { enc, iv, tag } = reencrypt(oldKey, newKey, row.key_enc, row.key_iv, row.key_tag);
    await q.exec(
      `UPDATE leadsource_provider_keys SET key_enc = $2, key_iv = $3, key_tag = $4 WHERE id = $1`,
      [row.id, enc, iv, tag],
    );
    counts.leadsource++;
    console.log(`  leadsource_provider_keys: re-encrypted org=${row.org_id} key ending ${row.key_last4}`);
  }

  return counts;
}

async function main() {
  const oldKey = parseKey('VAULT_KEY');
  const newKey = parseKey('NEW_VAULT_KEY');
  if (oldKey.equals(newKey)) throw new Error('NEW_VAULT_KEY is identical to VAULT_KEY — refusing to run');

  console.log('VAULT_KEY rotation — one transaction, verified before commit\n');

  // withPlatform (lib/db.ts's withTenant) already wraps this whole callback
  // in its own BEGIN/COMMIT, rolling back automatically if anything throws
  // — migrate()'s round-trip check throwing is exactly what should trigger
  // that, so no manual transaction control belongs here.
  const counts = await withPlatform((q) => migrate(q, oldKey, newKey));

  console.log('\nCommitted. Rows re-encrypted:');
  console.log(`  integrations:             ${counts.integrations}`);
  console.log(`  platform_smtp_config:     ${counts.smtp}`);
  console.log(`  leadsource_provider_keys: ${counts.leadsource}`);
  console.log('\nNEW_VAULT_KEY is now the only key that decrypts this data.');
  console.log('Next: update VAULT_KEY in infra/.env to the NEW_VAULT_KEY value, then restart every');
  console.log('container that calls encryptSecret/decryptSecret (vx-api covers all of them) and');
  console.log('vx-leadsource-worker (its own Python vault.py decrypt_secret port also needs the new key).');
}

main().catch((err) => {
  console.error('FAILED — transaction rolled back, nothing was changed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
