import { expect } from '@playwright/test';
import { test } from './helpers';

// A context a test leaves open is closed after it: left open, they piled up in the worker's
// browser over a release run until the host ran out of memory (Jt5brE1g).
test.describe.configure({ mode: 'serial' });

test('a test leaves its context open', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  expect(browser.contexts()).toContain(ctx);
});

test('the next test on the worker finds it closed', ({ browser }) => {
  expect(browser.contexts()).toEqual([]);
});
