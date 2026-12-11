import { expect, type Page } from '@playwright/test';
import { createHabit, createHabitCategory, setCheckin } from '@ensydo/core';
import { test, setUp, localDay, saved, settled, syncNow, habitCards } from './helpers';

// The cards (faces, lines): Year, as before Table was the default
test.beforeEach(habitCards);

/**
 * Watching a routine (6p0xZrPZ, option B): in a routine's Share each person picked does it too or
 * only watches. A watcher is invited to the routine's own list to read only (a viewer): the
 * routine shows on their Routines page as any routine shared with them (under Shared with me until
 * they file it in a category of theirs), with whose it is and its streak, and no check; the list
 * isn't in their sidebar. A tap opens its details, read only, with Stop watching. Made someone who
 * does it too, it's theirs to check off.
 */

const card = (page: Page, name: string) => page.getByTestId('habit').filter({ hasText: name });

test('share a routine to watch: under Shared with me on their Routines page, no check, then does it too', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const kathiName = `e2e-watch-kathi-${stamp}`;
  const annName = `e2e-watch-ann-${stamp}`;
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const kathi = await ctxK.newPage();
  await setUp(kathi, kathiName, async (s) => s.open('/routines'));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, annName, async (s) => {
    // Kathi is someone Ann shares a list with, so Share offers her.
    const flat = await s.list('Flat');
    await s.share(flat, kathi);
    const id = await createHabit(s.engine, {
      order: 'a0',
      startDate: localDay(-10),
      name: 'Meditate',
    });
    for (const d of [-3, -2, -1]) await setCheckin(s.engine, id, localDay(d), { count: 1 });
    s.open('/routines');
  });

  // Share: Kathi ticked, then Watches.
  await card(a, 'Meditate').click();
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const sheet = a.getByTestId('habit-move');
  await sheet.getByTestId('habit-share-person').filter({ hasText: kathiName }).click();
  const role = sheet.getByTestId('habit-share-role').filter({ hasText: kathiName });
  await expect(role.getByTestId('habit-share-does')).toHaveAttribute('aria-checked', 'true');
  await role.getByTestId('habit-share-watches').click();
  await expect(role.getByTestId('habit-share-watches')).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByTestId('habit-share-watch-note')).toContainText(
    `${kathiName} will see “Meditate” and its check-ins in their app.`,
  );
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  await expect(a.getByText(new RegExp(`Invited ${kathiName} to “Meditate”`)).first()).toBeVisible();

  // Kathi is asked to watch it; accepted, it's under Shared with me: whose, the streak, no check.
  await syncNow(kathi);
  const banner = kathi.getByTestId('invitation-banner');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    new RegExp(`invites you to watch “Meditate”`),
    { timeout: 15_000 },
  );
  await banner.getByRole('button', { name: 'Accept' }).click();
  await expect(banner).toHaveCount(0);
  const watched = kathi
    .getByTestId('habits-group-shared')
    .getByTestId('habit')
    .filter({ hasText: 'Meditate' });
  /** Her cards of routines she only watches */
  const watching = kathi.locator('[data-testid=habit][data-watching]');
  await expect(watched).toBeVisible({ timeout: 15_000 });
  await expect(watched.getByTestId('habit-watched-owner')).toHaveText(annName);
  await expect(watched.getByTestId('habit-streak')).toHaveText('3');
  await expect(watched.getByTestId('habit-check')).toHaveCount(0);
  await expect(watched.getByTestId('habit-not-joined')).toHaveCount(0);
  // Not a list of hers: not in the sidebar, and not hers to do in Today.
  await expect(kathi.getByTestId('list').filter({ hasText: 'Meditate' })).toHaveCount(0);
  await kathi.goto('/today');
  await expect(kathi.getByRole('heading', { level: 1 })).toHaveText('Today');
  await expect(kathi.getByTestId('list-habit').filter({ hasText: 'Meditate' })).toHaveCount(0);
  await kathi.goto('/routines');
  await expect(watched).toBeVisible();

  // Ann makes her someone who does it too, in the same Share (once her app knows Kathi joined).
  await saved(a);
  await syncNow(a);
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const again = sheet.getByTestId('habit-share-role').filter({ hasText: kathiName });
  await expect(again.getByTestId('habit-share-watches')).toHaveAttribute('aria-checked', 'true', {
    timeout: 15_000,
  });
  await again.getByTestId('habit-share-does').click();
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);

  // Kathi's now does it: no longer only watched, with a check.
  await expect(async () => {
    await syncNow(kathi);
    await expect(watching).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(card(kathi, 'Meditate').getByTestId('habit-check')).toBeVisible();
  // Shared with her and not filed in a category of hers yet: under Shared with me (2026-12-04)
  await expect(
    kathi.getByTestId('habits-group-shared').getByTestId('habit').filter({ hasText: 'Meditate' }),
  ).toBeVisible();
  await ctx.close();
  await ctxK.close();
});

