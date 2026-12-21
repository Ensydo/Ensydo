import type { Me } from '@ensydo/kernel';
import { feedback } from './feedback.svelte';
import { intlLocale, m } from './i18n';
import { billing, planDay } from './billing.svelte';
import { ui } from './ui.svelte';
import { funnel, syncFlow } from './sync-flow.svelte';
import { syncStatus } from './trial-status';

/**
 * The banners of paid sync (docs/decisions.md), after each sync: this
 * account's lists don't sync (no plan, or it ended), a payment failed, a free plan ends soon, or a
 * shared list's owner's sync is paused. Each says the changes stay on the device; ✕ closes it
 * until the next start. In the Play build (`sells` false) they have no link to pay.
 */
const KEYS = [
  'plan-sync',
  'plan-payment',
  'plan-free-ends',
  'plan-trial-ends',
  'plan-shared',
] as const;
const closed = new Set<string>();
const DAY_MS = 24 * 60 * 60_000;
const SOON_MS = 7 * DAY_MS;
/** The trial's banner: three days before its end (day 11 of 14), and once more on its last day */
const TRIAL_SOON_MS = 3 * DAY_MS;
/** Later (or ✕) on the trial's banner: `<until>:<stage>`, so it comes back on the last day */
const TRIAL_LATER_KEY = 'ensydo:trial-later';
/** ✕ on the free trial's offer: when, so it stays away a week (not just until the next start) */
const OFFER_LATER_KEY = 'ensydo:sync-offer-later';
const OFFER_LATER_MS = 7 * DAY_MS;

function offerPutOff(now: number): boolean {
  try {
    const at = Number(localStorage.getItem(OFFER_LATER_KEY));
    return at > 0 && now - at < OFFER_LATER_MS;
  } catch {
    return false;
  }
}
function putOffOffer(now: number) {
  try {
    localStorage.setItem(OFFER_LATER_KEY, String(now));
  } catch {
    // (Storage off: it comes back with the next start.)
  }
}

function trialLater(until: string): 'soon' | 'last' | null {
  try {
    const [at, stage] = (localStorage.getItem(TRIAL_LATER_KEY) ?? '').split('|');
    return at === until && (stage === 'soon' || stage === 'last') ? stage : null;
  } catch {
    return null;
  }
}
function putOffTrial(until: string, now: number) {
  const stage = Date.parse(until) - now < DAY_MS ? 'last' : 'soon';
  try {
    localStorage.setItem(TRIAL_LATER_KEY, `${until}|${stage}`);
  } catch {
    // (Storage off: it comes back with the next start.)
  }
}

/** For tests: a new start */
export function resetPlanNotices() {
  closed.clear();
  for (const key of KEYS) feedback.clear(key);
}

function openPlan() {
  ui.settingsSection = 'plan';
  ui.settings = true;
}

export function showPlanNotices(
  me: Pick<Me, 'plan' | 'trialOpen'>,
  paused: string[],
  sells: boolean,
  now = Date.now(),
) {
  const plan = me.plan;
  const want = new Map<string, Parameters<typeof feedback.warn>[0]>();
  const action = sells ? { label: m.notice_plan_action(), run: openPlan } : undefined;
  const trialDays = billing.offer?.trialDays ?? 0;
  if (plan !== undefined) {
    if (syncStatus(me, trialDays)?.kind === 'offer') {
      // The sync flow (T0GEFYhj): no plan and the trial never used is an offer, not a problem.
      if (!offerPutOff(now)) {
        funnel('shown', { entry: 'banner' });
        want.set('plan-sync', {
          key: 'plan-sync',
          tone: 'offer',
          message: m.notice_sync_offer(),
          detail: m.notice_sync_offer_detail({ days: trialDays }),
          action: {
            label: m.notice_sync_offer_action(),
            run: () => (syncFlow.offer = 'banner'),
          },
          onclose: () => putOffOffer(Date.now()),
        });
      }
    } else if (!plan?.syncs) {
      // The sync flow: a trial that ended says when its server copy goes (T0GEFYhj).
      const deletes =
        plan?.trial && plan.deletes && Date.parse(plan.deletes) > now ? plan.deletes : null;
      want.set('plan-sync', {
        key: 'plan-sync',
        message: !plan ? m.notice_sync_none() : m.notice_sync_paused(),
        detail: !sells
          ? deletes
            ? m.notice_trial_paused_play({ date: planDay(deletes, intlLocale()) })
            : m.notice_sync_paused_play()
          : !plan
            ? m.notice_sync_none_detail()
            : deletes
              ? m.notice_trial_paused_detail({ date: planDay(deletes, intlLocale()) })
              : m.notice_sync_paused_detail(),
        ...(action ? { action } : {}),
        // A trial that ended is an offer until its server copy's last day.
        ...(plan?.trial && (!deletes || Date.parse(deletes) - now > DAY_MS)
          ? { tone: 'offer' as const }
          : {}),
      });
    } else if (plan.trial && plan.until) {
      // The trial's end is near: a plan keeps the devices in sync. Later brings it back once, on
      // its last day.
      const until = plan.until;
      const left = Date.parse(until) - now;
      const later = trialLater(until);
      if (left < TRIAL_SOON_MS && later !== 'last' && !(later === 'soon' && left >= DAY_MS))
        want.set('plan-trial-ends', {
          key: 'plan-trial-ends',
          tone: 'offer',
          message: m.notice_trial_ends({ date: planDay(until, intlLocale()) }),
          // The Play build asks for no plan (hTzfvT2F): the trial's emails do.
          detail: sells ? m.notice_trial_ends_detail() : m.notice_trial_ends_play(),
          ...(action ? { action } : {}),
          more: [
            {
              label: m.rk_later(),
              faint: true,
              testid: 'trial-later',
              run: () => {
                putOffTrial(until, Date.now());
                feedback.clear('plan-trial-ends');
              },
            },
          ],
          onclose: () => putOffTrial(until, Date.now()),
        });
    } else if (plan.status === 'past_due' && plan.plan !== 'free') {
      want.set('plan-payment', {
        key: 'plan-payment',
        message: m.notice_payment_failed(),
        detail: m.notice_payment_failed_detail(),
        ...(sells ? { action: { label: m.notice_payment_action(), run: openPlan } } : {}),
      });
    } else if (plan.plan === 'free' && plan.until && Date.parse(plan.until) - now < SOON_MS) {
      want.set('plan-free-ends', {
        key: 'plan-free-ends',
        tone: 'offer',
        message: m.notice_free_ends({ date: planDay(plan.until, intlLocale()) }),
        detail: m.notice_free_ends_detail(),
        ...(action ? { action } : {}),
      });
    }
  }
  // Lists left out while this account's own plan syncs: someone else's shared list.
  if (paused.length && (plan === undefined || plan?.syncs))
    want.set('plan-shared', {
      key: 'plan-shared',
      message: m.notice_shared_paused(),
      detail: m.notice_shared_paused_detail(),
    });
  for (const key of KEYS) {
    const notice = want.get(key);
    if (!notice) feedback.clear(key);
    else if (!closed.has(key) && !feedback.notices.some((n) => n.key === key))
      feedback.warn({
        ...notice,
        // Where the account stands, not a fault: no Tell us.
        account: true,
        onclose: () => {
          closed.add(key);
          notice.onclose?.();
        },
      });
  }
}
