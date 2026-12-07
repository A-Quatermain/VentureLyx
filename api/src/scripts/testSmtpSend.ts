/**
 * Venturelyx :: one-off real SMTP send test, same code path as
 * POST /admin/settings/smtp/test (routes/admin.ts) — calls lib/email.ts's
 * sendEmail() directly rather than going through the route, since there's
 * no staff session available to drive the HTTP endpoint from here. Run
 * once, to confirm platform_smtp_config's currently-stored password still
 * works after the Chrome-autofill scare (which, per audit_log/updated_at,
 * never actually got saved — this just confirms the pre-existing
 * credential is still good).
 */
import { withPlatform, shutdown } from '../lib/db.js';
import { sendEmail } from '../lib/email.js';

const TO = process.argv[2];
if (!TO) {
  console.error('Usage: npx tsx src/scripts/testSmtpSend.ts <to-address>');
  process.exit(1);
}

async function main() {
  const result = await withPlatform((q) =>
    sendEmail(q, {
      to: TO!,
      subject: 'Venturelyx SMTP test (post-rotation check)',
      html: '<p>This is a test email confirming the stored SMTP password still works after tonight\'s credential rotation and autofill scare.</p>',
      text: 'This is a test email confirming the stored SMTP password still works after tonight\'s credential rotation and autofill scare.',
      template: 'smtp_test',
    }));
  console.log(JSON.stringify(result));
  await shutdown();
  if (!result.ok) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
