import { expect } from '@playwright/test';
import { addTask, tasks, test } from './helpers';

/**
 * A self-hosted server without HTTPS (P0Pms0S7): over plain `http://<ip>` the browser has no
 * `crypto.randomUUID`, `navigator.clipboard`, service worker or `navigator.locks`. Get started
 * died with "crypto.randomUUID is not a function". The page here is a secure context (localhost),
 * so the init script takes those APIs away the way an insecure page lacks them.
 */
// @feature:onboarding.local-mode
test('local mode starts and keeps tasks without the secure-context APIs', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    Reflect.deleteProperty(Crypto.prototype, 'randomUUID');
    for (const name of ['clipboard', 'locks', 'serviceWorker']) {
      Reflect.deleteProperty(Navigator.prototype, name);
    }
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);

  await addTask(page, 'Written over plain http');
  await expect(tasks(page)).toContainText(['Written over plain http']);
  expect(errors).toEqual([]);
});
