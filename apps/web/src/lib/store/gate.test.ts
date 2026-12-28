import { describe, expect, it } from 'vitest';
import type { PlanInfo } from '@ensydo/kernel';
import { billing } from '#lib/billing.svelte.js';
import { manageWhere } from './index.svelte';
import { playManageUrl } from './play';

const paid = (store: PlanInfo['store']): PlanInfo => ({
  plan: 'year',
  status: 'active',
  until: '2027-11-25T00:00:00Z',
  syncs: true,
  given: false,
  store,
});

describe('where a plan is managed', () => {
  it("Play's plans in Play, everywhere", () => {
    expect(manageWhere(paid('google_play'))).toBe('google_play');
    billing.sells = true;
    expect(manageWhere(paid('google_play'))).toBe('google_play');
  });

  it("a plan paid on the web: the provider's page on the web, only words where no prices show", () => {
    billing.sells = true;
    expect(manageWhere(paid('web'))).toBe('web');
    billing.sells = false;
    expect(manageWhere(paid('web'))).toBe('elsewhere');
  });

  it('a free plan or none has nothing to manage', () => {
    expect(manageWhere(null)).toBeNull();
    expect(manageWhere({ ...paid(undefined), plan: 'free' })).toBeNull();
  });
});

describe('playManageUrl', () => {
  it("opens this app's subscription on Play's page", () => {
    const url = new URL(playManageUrl('sync'));
    expect(url.origin + url.pathname).toBe('https://play.google.com/store/account/subscriptions');
    expect(url.searchParams.get('sku')).toBe('sync');
    expect(url.searchParams.get('package')).toBe('com.ensydo.app');
  });
  it('opens all subscriptions without a product', () => {
    expect(playManageUrl(undefined)).toBe('https://play.google.com/store/account/subscriptions');
  });
});
