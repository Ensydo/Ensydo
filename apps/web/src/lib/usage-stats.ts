import type { UsageEvent, UsageReport } from '@ensydo/kernel';
import { randomUuid } from '@ensydo/kernel/uuid';

/**
 * Anonymous usage statistics on this device (pYYOGHqD), the part without the app: what was
 * chosen, the device's random ID and the days still to send. Per device, like Tuta's: the person
 * says yes or no on each device. A yes makes a random ID; a no forgets it and everything unsent.
 * Never content, never the account (the server reads no session for them: routes/usage.ts).
 */
// Not ensydo:usage-stats: that was the developer flag's key, still set on some devices.
export const CHOICE_KEY = 'ensydo:usage-share';
export const DEVICE_KEY = 'ensydo:usage-device';
export const DAYS_KEY = 'ensydo:usage-days';
/** When the app first ran here with a server that takes them: the question waits for first use */
export const SINCE_KEY = 'ensydo:usage-since';
/** Days kept unsent at most (the server takes a week back) */
export const KEEP_DAYS = 7;

export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type Choice = 'yes' | 'no' | null;

export function choice(store: Store): Choice {
  const value = store.getItem(CHOICE_KEY);
  return value === 'yes' || value === 'no' ? value : null;
}

/** Yes: a new random ID unless there is one. No: the ID and the unsent days go. */
export function choose(store: Store, yes: boolean, newId: () => string = randomUuid) {
  store.setItem(CHOICE_KEY, yes ? 'yes' : 'no');
  if (yes) {
    if (!store.getItem(DEVICE_KEY)) store.setItem(DEVICE_KEY, newId());
  } else {
    store.removeItem(DEVICE_KEY);
    store.removeItem(DAYS_KEY);
  }
}

/** The local day (YYYY-MM-DD) of `now` */
export function dayOf(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type Days = Record<string, UsageEvent[]>;

function readDays(store: Store): Days {
  try {
    const days = JSON.parse(store.getItem(DAYS_KEY) ?? '{}') as unknown;
    return days && typeof days === 'object' && !Array.isArray(days) ? (days as Days) : {};
  } catch {
    return {};
  }
}

/** Notes that this device used `event` today: only after a yes. */
export function note(store: Store, event: UsageEvent, now = Date.now()) {
  if (choice(store) !== 'yes') return;
  const days = readDays(store);
  const day = dayOf(now);
  const events = days[day] ?? [];
  if (events.includes(event)) return;
  days[day] = [...events, event];
  store.setItem(DAYS_KEY, JSON.stringify(days));
}

/**
 * What to send now: the unsent days of the last week, oldest first (older ones are dropped).
 * Null when there's nothing, or no yes.
 */
export function pending(
  store: Store,
  platform: UsageReport['platform'],
  now = Date.now(),
): UsageReport | null {
  const device = store.getItem(DEVICE_KEY);
  if (choice(store) !== 'yes' || !device) return null;
  const oldest = dayOf(now - (KEEP_DAYS - 1) * 86_400_000);
  const days = Object.entries(readDays(store))
    .filter(([day, events]) => day >= oldest && events.length)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, events]) => ({ day, events }));
  return days.length ? { device, platform, days } : null;
}

/**
 * The report went out: its days are done, except today's events, which stay so that later ones
 * today don't send the earlier ones twice (the server keeps each once anyway).
 */
export function sent(store: Store, report: UsageReport, now = Date.now()) {
  const today = dayOf(now);
  const days = readDays(store);
  for (const { day } of report.days) if (day !== today) delete days[day];
  store.setItem(DAYS_KEY, JSON.stringify(days));
}

/** Whether to ask now: never asked here, and not before the app was used on an earlier day. */
export function askDue(store: Store, now = Date.now()): boolean {
  if (choice(store) !== null) return false;
  const since = store.getItem(SINCE_KEY);
  if (!since) {
    store.setItem(SINCE_KEY, dayOf(now));
    return false;
  }
  return since < dayOf(now);
}
