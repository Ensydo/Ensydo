import type { UsageEvent } from '@ensydo/kernel';
import { isExtension } from './native/platform';

/**
 * This device used `event` today, for anonymous usage statistics (pYYOGHqD; ./usage-stats). Only
 * after this device said yes; the rest loads then. Small, since features anywhere call it. Never
 * throws.
 */
export function noteUsage(event: UsageEvent) {
  try {
    if (isExtension) return;
    if (localStorage.getItem('ensydo:usage-share') !== 'yes') return;
    void import('./usage-stats').then((stats) => stats.note(localStorage, event)).catch(() => {});
  } catch {
    // Statistics must never break the app.
  }
}
