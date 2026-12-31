import { expect, type Browser, type Page } from '@playwright/test';
import { createArea, DEFAULT_AREA, SHARED_WITH_YOU, setPlacement } from '@ensydo/kernel';
import { reload, setUp, syncNow, tasks, test, toast } from './helpers';

// Areas (xPrU3mOs, docs/decisions/areas-hold-lists-lists-don-t-nest.md): every list
// lives in an area, lists don't nest. Lists nested in lists from before are folded into areas
// after a sync.

const sidebar = (a: Page) => a.locator('[data-sidebar=sidebar]');
const areaNames = (a: Page) => sidebar(a).getByTestId('area-name');
/** The names of the lists shown in an area */
const listsIn = (a: Page, area: string) =>
  sidebar(a).locator(`[data-testid=area-lists][data-area="${area}"]`).getByTestId('list-name');
const areaKey = async (a: Page, name: string) =>
  (await sidebar(a)
    .getByTestId('area')
    .filter({ has: a.getByTestId('area-name').filter({ hasText: name }) })
    .getAttribute('data-area'))!;
const row = (a: Page, name: string) =>
  sidebar(a)
    .getByTestId('list')
    .filter({ has: a.getByTestId('list-name').getByText(name, { exact: true }) });

async function desktop(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  return { ctx, a: await ctx.newPage() };
}

// @feature:areas.manage @feature:areas.move-list @feature:areas.page
test('lists nested in lists become an area; lists move between areas; a new area', async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser);
  await setUp(a, `e2e-areas-${Date.now()}`, async (s) => {
    // Home with Chores and Garden inside, Beds inside Garden; Errands at the top; and an area
    // Work (as an app with areas makes it) with Q4 in it.
    const home = await s.list('Home', { tasks: ['Fix door'] });
    const chores = await s.list('Chores', { tasks: ['Vacuum'] });
    const garden = await s.list('Garden');
    const beds = await s.list('Beds');
    await s.list('Errands');
    const q4 = await s.list('Q4', { tasks: ['Report'] });
    const work = await createArea(s.engine, { name: 'Work', order: 'b00' });
    await setPlacement(s.engine, chores.id, home.id);
    await setPlacement(s.engine, garden.id, home.id);
    await setPlacement(s.engine, beds.id, garden.id);
    await setPlacement(s.engine, q4.id, work);
  });

  // After the first sync Home is an area holding the list Home first, then what was inside it,
  // the deeper one named by its path; Errands, at the top before, shows in the first area.
  // (Folded once Home has an area's icon and its old heading is gone.)
  await expect(sidebar(a).getByTestId('area').getByTestId('area-icon')).toHaveCount(2);
  await expect(areaNames(a)).toHaveText(['Home', 'Work']);
  const homeArea = await areaKey(a, 'Home');
  const workArea = await areaKey(a, 'Work');
  await expect(listsIn(a, homeArea)).toHaveText([
    'Home',
    'Chores',
    'Garden',
    'Garden › Beds',
    'Errands',
  ]);
  await expect(listsIn(a, workArea)).toHaveText(['Q4']);
  // Under their heading, an area's lists sit flush with it in the desktop sidebar (the
  // redesign: the heading on the lists' axes), the area's icon over the lists' icons.
  const axis = (el: Element) => {
    const b = el.getBoundingClientRect();
    return b.x + b.width / 2;
  };
  const headIcon = await sidebar(a)
    .locator(`[data-testid=area][data-area="${homeArea}"]`)
    .getByTestId('area-icon')
    .evaluate(axis);
  const choresIcon = await row(a, 'Chores').locator('svg').first().evaluate(axis);
  expect(Math.abs(headIcon - choresIcon)).toBeLessThanOrEqual(1);

  // An area's page: its lists' tasks, grouped by list.
  await areaNames(a).filter({ hasText: 'Home' }).click();
  const main = a.locator('main');
  await expect(main.getByText('Fix door')).toBeVisible();
  await expect(main.getByText('Vacuum')).toBeVisible();

  // A list's ⋯ → Move to area → Work.
  await row(a, 'Errands').hover();
  await row(a, 'Errands').getByRole('button', { name: 'List menu' }).click();
  await a.getByTestId('list-move').click();
  await a.getByRole('menuitem', { name: 'Work' }).click();
  await expect(listsIn(a, workArea)).toHaveText(['Q4', 'Errands']);
  await expect(listsIn(a, homeArea)).toHaveText(['Home', 'Chores', 'Garden', 'Garden › Beds']);

  // New › New area: an empty area after the others.
  await sidebar(a).getByTestId('sidebar-new').click();
  await a.getByTestId('new-area').click();
  await a.getByRole('dialog').getByLabel('Name').fill('Hobbies');
  await a.getByRole('dialog').getByRole('button', { name: 'Create area' }).click();
  await expect(areaNames(a)).toHaveText(['Home', 'Work', 'Hobbies']);
  const hobbies = await areaKey(a, 'Hobbies');
  // Its ⋯ → New list here: the new list goes into it.
  await sidebar(a).locator(`[data-testid=area][data-area="${hobbies}"]`).hover();
  await sidebar(a)
    .locator(`[data-testid=area][data-area="${hobbies}"]`)
    .getByTestId('area-menu')
    .click();
  await a.getByTestId('area-new-list').click();
  await a.getByRole('dialog').getByLabel('Name').fill('Piano');
  await a.getByRole('dialog').getByRole('button', { name: 'Create list' }).click();
  await expect(listsIn(a, hobbies)).toHaveText(['Piano']);

  await reload(a);
  await expect(areaNames(a)).toHaveText(['Home', 'Work', 'Hobbies']);
  await expect(listsIn(a, workArea)).toHaveText(['Q4', 'Errands']);
  await expect(listsIn(a, hobbies)).toHaveText(['Piano']);
  // The + on its heading does the same, and its icon turns into the fold chevron on hover.
  const hobbiesHead = sidebar(a).locator(`[data-testid=area][data-area="${hobbies}"]`);
  await hobbiesHead.hover();
  await expect(hobbiesHead.getByTestId('fold-area')).toBeVisible();
  await hobbiesHead.getByTestId('area-add-list').click();
  await a.getByRole('dialog').getByLabel('Name').fill('Guitar');
  await a.getByRole('dialog').getByRole('button', { name: 'Create list' }).click();
  await expect(listsIn(a, hobbies)).toHaveText(['Piano', 'Guitar']);
  await ctx.close();
});

