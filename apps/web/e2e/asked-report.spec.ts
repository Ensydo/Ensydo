import { expect, type Request } from '@playwright/test';
import { account, settingsTab, setUp, tasks, test, touchAgain } from './helpers';

/**
 * With Send diagnostics off, something going wrong asks once for a report of that one error
 * (8hkzzCvi; lib/asked-report.ts).
 *
 * A guarded part fails on a `ensydo:crash-test` event (CrashProbe.svelte), as in crash.spec.ts.
 */

const TITLE = 'Secret plan for the surprise party';

// @feature:feedback.crash-report
test('a crash asks once: what is in it shows first, Send posts only the report', async ({
  page,
}) => {
  await setUp(
    page,
    `e2e-asked-report-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    (s) => s.tasks(s.inbox, [TITLE]),
  );
  await expect(tasks(page).filter({ hasText: TITLE })).toBeVisible();
  const posted: Request[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/problem-reports')) posted.push(r);
  });

  const crash = () =>
    page.evaluate(() =>
      dispatchEvent(
        new CustomEvent('ensydo:crash-test', { detail: { where: 'list', in: 'effect' } }),
      ),
    );
  await crash();
  const toast = page.getByTestId('crash-toast');
  await toast.getByTestId('crash-send-report').click();

  const sheet = page.getByTestId('asked-report-sheet');
  await expect(sheet).toContainText('Send a report?');
  await sheet.getByTestId('asked-report-see').click();
  const rows = sheet.getByTestId('asked-report-rows');
  // The thrown error itself (not SvelteKit's stand-in), where and on which screen.
  await expect(rows).toContainText('Error: crash test (list, effect)');
  await expect(rows).toContainText('crash · list');
  await expect(rows).not.toContainText(TITLE);
  expect(posted).toEqual([]);

  const sent = page.waitForRequest((r) => r.url().endsWith('/api/problem-reports'));
  await sheet.getByTestId('asked-report-send').click();
  const body = (await sent).postDataJSON() as { reports: Record<string, unknown>[] };
  expect(body.reports).toHaveLength(1);
  expect(Object.keys(body.reports[0]!).sort()).toEqual([
    'at',
    'kind',
    'message',
    'platform',
    'screen',
    'source',
    'stack',
    'uptime',
    'version',
    'where',
  ]);
  expect(JSON.stringify(body)).not.toContain(TITLE);
  // Not tied to anyone: no session goes with it.
  expect((await sent).headers()['authorization']).toBeUndefined();
  await expect(sheet).toBeHidden();

  // The same kind again this session: the toast, no second question.
  await crash();
  await expect(toast).toBeVisible();
  await expect(toast.getByTestId('crash-send-report')).toHaveCount(0);
});

// @feature:feedback.crash-report
test('the offer goes by itself, its time runs along the toast, and a hold keeps it', async ({
  page,
}) => {
  await setUp(page, `e2e-asked-timer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  // An uncaught error: the same toast at the bottom, with Send report and its time running down.
  await page.evaluate(() => {
    const error = new TypeError("Cannot read properties of undefined (reading 'due')");
    dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
  });
  const toast = page.getByTestId('crash-toast');
  await expect(toast.getByTestId('crash-send-report')).toBeVisible();
  await expect(toast.getByTestId('time-left')).toBeVisible();
  // Held while the pointer is on it: its time stands still; let go, and it runs again.
  const running = () =>
    toast.getByTestId('time-left').evaluate((el) =>
      el
        .getAnimations()
        .map((a) => a.playState)
        .join(),
    );
  await toast.hover();
  await expect.poll(running).toBe('paused');
  await page.mouse.move(0, 0);
  await expect.poll(running).toBe('running');
  // Left alone, it goes by itself (the report isn't sent).
  await expect(toast).toBeHidden({ timeout: 20_000 });
});

// @feature:feedback.crash-report
test('phone: the offer sits at the top, and a swipe up lets it go without asking', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await setUp(page, `e2e-asked-swipe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await touchAgain(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const error = new TypeError("Cannot read properties of undefined (reading 'due')");
    dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
  });
  const toast = page.getByTestId('crash-toast');
  const send = toast.getByTestId('crash-send-report');
  await expect(send).toBeVisible();
  // At the top, across the screen (the activity card's place), clear of the bar and +.
  const card = toast.locator(':scope > div');
  await expect
    .poll(async () => {
      const [c, bar] = [
        (await card.boundingBox())!,
        (await page.getByTestId('nav-bar').boundingBox())!,
      ];
      return {
        top: c.y < 40,
        centred: Math.round(c.x - (390 - c.x - c.width)),
        wide: c.width > 350,
        aboveBar: c.y + c.height < bar.y,
      };
    })
    .toEqual({ top: true, centred: 0, wide: true, aboveBar: true });
  // Its words aren't cut off.
  const title = card.locator('.crash-words > :first-child');
  expect(await title.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);

  const box = (await send.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  // A short drag: it goes back home, still offering. (Let go while moving back a little, so it's
  // no fling whatever the runner's frame times: the speed is the last move's, and 30 px in 4 steps
  // at ~16 ms a frame was just under a fling's 0.5 px/ms, over it on a busy runner; PWGkfi0G.)
  const drawn = () =>
    card.evaluate((el) => Math.round(parseFloat((el as HTMLElement).style.translate)));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 4 });
  await expect.poll(drawn).toBe(40);
  await page.mouse.move(x + 30, y);
  await expect.poll(drawn).toBe(30);
  await page.mouse.up();
  await expect(send).toBeVisible();
  await expect(page.getByTestId('asked-report-sheet')).toHaveCount(0);
  await expect.poll(async () => Math.round((await send.boundingBox())!.x - box.x)).toBe(0);

  // Swiped up from Send report: it goes, and the swipe's click asked nothing.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 120, { steps: 8 });
  await page.mouse.up();
  await expect(toast).toHaveCount(0);
  await expect(page.getByTestId('asked-report-sheet')).toHaveCount(0);
  await ctx.close();
});

test('a change not saved shows on the same card, in its own words, until it is answered', async ({
  page,
}) => {
  await setUp(page, `e2e-asked-save-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, (s) =>
    s.tasks(s.inbox, ['Water the plants']),
  );
  await tasks(page).filter({ hasText: 'Water the plants' }).getByTestId('task-title').click();
  const title = page.getByTestId('task-detail').getByLabel('Title', { exact: true });
  await expect(title).toHaveValue('Water the plants');
  // The local database refuses writes (a full disk, a closed database).
  await page.evaluate(() => {
    const fail = () => {
      throw new DOMException('Refused by the test', 'QuotaExceededError');
    };
    IDBObjectStore.prototype.put = fail;
    IDBObjectStore.prototype.add = fail;
  });
  await title.fill('Water the plants twice');
  const toast = page.getByTestId('crash-toast');
  await expect(toast).toContainText("Your last change wasn't saved");
  await expect(toast).toContainText('This device is out of space');
  await expect(toast.getByTestId('crash-send-report')).toBeVisible();
  // No banner beside it, and no time running: it stays until it's answered.
  await expect(page.getByTestId('notice')).toHaveCount(0);
  await expect(toast.getByTestId('time-left')).toHaveCount(0);
  // Escape lets it go.
  await toast.getByTestId('crash-send-report').focus();
  await page.keyboard.press('Escape');
  await expect(toast).toHaveCount(0);
});

// @feature:settings.diagnostics
test('local mode: Privacy says diagnostics are off and, while it asks, that it asks (y5xNKF5E)', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy');
  const line = page.getByTestId('local-diagnostics');
  await expect(line).toHaveText(
    'Diagnostics: off. If something goes wrong, Ensydo asks before sending a report.',
  );
  // Don't ask again: then it only says off.
  await page.getByRole('switch', { name: 'Ask to send a report' }).click();
  await expect(line).toHaveText('Diagnostics: off.');
});
