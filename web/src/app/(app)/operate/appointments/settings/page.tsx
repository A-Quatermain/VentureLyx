'use client';

import { useEffect, useState } from 'react';
import { mutate } from 'swr';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import type { BusinessHourEntry, AppointmentType } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHeader } from '@/components/Primitives';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type DayRow = { opensAt: string; closesAt: string; closed: boolean };

function blankWeek(): DayRow[] {
  return DAYS.map((_, i) => (i >= 1 && i <= 5
    ? { opensAt: '09:00', closesAt: '17:00', closed: false }
    : { opensAt: '09:00', closesAt: '17:00', closed: true }));
}

function BusinessHoursEditor({ initial }: { initial: BusinessHourEntry[] }) {
  const [week, setWeek] = useState<DayRow[]>(blankWeek());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (initial.length === 0) return;
    const byDay = new Map(initial.map((h) => [h.day_of_week, h]));
    setWeek(DAYS.map((_, i) => {
      const h = byDay.get(i);
      if (!h || h.opens_at == null) return { opensAt: '09:00', closesAt: '17:00', closed: true };
      return { opensAt: h.opens_at.slice(0, 5), closesAt: (h.closes_at ?? '17:00').slice(0, 5), closed: false };
    }));
  }, [initial]);

  async function save() {
    setSaving(true);
    setSaved(false);
    try {
      await apiFetch('/appointments/business-hours', {
        method: 'PUT',
        body: JSON.stringify({
          hours: week.map((d, i) => ({
            day_of_week: i,
            opens_at: d.closed ? null : `${d.opensAt}:00`,
            closes_at: d.closed ? null : `${d.closesAt}:00`,
          })),
        }),
      });
      setSaved(true);
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not save business hours.');
    } finally {
      setSaving(false);
    }
  }

  function update(i: number, patch: Partial<DayRow>) {
    setWeek((w) => w.map((d, idx) => (idx === i ? { ...d, ...patch } : d)));
  }

  return (
    <Card className="p-5">
      <h3 className="mb-3 font-medium">Business hours</h3>
      <div className="space-y-2">
        {DAYS.map((label, i) => {
          const day = week[i] ?? { opensAt: '09:00', closesAt: '17:00', closed: true };
          return (
            <div key={label} className="flex items-center gap-3">
              <label className="flex w-36 items-center gap-2 text-sm">
                <input type="checkbox" checked={!day.closed} onChange={(e) => update(i, { closed: !e.target.checked })} />
                {label}
              </label>
              {day.closed ? (
                <span className="text-sm text-muted-foreground">Closed</span>
              ) : (
                <>
                  <input type="time" className="rounded-lg border border-border px-2 py-1 text-sm" value={day.opensAt}
                    onChange={(e) => update(i, { opensAt: e.target.value })} />
                  <span className="text-sm text-muted-foreground">to</span>
                  <input type="time" className="rounded-lg border border-border px-2 py-1 text-sm" value={day.closesAt}
                    onChange={(e) => update(i, { closesAt: e.target.value })} />
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save hours'}</Button>
        {saved && <span className="text-sm text-success">Saved.</span>}
      </div>
    </Card>
  );
}

function AppointmentTypesEditor({ types, onChange }: { types: AppointmentType[]; onChange: () => void }) {
  const [name, setName] = useState('');
  const [duration, setDuration] = useState(30);
  const [buffer, setBuffer] = useState(0);
  const [saving, setSaving] = useState(false);

  async function add() {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/appointments/types', {
        method: 'POST',
        body: JSON.stringify({ name, duration_minutes: duration, buffer_minutes: buffer }),
      });
      setName('');
      onChange();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not create this type.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(t: AppointmentType) {
    try {
      await apiFetch(`/appointments/types/${t.id}`, { method: 'PATCH', body: JSON.stringify({ active: !t.active }) });
      onChange();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not update this type.');
    }
  }

  return (
    <Card className="p-5">
      <h3 className="mb-3 font-medium">Appointment types</h3>
      <div className="space-y-2">
        {types.map((t) => (
          <div key={t.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <div>
              <span className="text-sm font-medium">{t.name}</span>
              <span className="ml-2 text-xs text-muted-foreground">
                {t.duration_minutes} min{t.buffer_minutes > 0 ? ` + ${t.buffer_minutes} min buffer` : ''}
              </span>
            </div>
            <Button variant="ghost" className="px-3 py-1 text-xs" onClick={() => toggleActive(t)}>
              {t.active ? 'Deactivate' : 'Activate'}
            </Button>
          </div>
        ))}
        {types.length === 0 && <p className="text-sm text-muted-foreground">No appointment types yet.</p>}
      </div>
      <div className="mt-4 grid grid-cols-[2fr,1fr,1fr,auto] items-end gap-2">
        <div>
          <label className="text-xs text-muted-foreground">Name</label>
          <input className="w-full rounded-lg border border-border px-3 py-2 text-sm" placeholder="Consultation"
            value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="text-xs text-muted-foreground">Duration (min)</label>
          <input type="number" min={5} className="w-full rounded-lg border border-border px-3 py-2 text-sm"
            value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        </div>
        <div>
          <label className="text-xs text-muted-foreground">Buffer (min)</label>
          <input type="number" min={0} className="w-full rounded-lg border border-border px-3 py-2 text-sm"
            value={buffer} onChange={(e) => setBuffer(Number(e.target.value))} />
        </div>
        <Button onClick={add} disabled={saving}>Add</Button>
      </div>
    </Card>
  );
}

function ServiceAreaNotesEditor({ initial }: { initial: string | null }) {
  const [notes, setNotes] = useState(initial ?? '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => setNotes(initial ?? ''), [initial]);

  async function save() {
    setSaving(true);
    setSaved(false);
    try {
      await apiFetch('/settings/appointments', {
        method: 'PUT', body: JSON.stringify({ serviceAreaNotes: notes.trim() || null }),
      });
      setSaved(true);
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not save service area notes.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-5">
      <h3 className="mb-1 font-medium">Service area notes</h3>
      <p className="mb-3 text-sm text-muted-foreground">
        Shown to customers on your public booking page — e.g. which towns you serve.
      </p>
      <textarea className="w-full rounded-lg border border-border px-3 py-2 text-sm" rows={3}
        value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="mt-3 flex items-center gap-3">
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        {saved && <span className="text-sm text-success">Saved.</span>}
      </div>
    </Card>
  );
}

export default function AppointmentSettingsPage() {
  const role = useRole();
  const canEdit = atLeast(role, 'staff');
  const { data: hoursData, isLoading: hoursLoading } = useApi<{ hours: BusinessHourEntry[] }>('/appointments/business-hours');
  const { data: typesData, isLoading: typesLoading } = useApi<{ types: AppointmentType[] }>('/appointments/types');
  const { data: areaData } = useApi<{ serviceAreaNotes: string | null }>('/settings/appointments');

  async function refreshTypes() {
    await mutate('/appointments/types');
  }

  if (!canEdit) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        Only staff and above can edit business hours and appointment types.
      </Card>
    );
  }

  return (
    <div>
      <PageHeader eyebrow="Operate · Appointments" title="Business hours & appointment types"
        subtitle="What customers can book, and when." />
      <div className="space-y-4">
        {hoursLoading ? <Skeleton className="h-48 w-full" /> : <BusinessHoursEditor initial={hoursData?.hours ?? []} />}
        {typesLoading ? <Skeleton className="h-48 w-full" /> : (
          <AppointmentTypesEditor types={typesData?.types ?? []} onChange={refreshTypes} />
        )}
        <ServiceAreaNotesEditor initial={areaData?.serviceAreaNotes ?? null} />
      </div>
    </div>
  );
}
