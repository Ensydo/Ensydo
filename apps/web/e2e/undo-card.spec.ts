import { expect, type Page } from '@playwright/test';
import { test, addTask, holdToSelect, phoneView, setUp, tasks, touchAgain } from './helpers';

// Phones: Undo is a card right above the nav bar, at its left end (ScOtX8Qb): Undo first, a word,
// and while it speaks of a task that went to another list, Follow in that list's colour: a tap
// follows the task there; Browse stays as it is (bJcSv1Do).

/** Picks `title` and moves it to Elsewhere from the batch bar */
async function moveToElsewhere(a: Page, title: string) {
  await holdToSelect(a, tasks(a).filter({ hasText: title }).getByTestId('task-title'));
  const bar = a.getByTestId('batch-bar');
  await bar.getByTestId('batch-move').tap();
  const sheet = a.getByTestId('batch-move-sheet');
  await sheet.getByText('Elsewhere').tap();
  await expect(sheet).toHaveCount(0);
  await expect(bar).toHaveCount(0);
}

// @feature:tasks.undo
test('phone: Undo on a card at the bar’s left end, as tall as + and level with it, with Follow to the list a task went to', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-undo-card-${Date.now()}`, async (s) => s.open(await s.list('Elsewhere')));
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  for (const title of ['Second', 'First']) await addTask(a, title);
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });

  const nav = a.getByTestId('nav-bar');
  const shelf = nav.getByTestId('undo-dock');
  const follow = a.getByTestId('undo-show');

  // Moved: the card says so in a word, with Undo and Follow, above the bar (the whole sentence for
  // screen readers).
  await moveToElsewhere(a, 'First');
  await expect(tasks(a)).toHaveText(['Second']);
  await expect(shelf.getByText('Moved', { exact: true })).toBeVisible();
  await expect(shelf).toContainText('1 task moved to Elsewhere');
  await expect(shelf.getByRole('button', { name: 'Undo' })).toBeVisible();
  // At the bar's left end, as tall as + and level with it (UZpXrSHT: it was the pill's height,
  // taller than +), never over + (which floats above the pill's right end: the card ends before
  // it); Undo first, Follow last.
  const card = shelf.locator(':scope > div');
  await expect
    .poll(async () => {
      const box = async (l: typeof card) => (await l.boundingBox())!;
      const [c, bar, plus, undo, show] = [
        await box(card),
        await box(nav),
        await box(a.getByTestId('fab-add')),
        await box(shelf.getByTestId('undo')),
        await box(follow),
      ];
      return {
        left: Math.round(c.x - bar.x),
        height: Math.round(c.height - plus.height),
        top: Math.round(c.y - plus.y),
        overPlus: c.x + c.width > plus.x + 0.5,
        undoFirst: undo.x < show.x,
        undoInside: undo.y >= c.y && undo.y + undo.height <= c.y + c.height,
      };
    })
    .toEqual({ left: 0, height: 0, top: 0, overPlus: false, undoFirst: true, undoInside: true });
  await expect
    .poll(async () => {
      const [box, row] = [
        (await shelf.boundingBox())!,
        (await a.getByTestId('fab-slot-0').boundingBox())!,
      ];
      return box.y + box.height <= row.y;
    })
    .toBe(true);
  await expect(shelf.getByTestId('undo-show')).toBeVisible();
  await expect(follow).toHaveAccessibleName('Show in Elsewhere');
  // (Its icon and a ›, no name.)
  await expect(follow).toHaveText('');
  // (Browse stays Browse, in reach.)
  await expect(nav.getByTestId('fab-places')).toBeVisible();
  await expect(nav.getByTestId('fab-places')).not.toHaveAttribute('inert');
  await expect(follow).toHaveCount(1);

  // Followed: Elsewhere opens with the task in it.
  await follow.tap();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Elsewhere');
  await expect(tasks(a).filter({ hasText: 'First' })).toBeVisible();
  // Once the card has gone, so has Follow.
  await expect(shelf).toHaveCount(0, { timeout: 15_000 });
  await expect(follow).toHaveCount(0);

  // Undo from the card takes a move back.
  await phoneView(a, 'Inbox');
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await moveToElsewhere(a, 'Second');
  await expect(tasks(a)).toHaveCount(0);
  await shelf.getByRole('button', { name: 'Undo' }).tap();
  await expect(tasks(a)).toHaveText(['Second']);
  await expect(shelf).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.undo @feature:tasks.move
test('phone: a move from the task sheet keeps its Undo and the way to the list until the sheet closes', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  // (Elsewhere made, the Inbox open: the sidebar is in the phone's closed drawer.)
  // (Seeded: a phone takes no T to add.)
  await setUp(a, `e2e-undo-sheet-${Date.now()}`, async (s) => {
    await s.list('Elsewhere');
    await s.tasks(s.inbox, ['Parcel']);
  });
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await touchAgain(a);

  // Moved from its sheet, which stays open on the task (now in Elsewhere): its Undo waits with
  // the bar, its time too, however long the sheet stays (bJcSv1Do: it ran out under the sheet,
  // and Undo and the way to the list never showed).
  await tasks(a).filter({ hasText: 'Parcel' }).getByTestId('task-title').tap();
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('detail-place').tap();
  await a.getByTestId('move-target').filter({ hasText: 'Elsewhere' }).tap();
  await expect(tasks(a).filter({ hasText: 'Parcel' })).toHaveCount(0);
  // (Longer than an Undo's 6 s.)
  await a.waitForTimeout(7000);
  await sheet.getByTestId('detail-save').tap();
  await expect(sheet).toBeHidden();

  const shelf = a.getByTestId('nav-bar').getByTestId('undo-dock');
  await expect(shelf).toContainText('Moved to Elsewhere');
  const follow = shelf.getByTestId('undo-show');
  await expect(follow).toHaveAccessibleName('Show in Elsewhere');
  await follow.tap();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Elsewhere');
  await expect(tasks(a).filter({ hasText: 'Parcel' })).toBeVisible();
  await ctx.close();
});

// @feature:tasks.complete
test('a task ticked again right after its Undo is done (wfgdxuBA)', async ({ page }) => {
  await setUp(page, `e2e-undo-again-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Water the plants', 'Pay rent']);
  });
  await expect(tasks(page)).toHaveCount(2);
  // In the page: each press as soon as there's something to press, in the first one's 400 ms.
  await page.evaluate(async () => {
    const box = () =>
      [...document.querySelectorAll('[data-testid=task]')]
        .find((t) => t.textContent.includes('Pay rent'))
        ?.querySelector<HTMLElement>('[role=checkbox]');
    const press = async (find: () => HTMLElement | null | undefined) => {
      let el = find();
      for (; !el; el = find()) await new Promise(requestAnimationFrame);
      el.click();
    };
    await press(box);
    await press(() => document.querySelector<HTMLElement>('[data-testid=undo]'));
    await new Promise((r) => setTimeout(r, 100));
    await press(box);
  });
  await expect(page.getByTestId('undo')).toBeVisible();
  await expect(tasks(page)).toHaveText([/Water the plants/]);
});
