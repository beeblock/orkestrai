import { clockMinutes, type BotBusinessHours } from '../contracts/schemas/bot-business-hours.schema.js';

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatters.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formatters.set(timeZone, value);
    while (formatters.size > 64) formatters.delete(formatters.keys().next().value!);
  }
  return value;
}

/** Wall-clock parts of an instant in a timezone, without third-party date libraries. */
export function zonedParts(at: Date, timeZone: string) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(at).map(part => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), weekday: WEEKDAYS[parts.weekday] ?? 0,
    minute: hour * 60 + Number(parts.minute), second: Number(parts.second) };
}

function offsetAt(instant: number, timeZone: string): number {
  const parts = zonedParts(new Date(instant), timeZone);
  return Date.UTC(parts.year, parts.month - 1, parts.day, 0, parts.minute, parts.second) - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant of a local wall-clock time; a time skipped by DST resolves to the shifted instant. */
export function zonedInstant(year: number, month: number, day: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, 0, minute);
  const first = guess - offsetAt(guess, timeZone);
  const second = guess - offsetAt(first, timeZone);
  return new Date(second);
}

export function businessHoursOpen(settings: BotBusinessHours, now: Date): boolean {
  if (!settings.enabled) return true;
  const local = zonedParts(now, settings.timezone);
  return (settings.days.find(day => day.day === local.weekday)?.intervals ?? [])
    .some(interval => clockMinutes(interval.open) <= local.minute && local.minute < clockMinutes(interval.close));
}

/** The next opening instant after `now`, searching one full week ahead. */
export function nextBusinessOpening(settings: BotBusinessHours, now: Date): Date | null {
  const local = zonedParts(now, settings.timezone);
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day + offset));
    const weekday = date.getUTCDay();
    const intervals = [...(settings.days.find(day => day.day === weekday)?.intervals ?? [])].sort((a, b) => clockMinutes(a.open) - clockMinutes(b.open));
    for (const interval of intervals) {
      const instant = zonedInstant(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), clockMinutes(interval.open), settings.timezone);
      if (instant.getTime() > now.getTime()) return instant;
    }
  }
  return null;
}

/**
 * The current closed period, or null while open (or when business hours are off).
 * Its key is the next opening instant: one fixed notice per conversation per key.
 */
export function closedBusinessPeriod(settings: BotBusinessHours, now: Date): { key: string; opensAt: string | null } | null {
  if (businessHoursOpen(settings, now)) return null;
  const opening = nextBusinessOpening(settings, now);
  return { key: opening ? opening.toISOString() : 'closed', opensAt: opening?.toISOString() ?? null };
}
