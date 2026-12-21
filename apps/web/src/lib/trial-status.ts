import type { Me } from '@ensydo/kernel';

const DAY_MS = 24 * 60 * 60_000;
/** The trial's last days: the account menu's row turns to the accent */
export const TRIAL_SOON_DAYS = 3;

/**
 * Where this account's sync stands, for the account menu's sync row, Settings › Plan and "Your
 * free trial has started" (T0GEFYhj):
 * - `offer`: an account with no plan whose trial can still start (`trialOpen`, the server says)
 * - `trial`: on its free trial, with the days left (a day that has begun counts) and how far
 *   through it is (0–1)
 * - `paused`: the trial ended without a plan; `deletes`: when the server copy goes
 * - null: nothing to say (no billing, a paid or free plan, a paid plan that lapsed)
 */
export type SyncStatus =
  | { kind: 'offer'; days: number }
  | {
      kind: 'trial';
      left: number;
      since: string;
      until: string;
      progress: number;
      soon: boolean;
    }
  | { kind: 'paused'; deletes: string | null };

export function syncStatus(
  me: Pick<Me, 'plan' | 'trialOpen'> | null | undefined,
  trialDays: number,
  now = Date.now(),
): SyncStatus | null {
  const plan = me?.plan;
  if (plan === undefined) return null;
  if (plan === null)
    return trialDays > 0 && me?.trialOpen ? { kind: 'offer', days: trialDays } : null;
  if (!plan.trial) return null;
  if (!plan.syncs) {
    const deletes = plan.deletes && Date.parse(plan.deletes) > now ? plan.deletes : null;
    return { kind: 'paused', deletes };
  }
  if (!plan.until) return null;
  const until = Date.parse(plan.until);
  const length = Math.max(1, trialDays) * DAY_MS;
  const since = until - length;
  const left = Math.max(0, Math.ceil((until - now) / DAY_MS));
  return {
    kind: 'trial',
    left,
    since: new Date(since).toISOString(),
    until: plan.until,
    progress: Math.min(1, Math.max(0, (now - since) / length)),
    soon: left <= TRIAL_SOON_DAYS,
  };
}
