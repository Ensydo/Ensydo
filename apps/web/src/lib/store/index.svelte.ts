import type { PlanInfo } from '@ensydo/kernel';
import * as api from '#lib/api.js';
import { billing, openPayment } from '#lib/billing.svelte.js';
import { playManageUrl } from './play';

/**
 * Where a running plan is managed, from here: `google_play` → Play's subscriptions page (a link
 * on every platform; bought in the Android app), `web` → the provider's portal, `elsewhere` →
 * only said, not linked (where no prices show, billing.sells). Null: nothing to manage.
 */
export function manageWhere(
  plan: PlanInfo | null | undefined,
): 'google_play' | 'web' | 'elsewhere' | null {
  if (!plan || plan.plan === 'free') return null;
  if (plan.store === 'google_play') return 'google_play';
  // Bought before servers said where (store missing): the web's.
  return billing.sells ? 'web' : 'elsewhere';
}

/** Opens where `plan` is managed (manageWhere), outside the app */
export async function manage(plan: PlanInfo): Promise<void> {
  if (plan.store === 'google_play') {
    const product =
      billing.offer?.stores?.google_play?.[plan.plan === 'month' ? 'month' : 'year']?.product;
    window.open(playManageUrl(product), '_blank', 'noopener');
    return;
  }
  await openPayment(api.billingPortal);
}
