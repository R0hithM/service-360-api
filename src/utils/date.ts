/**
 * Schedule period date boundaries structure.
 * All date strings are in canonical calendar format: 'YYYY-MM-DD'.
 */
export interface SchedulePeriodDates {
  todayStr: string;
  tomorrowStr: string;
  endOfWeekStr: string;
  nextWeekStartStr: string;
  nextWeekEndStr: string;
}

/**
 * Calculates deterministic calendar date boundaries for schedule periods:
 * - today: single calendar date
 * - tomorrow: single calendar date (today + 1)
 * - this_week: today through this week's Sunday (ISO week ending Sunday)
 * - next_week: following week's Monday through Sunday (full next calendar week)
 *
 * Uses a single unified timezone policy:
 * - Formats the reference date in the specified timeZone (defaults to process.env.APP_TIMEZONE || 'UTC')
 * - Parses calendar year, month, and day components
 * - Anchors arithmetic strictly at UTC midnight (00:00:00.000) using UTC methods
 *   (getUTCDay, setUTCDate, etc.) to completely avoid local vs UTC midnight boundary drift.
 * - Handles month boundaries, leap years (e.g. Feb 29), and year transitions seamlessly.
 */
export function getSchedulePeriodDates(
  referenceDate: Date = new Date(),
  timeZone: string = process.env.APP_TIMEZONE || 'UTC'
): SchedulePeriodDates {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const todayStr = formatter.format(referenceDate); // 'YYYY-MM-DD'

  const [year, month, day] = todayStr.split('-').map(Number);
  const anchor = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));

  const toDateStr = (date: Date): string => date.toISOString().slice(0, 10);

  // Tomorrow
  const tomorrow = new Date(anchor);
  tomorrow.setUTCDate(anchor.getUTCDate() + 1);
  const tomorrowStr = toDateStr(tomorrow);

  // Day of week (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
  const dayOfWeek = anchor.getUTCDay();
  // Days until Sunday: Sunday is 0, Monday (1) has 6 days, Saturday (6) has 1 day
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;

  // End of this week (Sunday)
  const endOfWeek = new Date(anchor);
  endOfWeek.setUTCDate(anchor.getUTCDate() + daysUntilSunday);
  const endOfWeekStr = toDateStr(endOfWeek);

  // Start of next week (Monday following this Sunday)
  const nextWeekStart = new Date(endOfWeek);
  nextWeekStart.setUTCDate(endOfWeek.getUTCDate() + 1);
  const nextWeekStartStr = toDateStr(nextWeekStart);

  // End of next week (Sunday following next Monday)
  const nextWeekEnd = new Date(endOfWeek);
  nextWeekEnd.setUTCDate(endOfWeek.getUTCDate() + 7);
  const nextWeekEndStr = toDateStr(nextWeekEnd);

  return {
    todayStr,
    tomorrowStr,
    endOfWeekStr,
    nextWeekStartStr,
    nextWeekEndStr,
  };
}
