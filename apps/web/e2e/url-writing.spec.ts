import { expect } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

type Sample = { card: boolean; url: string; writing: boolean; why: string };

/**
 * On a phone a task's card shows as it's selected; its history entry comes with the URL effect's
 * `goto` a moment later (workspace/navigation.svelte.ts). A Back in between left the entry under
 * the card, which stayed open (Y5DYz1ES). So `data-writing` is on <html> for that whole moment, and
 * the e2e's goBack waits for it (helpers' afterBack; H07TB7fT). This samples every DOM change and
 * history write from the tap on: no sample may show the card without its URL or `data-writing`.
 */
for (const details of ['inline', 'sheet'] as const)
  test(`phone, card ${details}: data-writing until the opened task's URL is written (H07TB7fT)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ hasTouch: true });
    const a = await ctx.newPage();
    const testId = details === 'inline' ? 'inline-detail' : 'task-detail';
    let samples: Sample[] | null = null;
    // In every document (a reload keeps sampling): each DOM change and history write, to here.
    await a.exposeBinding('urlWritingSample', (_, s: Sample) => samples?.push(s));
    await a.addInitScript((testId) => {
      const send = (why: string) =>
        (window as unknown as { urlWritingSample: (s: Sample) => void }).urlWritingSample({
          card: !!document.querySelector(`[data-testid="${testId}"]`),
          url: location.pathname,
          writing: document.documentElement.hasAttribute('data-writing'),
          why,
        });
      new MutationObserver(() => send('dom')).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
      });
      const { pushState, replaceState } = history;
      history.pushState = function (...args) {
        pushState.apply(this, args);
        send('push');
      };
      history.replaceState = function (...args) {
        replaceState.apply(this, args);
        send('replace');
      };
    }, testId);
    await setUp(a, `e2e-url-writing-${details}-${Date.now()}`, async (s) =>
      s.open(await s.list('Errands', { tasks: [{ title: 'Post office' }, { title: 'Bakery' }] })),
    );
    await expect(tasks(a)).toHaveCount(2);
    await a.evaluate(
      (d) => localStorage.setItem('ensydo:phone-details', JSON.stringify(d)),
      details,
    );
    await a.setViewportSize({ width: 390, height: 800 });
    await a.reload();
    await expect(tasks(a)).toHaveCount(2);
    const card = a.getByTestId(testId);

    for (const title of ['Post office', 'Bakery']) {
      await expect(card).toHaveCount(0);
      const seen: Sample[] = [];
      samples = seen;
      await tasks(a).filter({ hasText: title }).getByTestId('task-title').tap();
      await expect(card).toBeVisible();
      await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
      await expect(a.locator('html[data-writing]')).toHaveCount(0);
      samples = null;
      // The card showed (and on the old code, before its URL): data-writing covered that moment.
      expect(seen.some((s) => s.card)).toBe(true);
      expect(seen.filter((s) => s.card && !/\/t\//.test(s.url) && !s.writing)).toEqual([]);
      await a.goBack();
      await expect(card).toHaveCount(0);
      await expect(a).not.toHaveURL(/\/t\//);
    }
    await ctx.close();
  });
