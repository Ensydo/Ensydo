import { expect, type Browser, type Page } from '@playwright/test';
import { createArea, linkCode, setPlacement, updateList } from '@ensydo/kernel';
import { saved, setLayout, setUp, test, viewOptions } from './helpers';

// owXoeCwF, xzcBUHPB: an area's board shows a column per list,
// with that list's sections inside; a board's column width is set in View options, not by
// dragging a column's edge.

async function desktop(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  return { ctx, a };
}

/** Opens a list from the sidebar */
const openList = (a: Page, name: string) =>
  a
    .locator('[data-sidebar=sidebar]')
    .getByTestId('list-name')
    .getByText(name, { exact: true })
    .click();
const columns = (a: Page) => a.getByTestId('area-column');
const columnWidth = async (a: Page) =>
  (await a.getByTestId('board').locator('[data-board-column]').first().boundingBox())!.width;

// @feature:areas.board
test("an area's board: a column per list, its sections inside, its heading opens the list", async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser);
  await setUp(a, `e2e-area-board-${Date.now()}`, async (s) => {
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    const site = await s.list('Website', {
      sections: ['Design', 'Build'],
      tasks: [
        { title: 'Moodboard', section: 'Design' },
        { title: 'CMS', section: 'Build' },
        { title: 'Redirects', section: 'Build' },
        'Loose end',
      ],
    });
    const ops = await s.list('Ops', { tasks: ['Renew certificate', 'Rotate keys'] });
    await setPlacement(s.engine, site.id, work);
    await setPlacement(s.engine, ops.id, work);
    s.open(`/l/${linkCode(work)}`);
  });
  await expect(a.getByTestId('sublist-section')).toHaveText([/Website/, /Ops/]);
  await setLayout(a, 'Board');

  // One column per list, in the area's order, each named after its list.
  await expect(columns(a)).toHaveCount(2);
  await expect(columns(a).getByTestId('area-column-open')).toHaveText([/Website/, /Ops/]);
  // Website's sections inside its column, with their cards; its task without a section first.
  const site = columns(a).nth(0);
  const sections = site.getByTestId('area-column-section');
  await expect(sections.locator('h3 > span:first-child')).toHaveText([
    'No section',
    'Design',
    'Build',
  ]);
  await expect(sections.nth(0).getByTestId('task-title')).toHaveText(['Loose end']);
  await expect(sections.nth(1).getByTestId('task-title')).toHaveText(['Moodboard']);
  await expect(sections.nth(2).getByTestId('task-title')).toHaveText(['CMS', 'Redirects']);
  // A list without sections: its cards, no headings.
  const ops = columns(a).nth(1);
  await expect(ops.locator('h3')).toHaveCount(0);
  await expect(ops.getByTestId('task-title')).toHaveText(['Renew certificate', 'Rotate keys']);
  // The columns stand side by side.
  const [w, o] = await Promise.all([site.boundingBox(), ops.boundingBox()]);
  expect(o!.x).toBeGreaterThanOrEqual(w!.x + w!.width);

  // A card opens (its title to edit) and Escape closes it again.
  await site.getByTestId('task').filter({ hasText: 'CMS' }).getByTestId('task-title').click();
  await expect(a.getByTestId('card-detail').getByLabel('Title')).toHaveValue('CMS');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('card-detail')).toHaveCount(0);

  // View options offer no grouping and no Completed column here: the columns are the lists.
  await viewOptions(a);
  await expect(a.getByTestId('view-column-width')).toHaveCount(1);
  await expect(a.getByRole('combobox', { name: 'Group', exact: true })).toHaveCount(0);
  await a.keyboard.press('Escape');

  // Checking a card off takes it out of its column.
  await ops.getByTestId('task').filter({ hasText: 'Rotate keys' }).getByRole('checkbox').click();
  await expect(ops.getByTestId('task-title')).toHaveText(['Renew certificate']);

  // The column's heading opens its list.
  await ops.getByTestId('area-column-open').click();
  await expect(a.locator('[data-page-title]')).toHaveText('Ops');
  await ctx.close();
});

// @feature:board.column-width
test("a board's column width: a slider in View options, kept per board, no handle", async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser);
  await setUp(a, `e2e-column-width-${Date.now()}`, async (s) => {
    const one = await s.list('One', {
      sections: ['Doing'],
      tasks: [{ title: 'A', section: 'Doing' }],
    });
    await s.list('Two', { sections: ['Doing'], tasks: [{ title: 'B', section: 'Doing' }] });
    s.open(one.path);
  });
  // A list has no column width to set.
  await viewOptions(a);
  await expect(a.getByTestId('view-width')).toHaveCount(1);
  await expect(a.getByTestId('view-column-width')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await setLayout(a, 'Board');
  // The edge between columns can't be dragged any more.
  await expect(a.getByTestId('column-resize')).toHaveCount(0);

  const before = await columnWidth(a);
  await viewOptions(a);
  const slider = a.getByTestId('view-column-width').getByRole('slider');
  await expect(a.getByTestId('view-width')).toHaveCount(0);
  await slider.focus();
  for (let i = 0; i < 8; i++) await a.keyboard.press('ArrowRight');
  await a.keyboard.press('Escape');
  await expect.poll(() => columnWidth(a)).toBeGreaterThan(before + 40);
  const wider = await columnWidth(a);

  // Another board keeps its own width.
  await openList(a, 'Two');
  await expect(a.locator('[data-page-title]')).toHaveText('Two');
  await setLayout(a, 'Board');
  await expect.poll(async () => Math.abs((await columnWidth(a)) - before)).toBeLessThan(2);

  // It stays (this device).
  await openList(a, 'One');
  await expect(a.locator('[data-page-title]')).toHaveText('One');
  await saved(a);
  await a.reload();
  await expect.poll(async () => Math.abs((await columnWidth(a)) - wider)).toBeLessThan(2);
  // View options' Reset takes it back to this device's width.
  await viewOptions(a);
  await a.getByRole('button', { name: 'Reset' }).click();
  await a.keyboard.press('Escape');
  await expect.poll(async () => Math.abs((await columnWidth(a)) - before)).toBeLessThan(2);
  await ctx.close();
});

test("phone, an area's board: + adds the task to the list of the column in view", async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-area-board-phone-${Date.now()}`, async (s) => {
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    await updateList(s.engine, work, { layout: 'board' });
    for (const [name, task] of [
      ['Website', 'Moodboard'],
      ['Ops', 'Renew certificate'],
    ] as const) {
      const list = await s.list(name, { sections: ['Doing'], tasks: [task] });
      await setPlacement(s.engine, list.id, work);
    }
    s.open(`/l/${linkCode(work)}`);
  });
  const column = (name: string) =>
    columns(a).filter({ has: a.getByTestId('area-column-open').getByText(name) });
  await expect(columns(a)).toHaveCount(2);
  // The second column swiped into view: + writes into its list.
  await column('Ops').evaluate((c) => c.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await expect
    .poll(() =>
      column('Ops').evaluate((c) => {
        const r = c.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 40;
      }),
    )
    .toBe(true);
  await a.getByTestId('fab-add').click();
  const title = a.getByTestId('new-task-sheet').getByLabel('Title');
  await title.fill('Check the disk alerts');
  await title.press('Enter');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await expect(column('Ops').getByTestId('task-title')).toHaveText([
    'Renew certificate',
    'Check the disk alerts',
  ]);
  await expect(column('Website').getByTestId('task-title')).toHaveText(['Moodboard']);
  await ctx.close();
});
