import { fromLocalTime } from '../agents/hours.js';

const DAY = 86_400_000;
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export interface Period {
  /** YYYY-MM-DD in the time zone of the business. The last one is today. */
  dates: string[];
  start: Date;
  /** The same number of days before, up to the same time of day. */
  previous: { start: Date; end: Date };
}

export function periodOf(days: number, timeZone: string, now = new Date()): Period {
  const [today = '', time = ''] = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  })
    .format(now)
    .split(' ');
  const dates = Array.from({ length: days }, (_, i) => addDays(today, i - days + 1));
  const at = (date: string, clock: string) => fromLocalTime(date, clock, timeZone);
  return {
    dates,
    start: at(dates[0] ?? today, '00:00'),
    previous: {
      start: at(addDays(today, 1 - 2 * days), '00:00'),
      end: at(addDays(today, -days), time),
    },
  };
}
