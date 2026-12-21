import HeartHandshake from '@lucide/svelte/icons/heart-handshake';
import type { LocalRecord } from '@ensydo/kernel';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { claimStart } from './offers';
import { openLink } from './open';

/**
 * The donate prompt of servers without billing (docs/decisions.md): a row
 * in Settings › Support Ensydo, and once, from the third day or after 12 tasks (whichever comes first), a
 * request at the top of the pane (was two months and 50 tasks).
 * Either of its buttons ends it on every device (tipsSeen `support`); Settings › Support Ensydo's switch
 * (synced `supportPrompts`) hides the request and the sidebar's button, never the row itself.
 * Never in the Play build.
 */
export const SUPPORT_KEY = 'support';
/** When the count to the request started (tipsSeen, so on every device the first one's) */
export const SUPPORT_SINCE_KEY = 'support-since';
/** From the third day: two days after the count started */
const AFTER_MS = 2 * 24 * 60 * 60_000;
const AFTER_TASKS = 12;

/** Whether the request is due: two days since `since` (ISO), or 12 tasks, whichever comes first */
export function supportDue(records: LocalRecord[], since: string, now = Date.now()): boolean {
  if (now - Date.parse(since) >= AFTER_MS) return true;
  let tasks = 0;
  for (const r of records) {
    const p = r.payload;
    if (p?.type === 'item' && p.fields.kind !== 'note' && ++tasks >= AFTER_TASKS) return true;
  }
  return false;
}

/**
 * Shows the request, unless another offer showed in this start already (offers.ts: one a start,
 * TtOIKumj; then it asks at a later start). `answered` marks it done for good (on every device).
 * Returns whether it showed.
 */
export function askForSupport(url: string, answered: () => void): boolean {
  if (!claimStart(SUPPORT_KEY)) return false;
  feedback.warn({
    key: SUPPORT_KEY,
    tone: 'offer',
    icon: HeartHandshake,
    message: m.support_offer(),
    detail: m.support_offer_detail(),
    action: {
      label: m.support_donate(),
      run: () => {
        answered();
        feedback.clear(SUPPORT_KEY);
        void openLink(url);
      },
    },
    onclose: () => {
      answered();
      feedback.note(m.support_offer_closed());
    },
  });
  return true;
}
