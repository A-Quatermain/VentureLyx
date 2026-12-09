-- Venturelyx :: fix users.totp_secret_enc — it was never actually
-- encrypted (api/src/routes/auth.ts wrote/read the raw utf8 bytes
-- directly, no companion iv/tag columns ever existed). Adds the real
-- (_enc, _iv, _tag) triple matching every other vault-encrypted column
-- in this app (integrations.credential_enc/iv/tag,
-- platform_smtp_config.credential_enc/iv/tag,
-- leadsource_provider_keys.key_enc/iv/tag). The one-off re-encryption
-- of any pre-existing plaintext rows is api/src/scripts/encryptMfaSecrets.ts,
-- run once by hand after this migration, before the new auth.ts code
-- (which expects iv/tag to be set) ships.
--
-- recovery_codes_enc already existed, unused. Repurposed here as a
-- one-way hash store, not a reversible encryption: recovery codes are
-- shown once at generation time and never need to be displayed again,
-- so a SHA-256 hash (same primitive api/src/lib/auth.ts's hashToken()
-- already uses for session/reset tokens) is the correct primitive, not
-- vault encryption. The column keeps its original name; its contents
-- are now a JSON array of hashes, each consumed (removed from the
-- array) on first use.

ALTER TABLE users
  ADD COLUMN totp_secret_iv  bytea,
  ADD COLUMN totp_secret_tag bytea;
