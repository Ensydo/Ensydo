import type { PlanInfo } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { syncStatus } from './trial-status';

const DAY = 24 * 60 * 60_000;
const now = Date.parse('2026-11-20T12:00:00Z');
const plan = (p: Partial<PlanInfo>): PlanInfo => ({
  plan: 'free',
  status: 'active',
  until: null,
  syncs: true,
  given: false,
  ...p,
});

describe('syncStatus', () => {
  it('offers the trial to an account without a plan, only while the server would start it', () => {
    expect(syncStatus({ plan: null, trialOpen: true }, 14, now)).toEqual({
      kind: 'offer',
      days: 14,
    });
    expect(syncStatus({ plan: null, trialOpen: true }, 0, now)).toBeNull();
    // Had one before, its address unconfirmed…: the plan, not the trial.
    expect(syncStatus({ plan: null, trialOpen: false }, 14, now)).toBeNull();
    expect(syncStatus({ plan: null }, 14, now)).toBeNull();
    // No billing on this server: nothing to say.
    expect(syncStatus({}, 14, now)).toBeNull();
  });

  it('counts the days left of a trial, a begun day as one, and how far through it is', () => {
    const until = new Date(now + 11.5 * DAY).toISOString();
    expect(syncStatus({ plan: plan({ trial: true, until }) }, 14, now)).toEqual({
      kind: 'trial',
      left: 12,
      since: new Date(now - 2.5 * DAY).toISOString(),
      until,
      progress: 2.5 / 14,
      soon: false,
    });
  });

  it('is soon from three days left, down to its last hours', () => {
    const left = (days: number) =>
      syncStatus(
        { plan: plan({ trial: true, until: new Date(now + days * DAY).toISOString() }) },
        14,
        now,
      );
    expect(left(3.5)).toMatchObject({ left: 4, soon: false });
    expect(left(3)).toMatchObject({ left: 3, soon: true });
    expect(left(0.1)).toMatchObject({ left: 1, soon: true });
  });

  it('says sync is paused after a trial, with when the server copy goes while it is there', () => {
    const deletes = new Date(now + 5 * DAY).toISOString();
    expect(syncStatus({ plan: plan({ trial: true, syncs: false, deletes }) }, 14, now)).toEqual({
      kind: 'paused',
      deletes,
    });
    const gone = new Date(now - DAY).toISOString();
    expect(
      syncStatus({ plan: plan({ trial: true, syncs: false, deletes: gone }) }, 14, now),
    ).toEqual({
      kind: 'paused',
      deletes: null,
    });
  });

  it('has nothing to say about a paid plan, free sync from an admin, or a paid plan that lapsed', () => {
    expect(
      syncStatus({ plan: plan({ plan: 'month', until: '2026-12-20T00:00:00Z' }) }, 14, now),
    ).toBeNull();
    expect(syncStatus({ plan: plan({ given: true }) }, 14, now)).toBeNull();
    expect(syncStatus({ plan: plan({ given: true, admin: true }) }, 14, now)).toBeNull();
    expect(
      syncStatus({ plan: plan({ plan: 'month', syncs: false, status: 'paused' }) }, 14, now),
    ).toBeNull();
  });
});