// @feature:areas.move-list
test('areas: a list dragged onto another area’s heading goes into it', async ({ browser }) => {
  const { ctx, a } = await desktop(browser);
  await setUp(a, `e2e-areas-drag-${Date.now()}`, async (s) => {
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    const work = await createArea(s.engine, { name: 'Work', order: 'b00' });
    const chores = await s.list('Chores');
    const garden = await s.list('Garden');
    const q4 = await s.list('Q4');
    await setPlacement(s.engine, chores.id, home);
    await setPlacement(s.engine, garden.id, home);
    await setPlacement(s.engine, q4.id, work);
  });
  await expect(areaNames(a)).toHaveText(['Home', 'Work']);
  const homeArea = await areaKey(a, 'Home');
  const workArea = await areaKey(a, 'Work');
  await expect(listsIn(a, homeArea)).toHaveText(['Chores', 'Garden']);

  const dimmed = sidebar(a).locator('[data-testid=list].opacity-40');
  await expect(async () => {
    await a.mouse.up();
    const from = (await row(a, 'Garden').boundingBox())!;
    await a.mouse.move(from.x + 30, from.y + from.height / 2);
    await a.mouse.down();
    await a.mouse.move(from.x + 30, from.y + from.height / 2 + 6, { steps: 3 });
    await expect(dimmed).toHaveCount(1, { timeout: 300 });
  }).toPass();
  // Over Work's heading, Garden leaves Home's lists and the heading moves up a row: after it.
  const head = sidebar(a).locator(`[data-testid=area][data-area="${workArea}"]`);
  for (let i = 0; i < 2; i++) {
    const box = (await head.boundingBox())!;
    await a.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 12 });
  }
  await expect(head).toHaveClass(/ring-2/);
  await a.mouse.up();
  await expect(listsIn(a, workArea)).toHaveText(['Q4', 'Garden']);
  await expect(listsIn(a, homeArea)).toHaveText(['Chores']);
  await reload(a);
  await expect(listsIn(a, workArea)).toHaveText(['Q4', 'Garden']);
  await ctx.close();
});

