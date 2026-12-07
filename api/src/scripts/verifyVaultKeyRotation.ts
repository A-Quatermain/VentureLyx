/**
 * Venturelyx :: one-off verification, run once right after
 * rotateVaultKey.ts + the infra/.env update + the vx-api restart.
 * Confirms every migrated row decrypts under whatever VAULT_KEY is
 * currently live in the environment — never logs a decrypted value.
 */
import { withPlatform, shutdown } from '../lib/db.js';
import { decryptSecret } from '../lib/auth.js';

async function main() {
  let ok = 0, fail = 0;
  await withPlatform(async (q) => {
    const rows = await q.rows<{ id: string; provider: string; credential_enc: Buffer; credential_iv: Buffer; credential_tag: Buffer }>(
      `SELECT id, provider, credential_enc, credential_iv, credential_tag FROM integrations WHERE credential_enc IS NOT NULL`,
    );
    for (const r of rows) {
      try { decryptSecret(r.credential_enc, r.credential_iv, r.credential_tag); ok++; }
      catch { fail++; console.error('FAIL', r.provider, r.id); }
    }
    const smtp = await q.one<{ credential_enc: Buffer; credential_iv: Buffer; credential_tag: Buffer }>(
      `SELECT credential_enc, credential_iv, credential_tag FROM platform_smtp_config WHERE id = 1 AND credential_enc IS NOT NULL`,
    );
    if (smtp) {
      try { decryptSecret(smtp.credential_enc, smtp.credential_iv, smtp.credential_tag); ok++; }
      catch { fail++; console.error('FAIL smtp'); }
    }
  });
  console.log(`decrypt-with-live-key: ok=${ok} fail=${fail}`);
  await shutdown();
  if (fail > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
