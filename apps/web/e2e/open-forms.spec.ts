import {
  createComment,
  createFilter,
  createHabit,
  createSection,
  createTemplate,
  editComment,
  updateFilter,
  updateHabit,
  updateItem,
  updateList,
  updateSection,
  updateTemplate,
  type SyncEngine,
} from '@ensydo/kernel';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  dayHeading,
  localDay,
  localRecords,
  openSettings,
  pickDay,
  saved,
  setUp,
  settingsTab,
  tasks,
  test,
  toast,
  workerMasterKey,
} from './helpers';
import { nodeDevice, type Seeder } from './seed';

/**
 * A form open while another device changes the same thing: saving it writes what was changed in
 * it, and the rest stays as the other device left it.
 */

type Fields = Record<string, unknown>;

/** A user on `page` with one `id` seeded, and their other device */
async function twoDevices(page: Page, name: string, seed: (s: Seeder) => Promise<string>) {
  let id = '';
  await setUp(page, `e2e-open-forms-${name}-${Date.now()}`, async (s) => {
    id = await seed(s);
    await s.engine.sync();
  });
  const me = (await (await page.request.get('/api/me')).json()) as { id: string };
  const other = await nodeDevice(
    page.request,
    test.info().project.use.baseURL!,
    me.id,
    await workerMasterKey(),
  );
  const fields = async (): Promise<Fields> => {
    const r = (await localRecords(page)).find((x) => x.id === id);
    return { ...((r?.payload as { fields?: Fields } | undefined)?.fields ?? {}) };
  };
  return {
    id,
    fields,
    /** The other device's change, once it's here */
    elsewhere: async (change: (e: SyncEngine) => Promise<unknown>, shows: Fields) => {
      await change(other);
      await other.sync();
      // (It shares this page's session, which the server doesn't tell of its own changes: the page
      // catches up as when it's shown again.)
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(fields).toMatchObject(shows);
    },
    /** What it ends as here, once saved */
    ends: async (want: Fields) => {
      await expect.poll(fields).toMatchObject(want);
      await saved(page);
      expect(await fields()).toMatchObject(want);
    },
  };
}

// @feature:lists.edit @feature:sync.merge
test("a list's editor keeps what another device changed while it was open", async ({ page }) => {
  const t = await twoDevices(page, 'list', async (s) => {
    const list = await s.list('Home');
    await s.set(list, { color: 'red', tint: 'red' });
    s.open(list);
    return list.id;
  });
  await page.getByRole('button', { name: 'List menu' }).last().click();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const editor = page.getByTestId('list-editor');
  await editor.getByLabel('Name').fill('Flat');
  await t.elsewhere(
    (e) => updateList(e, t.id, { name: 'House', color: 'blue', tint: 'blue', icon: 'star' }),
    { name: 'House', color: 'blue' },
  );
  await editor.getByRole('button', { name: 'Save' }).click();
  await t.ends({ name: 'Flat', color: 'blue', tint: 'blue', icon: 'star' });
});

// @feature:habits.create @feature:sync.merge
test("a routine's editor keeps what another device changed while it was open", async ({ page }) => {
  const t = await twoDevices(page, 'routine', async (s) => {
    const id = await createHabit(s.engine, {
      name: 'Read',
      description: 'Before bed',
      order: 'a0',
      startDate: localDay(-7),
    });
    s.open('/routines');
    return id;
  });
  await page.getByTestId('habits').getByTestId('habit-name').click();
  await page.getByTestId('habit-detail').getByRole('button', { name: 'Routine menu' }).click();
  await page.getByRole('menuitem', { name: 'Edit routine', exact: true }).click();
  const editor = page.getByTestId('habit-editor');
  const description = editor.getByTestId('habit-description-field');
  await description.fill('Before bed, no phone');
  await t.elsewhere(
    (e) =>
      updateHabit(e, t.id, {
        name: 'Read a book',
        description: 'Always before bed',
        color: 'green',
        often: { type: 'times', per: 'week', count: 3 },
      }),
    { name: 'Read a book', color: 'green' },
  );
  await editor.getByRole('button', { name: 'Save' }).click();
  await t.ends({
    name: 'Read a book',
    // (Both wrote on its one line: both are kept.)
    description: 'Always before bed\nBefore bed, no phone',
    color: 'green',
    often: { type: 'times', per: 'week', count: 3 },
  });
});