test('a watched routine opens read only, is filed in a category of theirs, and they stop watching', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const kathiName = `e2e-watch2-kathi-${stamp}`;
  const annName = `e2e-watch2-ann-${stamp}`;
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const kathi = await ctxK.newPage();
  await setUp(kathi, kathiName, async (s) => {
    await createHabitCategory(s.engine, { name: 'Friends', order: 'a0' });
    s.open('/routines');
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, annName, async (s) => {
    const flat = await s.list('Flat');
    await s.share(flat, kathi);
    const id = await createHabit(s.engine, { order: 'a0', startDate: localDay(-10), name: 'Walk' });
    for (const d of [-2, -1]) await setCheckin(s.engine, id, localDay(d), { count: 1 });
    s.open('/routines');
  });

  // Ann shares it with Kathi to watch.
  await card(a, 'Walk').click();
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const sheet = a.getByTestId('habit-move');
  await sheet.getByTestId('habit-share-person').filter({ hasText: kathiName }).click();
  await sheet
    .getByTestId('habit-share-role')
    .filter({ hasText: kathiName })
    .getByTestId('habit-share-watches')
    .click();
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);

  // Kathi accepts: under Shared with me, and a tap opens its details, read only.
  await syncNow(kathi);
  const banner = kathi.getByTestId('invitation-banner');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    /invites you to watch “Walk”/,
    { timeout: 15_000 },
  );
  await banner.getByRole('button', { name: 'Accept' }).click();
  const shared = kathi.getByTestId('habits-group-shared');
  const walk = card(kathi, 'Walk');
  await expect(shared.getByTestId('habit').filter({ hasText: 'Walk' })).toBeVisible({
    timeout: 15_000,
  });
  await walk.click();
  const detail = kathi.getByTestId('habit-detail');
  await expect(detail.getByTestId('habit-watch-note')).toHaveText(
    `${annName}'s routine. You see it and its check-ins; you can't check in or change it here.`,
  );
  await expect(detail.getByTestId('habit-streak')).toHaveText('2');
  for (const none of ['habit-check', 'habit-share', 'habit-join-top', 'routine-add-open'])
    await expect(detail.getByTestId(none)).toHaveCount(0);
  // Its month's days are only shown, not buttons to check in with
  await expect(detail.getByTestId('habit-month')).toBeVisible();
  await expect(detail.getByTestId('habit-month').getByRole('button')).toHaveCount(0);
  await kathi.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // Filed in her category Friends by a drag onto its heading: hers alone, kept after a reload.
  const friends = kathi.locator('[data-section-id]:has-text("Friends") + * [data-habit-grid]');
  await settled(kathi);
  const from = (await walk.boundingBox())!;
  await kathi.mouse.move(from.x + 20, from.y + 14);
  await kathi.mouse.down();
  await expect(async () => {
    const to = (await kathi
      .locator('[data-section-id]')
      .filter({ hasText: 'Friends' })
      .boundingBox())!;
    await kathi.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 12 });
    await expect(friends.getByTestId('habit').filter({ hasText: 'Walk' })).toHaveCount(1, {
      timeout: 500,
    });
  }).toPass();
  await kathi.mouse.up();
  await expect(friends.getByTestId('habit').filter({ hasText: 'Walk' })).toBeVisible();
  await expect(shared).toHaveCount(0);
  await saved(kathi);
  await syncNow(kathi);
  await kathi.reload();
  await expect(friends.getByTestId('habit').filter({ hasText: 'Walk' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(walk.getByTestId('habit-check')).toHaveCount(0);

  // Kathi stops watching: asked first, then it's gone from her Routines page.
  await walk.click();
  await detail.getByRole('button', { name: 'Routine menu' }).click();
  await kathi.getByTestId('habit-unwatch').click();
  const ask = kathi.getByTestId('leave-list-dialog');
  await expect(ask).toContainText('Stop watching “Walk”?');
  await ask.getByTestId('leave-list-confirm').click();
  await expect(walk).toHaveCount(0, { timeout: 15_000 });
  await expect(kathi).toHaveURL(/\/routines/);
  await ctx.close();
  await ctxK.close();
});
