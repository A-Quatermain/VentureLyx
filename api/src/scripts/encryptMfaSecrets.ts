/**
 * Venturelyx :: one-off, run once. users.totp_secret_enc was written and
 * read as raw UTF-8 bytes by routes/auth.ts — never actually passed through
 * encryptSecret/decryptSecret despite the _enc name, and no totp_secret_iv/
 * totp_secret_tag columns existed to hold the tag either (migration
 * 050_mfa_encryption.sql just added them, both NULL on every existing row).
 *
 * This re-encrypts any row where totp_secret_enc is set but totp_secret_iv
 * is still NULL — i.e. written by the old plaintext code path — using the
 * live VAULT_KEY, matching rotateVaultKey.ts's pattern: one transaction,
 * every row's new ciphertext is decrypted again and compared against the
 * plaintext this same run just read, before anything commits.
 *
 * Usage: npx tsx src/scripts/encryptMfaSecrets.ts
 *
 * migrate() is also imported directly by testTeamAndMfa.ts, which is why
 * main() below is guarded to run only when this file is the actual
 * entrypoint — an import must never trigger a real run (or close the
 * shared db pool out from under the importing script).
 */
import { fileURLToPath } from 'node:url';
import { encryptSecret, decryptSecret } from '../lib/auth.js';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';

export async function migrate(q: Querier): Promise<number> {
  const rows = await q.rows<{ id: string; email: string; totp_secret_enc: Buffer }>(
    `SELECT id, email, totp_secret_enc FROM users
      WHERE totp_secret_enc IS NOT NULL AND totp_secret_iv IS NULL`,
  );

  for (const row of rows) {
    const plain = row.totp_secret_enc.toString('utf8');
    const { enc, iv, tag } = encryptSecret(plain);
    const roundTrip = decryptSecret(enc, iv, tag);
    if (roundTrip !== plain) throw new Error(`round-trip mismatch for user ${row.id} — aborting, nothing will commit`);

    await q.exec(
      `UPDATE users SET totp_secret_enc = $2, totp_secret_iv = $3, totp_secret_tag = $4 WHERE id = $1`,
      [row.id, enc, iv, tag],
    );
    console.log(`  encrypted pending TOTP secret for ${row.email}`);
  }

  return rows.length;
}

async function main() {
  console.log('MFA secret encryption fix — one transaction, verified before commit\n');
  const count = await withPlatform((q) => migrate(q));
  console.log(`\nCommitted. ${count} row(s) migrated from plaintext to VAULT_KEY-encrypted storage.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
    .catch((err) => {
      console.error('FAILED — transaction rolled back, nothing was changed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(shutdown);
}
