import { z } from 'zod/v3';

/** Minutes after local midnight for HH:MM (24:00 is the end of the day). */
export function clockMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function validTimeZone(value: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(0); return true; } catch { return false; }
}

const opening = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const closing = z.string().regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/);

export const botBusinessHoursIntervalSchema = z.object({ open: opening, close: closing }).strict()
  .refine(value => clockMinutes(value.open) < clockMinutes(value.close), { message: 'Closing must be after opening.', path: ['close'] });

/** `day` follows the JavaScript convention: 0 = Sunday … 6 = Saturday, in the bot's own timezone. */
export const botBusinessHoursDaySchema = z.object({
  day: z.number().int().min(0).max(6),
  intervals: z.array(botBusinessHoursIntervalSchema).max(4),
}).strict().superRefine((value, context) => {
  const sorted = [...value.intervals].sort((a, b) => clockMinutes(a.open) - clockMinutes(b.open));
  for (let index = 1; index < sorted.length; index++) {
    if (clockMinutes(sorted[index].open) < clockMinutes(sorted[index - 1].close)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['intervals'], message: 'Intervals of one day cannot overlap.' });
      return;
    }
  }
});

export const defaultBusinessDays = () => [0, 1, 2, 3, 4, 5, 6].map(day => ({ day, intervals: day >= 1 && day <= 5 ? [{ open: '09:00', close: '18:00' }] : [] }));

/**
 * Owner-defined service hours. Owner and trusted commands are never gated by them.
 * `notice` answers once per closed period with the fixed message (no model);
 * `silent` keeps customer messages until the next opening.
 */
export const botBusinessHoursSchema = z.object({
  enabled: z.boolean().default(false),
  timezone: z.string().trim().min(1).max(64).refine(validTimeZone, { message: 'Choose a valid timezone.' }).default('UTC'),
  days: z.array(botBusinessHoursDaySchema).max(7).default(defaultBusinessDays)
    .refine(days => new Set(days.map(day => day.day)).size === days.length, { message: 'Each weekday appears once.' }),
  outsideHours: z.enum(['notice', 'silent']).default('notice'),
  closedMessage: z.string().trim().max(1_000).default(''),
}).strict().superRefine((value, context) => {
  if (!value.enabled) return;
  if (!value.days.some(day => day.intervals.length)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['days'], message: 'Open at least one period.' });
  if (value.outsideHours === 'notice' && !value.closedMessage) context.addIssue({ code: z.ZodIssueCode.custom, path: ['closedMessage'], message: 'Write the message sent outside business hours.' });
});

export type BotBusinessHours = z.infer<typeof botBusinessHoursSchema>;
export const defaultBotBusinessHours = (): BotBusinessHours => botBusinessHoursSchema.parse({});
