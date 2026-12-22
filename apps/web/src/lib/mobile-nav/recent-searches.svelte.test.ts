import { expect, it } from 'vitest';
import { forgetStored } from '../stored.svelte';
import { recentSearches } from './recent-searches.svelte';

it('is empty in this page too once a logout forgot them', () => {
  recentSearches.remember('#therapy dr. x');
  recentSearches.remember('milk');
  expect(recentSearches.current).toEqual(['milk', '#therapy dr. x']);
  forgetStored('ensydo:recent-searches');
  expect(recentSearches.current).toEqual([]);
  // The next search doesn't bring them back.
  recentSearches.remember('bread');
  expect(recentSearches.current).toEqual(['bread']);
});
