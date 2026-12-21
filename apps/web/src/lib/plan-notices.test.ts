import type { PlanInfo } from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { billing } from './billing.svelte';
import { feedback } from './feedback.svelte';
import { resetPlanNotices, showPlanNotices } from './plan-notices';
import { syncFlow } from './sync-flow.svelte';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

vi.mock('./i18n', () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
  intlLocale: () => 'en',
}));

const plan = (p: Partial<PlanInfo>): PlanInfo => ({
  plan: 'month',
  status: 'active',
  until: '2026-12-01T00:00:00Z',
  syncs: true,
  given: false,
  ...p,
});
const keys = () => feedback.notices.map((n) => n.key);
const now = Date.parse('2026-11-01T12:00:00Z');

describe('plan notices', () => {
  beforeEach(() => resetPlanNotices());

  it('says nothing on a server without billing, or while the plan syncs', () => {
    showPlanNotices({}, [], true, now);
    showPlanNotices({ plan: plan({}) }, [], true, now);
    expect(keys()).toEqual([]);
  });

  it("says the lists don't sync without a plan, with a way to choose one where plans are sold", () => {
    showPlanNotices({ plan: null }, ['l1'], true, now);
    const n = feedback.notices.find((x) => x.key === 'plan-sync')!;
    expect(n.message).toBe('notice_sync_none');
    expect(n.action?.label).toBe('notice_plan_action');
    // Its own lists are why: no second banner for them.
    expect(keys()).toEqual(['plan-sync']);
  });

  it('has no link to pay in the Play build', () => {
    showPlanNotices({ plan: plan({ status: 'paused', syncs: false }) }, [], false, now);
    const n = feedback.notices.find((x) => x.key === 'plan-sync')!;
    expect(n.detail).toBe('notice_sync_paused_play');
    expect(n.action).toBeUndefined();
  });

  it('warns of a failed payment and a free plan that ends within a week', () => {
    showPlanNotices({ plan: plan({ status: 'past_due' }) }, [], true, now);
    expect(keys()).toEqual(['plan-payment']);
    showPlanNotices(
      { plan: plan({ plan: 'free', given: true, until: '2026-11-05T00:00:00Z' }) },
      [],
      true,
      now,
    );
    expect(keys()).toEqual(['plan-free-ends']);
    showPlanNotices({ plan: plan({ plan: 'free', given: true, until: null }) }, [], true, now);
    expect(keys()).toEqual([]);
  });

  it("names a shared list whose owner's sync is paused", () => {
    showPlanNotices({ plan: plan({}) }, ['shared'], true, now);
    expect(keys()).toEqual(['plan-shared']);
    showPlanNotices({}, ['shared'], true, now);
    expect(keys()).toEqual(['plan-shared']);
  });

  it('never offers Tell us: where the plan stands is not a fault', () => {
    showPlanNotices({ plan: null }, [], true, now);
    showPlanNotices({ plan: plan({ status: 'past_due' }) }, ['l1'], true, now);
    expect(feedback.notices.length).toBeGreaterThan(0);
    for (const n of feedback.notices) expect(n.account).toBe(true);
  });

  it('stays closed until the next start once closed', () => {
    showPlanNotices({ plan: null }, [], true, now);
    feedback.notices[0]!.onclose?.();
    feedback.clear('plan-sync');
    showPlanNotices({ plan: null }, [], true, now);
    expect(keys()).toEqual([]);
    resetPlanNotices();
    showPlanNotices({ plan: null }, [], true, now);
    expect(keys()).toEqual(['plan-sync']);
  });
});

