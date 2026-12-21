'use client';

/**
 * Venturelyx :: "Ask for a review" (Reviews phase 1).
 *
 * Shared by the three places this can be opened from: right after a deal
 * is marked Won (operate/pipeline), right after a job is marked complete
 * (operate/jobs), and as a standing action on a customer's own detail
 * page. Deliberately shows the same drawer every time, for every
 * customer — never filtered to only the ones who seemed happy (Google's
 * own review-gating policy).
 *
 * The platform sends the email itself (one click, through the existing
 * mail path) but never the text — the sms: link hands off to the owner's
 * own phone, exactly like the "Text this lead" button on the customer
 * page, for the same reason (see docs/specs/speed-to-lead.md and
 * rules/calling-and-texting.md).
 */
import { useEffect, useState } from 'react';
import { EnvelopeSimple, ChatCircleDots } from '@phosphor-icons/react';
import { useApi } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { ReviewRequestDraft } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerFooter } from '@/components/ui/Drawer';

const inputCls =
  'min-h-[42px] rounded-lg border border-border bg-background px-3 text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

export function AskForReviewDrawer({
  open, onOpenChange, partyId, partyName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  partyId: string;
  partyName: string;
}) {
  const { data, isLoading } = useApi<ReviewRequestDraft>(open ? `/reviews/request-draft/${partyId}` : null);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<'email' | 'sms' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (data) {
      setSubject(data.subject);
      setMessage(data.message);
    }
  }, [data]);

  useEffect(() => {
    if (!open) {
      setSent(null);
      setError(null);
    }
  }, [open]);

  async function sendEmail() {
    setSending(true);
    setError(null);
    try {
      await apiFetch('/reviews/request', {
        method: 'POST',
        body: JSON.stringify({ partyId, channel: 'email', subject, message }),
      });
      setSent('email');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send this email.');
    } finally {
      setSending(false);
    }
  }

  // Fire-and-forget, same reasoning as the lead sms: button: the sms:
  // scheme hands off to the phone's own Messages app rather than
  // navigating this page away, so there's no race to guard against.
  function onSmsOpened() {
    apiFetch('/reviews/request', { method: 'POST', body: JSON.stringify({ partyId, channel: 'sms' }) })
      .then(() => setSent('sms'))
      .catch(() => {});
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Ask {partyName} for a review</DrawerTitle>
        </DrawerHeader>

        <div className="flex flex-1 flex-col gap-4">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !data?.eligible ? (
            <p className="text-sm text-muted-foreground">
              {data?.reason === 'no_review_link' ? (
                <>No Google review link is set up yet — add one in <a href="/settings" className="text-primary underline">Settings</a>.</>
              ) : data?.reason === 'cooldown' ? (
                `Already asked this customer — next eligible ${data.nextEligibleAt ? new Date(data.nextEligibleAt).toLocaleDateString() : 'later'}.`
              ) : (
                'Not available right now.'
              )}
            </p>
          ) : sent ? (
            <p className="text-sm font-medium text-success">
              {sent === 'email' ? 'Email sent.' : 'Got it — recorded as asked by text.'}
            </p>
          ) : (
            <>
              {data.email ? (
                <>
                  <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                    Subject
                    <input value={subject} onChange={(e) => setSubject(e.target.value)} className={inputCls} />
                  </label>
                  <label className="flex flex-1 flex-col gap-1 text-sm text-muted-foreground">
                    Message
                    <textarea
                      rows={5} value={message} onChange={(e) => setMessage(e.target.value)}
                      className={`${inputCls} min-h-[120px] resize-none py-2`}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">
                    The review link is added automatically — it&rsquo;s not part of this text.
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">No email on file for this customer.</p>
              )}
              {error && <p className="text-sm text-destructive">{error}</p>}
            </>
          )}
        </div>

        {data?.eligible && !sent && (
          <DrawerFooter>
            {data.phone && (
              <a
                href={`sms:${data.phone}?body=${encodeURIComponent(`Hi, thanks again! Would you mind leaving us a quick review? ${data.reviewUrl ?? ''}`)}`}
                onClick={onSmsOpened}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-muted"
              >
                <ChatCircleDots size={14} weight="bold" /> Text
              </a>
            )}
            {data.email && (
              <Button onClick={sendEmail} disabled={sending || !subject.trim() || !message.trim()}>
                <EnvelopeSimple size={14} weight="bold" className="mr-1.5 inline" />
                {sending ? 'Sending…' : 'Send email'}
              </Button>
            )}
          </DrawerFooter>
        )}
      </DrawerContent>
    </Drawer>
  );
}