// @feature:habits.description @feature:sync.merge
test("a routine's description left as it was keeps another device's", async ({ page }) => {
  const t = await twoDevices(page, 'routine-line', async (s) => {
    const id = await createHabit(s.engine, {
      name: 'Read',
      description: 'Before bed',
      order: 'a0',
      startDate: localDay(-7),
    });
    s.open('/routines');
    return id;
  });
  await page.getByTestId('habits').getByTestId('habit-name').click();
  const detail = page.getByTestId('habit-detail');
  const input = detail.getByTestId('routine-description-input');
  await detail.getByTestId('routine-description').click();
  await expect(input).toBeFocused();
  const change = (description: string) =>
    t.elsewhere((e) => updateHabit(e, t.id, { description }), { description });
  await change('Always before bed');
  await input.press('Enter');
  await expect(detail.getByTestId('routine-description')).toHaveText('Always before bed');
  await t.ends({ description: 'Always before bed' });
  // Typed in, both are kept.
  await detail.getByTestId('routine-description').click();
  await input.fill('Always before bed, no phone');
  await change('Nearly always before bed');
  await input.press('Enter');
  await t.ends({ description: 'Nearly always before bed\nAlways before bed, no phone' });
});

// @feature:views.saved-filters @feature:sync.merge
test("a filter's editor keeps what another device changed while it was open", async ({ page }) => {
  const t = await twoDevices(page, 'filter', async (s) => {
    // (`newer`: a rule this version doesn't know)
    const rules = { priorities: [3], newer: 1 } as { priorities: 3[] };
    return createFilter(s.engine, { name: 'Work', order: 'a0', rules });
  });
  await page.getByRole('link', { name: 'Work' }).click();
  await page.getByTestId('filter-header-menu').click();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const editor = page.getByTestId('filter-editor');
  await editor.getByTestId('filter-status-all').click();
  await t.elsewhere(
    (e) =>
      updateFilter(e, t.id, {
        name: 'Job',
        rules: { priorities: [3, 2], newer: 2 } as { priorities: (2 | 3)[] },
      }),
    { name: 'Job' },
  );
  await editor.getByTestId('filter-save').click();
  await t.ends({ name: 'Job', rules: { priorities: [3, 2], status: 'all', newer: 2 } });
});

