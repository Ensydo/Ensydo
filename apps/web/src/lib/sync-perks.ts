import Lock from '@lucide/svelte/icons/lock';
import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
import Users from '@lucide/svelte/icons/users';
import { billing, cheapestMonth, formatPrice, planDay } from './billing.svelte';
import { intlLocale, m } from './i18n';

const DAY_MS = 24 * 60 * 60_000;

/** What sync gives, for the flow's step 1 and the trial's offer (SyncPerks.svelte) */
export const syncPerks = () => [
  { icon: MonitorSmartphone, title: m.sync_perk_devices(), desc: m.sync_perk_devices_desc() },
  { icon: Users, title: m.sync_perk_share(), desc: m.sync_perk_share_desc() },
  { icon: Lock, title: m.sync_perk_e2e(), desc: m.sync_perk_e2e_desc(), encryption: true },
];

/**
 * The trial's button and the line under it: "Start 14-day free trial", "Free until 4 Dec, no
 * card. Then from 3.33 € / month, if you choose." The least a month costs on any plan, so it stays
 * true as plans come; See plans shows them all (PlanCards). The Play build
 * names no price (hTzfvT2F). Without a trial: Start syncing, and from what a month costs.
 */
export function trialOffer(now = Date.now()): { go: string; note: string | null } {
  const days = billing.offer?.trialDays ?? 0;
  const from = cheapestMonth(billing.offer?.prices ?? []);
  const locale = intlLocale();
  if (days > 0) {
    const date = planDay(new Date(now + days * DAY_MS).toISOString(), locale);
    return {
      go: m.sync_trial_go({ days }),
      note:
        billing.sells && from
          ? m.sync_trial_note({ date, price: formatPrice(from, locale) })
          : m.sync_trial_note_play({ date }),
    };
  }
  return {
    go: m.sync_start(),
    note: billing.sells && from ? m.sync_offer_from({ price: formatPrice(from, locale) }) : null,
  };
}
