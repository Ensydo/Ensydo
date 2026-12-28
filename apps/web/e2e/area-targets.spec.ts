import { expect } from '@playwright/test';
import { createArea, setPlacement } from '@ensydo/kernel';
import { addTask, clippedEdges, openHidden, saved, setUp, tasks, test } from './helpers';

// Areas hold lists and no tasks (docs/decisions/areas-hold-lists-lists-don-t-nest.md):
// wherever a task's list is picked, an area is never one, and an area and a list of the same
// name aren't confused.

test('phone: Move to shows the lists under their areas, never an area, and opens one into its sections', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 800 } });
  const a = await ctx.newPage();
  const homeList = { path: '' };
  await setUp(a, `e2e-move-sheet-${Date.now()}`, async (s) => {
    // Two areas, Home and Work; a list named Home in Work (no clash with the area).
    const home = await createArea(s.engine, { name: 'Home', order: 'a00' });
    const work = await createArea(s.engine, { name: 'Work', order: 'b00' });
    const chores = await s.list('Chores', { sections: ['Weekly'] });
    const list = await s.list('Errands', { tasks: ['Sweep'] });
    const listHome = await s.list('Home');
    await setPlacement(s.engine, chores.id, home);
    await setPlacement(s.engine, list.id, work);
    await setPlacement(s.engine, listHome.id, work);
    homeList.path = listHome.path;
    s.open(list);
  });
  await expect(tasks(a)).toHaveCount(1);

  await tasks(a).getByTestId('task-title').tap();
  const sheet = a.getByTestId('task-sheet');
  await sheet.getByTestId('detail-place').tap();
  const place = a.getByTestId('place-sheet');
  const level = place.getByTestId('move-level');
  // The Inbox, then each area's lists under its name; an area is a heading, not a place.
  await expect(level.getByRole('button')).toHaveText([/Inbox/, /Chores/, /Errands/, /Home/]);
  await expect(level.getByRole('heading')).toHaveText(['Home', 'Work']);
  await expect(level.getByRole('button', { name: 'Errands' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Chores has sections: it slides in their place with Back and Chores itself.
  await level.getByRole('button', { name: 'Chores' }).tap();
  await expect(level).toHaveCount(1);
  await expect(level.getByRole('button')).toHaveText([/Move to/, /Chores/, /Weekly/]);
  await level.getByTestId('move-back').tap();
  await expect(level).toHaveCount(1);
  await expect(level.getByRole('heading')).toHaveText(['Home', 'Work']);
  await level.getByRole('button', { name: 'Chores' }).tap();
  await level.getByRole('button', { name: 'Weekly' }).tap();
  await expect(place).toBeHidden();
  // Moved there: open again. Its list's sections come first, above a hairline, its own checked;
  // its list has a dot, and its section is checked there too.
  await sheet.getByTestId('detail-place').tap();
  await expect(level.getByRole('button')).toHaveText([
    /Weekly/,
    /Inbox/,
    /Chores/,
    /Errands/,
    /Home/,
  ]);
  await expect(level.getByTestId('move-near')).toHaveAttribute('aria-pressed', 'true');
  await expect(level.getByRole('separator')).toBeVisible();
  await expect(level.getByRole('button', { name: 'Errands' })).not.toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await a.waitForTimeout(400);
  expect(await clippedEdges(a, '[data-testid="place-sheet"]')).toEqual([]);
  await a.screenshot({ path: test.info().outputPath('move-sheet-near.png') });
  await level.getByRole('button', { name: 'Chores' }).tap();
  await expect(level).toHaveCount(1);
  await expect(level.getByRole('button', { name: 'Weekly' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // The list Home (in Work) is where a task goes, never the area Home.
  await level.getByTestId('move-back').tap();
  await level.getByRole('button', { name: 'Home', exact: true }).tap();
  await expect(place).toBeHidden();
  // Stored before the page goes (a move under load was still being written: fyo3RSDk).
  await saved(a);
  await a.goto(homeList.path);
  await expect(tasks(a)).toHaveText([/Sweep/]);
  await ctx.close();
});

// @feature:tasks.quick-add-parsing
test('quick add: "~name" is the list of that name, never an area', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const errands = { path: '' };
  await setUp(a, `e2e-quick-area-${Date.now()}`, async (s) => {
    // The area first among the lists, so it would be found first if it counted.
    const area = await createArea(s.engine, { name: 'Errands', order: 'Z0' });
    const list = await s.list('Errands');
    await setPlacement(s.engine, list.id, area);
    errands.path = list.path;
  });
  // From a view like Anytime (its card would add to the Inbox; hidden from the sidebar, K1QQfQmn).
  await openHidden(a, 'anytime');
  await addTask(a, 'Buy stamps ~errands');
  await a.goto(errands.path);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Buy stamps']);
  await ctx.close();
});

// @feature:tasks.move
test('phone: the task sheet stays up as its task moves to another list, and Move to opened again right away stays open (xDzlhfj8)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-move-again-${Date.now()}`, async (s) => {
    await s.list('Chores');
    s.open(await s.list('Errands', { tasks: ['Sweep'] }));
  });
  await tasks(a).getByTestId('task-title').tap();
  const sheet = a.getByTestId('task-sheet');
  const place = a.getByTestId('place-sheet');
  await sheet.getByTestId('detail-place').tap();
  // A move makes a copy: between the old one going and the copy opening the sheet had no task,
  // and started to slide away (on a busy phone it went, Move to with it).
  await a.evaluate(() => {
    const w = window as unknown as { left: number };
    w.left = 0;
    const sheet = document.querySelector<HTMLElement>('[data-testid=task-sheet]')!;
    new MutationObserver(() => {
      // (Going, a sheet takes no taps.)
      if (sheet.style.pointerEvents === 'none') w.left++;
    }).observe(sheet, { attributes: true, attributeFilter: ['style'] });
  });
  const chores = place.getByTestId('move-target').filter({ hasText: 'Chores' });
  await chores.tap();
  await expect(place).toBeHidden();
  await sheet.getByTestId('detail-place').tap();
  await expect(sheet.getByTestId('detail-place')).toContainText('Chores');
  await saved(a);
  await expect(chores).toHaveAttribute('aria-pressed', 'true');
  expect(await a.evaluate(() => (window as unknown as { left: number }).left)).toBe(0);
  await ctx.close();
});
