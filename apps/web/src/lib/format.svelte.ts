import { intlLocale } from './i18n';

export type TimeFormat = 'auto' | '24' | '12';
export type DateFormat = 'auto' | 'dmy' | 'mdy' | 'ymd';
export type WeekStart = 'auto' | 'mon' | 'sun';

/**
 * How times and dates show, and where the week starts: synced settings (MainApp copies them from
 * the settings record). "auto" follows the app's language and the browser's region.
 */
export const formats = $state<{ time: TimeFormat; date: DateFormat; week: WeekStart }>({
  time: 'auto',
  date: 'auto',
  week: 'auto',
});

/** Times with AM/PM */
export function hour12(): boolean {
  return formats.time === 'auto' ? autoHour12() : formats.time === '12';
}

/** What "auto" means here: AM/PM in the language and region? */
export const autoHour12 = () =>
  !!new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric' }).resolvedOptions().hour12;

type WeekInfo = { firstDay: number };
/** 1: weeks start on Monday, 0: on Sunday */
export function weekStartsOn(): 0 | 1 {
  if (formats.week !== 'auto') return formats.week === 'sun' ? 0 : 1;
  return autoWeekStart();
}

/** The region's first day of the week, kept per locale: a habit's details asked ~300 times as they were built (each day of its year and month) (gKHkGl2Q). */
let weekStart: { locale: string; day: 0 | 1 } | null = null;

/** What "auto" means here: the region's first day of the week */
export function autoWeekStart(): 0 | 1 {
  const locale = intlLocale();
  if (weekStart?.locale === locale) return weekStart.day;
  let day: 0 | 1 = 1;
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => WeekInfo;
      weekInfo?: WeekInfo;
    };
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    day = info?.firstDay === 7 ? 0 : 1;
  } catch {
    // (Monday, where it can't tell)
  }
  weekStart = { locale, day };
  return day;
}

/** The weekdays in the order the week runs (0 = Sunday) */
export const weekDays = (): number[] =>
  weekStartsOn() === 0 ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];

const pad = (n: number) => String(n).padStart(2, '0');

/** "9:30" or "9:30 AM", by the time format */
/** The locale's time format, kept: making one for every row on screen was slow. */
let timeIntl: { locale: string; format: Intl.DateTimeFormat } | null = null;

export function formatTime(h: number, min: number): string {
  if (formats.time === 'auto') {
    const locale = intlLocale();
    if (timeIntl?.locale !== locale) {
      const format = new Intl.DateTimeFormat(locale, {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'UTC',
      });
      timeIntl = { locale, format };
    }
    return timeIntl.format.format(Date.UTC(2000, 0, 1, h, min));
  }
  if (formats.time === '24') return `${pad(h)}:${pad(min)}`;
  return `${((h + 11) % 12) + 1}:${pad(min)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A full date in numbers ("15.10.2026", "10/15/2026", "2026-10-15"), by the date format */
export function formatDate(d: Date): string {
  const [y, mo, day] = [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  switch (formats.date) {
    case 'dmy':
      return `${pad(day)}.${pad(mo)}.${y}`;
    case 'mdy':
      return `${pad(mo)}/${pad(day)}/${y}`;
    case 'ymd':
      return `${y}-${pad(mo)}-${pad(day)}`;
    default:
      return d.toLocaleDateString(intlLocale(), {
        day: 'numeric',
        month: 'numeric',
        year: 'numeric',
      });
  }
}

/** A moment: its full date and time */
export function formatDateTime(d: Date): string {
  return `${formatDate(d)}, ${formatTime(d.getHours(), d.getMinutes())}`;
}