// @feature:sections.manage @feature:sync.merge
test("a section's name field left as it was keeps another device's name", async ({ page }) => {
  const t = await twoDevices(page, 'section', async (s) => {
    const list = await s.list('Trip');
    s.open(list);
    return createSection(s.engine, list.id, { name: 'Pack', order: 'a0' });
  });
  const section = page.getByTestId('section');
  const field = page.getByLabel('Section name');
  await section.hover();
  await section.getByRole('button', { name: 'Section menu' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(field).toHaveValue('Pack');
  await t.elsewhere((e) => updateSection(e, t.id, { name: 'Packing' }), { name: 'Packing' });
  await field.blur();
  await expect(page.getByTestId('section-name')).toHaveText('Packing');
  await t.ends({ name: 'Packing' });
});

// @feature:sync.merge
test("a template's name field left as it was keeps another device's name", async ({ page }) => {
  const t = await twoDevices(page, 'template', (s) =>
    createTemplate(s.engine, {
      name: 'Trip',
      order: 'a0',
      content: { base: localDay(0), sections: [], tasks: [] },
    }),
  );
  await openSettings(page);
  await settingsTab(page, 'Templates');
  await page.getByTestId('templates').getByRole('button', { name: 'Rename template' }).click();
  const field = page.getByTestId('templates').getByLabel('Name');
  await expect(field).toHaveValue('Trip');
  await t.elsewhere((e) => updateTemplate(e, t.id, { name: 'Travel' }), { name: 'Travel' });
  await field.press('Enter');
  await expect(page.getByTestId('templates')).toContainText('Travel');
  await t.ends({ name: 'Travel' });
});

// @feature:comments.reply-edit-delete @feature:sync.merge
test("a comment's edit keeps what another device wrote in it meanwhile", async ({ page }) => {
  const t = await twoDevices(page, 'comment', async (s) => {
    const list = await s.list('Party', { tasks: ['Cake'] });
    s.open(list);
    return createComment(s.engine, list.tasks['Cake']!, { body: 'Lemon', author: s.userId });
  });
  await tasks(page).getByTestId('task-title').click();
  const detail = page.getByTestId('task-detail');
  const edit = detail.getByTestId('comment-edit').getByRole('textbox');
  await detail.getByTestId('comment').hover();
  await detail.getByTestId('comment').getByRole('button', { name: 'Comment menu' }).click();
  await page.getByRole('menuitem', { name: 'Edit comment' }).click();
  await expect(edit).toBeFocused();
  await page.keyboard.type(' or orange');
  await t.elsewhere((e) => editComment(e, t.id, 'Big Lemon'), { body: 'Big Lemon' });
  await detail.getByRole('button', { name: 'Save' }).click();
  await expect(detail.getByTestId('comment-body')).toContainText('Big Lemon');
  await t.ends({ body: 'Big Lemon\nLemon or orange' });
});

// @feature:tasks.due-date @feature:sync.merge
test("the date menu's Cancel puts back what the menu changed, and only that", async ({ page }) => {
  const start = { date: localDay(1), time: null };
  const t = await twoDevices(page, 'dates', async (s) => {
    const list = await s.list('Home', { tasks: [{ title: 'Rent', start }] });
    s.open(list);
    return list.tasks['Rent']!;
  });
  await tasks(page).getByTestId('task-title').click();
  await page
    .getByTestId('task-detail')
    .getByRole('button', { name: /^When\b/ })
    .click();
  await page.getByTestId('due-editor').locator('[data-row=repeat]').click();
  await page.getByTestId('repeat-unit').getByRole('radio', { name: 'Week', exact: true }).click();
  await t.ends({ repeat: { freq: 'weekly' } });
  const deadline = { date: localDay(5), time: null };
  await t.elsewhere((e) => updateItem(e, t.id, { deadline }), { deadline });
  await page.getByTestId('page-cancel').click();
  await expect.poll(async () => (await t.fields()).repeat ?? null).toBeNull();
  await t.ends({ start, deadline });
});

// @feature:tasks.batch-actions @feature:tasks.due-date
test("the date menu's Cancel puts back each selected task's own dates", async ({ page }) => {
  const day = (n: number) => ({ date: localDay(n), time: null });
  const ids: string[] = [];
  await setUp(page, `e2e-open-forms-several-${Date.now()}`, async (s) => {
    const list = await s.list('Home', {
      tasks: [
        { title: 'Rent', start: day(1), deadline: day(5) },
        { title: 'Tax', start: day(2) },
      ],
    });
    s.open(list);
    ids.push(list.tasks['Rent']!, list.tasks['Tax']!);
  });
  const dates = async () => {
    const all = await localRecords(page);
    return ids.map((id) => {
      const { fields } = all.find((r) => r.id === id)!.payload as { fields: Fields };
      return [fields.start ?? null, fields.deadline ?? null];
    });
  };
  const before = [
    [day(1), day(5)],
    [day(2), null],
  ];
  await expect.poll(dates).toEqual(before);
  for (const title of ['Rent', 'Tax'])
    await tasks(page)
      .getByTestId('task-title')
      .filter({ hasText: title })
      .click({ modifiers: ['ControlOrMeta'] });
  await page
    .getByTestId('batch-bar')
    .getByRole('button', { name: /^When\b/ })
    .click();
  await page.getByTestId('due-editor').locator('[data-row=deadline]').click();
  for (const n of [3, 4]) {
    await pickDay(page.locator('[data-due-panel]'), localDay(n));
    await expect.poll(async () => (await dates()).map(([, d]) => d)).toEqual([day(n), day(n)]);
  }
  await page.getByTestId('page-cancel').click();
  await expect.poll(dates).toEqual(before);
  // Their own Undo is gone: it would bring back what was cancelled.
  await expect(page.getByTestId('undo')).toHaveCount(0);
  await saved(page);
  expect(await dates()).toEqual(before);
});

// @feature:tasks.drag-reorder @feature:tasks.batch-actions
test('selected tasks dropped on another day all go there; Undo keeps a day set elsewhere since', async ({
  page,
}) => {
  const day = (n: number) => ({ date: localDay(n), time: null });
  const t = await twoDevices(page, 'drag', async (s) => {
    const { tasks: ids } = await s.list('Home', {
      tasks: [
        { title: 'Rent', start: day(1) },
        { title: 'Tax', start: day(1) },
        { title: 'Later', start: day(3) },
      ],
    });
    s.open('/upcoming');
    return ids['Rent']!;
  });
  const [rent, tax, later] = ['Rent', 'Tax', 'Later'].map((title) =>
    tasks(page).filter({ hasText: title }),
  ) as [Locator, Locator, Locator];
  const before = await dayHeading(tax);
  for (const row of [rent, tax])
    await row.getByTestId('task-title').click({ modifiers: ['ControlOrMeta'] });
  const groups = page.getByTestId('group');
  await expect(groups).toHaveCount(2);

  const from = (await rent.getByTestId('task-title').boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
  await expect(groups).toHaveCount(9);
  const to = (await later.boundingBox())!;
  await page.mouse.move(from.x + 10, to.y + to.height - 4, { steps: 10 });
  await page.mouse.up();
  // All of them, not only the one held.
  for (const row of [rent, tax])
    await expect.poll(() => dayHeading(row)).toBe(await dayHeading(later));
  await expect(groups).toHaveCount(1);

  // (Under the pointer it stays.)
  const undo = toast(page, 'Moved to').getByRole('button', { name: 'Undo' });
  await undo.hover();
  await t.elsewhere((e) => updateItem(e, t.id, { start: day(5) }), { start: day(5) });
  await undo.click();
  await expect(groups).toHaveCount(3);
  expect(await dayHeading(tax)).toBe(before);
  await t.ends({ start: day(5) });
});
