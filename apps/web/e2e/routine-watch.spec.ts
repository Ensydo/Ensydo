import { expect, type Page } from '@playwright/test';
import { createHabit, createHabitCategory, setCheckin } from '@ensydo/kernel';
import {
  test,
  setUp,
  localDay,
  saved,
  settled,
  syncNow,
  habitCards,
  invitationSent,
} from './helpers';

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

// @feature:habits.watch
test('share a routine to watch: under Shared with me on their Routines page, no check, then does it too', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const samName = `e2e-watch-sam-${stamp}`;
  const annName = `e2e-watch-ann-${stamp}`;
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const sam = await ctxK.newPage();
  await setUp(sam, samName, async (s) => s.open('/routines'));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, annName, async (s) => {
    // Sam is someone Ann shares a list with, so Share offers her.
    const flat = await s.list('Flat');
    await s.share(flat, sam);
    const id = await createHabit(s.engine, {
      order: 'a0',
      startDate: localDay(-10),
      name: 'Meditate',
    });
    for (const d of [-3, -2, -1]) await setCheckin(s.engine, id, localDay(d), { count: 1 });
    s.open('/routines');
  });

  // Share: Sam ticked, then Watches.
  await card(a, 'Meditate').click();
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const sheet = a.getByTestId('habit-move');
  await sheet.getByTestId('habit-share-person').filter({ hasText: samName }).click();
  const role = sheet.getByTestId('habit-share-role').filter({ hasText: samName });
  await expect(role.getByTestId('habit-share-does')).toHaveAttribute('aria-checked', 'true');
  await role.getByTestId('habit-share-watches').click();
  await expect(role.getByTestId('habit-share-watches')).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByTestId('habit-share-watch-note')).toContainText(
    `${samName} will see “Meditate” and its check-ins in their app.`,
  );
  const sent = invitationSent(a);
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  await sent;
  await expect(a.getByText(new RegExp(`Invited ${samName} to “Meditate”`)).first()).toBeVisible();

  // Sam is asked to watch it; accepted, it's under Shared with me: whose, the streak, no check.
  await syncNow(sam);
  const banner = sam.getByTestId('invitation-banner');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    new RegExp(`invites you to watch “Meditate”`),
    { timeout: 15_000 },
  );
  await banner.getByRole('button', { name: 'Accept' }).click();
  await expect(banner).toHaveCount(0);
  const watched = sam
    .getByTestId('habits-group-shared')
    .getByTestId('habit')
    .filter({ hasText: 'Meditate' });
  /** Her cards of routines she only watches */
  const watching = sam.locator('[data-testid=habit][data-watching]');
  await expect(watched).toBeVisible({ timeout: 15_000 });
  await expect(watched.getByTestId('habit-watched-owner')).toHaveText(annName);
  await expect(watched.getByTestId('habit-streak')).toHaveText('3');
  await expect(watched.getByTestId('habit-check')).toHaveCount(0);
  await expect(watched.getByTestId('habit-not-joined')).toHaveCount(0);
  // Not a list of hers: not in the sidebar, and not hers to do in Today.
  await expect(sam.getByTestId('list').filter({ hasText: 'Meditate' })).toHaveCount(0);
  await sam.goto('/today');
  await expect(sam.getByRole('heading', { level: 1 })).toHaveText('Today');
  await expect(sam.getByTestId('list-habit').filter({ hasText: 'Meditate' })).toHaveCount(0);
  await sam.goto('/routines');
  await expect(watched).toBeVisible();

  // Ann makes her someone who does it too, in the same Share (once her app knows Sam joined).
  await saved(a);
  await syncNow(a);
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const again = sheet.getByTestId('habit-share-role').filter({ hasText: samName });
  await expect(again.getByTestId('habit-share-watches')).toHaveAttribute('aria-checked', 'true', {
    timeout: 15_000,
  });
  await again.getByTestId('habit-share-does').click();
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);

  // Sam's now does it: no longer only watched, with a check.
  await expect(async () => {
    await syncNow(sam);
    await expect(watching).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(card(sam, 'Meditate').getByTestId('habit-check')).toBeVisible();
  // Shared with her and not filed in a category of hers yet: under Shared with me (2026-12-04)
  await expect(
    sam.getByTestId('habits-group-shared').getByTestId('habit').filter({ hasText: 'Meditate' }),
  ).toBeVisible();
  await ctx.close();
  await ctxK.close();
});

