'use client';

import { use, useEffect, useState } from 'react';
import { Calendar, Clock, CheckCircle } from '@phosphor-icons/react';
import { apiFetch, ApiError } from '@/lib/api';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

interface BookingPage {
  org: { name: string; timezone: string };
  service_area_notes: string | null;
  business_hours: { day_of_week: number; opens_at: string | null; closes_at: string | null }[];
  appointment_types: { id: string; name: string; duration_minutes: number; buffer_minutes: number; active: boolean }[];
}

interface Slot { starts_at: string; ends_at: string }

function formatSlot(iso: string, timezone: string): { date: string; time: string } {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: timezone }),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timezone }),
  };
}

export default function PublicBookingPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = use(params);
  const [page, setPage] = useState<BookingPage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [booked, setBooked] = useState(false);

  useEffect(() => {
    apiFetch<BookingPage>(`/public/book/${orgSlug}`)
      .then((p) => { setPage(p); setTypeId(p.appointment_types[0]?.id ?? null); })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'This booking page could not be loaded.'));
  }, [orgSlug]);

  useEffect(() => {
    if (!typeId) return;
    setSlots(null);
    setSelected(null);
    apiFetch<{ slots: Slot[] }>(`/public/book/${orgSlug}/slots?appointment_type_id=${typeId}`)
      .then((r) => setSlots(r.slots))
      .catch(() => setSlots([]));
  }, [orgSlug, typeId]);

  async function submit() {
    if (!typeId || !selected || !name || !email) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await apiFetch(`/public/book/${orgSlug}`, {
        method: 'POST',
        body: JSON.stringify({
          appointment_type_id: typeId, starts_at: selected.starts_at, name, email,
          phone: phone || undefined, notes: notes || undefined,
        }),
      });
      setBooked(true);
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : 'Could not book that time — try another slot.');
      if (err instanceof ApiError && err.code === 'slot_taken') {
        setSlots((s) => s?.filter((sl) => sl.starts_at !== selected.starts_at) ?? null);
        setSelected(null);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-sm p-8 text-center text-sm text-muted-foreground">{loadError}</Card>
      </main>
    );
  }

  if (!page) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </main>
    );
  }

  if (booked) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md p-8 text-center">
          <CheckCircle className="mx-auto mb-3 text-success" size={36} />
          <h1 className="text-lg font-semibold">You&rsquo;re booked!</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            A confirmation with a calendar invite is on its way to {email}. We&rsquo;ll remind you 24 hours before.
          </p>
        </Card>
      </main>
    );
  }

  const selectedType = page.appointment_types.find((t) => t.id === typeId);

  return (
    <main className="min-h-screen bg-background p-6">
      <div className="mx-auto max-w-lg">
        <h1 className="font-display text-xl font-bold tracking-tight">{page.org.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Book an appointment below.</p>
        {page.service_area_notes && (
          <p className="mt-2 text-xs text-muted-foreground">{page.service_area_notes}</p>
        )}

        {page.appointment_types.length === 0 ? (
          <Card className="mt-6 p-6 text-sm text-muted-foreground">
            Online booking isn&rsquo;t available right now — please contact {page.org.name} directly.
          </Card>
        ) : (
          <Card className="mt-6 p-6">
            <label className="text-xs font-medium text-muted-foreground">What do you need?</label>
            <select className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm"
              value={typeId ?? ''} onChange={(e) => setTypeId(e.target.value)}>
              {page.appointment_types.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.duration_minutes} min)</option>
              ))}
            </select>

            <div className="mt-4">
              <label className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <Calendar size={14} /> Pick a time ({page.org.timezone})
              </label>
              {slots == null ? (
                <p className="mt-2 text-sm text-muted-foreground">Loading available times…</p>
              ) : slots.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">No times available in the next two weeks.</p>
              ) : (
                <div className="mt-2 grid max-h-64 grid-cols-2 gap-2 overflow-y-auto">
                  {slots.map((s) => {
                    const { date, time } = formatSlot(s.starts_at, page.org.timezone);
                    const isSelected = selected?.starts_at === s.starts_at;
                    return (
                      <button key={s.starts_at} onClick={() => setSelected(s)}
                        className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                          isSelected ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
                        }`}>
                        <div className="font-medium">{date}</div>
                        <div className="flex items-center gap-1 text-muted-foreground"><Clock size={12} />{time}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {selected && (
              <div className="mt-4 space-y-2 border-t border-border pt-4">
                <input className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="Your name"
                  value={name} onChange={(e) => setName(e.target.value)} />
                <input className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="Email" type="email"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
                <input className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="Phone (optional)"
                  value={phone} onChange={(e) => setPhone(e.target.value)} />
                <textarea className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="Anything we should know? (optional)"
                  value={notes} onChange={(e) => setNotes(e.target.value)} />
                {submitError && <p className="text-sm text-destructive">{submitError}</p>}
                <Button className="w-full" onClick={submit} disabled={submitting || !name || !email}>
                  {submitting ? 'Booking…' : `Book ${selectedType?.name ?? ''}`}
                </Button>
              </div>
            )}
          </Card>
        )}
      </div>
    </main>
  );
}
