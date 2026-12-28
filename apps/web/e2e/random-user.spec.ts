import { expect, request } from '@playwright/test';
import { apiAccount, setUp, test, withServiceWorker, workerMasterKey } from './helpers';
import { nodeDevice } from './seed';
import { RandomUser } from './random-user';

/**
 * A random user of the real app, on a computer and on a phone (random-user.ts). A pull request
 * does the same few steps each time; every night does many with a new seed (nightly.yml), printed
 * first. To do them again: `RANDOM_SEED=<seed> pnpm test:e2e random-user -g phone`, with
 * `RANDOM_STEPS` or `RANDOM_MINUTES`.
 */
const SEED = Number(process.env.RANDOM_SEED ?? 1);
const MINUTES = Number(process.env.RANDOM_MINUTES ?? 0);
const STEPS = Number(process.env.RANDOM_STEPS ?? (MINUTES ? Infinity : 40));

for (const phone of [false, true]) {
  // @feature:tasks.add
  test(`a random user on a ${phone ? 'phone' : 'computer'}: nothing breaks, is lost or doubled`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(MINUTES ? (MINUTES + 5) * 60_000 : Math.max(180_000, STEPS * 5000));
    console.log(`the random user's seed: ${SEED}`);
    const ctx = await browser.newContext({
      baseURL,
      // Reloads without a connection come from its copy of the app.
      ...withServiceWorker,
      ...(phone
        ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1280, height: 800 } }),
    });
    const page = await ctx.newPage();
    // A task opens in its row (the app's own choice) or beside the list (the helpers').
    if (!(SEED % 2))
      await page.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    const name = `e2e-random-${Date.now()}-${phone ? 'p' : 'c'}`;
    await setUp(page, name, async (s) => {
      await s.list('Home', {
        sections: ['Kitchen', 'Garden'],
        tasks: [
          'Laundry',
          'Vacuum',
          { title: 'Dishes', section: 'Kitchen' },
          { title: 'Mow the lawn', section: 'Garden' },
        ],
      });
      await s.list('Work', { tasks: ['Report', 'Slides', 'Invoice'] });
      await s.tasks(s.inbox, ['Groceries', 'Post office']);
    });
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    const { id } = (await (await page.request.get('/api/me')).json()) as { id: string };
    // Signed in by itself: the server tells of a change only the sessions that didn't make it.
    const session = await request.newContext({ baseURL });
    await apiAccount(session, name);
    const other = await nodeDevice(session, baseURL!, id, await workerMasterKey());
    const user = new RandomUser({ page, seed: SEED, phone, other });
    try {
      await user.run({ until: MINUTES ? Date.now() + MINUTES * 60_000 : Infinity, steps: STEPS });
    } catch (e) {
      await page.screenshot({ path: test.info().outputPath('broken.png') }).catch(() => undefined);
      const last = user.did.slice(-15).join('\n  ');
      throw new Error(
        `seed ${SEED}, ${e instanceof Error ? e.message : String(e)}\nthe last it did:\n  ${last}\nthe console: ${user.console.slice(-5).join('\n')}`,
        { cause: e },
      );
    } finally {
      await session.dispose();
    }
  });
}
