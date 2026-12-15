/**
 * Venturelyx :: speed-to-lead response tracking (docs/specs/speed-to-lead.md).
 *
 * One shared idempotent setter for parties.first_response_at/response_source
 * (053_lead_response_tracking.sql) — called from every place that counts as
 * "the owner responded": marking a lead as being worked, moving its deal's
 * stage, sending the auto-reply, and opening the one-tap SMS draft. Only
 * the first of these to fire for a given lead wins (first_response_at IS
 * NULL guard) — a lead that gets both an auto-reply and a stage change
 * keeps whichever happened first, since that's the real response time.
 */
import type { Querier } from './db.js';

export type ResponseSource = 'email_sent' | 'marked_contacted' | 'status_change' | 'sms_draft_opened';

export async function recordFirstResponse(q: Querier, partyId: string, source: ResponseSource): Promise<void> {
  await q.exec(
    `UPDATE parties SET first_response_at = now(), response_source = $2
      WHERE id = $1 AND first_response_at IS NULL`,
    [partyId, source],
  );
}