describe('the sync flow’s trial banners (T0GEFYhj)', () => {
  const DAY = 24 * 60 * 60_000;
  beforeEach(() => {
    resetPlanNotices();
    store.clear();
  });
  const trial = (until: number, p: Partial<PlanInfo> = {}) =>
    plan({ plan: 'free', trial: true, until: new Date(until).toISOString(), ...p });

  it('asks for a plan three days before the end, not before', () => {
    const until = now + 10 * DAY;
    showPlanNotices({ plan: trial(until) }, [], true, now);
    expect(keys()).toEqual([]);
    showPlanNotices({ plan: trial(until) }, [], true, until - 3 * DAY + 60_000);
    const n = feedback.notices.find((x) => x.key === 'plan-trial-ends')!;
    expect(n.message).toBe('notice_trial_ends');
    expect(n.action?.label).toBe('notice_plan_action');
    // Not the admin's "free sync ends" one.
    expect(keys()).toEqual(['plan-trial-ends']);
  });

  it('Later brings it back once, on the last day', () => {
    const until = now + 10 * DAY;
    const at = until - 2 * DAY;
    vi.setSystemTime(at);
    showPlanNotices({ plan: trial(until) }, [], true, at);
    feedback.notices.find((x) => x.key === 'plan-trial-ends')!.more![0]!.run();
    expect(keys()).toEqual([]);
    // A new start the next day: still put off.
    resetPlanNotices();
    showPlanNotices({ plan: trial(until) }, [], true, at + DAY / 2);
    expect(keys()).toEqual([]);
    // The last day: once more; put off then, it stays away.
    resetPlanNotices();
    vi.setSystemTime(until - DAY / 2);
    showPlanNotices({ plan: trial(until) }, [], true, until - DAY / 2);
    expect(keys()).toEqual(['plan-trial-ends']);
    feedback.notices.find((x) => x.key === 'plan-trial-ends')!.more![0]!.run();
    resetPlanNotices();
    showPlanNotices({ plan: trial(until) }, [], true, until - DAY / 4);
    expect(keys()).toEqual([]);
    vi.useRealTimers();
  });

  it('says when the server copy goes once the trial ended without a plan', () => {
    const deletes = new Date(now + 5 * DAY).toISOString();
    const ended = trial(now - 2 * DAY, { syncs: false, status: 'paused', deletes });
    showPlanNotices({ plan: ended }, [], true, now);
    const n = feedback.notices.find((x) => x.key === 'plan-sync')!;
    expect(n.message).toBe('notice_sync_paused');
    expect(n.detail).toBe('notice_trial_paused_detail');
    // Once it's gone: the plain paused text.
    resetPlanNotices();
    showPlanNotices({ plan: ended }, [], true, now + 6 * DAY);
    expect(feedback.notices.find((x) => x.key === 'plan-sync')!.detail).toBe(
      'notice_sync_paused_detail',
    );
  });

  it("the Play build tells of the trial's end and the server copy, never asks for a plan", () => {
    const until = now + 10 * DAY;
    showPlanNotices({ plan: trial(until) }, [], false, until - DAY);
    const ends = feedback.notices.find((x) => x.key === 'plan-trial-ends')!;
    expect(ends.message).toBe('notice_trial_ends');
    expect(ends.detail).toBe('notice_trial_ends_play');
    expect(ends.action).toBeUndefined();
    resetPlanNotices();
    const deletes = new Date(now + 5 * DAY).toISOString();
    const ended = trial(now - 2 * DAY, { syncs: false, status: 'paused', deletes });
    showPlanNotices({ plan: ended }, [], false, now);
    const paused = feedback.notices.find((x) => x.key === 'plan-sync')!;
    expect(paused.message).toBe('notice_sync_paused');
    expect(paused.detail).toBe('notice_trial_paused_play');
    expect(paused.action).toBeUndefined();
  });

  it('offers the free trial to an account without a plan, calmly, away for a week once closed', () => {
    billing.offer = { prices: [], sandbox: true, trialDays: 14 };
    showPlanNotices({ plan: null, trialOpen: true }, [], true, now);
    const n = feedback.notices.find((x) => x.key === 'plan-sync')!;
    expect(n).toMatchObject({ tone: 'offer', account: true, message: 'notice_sync_offer' });
    n.action!.run();
    expect(syncFlow.offer).toBe('banner');
    syncFlow.offer = null;
    // ✕: not at the next start, nor for a week, then again.
    vi.setSystemTime(now);
    n.onclose!();
    resetPlanNotices();
    showPlanNotices({ plan: null, trialOpen: true }, [], true, now + 6 * DAY);
    expect(keys()).toEqual([]);
    showPlanNotices({ plan: null, trialOpen: true }, [], true, now + 8 * DAY);
    expect(keys()).toEqual(['plan-sync']);
    vi.useRealTimers();
    // No trial for this account (had one), or none on this server: the plan, as before.
    resetPlanNotices();
    showPlanNotices({ plan: null, trialOpen: false }, [], true, now + 8 * DAY);
    expect(feedback.notices.find((x) => x.key === 'plan-sync')!.message).toBe('notice_sync_none');
    resetPlanNotices();
    billing.offer = { prices: [], sandbox: true, trialDays: 0 };
    showPlanNotices({ plan: null, trialOpen: true }, [], true, now + 8 * DAY);
    expect(feedback.notices.find((x) => x.key === 'plan-sync')!.message).toBe('notice_sync_none');
    billing.offer = undefined;
  });

  it('a trial that ended is an offer until the last day before its server copy goes', () => {
    const deletes = now + 5 * DAY;
    const ended = trial(now - 2 * DAY, {
      syncs: false,
      status: 'paused',
      deletes: new Date(deletes).toISOString(),
    });
    showPlanNotices({ plan: ended }, [], true, now);
    expect(feedback.notices.find((x) => x.key === 'plan-sync')!.tone).toBe('offer');
    resetPlanNotices();
    showPlanNotices({ plan: ended }, [], true, deletes - DAY / 2);
    expect(feedback.notices.find((x) => x.key === 'plan-sync')!.tone).toBeUndefined();
  });
});
