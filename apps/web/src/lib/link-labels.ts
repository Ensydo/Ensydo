import type { ViewLinkInfo } from '@ensydo/kernel';
import { timeLabel } from './dates';
import { intlLocale, m } from './i18n';

/** The words and choices of a list's read-only link in the share dialog (view-link.ts) */

/** How long a new link works: the share dialog's choices, In 30 days first chosen */
export const EXPIRIES = ['1', '7', '30', 'never'] as const;
export type Expiry = (typeof EXPIRIES)[number];
export const DEFAULT_EXPIRY: Expiry = '30';

export const expiryLabel = (e: Expiry) =>
  ({
    '1': m.sharelink_expires_1(),
    '7': m.sharelink_expires_7(),
    '30': m.sharelink_expires_30(),
    never: m.sharelink_expires_never(),
  })[e];

/** When a link chosen `e` now stops working (ISO), or null for never */
export const expiresAt = (e: Expiry, now = Date.now()) =>
  e === 'never' ? null : new Date(now + Number(e) * 86_400_000).toISOString();

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const hm = (d: Date) =>
  timeLabel(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);

/** "14 Dec" (with the year when it isn't this one) */
export function shortDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(intlLocale(), {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  }).format(d);
}

/** The row's subtitle once the link is on: "View only · expires 14 Dec" */
export const onLabel = (info: Pick<ViewLinkInfo, 'expiresAt'>) =>
  info.expiresAt
    ? m.sharelink_on_until({ date: shortDate(info.expiresAt) })
    : m.sharelink_on_never();

/** "Opened 4 times, last today at 14:02", or "Not opened yet" */
export function opensLabel(info: Pick<ViewLinkInfo, 'opens' | 'lastOpenedAt'>, now = new Date()) {
  if (!info.opens || !info.lastOpenedAt) return m.sharelink_not_opened();
  const at = new Date(info.lastOpenedAt);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const day = sameDay(at, now)
    ? m.sharelink_today()
    : sameDay(at, yesterday)
      ? m.sharelink_yesterday()
      : shortDate(info.lastOpenedAt, now);
  return m.sharelink_opened({ count: info.opens, when: m.sharelink_at({ day, time: hm(at) }) });
}
