/**
 * Venturelyx :: minimal iCalendar (RFC 5545) VEVENT builder for appointment
 * confirmation/reminder emails. Hand-rolled rather than a dependency — a
 * single VEVENT with no recurrence, alarms, or attendee RSVP tracking is a
 * few lines of text, and every mail client that can open a calendar
 * invite already parses raw .ics, so there is nothing here a library
 * would meaningfully simplify.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYYMMDDTHHMMSSZ — RFC 5545's UTC "form 2" date-time. */
function icsUtc(d: Date): string {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

// Folds a line at 75 octets and escapes the four characters RFC 5545
// requires escaped in TEXT values — the only field types this builder
// ever emits (SUMMARY/DESCRIPTION/LOCATION), so no other escaping rule
// applies here.
function icsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function foldLine(line: string): string {
  if (line.length <= 75) return line;
  const chunks: string[] = [];
  let rest = line;
  while (rest.length > 75) {
    chunks.push(rest.slice(0, 75));
    rest = ' ' + rest.slice(75);
  }
  chunks.push(rest);
  return chunks.join('\r\n');
}

export interface IcsEventInput {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  startsAt: Date;
  endsAt: Date;
  organizerEmail: string;
  organizerName: string;
  attendeeEmail?: string;
  /** PUBLISH for a plain invite, CANCEL to tell a calendar app to remove it. */
  method?: 'PUBLISH' | 'CANCEL';
  sequence?: number;
}

export function buildIcsEvent(input: IcsEventInput): string {
  const method = input.method ?? 'PUBLISH';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Venturelyx//Appointments//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${input.uid}`,
    `DTSTAMP:${icsUtc(new Date())}`,
    `DTSTART:${icsUtc(input.startsAt)}`,
    `DTEND:${icsUtc(input.endsAt)}`,
    `SUMMARY:${icsText(input.title)}`,
    `SEQUENCE:${input.sequence ?? 0}`,
    `STATUS:${method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    `ORGANIZER;CN=${icsText(input.organizerName)}:mailto:${input.organizerEmail}`,
  ];
  if (input.attendeeEmail) {
    lines.push(`ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:${input.attendeeEmail}`);
  }
  if (input.description) lines.push(`DESCRIPTION:${icsText(input.description)}`);
  if (input.location) lines.push(`LOCATION:${icsText(input.location)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