// @feature:areas.share-confirm
test('areas: a list moved into a shared area is shared with its people, after asking', async ({
  browser,
}) => {
  const stamp = Date.now();
  const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const bob = await bobCtx.newPage();
  await setUp(bob, `e2e-areas-bob-${stamp}`);
  const { ctx, a: ann } = await desktop(browser);
  await setUp(ann, `e2e-areas-ann-${stamp}`, async (s) => {
    // Family (shared with Bob) and Home; Groceries in no area yet.
    const family = await createArea(s.engine, { name: 'Family', order: 'a0' });
    await createArea(s.engine, { name: 'Home', order: 'b00' });
    await s.list('Groceries', { tasks: ['Milk'] });
    await s.engine.sync();
    await s.share({ id: family, name: 'Family', path: '', sections: {}, tasks: {} }, bob);
  });
  await expect(areaNames(ann)).toHaveText(['Family', 'Home']);
  const familyArea = await areaKey(ann, 'Family');
  const homeArea = await areaKey(ann, 'Home');
  // With no area it shows in Home, not in Family: it isn't shared.
  await expect(listsIn(ann, homeArea)).toHaveText(['Groceries']);
  await expect(listsIn(ann, familyArea)).toHaveCount(0);

  // Moved into Family, it asks first; Cancel leaves it where it is.
  const move = async () => {
    await row(ann, 'Groceries').hover();
    await row(ann, 'Groceries').getByRole('button', { name: 'List menu' }).click();
    await ann.getByTestId('list-move').click();
    await ann.getByRole('menuitem', { name: 'Family' }).click();
  };
  await move();
  const dialog = ann.getByTestId('area-move-dialog');
  await expect(dialog).toContainText('Share “Groceries”?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(listsIn(ann, homeArea)).toHaveText(['Groceries']);
  await move();
  await dialog.getByTestId('area-move-share').click();
  await expect(listsIn(ann, familyArea)).toHaveText(['Groceries']);

  // Bob gets it with its tasks, in Family.
  await expect(async () => {
    await syncNow(bob);
    await expect(row(bob, 'Groceries')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await row(bob, 'Groceries').click();
  await expect(tasks(bob).filter({ hasText: 'Milk' })).toBeVisible();
  await ctx.close();
  await bobCtx.close();
});

// @feature:areas.archive-delete
test('areas: archiving or deleting an area asks about its lists', async ({ browser }) => {
  const { ctx, a } = await desktop(browser);
  await setUp(a, `e2e-areas-remove-${Date.now()}`, async (s) => {
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    const work = await createArea(s.engine, { name: 'Work', order: 'b00' });
    const chores = await s.list('Chores');
    const q4 = await s.list('Q4');
    const memos = await s.list('Memos');
    await setPlacement(s.engine, chores.id, home);
    await setPlacement(s.engine, q4.id, work);
    await setPlacement(s.engine, memos.id, work);
  });
  await expect(areaNames(a)).toHaveText(['Home', 'Work']);
  const homeArea = await areaKey(a, 'Home');
  const workArea = await areaKey(a, 'Work');
  const areaMenu = async (key: string) => {
    const head = sidebar(a).locator(`[data-testid=area][data-area="${key}"]`);
    await head.hover();
    await head.getByTestId('area-menu').click();
  };

  // Archive Work with its lists: all gone from the sidebar; Undo brings them back.
  await areaMenu(workArea);
  await a.getByRole('menuitem', { name: 'Archive' }).click();
  const archive = a.getByTestId('archive-area-dialog');
  await expect(archive).toContainText('Q4, Memos');
  await archive.getByTestId('archive-with-lists').click();
  await expect(areaNames(a)).toHaveCount(0);
  await expect(row(a, 'Q4')).toHaveCount(0);
  await expect(row(a, 'Chores')).toBeVisible();
  await toast(a, 'Archived').getByRole('button', { name: /Undo/ }).click();
  await expect(areaNames(a)).toHaveText(['Home', 'Work']);
  await expect(listsIn(a, workArea)).toHaveText(['Q4', 'Memos']);

  // Delete Work, keeping its lists: they go to the first area.
  await areaMenu(workArea);
  await a.getByRole('menuitem', { name: 'Delete' }).click();
  await a.getByTestId('trash-list-dialog').getByTestId('trash-keep-inside').click();
  await expect(areaNames(a)).toHaveCount(0);
  await expect(listsIn(a, homeArea)).toHaveText(['Chores', 'Q4', 'Memos']);
  await reload(a);
  await expect(listsIn(a, homeArea)).toHaveText(['Chores', 'Q4', 'Memos']);
  await ctx.close();
});

// @feature:areas.manage
test('areas: every user has a "Personal" area; a new area starts empty', async ({ browser }) => {
  // Reported problems: the first area made took all their lists while its heading
  // stayed hidden; then a built-in "Personal" showed next to their own. Every user has a real
  // "Personal" area, editable like any other, its heading hidden while it's the only one.
  const { ctx, a } = await desktop(browser);
  await setUp(a, `e2e-areas-personal-${Date.now()}`, async (s) => {
    await s.list('Todo App', { tasks: ['Ship it'] });
    await s.list('Errands');
  });
  // It's there (seed.ts makes it as the app does on its first sync), with the lists in it; no
  // headings yet.
  const places = sidebar(a).getByTestId('area-lists');
  await expect(places).toHaveCount(1);
  await expect(places).not.toHaveAttribute('data-area', DEFAULT_AREA);
  const personal = (await places.getAttribute('data-area'))!;
  await expect(listsIn(a, personal)).toHaveText(['Todo App', 'Errands']);
  await expect(sidebar(a).getByTestId('area')).toHaveCount(0);

  // A new area named like a list: both headings show, the lists stay in "Personal", as the same
  // rows (new ones closed the menu just opened on a list, on a slow device).
  const kept = (await listsIn(a, personal).first().elementHandle())!;
  await sidebar(a).getByTestId('sidebar-new').click();
  await a.getByTestId('new-area').click();
  await a.getByRole('dialog').getByLabel('Name').fill('Todo App');
  await a.getByRole('dialog').getByRole('button', { name: 'Create area' }).click();
  await expect(areaNames(a)).toHaveText(['Personal', 'Todo App']);
  expect(await kept.evaluate((el) => el.isConnected)).toBe(true);
  const area = await areaKey(a, 'Todo App');
  await expect(listsIn(a, personal)).toHaveText(['Todo App', 'Errands']);
  await expect(listsIn(a, area)).toHaveCount(0);

  // Its page says it has no lists yet and makes the first one in it.
  await areaNames(a).filter({ hasText: 'Todo App' }).click();
  const main = a.locator('main');
  await expect(main.getByTestId('empty-area')).toBeVisible();
  await expect(main.getByText('Ship it')).toHaveCount(0);
  await main.getByTestId('empty-area-new-list').click();
  // (Its Area starts on the area it's made from: BFysQHqP)
  await expect(a.getByRole('dialog').getByTestId('list-area')).toHaveText('Todo App');
  await a.getByRole('dialog').getByLabel('Name').fill('Roadmap');
  await a.getByRole('dialog').getByRole('button', { name: 'Create list' }).click();
  await expect(listsIn(a, area)).toHaveText(['Roadmap']);

  // A new list from a list's page starts in the first area, where lists without one show; its
  // Area puts it in another.
  await row(a, 'Errands').click();
  await sidebar(a).getByTestId('sidebar-new').click();
  await a.getByTestId('new-list').click();
  const dialog = a.getByRole('dialog');
  await expect(dialog.getByTestId('list-area')).toHaveText('Personal');
  await dialog.getByTestId('list-area').click();
  await expect(a.getByRole('option')).toHaveText(['Personal', 'Todo App']);
  await a.getByRole('option', { name: 'Todo App' }).click();
  await dialog.getByLabel('Name').fill('Launch');
  await dialog.getByRole('button', { name: 'Create list' }).click();
  await expect(listsIn(a, area)).toHaveText(['Roadmap', 'Launch']);
  await expect(listsIn(a, personal)).toHaveText(['Todo App', 'Errands']);

  // "Personal" is an area like any other: renamed from its ⋯.
  const head = sidebar(a).locator(`[data-testid=area][data-area="${personal}"]`);
  await head.hover();
  await head.getByTestId('area-menu').click();
  await a.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  // Its icon and colour show as an area's (a house on teal), in the editor too.
  await expect(a.getByTestId('list-icon-button').getByTestId('area-icon')).toHaveClass(
    /bg-tint tint-h-185/,
  );
  await expect(head.getByTestId('area-icon')).toHaveClass(/tint-h-185/);
  // Its glyph is in the page's colour on its square (redesign.css: the square takes the colour,
  // the glyph stays light): light in light mode, near black in dark mode.
  const glyph = () =>
    head.getByTestId('area-icon').evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--background)';
      document.body.append(probe);
      const page = getComputedStyle(probe).color;
      probe.remove();
      return { glyph: getComputedStyle(el).color, page };
    });
  await expect.poll(async () => ((g) => g.glyph === g.page)(await glyph())).toBe(true);
  await a.evaluate(() => document.documentElement.classList.add('dark'));
  await expect.poll(async () => ((g) => g.glyph === g.page)(await glyph())).toBe(true);
  await a.evaluate(() => document.documentElement.classList.remove('dark'));
  await a.getByRole('dialog').getByLabel('Name').fill('Home');
  await a.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(areaNames(a)).toHaveText(['Home', 'Todo App']);
  await reload(a);
  await expect(areaNames(a)).toHaveText(['Home', 'Todo App']);
  await expect(listsIn(a, personal)).toHaveText(['Todo App', 'Errands']);
  await expect(listsIn(a, area)).toHaveText(['Roadmap', 'Launch']);
  await ctx.close();
});

test('areas: a list shared alone is under "Shared with you"; its member files it for themselves only', async ({
  browser,
}) => {
  const stamp = Date.now();
  const { ctx: bobCtx, a: bob } = await desktop(browser);
  await setUp(bob, `e2e-areas-file-bob-${stamp}`, async (s) => {
    await createArea(s.engine, { name: 'Bob stuff', order: 'a0' });
  });
  const { ctx, a: ann } = await desktop(browser);
  await setUp(ann, `e2e-areas-file-ann-${stamp}`, async (s) => {
    // Garden in Ann's Mine, shared with Bob alone.
    const mine = await createArea(s.engine, { name: 'Mine', order: 'a0' });
    await createArea(s.engine, { name: 'Work', order: 'b0' });
    const garden = await s.list('Garden', { tasks: ['Mow'] });
    await setPlacement(s.engine, garden.id, mine);
    await s.engine.sync();
    await s.share(garden, bob);
  });
  const mine = await areaKey(ann, 'Mine');
  await expect(listsIn(ann, mine)).toHaveText(['Garden']);

  // Bob has it under "Shared with you" (not one of his areas).
  await expect(async () => {
    await syncNow(bob);
    await expect(listsIn(bob, SHARED_WITH_YOU)).toHaveText(['Garden'], { timeout: 1000 });
  }).toPass();
  await expect(areaNames(bob)).toHaveText(['Bob stuff']);
  // Bob files it into his own area: Shared with you goes, and no heading is left (one area).
  await row(bob, 'Garden').hover();
  await row(bob, 'Garden').getByRole('button', { name: 'List menu' }).click();
  await bob.getByTestId('list-move').click();
  await bob.getByRole('menuitem', { name: 'Bob stuff' }).click();
  await expect(sidebar(bob).getByTestId('area')).toHaveCount(0);
  await expect(sidebar(bob).getByTestId('area-lists').getByTestId('list-name')).toHaveText([
    'Garden',
  ]);
  await row(bob, 'Garden').click();
  await expect(tasks(bob).filter({ hasText: 'Mow' })).toBeVisible();

  // For him only: Ann's Garden stays in Mine, and she has no "Bob stuff".
  await syncNow(bob);
  await syncNow(ann);
  await reload(ann);
  await expect(listsIn(ann, mine)).toHaveText(['Garden']);
  await expect(sidebar(ann).getByText('Bob stuff')).toHaveCount(0);
  await ctx.close();
  await bobCtx.close();
});
