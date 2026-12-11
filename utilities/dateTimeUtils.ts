const pad = (n: number) => String(n).padStart(2, '0');

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Calendar fields of an instant as seen in the given IANA timezone (not the computer's timezone). */
export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

export interface PickupDateTime {
  /** dd/MM/yyyy, as typed in the form */
  date: string;
  /** h:mm AM/PM, as typed in the form */
  time: string;
  isoDate: string;
  time24: string;
}

export function formatTime12(hour: number, minute: number): string {
  return `${hour % 12 || 12}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
}

/**
 * Pickup = now + leadMinutes, rounded UP to the next full minute, expressed in the application timezone.
 * Midnight is handled because the calculation is done on the instant, then converted.
 */
export function computePickup(now: Date, timeZone: string, leadMinutes: number): PickupDateTime {
  const target = new Date(Math.ceil((now.getTime() + leadMinutes * 60_000) / 60_000) * 60_000);
  const p = zonedParts(target, timeZone);
  return {
    date: `${pad(p.day)}/${pad(p.month)}/${p.year}`,
    time: formatTime12(p.hour, p.minute),
    isoDate: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    time24: `${pad(p.hour)}:${pad(p.minute)}`,
  };
}

/** yyyy-MM-dd for "today" in the application timezone. */
export function todayIso(now: Date, timeZone: string): string {
  const p = zonedParts(now, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export interface DisplayedDateTime {
  isoDate?: string;
  time24?: string;
}

/**
 * Understands the formats the application is known/likely to show and returns a normal form:
 *   01-Oct-2026, 10:04 PM | 01/10/2026 | 01/10/2026 7:04 PM | 2026-10-01 12:40:58 | 7:04 PM | 19:04
 * Day-first is assumed for numeric dates (the form input is dd/MM/yyyy).
 */
export function parseDisplayedDateTime(text: string): DisplayedDateTime {
  const s = text.replace(/\s+/g, ' ').trim();
  const out: DisplayedDateTime = {};

  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) out.isoDate = `${m[1]}-${m[2]}-${m[3]}`;
  if (!out.isoDate && (m = /(\d{1,2})[-\s]([A-Za-z]{3})[a-z]*[-\s,]*(\d{4})/.exec(s))) {
    const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    if (month > 0) out.isoDate = `${m[3]}-${pad(month)}-${pad(Number(m[1]))}`;
  }
  if (!out.isoDate && (m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) out.isoDate = `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;

  const t12 = /(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)/i.exec(s);
  if (t12) {
    let h = Number(t12[1]) % 12;
    if (t12[3].toUpperCase() === 'PM') h += 12;
    out.time24 = `${pad(h)}:${t12[2]}`;
  } else if ((m = /(?:^|\s)(\d{1,2}):(\d{2})(?::\d{2})?(?:\s|$)/.exec(s))) {
    out.time24 = `${pad(Number(m[1]))}:${m[2]}`;
  }
  return out;
}

/** Shifts a normalized date/time by whole minutes (used for a known preview display offset). */
export function shiftMinutes(isoDate: string, time24: string, minutes: number): { isoDate: string; time24: string } {
  const [y, mo, d] = isoDate.split('-').map(Number);
  const [h, mi] = time24.split(':').map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi) + minutes * 60_000);
  return {
    isoDate: `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`,
    time24: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`,
  };
}
