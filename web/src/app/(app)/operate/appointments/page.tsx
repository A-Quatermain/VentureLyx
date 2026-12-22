'use client';

import { useMemo, useState } from 'react';
import { mutate } from 'swr';
import Link from 'next/link';
import { CalendarPlus, Clock } from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { Appointment, AppointmentType } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHeader } from '@/components/Primitives';

const TABS = ['Upcoming', 'Past', 'Cancelled'] as const;
type Tab = (typeof TABS)[number];

const STATUS_TONE: Record<Appointment['status'], string> = {
  scheduled: 'bg-primary/10 text-primary',
  showed: 'bg-success/10 text-success',
  no_show: 'bg-destructive/10 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
};

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function NewAppointmentForm({ types, onDone }: { types: AppointmentType[]; onDone: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [typeId, setTypeId] = useState(types[0]?.id ?? '');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const type = types.find((t) => t.id === typeId);
    if (!type || !date || !time || !name || !email) {
      setError('Fill in every field.');
      return;
    }
    const startsAt = new Date(`${date}T${time}`);
    const endsAt = new Date(startsAt.getTime() + type.duration_minutes * 60_000);
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/appointments', {
        method: 'POST',
        body: JSON.stringify({
          name, email, appointment_type_id: typeId, title: `${type.name} — ${name}`,
          notes: notes || null, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(),
        }),
      });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create this appointment.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <input className="rounded-lg border border-border px-3 py-2 text-sm" placeholder="Customer name"
          value={name} onChange={(e) => setName(e.target.value)} />
        <input className="rounded-lg border border-border px-3 py-2 text-sm" placeholder="Email" type="email"
          value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <select className="w-full rounded-lg border border-border px-3 py-2 text-sm" value={typeId}
        onChange={(e) => setTypeId(e.target.value)}>
        {types.map((t) => (
          <option key={t.id} value={t.id}>{t.name} ({t.duration_minutes} min)</option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-3">
        <input className="rounded-lg border border-border px-3 py-2 text-sm" type="date"
          value={date} onChange={(e) => setDate(e.target.value)} />
        <input className="rounded-lg border border-border px-3 py-2 text-sm" type="time"
          value={time} onChange={(e) => setTime(e.target.value)} />
      </div>
      <textarea className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="Notes (optional)"
        value={notes} onChange={(e) => setNotes(e.target.value)} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button onClick={submit} disabled={saving}>{saving ? 'Booking…' : 'Book appointment'}</Button>
    </div>
  );
}

export default function AppointmentsPage() {
  const role = useRole();
  const canEdit = atLeast(role, 'staff');
  const [tab, setTab] = useState<Tab>('Upcoming');
  const [adding, setAdding] = useState(false);
  const { data, isLoading } = useApi<{ appointments: Appointment[] }>('/appointments');
  const { data: typesData } = useApi<{ types: AppointmentType[] }>('/appointments/types');
  const types = (typesData?.types ?? []).filter((t) => t.active);

  const appointments = useMemo(() => {
    const all = data?.appointments ?? [];
    const now = Date.now();
    if (tab === 'Cancelled') return all.filter((a) => a.status === 'cancelled');
    if (tab === 'Past') return all.filter((a) => a.status !== 'cancelled' && new Date(a.starts_at).getTime() < now);
    return all.filter((a) => a.status === 'scheduled' && new Date(a.starts_at).getTime() >= now);
  }, [data, tab]);

  async function refresh() {
    await mutate((k: string) => typeof k === 'string' && k.startsWith('/appointments'), undefined, { revalidate: true });
    setAdding(false);
  }

  async function setStatus(id: string, status: 'showed' | 'no_show') {
    try {
      await apiFetch(`/appointments/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) });
      await refresh();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not update this appointment.');
    }
  }

  async function cancel(id: string) {
    if (!confirm('Cancel this appointment? The customer will be emailed.')) return;
    try {
      await apiFetch(`/appointments/${id}/cancel`, { method: 'POST' });
      await refresh();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not cancel this appointment.');
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Operate"
        title="Appointments"
        subtitle="Bookings, business hours, and show/no-show tracking."
        actions={
          <div className="flex items-center gap-3">
            <Link href="/operate/appointments/settings" className="text-sm font-medium text-primary hover:underline">
              Business hours & types →
            </Link>
            {canEdit && types.length > 0 && (
              <Button onClick={() => setAdding(true)}><CalendarPlus className="mr-1 inline" size={16} />New appointment</Button>
            )}
          </div>
        }
      />

      {adding && (
        <Card className="mb-4 p-5">
          <NewAppointmentForm types={types} onDone={refresh} />
        </Card>
      )}

      <div className="mb-4 flex items-center gap-2">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              tab === t ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'
            }`}>
            {t}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : appointments.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          <Clock className="mx-auto mb-2" size={24} />
          No {tab.toLowerCase()} appointments.
        </Card>
      ) : (
        <div className="space-y-2">
          {appointments.map((a) => (
            <Card key={a.id} className="flex items-center justify-between p-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{a.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[a.status]}`}>
                    {a.status.replace('_', ' ')}
                  </span>
                  {a.source === 'public_booking' && (
                    <span className="rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent-deep">
                      Self-booked
                    </span>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {formatWhen(a.starts_at)} · {a.party_name}
                  {a.party_email ? ` · ${a.party_email}` : ''}
                  {a.party_phone ? ` · ${a.party_phone}` : ''}
                </p>
                {a.notes && <p className="mt-1 text-xs text-muted-foreground">{a.notes}</p>}
              </div>
              {canEdit && a.status === 'scheduled' && (
                <div className="flex shrink-0 items-center gap-2">
                  <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setStatus(a.id, 'showed')}>
                    Showed
                  </Button>
                  <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setStatus(a.id, 'no_show')}>
                    No-show
                  </Button>
                  <Button variant="attention" className="px-3 py-1.5 text-xs" onClick={() => cancel(a.id)}>
                    Cancel
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