// @feature:habits.watch
test('a watched routine opens read only, is filed in a category of theirs, and they stop watching', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const samName = `e2e-watch2-sam-${stamp}`;
  const annName = `e2e-watch2-ann-${stamp}`;
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const sam = await ctxK.newPage();
  await setUp(sam, samName, async (s) => {
    await createHabitCategory(s.engine, { name: 'Friends', order: 'a0' });
    s.open('/routines');
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, annName, async (s) => {
    const flat = await s.list('Flat');
    await s.share(flat, sam);
    const id = await createHabit(s.engine, { order: 'a0', startDate: localDay(-10), name: 'Walk' });
    for (const d of [-2, -1]) await setCheckin(s.engine, id, localDay(d), { count: 1 });
    s.open('/routines');
  });

  // Ann shares it with Sam to watch.
  await card(a, 'Walk').click();
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const sheet = a.getByTestId('habit-move');
  await sheet.getByTestId('habit-share-person').filter({ hasText: samName }).click();
  await sheet
    .getByTestId('habit-share-role')
    .filter({ hasText: samName })
    .getByTestId('habit-share-watches')
    .click();
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);

  // Sam accepts: under Shared with me, and a tap opens its details, read only.
  await syncNow(sam);
  const banner = sam.getByTestId('invitation-banner');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    /invites you to watch “Walk”/,
    { timeout: 15_000 },
  );
  await banner.getByRole('button', { name: 'Accept' }).click();
  const shared = sam.getByTestId('habits-group-shared');
  const walk = card(sam, 'Walk');
  await expect(shared.getByTestId('habit').filter({ hasText: 'Walk' })).toBeVisible({
    timeout: 15_000,
  });
  await walk.click();
  const detail = sam.getByTestId('habit-detail');
  await expect(detail.getByTestId('habit-watch-note')).toHaveText(
    `${annName}'s routine. You see it and its check-ins; you can't check in or change it here.`,
  );
  await expect(detail.getByTestId('habit-streak')).toHaveText('2');
  for (const none of ['habit-check', 'habit-share', 'habit-join-top', 'routine-add-open'])
    await expect(detail.getByTestId(none)).toHaveCount(0);
  // Its month's days are only shown, not buttons to check in with
  await expect(detail.getByTestId('habit-month')).toBeVisible();
  await expect(detail.getByTestId('habit-month').getByRole('button')).toHaveCount(0);
  await sam.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // Filed in her category Friends by a drag onto its heading: hers alone, kept after a reload.
  const friends = sam.locator('[data-section-id]:has-text("Friends") + * [data-habit-grid]');
  await settled(sam);
  const from = (await walk.boundingBox())!;
  await sam.mouse.move(from.x + 20, from.y + 14);
  await sam.mouse.down();
  await expect(async () => {
    const to = (await sam
      .locator('[data-section-id]')
      .filter({ hasText: 'Friends' })
      .boundingBox())!;
    await sam.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 12 });
    await expect(friends.getByTestId('habit').filter({ hasText: 'Walk' })).toHaveCount(1, {
      timeout: 500,
    });
  }).toPass();
  await sam.mouse.up();
  await expect(friends.getByTestId('habit').filter({ hasText: 'Walk' })).toBeVisible();
  await expect(shared).toHaveCount(0);
  await saved(sam);
  await syncNow(sam);
  await sam.reload();
  await expect(friends.getByTestId('habit').filter({ hasText: 'Walk' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(walk.getByTestId('habit-check')).toHaveCount(0);

  // Sam stops watching: asked first, then it's gone from her Routines page.
  await walk.click();
  await detail.getByRole('button', { name: 'Routine menu' }).click();
  await sam.getByTestId('habit-unwatch').click();
  const ask = sam.getByTestId('leave-list-dialog');
  await expect(ask).toContainText('Stop watching “Walk”?');
  await ask.getByTestId('leave-list-confirm').click();
  await expect(walk).toHaveCount(0, { timeout: 15_000 });
  await expect(sam).toHaveURL(/\/routines/);
  await ctx.close();
  await ctxK.close();
});
