import { expect, type Locator } from '@playwright/test';
import {
  test,
  fromMore,
  setLayout,
  setUp,
  tasks,
  toast,
  touchAgain,
  newList,
  addTask,
  openHidden,
  inNewList,
  clippedEdges,
  aimDrag,
  saved,
  settled,
  TASK_ROWS,
  headerAdd,
  viewOptions,
  scrolledAway,
  pickTag,
  tagsFilter,
  viewMore,
  reload,
} from './helpers';

// @feature:tags.add @feature:tags.view @feature:tasks.priority @feature:tasks.quick-add-parsing
test('tags and priorities: quick add, details, tag view, remove a tag', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-tags-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  const heading = a.getByRole('heading', { level: 1 });

  // Quick add reads "#tag" and "!high" (in views like Anytime, the card adds to the Inbox).
  await openHidden(a, 'anytime');
  await addTask(a, 'Call Bob #work !high');
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  const bob = tasks(a).filter({ hasText: 'Call Bob' });
  await expect(bob.getByTestId('task-title')).toHaveText('Call Bob');
  await expect(bob.getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: work');
  await expect(bob.getByRole('checkbox')).toHaveAttribute('data-priority', '3');

  // In the details: a second tag and another priority.
  await addTask(a, 'Write report');
  await tasks(a).filter({ hasText: 'Write report' }).getByTestId('task-title').click();
  await fromMore(a, 'more-tags');
  await a.getByPlaceholder('Tag').fill('work');
  await a.getByRole('option', { name: 'work' }).click();
  await expect(detail.getByTestId('tag')).toHaveText(['work']);
  // (The tag menu stays open for more: tag-menu.spec.)
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('tag-dialog')).toHaveCount(0);
  // Priorities are flags in ⋯ itself (xwLID0Cr)
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-menu').getByRole('menuitemradio', { name: 'Low' }).click();
  await expect(detail.getByTestId('priority')).toHaveAccessibleName('Priority: Low');
  await expect(tasks(a).filter({ hasText: 'Write report' }).getByRole('checkbox')).toHaveAttribute(
    'data-priority',
    '1',
  );

  // Tags aren't in the sidebar: Search lists them. The tag's view, sorted by priority; adding
  // there tags the task.
  await a.getByTestId('sidebar-search').click();
  await a.getByTestId('tag-view').filter({ hasText: 'work' }).click();
  await expect(heading).toHaveText('work');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Call Bob', 'Write report']);
  await addTask(a, 'Plan sprint');
  await expect(tasks(a)).toHaveCount(3);

  // Tags have a colour of their own; the icon by the heading shows it and picks another, or back
  // to it. (A row shows one grey tag icon.)
  const chip = a.getByTestId('tag-colour').locator('svg');
  await expect(chip).toHaveClass(/text-tint tint-h-\d+/);
  const auto = await chip.getAttribute('class');
  await a.getByTestId('tag-colour').click();
  await a.getByRole('radio', { name: 'Pink' }).click();
  await expect(chip).toHaveClass(/tint-h-350\b/);
  await expect(a.getByRole('radio', { name: 'Pink' })).toHaveAttribute('aria-checked', 'true');
  await a.getByRole('radio', { name: 'Automatic' }).click();
  await expect(chip).toHaveAttribute('class', auto!);
  await a.keyboard.press('Escape');

  // Removing the tag (the tag view's menu) takes it off every task; Undo puts it back.
  await a.getByTestId('tag-menu').click();
  await a.getByRole('menuitem', { name: 'Remove from all tasks' }).click();
  await toast(a, 'Tag removed from 3 tasks').getByRole('button', { name: 'Undo' }).click();

  // Search finds tags: the tag itself, and the tasks with it.
  await a.getByTestId('sidebar-search').click();
  await a.getByTestId('search-input').fill('#work');
  await expect(a.getByTestId('tag-view')).toHaveText(/work/);
  await expect(a.getByTestId('search-task')).toHaveCount(3);
  await a.getByTestId('search-input').fill('#nothing');
  await expect(a.getByTestId('tag-view')).toHaveCount(0);
  await a.keyboard.press('Escape');

  await ctx.close();
});

test('the filter bar scrolls away with the tasks; out of sight, the header shows what is chosen', async ({
  browser,
}) => {
  // (B6UPcQs4: nothing sticks on top of the list; the header says what's chosen instead.)
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 420 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-filter-away-${Date.now()}`, (s) =>
    s.tasks(
      s.inbox,
      Array.from({ length: 8 }, (_, i) => ({
        title: `Task ${i + 1}`,
        tags: [i % 2 ? 'even' : 'odd'],
      })),
    ),
  );
  await expect(tasks(a)).toHaveCount(8);
  const bar = a.getByTestId('tag-filter');
  const list = a.locator('main .overflow-y-auto').filter({ has: bar });
  const chosen = a.locator('main header').getByTestId('header-filters');
  const scrollDown = async () => {
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(40);
  };

  // Nothing chosen: it scrolls away with the tasks, and the header shows nothing of it.
  await a.setViewportSize({ width: 1200, height: 300 });
  await scrollDown();
  await expect.poll(() => scrolledAway(bar)).toBe(true);
  await expect(chosen).toHaveCount(0);

  // A tag chosen: it still scrolls away; the header shows the tag, and only while it's away.
  await list.evaluate((el) => (el.scrollTop = 0));
  await pickTag(a, 'odd');
  await expect(tasks(a).filter({ hasText: 'Task 2' })).toBeHidden();
  await expect(chosen).toHaveCount(0);
  await a.setViewportSize({ width: 1200, height: 220 });
  await scrollDown();
  await expect.poll(() => scrolledAway(bar)).toBe(true);
  await expect(list.locator('[data-sticky-top]')).toHaveCount(0);
  await expect(chosen.getByTestId('header-filter-tag')).toHaveText(['odd']);
  await list.evaluate((el) => (el.scrollTop = 0));
  await expect(chosen).toHaveCount(0);

  // Let go from the header: every task is back.
  await scrollDown();
  await chosen.getByRole('button', { name: 'Stop filtering by odd' }).click();
  await expect(chosen).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(8);

  // Completed shown is a filter too: the header shows it the same way.
  await list.evaluate((el) => (el.scrollTop = 0));
  await tasks(a).filter({ hasText: 'Task 8' }).getByRole('checkbox').click();
  await expect(tasks(a).filter({ hasText: 'Task 8' })).toHaveCount(0);
  await a.getByTestId('done-filter-chip').click();
  await expect(tasks(a).filter({ hasText: 'Task 8' })).toBeVisible();
  await scrollDown();
  await expect.poll(() => scrolledAway(bar)).toBe(true);
  await chosen.getByRole('button', { name: 'Stop filtering by Completed' }).click();
  await expect(tasks(a).filter({ hasText: 'Task 8' })).toHaveCount(0);
  await expect(chosen).toHaveCount(0);
  await ctx.close();
});

// @feature:tags.nested
test('nested tags: in Search, filter bar, rename', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-nested-tags-${Date.now()}`);
  const heading = a.getByRole('heading', { level: 1 });
  const row = (title: string) => tasks(a).filter({ hasText: title });

  for (const title of ['Plan #work/meeting', 'Report #work', 'Buy milk #home']) {
    await addTask(a, title);
    await expect(tasks(a).first()).toBeVisible();
  }
  await expect(tasks(a)).toHaveCount(3);

  // Search shows the tags as chips, "work/meeting" right after "work".
  await a.getByTestId('sidebar-search').click();
  await expect(a.getByTestId('tag-view')).toHaveText([/^\s*home/, /^\s*work\s/, /work\/meeting/]);
  await a.keyboard.press('Escape');

  // The filter bar's Tags: a parent tag takes its children, more tags narrow down.
  await tagsFilter(a).click();
  await expect(a.getByTestId('tags-filter-option')).toHaveCount(3);
  await a.keyboard.press('Escape');
  await pickTag(a, 'work');
  await expect(row('Buy milk')).toBeHidden();
  await expect(row('Plan')).toBeVisible();
  await expect(row('Report')).toBeVisible();
  await pickTag(a, 'work/meeting');
  await expect(row('Report')).toBeHidden();
  await expect(row('Plan')).toBeVisible();
  // Desktop: Reset at the start of the bar lets them all go, and leaves.
  await a.getByTestId('filter-reset').click();
  await expect(row('Report')).toBeVisible();
  await expect(a.getByTestId('filter-reset')).toHaveCSS('opacity', '0');
  await expect(row('Buy milk')).toBeVisible();

  // The tag view of a parent has the children's tasks; renaming renames the children too.
  await a.getByTestId('sidebar-search').click();
  await a
    .getByTestId('tag-view')
    .filter({ hasText: /^\s*work/ })
    .first()
    .click();
  await expect(heading).toHaveText('work');
  await expect(tasks(a)).toHaveCount(2);
  await a.getByTestId('tag-menu').click();
  await a.getByRole('menuitem', { name: 'Rename' }).click();
  await a.getByTestId('tag-rename-input').fill('job');
  await a.getByTestId('tag-rename-input').press('Enter');
  await expect(heading).toHaveText('job');
  await expect(tasks(a)).toHaveCount(2);
  await expect(row('Plan').getByTestId('task-tags')).toHaveAttribute(
    'aria-label',
    'Tags: job/meeting',
  );
  await toast(a, 'Tag renamed to job on 2 tasks').getByRole('button', { name: 'Undo' }).click();
  await expect(row('Plan').getByTestId('task-tags')).toHaveAttribute(
    'aria-label',
    'Tags: work/meeting',
  );

  // Renaming onto an existing tag merges them.
  await a.getByRole('heading', { level: 1 }).waitFor();
  await a.getByTestId('sidebar-search').click();
  await a.getByTestId('search-input').fill('#home');
  await a.getByTestId('tag-view').click();
  await a.getByTestId('tag-menu').click();
  await a.getByRole('menuitem', { name: 'Rename' }).click();
  await a.getByTestId('tag-rename-input').fill('work');
  await expect(a.getByTestId('tag-rename-merge')).toBeVisible();
  await a.getByTestId('tag-rename-input').press('Enter');
  await expect(heading).toHaveText('work');
  await expect(tasks(a)).toHaveCount(3);

  await ctx.close();
});

// @feature:search.recent
test('Search with nothing typed: recently changed tasks first, then tag chips, a few of each with Show more', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-search-more-${Date.now()}`, (s) =>
    s.tasks(
      s.inbox,
      Array.from({ length: 8 }, (_, k) => ({
        title: `Task ${k + 1}`,
        tags: [`a${k + 1}`, `b${k + 1}`],
      })),
    ),
  );
  await expect(tasks(a)).toHaveCount(8);
  await a.getByTestId('sidebar-search').click();
  const found = a.getByTestId('search-task');
  // The newest first, six of them; the tasks come before the tags.
  await expect(found).toHaveCount(6);
  await expect(found.first()).toContainText('Task 8');
  const box = async (testid: string) => (await a.getByTestId(testid).first().boundingBox())!.y;
  expect(await box('search-task')).toBeLessThan(await box('search-tags'));
  await a.getByTestId('search-more-tasks').click();
  await expect(found).toHaveCount(8);
  // More than fits: the list keeps its scrollbar (shadcn's no-scrollbar is undone on desktop;
  // headless Chromium hides scrollbars, so the style is what can be checked).
  const list = a.getByTestId('search-dialog').locator('[data-slot=command-list]');
  await expect
    .poll(() => list.evaluate((el: HTMLElement) => el.scrollHeight > el.clientHeight))
    .toBe(true);
  await expect(list).toHaveCSS('scrollbar-width', 'auto');
  await expect(a.getByTestId('search-more-tasks')).toHaveCount(0);
  expect(await clippedEdges(a, '[data-testid=search-dialog]')).toEqual([]);
  await a.screenshot({ path: test.info().outputPath('search-desktop.png') });
  // 16 tags: 12 chips, then the rest.
  await expect(a.getByTestId('tag-view')).toHaveCount(12);
  await expect(a.getByTestId('search-more-tags')).toHaveText('Show 4 more');
  await a.getByTestId('search-more-tags').click();
  await expect(a.getByTestId('tag-view')).toHaveCount(16);
  // The list stays where it was scrolled to.
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  // Opened again: a few again.
  await a.keyboard.press('Escape');
  await a.getByTestId('sidebar-search').click();
  await expect(found).toHaveCount(6);
  await ctx.close();
});

// @feature:search.search
test('Search shows where a task is: its list, and the section in it', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-search-place-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { tasks: ['Loose ends'] })),
  );
  await headerAdd(a, 'section');
  await a.getByLabel('Section name').fill('Trip');
  await a.getByLabel('Section name').press('Enter');
  await a.getByTestId('section-name').filter({ hasText: 'Trip' }).hover();
  await a.getByRole('button', { name: 'Add a task to Trip' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').fill('Passport');
  await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await a.getByTestId('sidebar-search').click();
  const found = a.getByTestId('search-task');
  await expect(found.filter({ hasText: 'Passport' }).getByTestId('search-task-place')).toHaveText(
    'Project › Trip',
  );
  await expect(found.filter({ hasText: 'Loose ends' }).getByTestId('search-task-place')).toHaveText(
    'Project',
  );
  await ctx.close();
});

// @feature:tasks.subtasks
test('subtasks: under their parent, moved with it', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-nesting-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  const lists = a.getByTestId('list');
  const makeList = async (name: string) => {
    await newList(a);
    await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill(name);
    await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
    await expect(a.getByRole('heading', { level: 1 })).toHaveText(name);
  };
  await makeList('Home');
  await addTask(a, 'Clean up');

  // Subtasks from the details: under their parent, with a count; they open with a way back.
  await tasks(a).filter({ hasText: 'Clean up' }).getByTestId('task-title').click();
  // Rarely used, so it's in ⋯.
  await detail.getByRole('button', { name: 'More' }).click();
  await a.getByTestId('menu-subtask').click();
  for (const title of ['Kitchen', 'Garage']) {
    await detail.getByLabel('Add a subtask').fill(title);
    await detail.getByLabel('Add a subtask').press('Enter');
  }
  const nested = a.getByTestId('subtasks').getByTestId('task-title');
  await expect(nested).toHaveText(['Kitchen', 'Garage']);
  await detail.getByTestId('detail-subtasks').getByRole('checkbox').first().click();
  await expect(a.getByTestId('subtask-count')).toHaveText('1/2');
  await a.getByTestId('subtask-count').click();
  await expect(nested).toHaveCount(0);
  await a.getByTestId('subtask-count').click();
  await nested.filter({ hasText: 'Garage' }).click();
  await expect(detail.getByTestId('parent-task')).toHaveText('Clean up');

  // Moving the parent takes its subtasks along.
  await makeList('Chores');
  await lists.filter({ hasText: 'Home' }).click();
  await tasks(a).filter({ hasText: 'Clean up' }).first().getByTestId('task-title').click();
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-move').click();
  await a.getByRole('menuitem', { name: 'Chores' }).click();
  await lists.filter({ hasText: 'Chores' }).click();
  // (Kitchen is done: hidden while Completed is off, w09tM9XK.)
  await expect(nested).toHaveText(['Garage']);

  await ctx.close();
});

/** The open card's checklist ring (style H, TjCIRQjx) */
const ring = (detail: Locator) => detail.getByTestId('checklist-progress');

/** Whether the ring shows all done */
const ringDone = (detail: Locator) =>
  ring(detail)
    .locator('svg')
    .evaluate((svg) => svg.hasAttribute('data-all'));

/** The ring sits at the end of the title row, level with the task's own box. */
async function expectRingByTitle(detail: Locator) {
  // Read in one go and polled: the card may still be sliding into place.
  const place = () =>
    detail.evaluate((card) => {
      const rect = (el: Element | null) => el!.getBoundingClientRect();
      const r = rect(card.querySelector('[data-testid=checklist-progress] svg'));
      const box = rect(card.querySelector('button[role=checkbox]'));
      const title = rect(card.querySelector('[aria-label=Title]'));
      const c = rect(card);
      return {
        afterTitle: r.left > title.right - 1,
        // Inside the card (up to its padding), only its own buttons (inline, close) after it.
        inside: c.right - r.right >= -0.5 && c.right - r.right < 90,
        level: Math.abs(r.top + r.height / 2 - (box.top + box.height / 2)) < 1.5,
      };
    });
  await expect.poll(place).toEqual({ afterTitle: true, inside: true, level: true });
}

/** A checklist line's text (and its add field) at the description's size (3IBVQu7r) */
async function expectLineText(items: Locator) {
  const got = await items.first().evaluate((li) => {
    const text = li.querySelector('textarea')!;
    const detail = li.closest('[data-testid=task-detail]')!;
    const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
    return {
      text: size(text),
      description: size(detail.querySelector('.tiptap')!),
      add: size(detail.querySelector('[data-testid=checklist-add]')!),
    };
  });
  expect(got.text).toBe(got.description);
  expect(got.add).toBe(got.description);
}

/** One visible `what`, at rest, on the screen and nothing over its middle. */
async function expectOnTop(what: Locator) {
  const one = what.filter({ visible: true });
  await expect(one).toHaveCount(1);
  let last = '';
  await expect
    .poll(() =>
      one
        .evaluate((el, before) => {
          const r = el.getBoundingClientRect();
          const at = `${r.x},${r.y}`;
          if (at !== before) return `moving ${at}`;
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          if (hit && el.contains(hit) && r.bottom <= innerHeight && r.top >= 0) return 'on top';
          const under = hit?.closest('[data-testid]')?.getAttribute('data-testid');
          return `${el.getAttribute('data-testid')} at ${Math.round(r.y)}, under ${under ?? hit?.tagName}`;
        }, last)
        .then((got) => {
          if (got.startsWith('moving ')) last = got.slice(7);
          return got;
        }),
    )
    .toBe('on top');
  return one;
}

test(
  'phone: a note without Undo shows over the task sheet, above its bottom row',
  { tag: '@visual' },
  async ({ browser }) => {
    // zh0FfGks: with the sheet up the bar's pill (where notes show) is under it, its ends folded
    // away. A reminder due meanwhile (no notifications allowed: a note) had nowhere to show.
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    const at = (h: number, min = 0) => {
      const d = new Date();
      d.setHours(h, min, 0, 0);
      return d;
    };
    await a.clock.install({ time: at(8) });
    await setUp(a, `e2e-sheet-note-${Date.now()}`);
    await a.setViewportSize({ width: 390, height: 800 });
    await touchAgain(a);
    await a.getByRole('button', { name: 'Add a task' }).tap();
    const title = a.getByTestId('new-task-sheet').getByLabel('Title');
    await title.fill('Call the dentist today 9am');
    await title.press('Enter');
    await expect(tasks(a).filter({ hasText: 'Call the dentist' })).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
    await tasks(a).filter({ hasText: 'Call the dentist' }).getByTestId('task-title').tap();
    const sheet = a.getByTestId('task-sheet');
    await expect(sheet.getByTestId('task-detail')).toBeVisible();

    // 9:00 comes while the sheet is up.
    await a.clock.setSystemTime(at(9, 0));
    await a.clock.runFor(16_000);
    const dock = a.locator('[data-testid=undo-dock]:not(nav [data-testid=undo-dock])');
    await expect(dock).toContainText('Call the dentist');
    await expectOnTop(dock);
    // Right above the sheet's bottom row, not over it.
    const row = (await sheet.getByTestId('detail-save').boundingBox())!;
    const note = (await dock.locator(':scope > div').boundingBox())!;
    expect(note.y + note.height).toBeLessThanOrEqual(row.y);
    expect(note.y + note.height).toBeGreaterThan(row.y - 40);
    await expect.poll(() => clippedEdges(a, '[data-testid=task-detail]')).toEqual([]);

    // Closed, it's on the bar's shelf (bJcSv1Do), above its buttons, not over the list.
    await a.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(a.getByTestId('feedback-status')).toContainText('Call the dentist');
    const shelf = a.locator('nav [data-testid=undo-dock]');
    await expect(shelf).toContainText('Call the dentist');
    await expect(dock).toHaveCount(0);
    await expect
      .poll(async () => {
        const [box, pill] = [
          (await shelf.boundingBox())!,
          (await a.getByTestId('nav-bar').boundingBox())!,
        ];
        return box.y + box.height <= pill.y;
      })
      .toBe(true);
    await ctx.close();
  },
);

// @feature:tasks.checklist @feature:tasks.checklist-enter @feature:tasks.checklist-mode
test('checklist mode: from the description, add, edit, reorder, check, delete with Undo, back; off right after typing keeps every line, and on again brings them back', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-checklist-${Date.now()}`);
  await test.step('checklist mode: from the description, add, reorder, check, delete with Undo, back', async () => {
    const detail = a.getByTestId('task-detail');
    await addTask(a, 'Shopping');
    await tasks(a).filter({ hasText: 'Shopping' }).getByTestId('task-title').click();
    // Tab in the title goes on to the description.
    await detail.getByLabel('Title', { exact: true }).click({ position: { x: 6, y: 8 } });
    await a.keyboard.press('Tab');
    await expect(detail.getByLabel('Description')).toBeFocused();
    // Typed as Markdown: "[ ] " starts a checkbox line.
    await detail.getByLabel('Description').click();
    await a.keyboard.type('At the market\n[ ] milk\neggs');
    await detail.locator('.tiptap li[data-checked]').nth(1).getByRole('checkbox').check();
    await detail.getByLabel('Description').blur();

    // Checkbox lines of the description become the checklist; the rest stays.
    await detail.getByTestId('checklist-toggle').click();
    const items = detail.getByTestId('checklist-item');
    const texts = async () =>
      (await items
        .locator('textarea')
        .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))) as string[];
    // Completed is open at first; its heading folds it away and back.
    await expect.poll(texts).toEqual(['milk', 'eggs']);
    await expect(detail.getByLabel('Description')).toHaveText('At the market');
    await expect(detail.getByTestId('checklist-done')).toHaveText('Done (1)');
    // Its box can be unticked, for a screen reader too (it read as disabled, wfgdxuBA).
    await expect(items.nth(1).getByRole('checkbox')).toBeEnabled();
    await detail.getByTestId('checklist-done').click();
    await expect.poll(texts).toEqual(['milk']);
    await detail.getByTestId('checklist-done').click();
    await expect.poll(texts).toEqual(['milk', 'eggs']);

    // Adding at the end; Enter in a line adds one below it.
    await detail.getByTestId('checklist-add').fill('bread');
    await detail.getByTestId('checklist-add').press('Enter');
    await expect.poll(texts).toEqual(['milk', 'bread', 'eggs']);
    await items.first().getByLabel('Checklist item').press('Enter');
    await a.keyboard.type('butter');
    await a.keyboard.press('Tab');
    await expect.poll(texts).toEqual(['milk', 'butter', 'bread', 'eggs']);
    await expect(tasks(a).getByTestId('checklist-count')).toHaveText('1/4');
    // How far it is: a ring at the end of the title row (style H), in the row the same ring.
    await expect(ring(detail)).toHaveAttribute('aria-valuenow', '1');
    await expect(ring(detail)).toHaveAttribute('aria-valuemax', '4');
    await expect(
      tasks(a).getByTestId('checklist-count').getByTestId('progress-ring'),
    ).toBeVisible();
    await expectRingByTitle(detail);
    await expectLineText(items);

    // Dragging "bread" to the top by its grip at the right.
    await items.nth(2).hover();
    await items.nth(2).getByRole('button', { name: 'Drag to reorder' }).hover();
    await a.mouse.down();
    const top = (await items.first().boundingBox())!;
    await a.mouse.move(top.x + 30, top.y + 2, { steps: 15 });
    await a.mouse.up();
    await expect.poll(texts).toEqual(['bread', 'milk', 'butter', 'eggs']);

    // Checking moves a line to Completed; the red x deletes it, Undo brings it back.
    await items.nth(1).getByRole('checkbox').click();
    await expect.poll(texts).toEqual(['bread', 'butter', 'milk', 'eggs']);
    await items.nth(1).hover();
    await items.nth(1).getByTestId('checklist-delete').click();
    await expect.poll(texts).toEqual(['bread', 'milk', 'eggs']);
    await toast(a, 'Checklist item deleted').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(texts).toEqual(['bread', 'butter', 'milk', 'eggs']);

    // Survives a reload; back to text, the lines go to the end of the description.
    await a.reload();
    await tasks(a).filter({ hasText: 'Shopping' }).getByTestId('task-title').click();
    await expect.poll(texts).toEqual(['bread', 'butter', 'milk', 'eggs']);
    // A line's text is edited where it is (the core's checklist Edit, gohxtBNy).
    await items.first().getByLabel('Checklist item').fill('rye bread');
    await items.first().getByLabel('Checklist item').blur();
    await expect.poll(texts).toEqual(['rye bread', 'butter', 'milk', 'eggs']);
    await detail.getByTestId('checklist-toggle').click();
    await expect(detail.getByLabel('Description').locator('> p').first()).toHaveText(
      'At the market',
    );
    const lines = detail.locator('.tiptap li[data-checked]');
    await expect(lines.locator('> div')).toHaveText(['rye bread', 'butter', 'milk', 'eggs']);
    expect(
      await lines.evaluateAll((els) => els.map((e) => e.getAttribute('data-checked'))),
    ).toEqual(['false', 'false', 'true', 'true']);
    await expect(detail.getByTestId('checklist')).toHaveCount(0);
  });
  await test.step('checklist mode off right after typing keeps every line, and on again brings them back', async () => {
    const detail = a.getByTestId('task-detail');
    await addTask(a, 'Groceries');
    await tasks(a).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
    const toggle = detail.getByTestId('checklist-toggle');
    const items = detail.getByTestId('checklist-item');
    const texts = async () =>
      (await items
        .locator('textarea')
        .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))) as string[];
    const boxes = detail.getByLabel('Description').locator('li[data-checked] > div');

    await toggle.click();
    const add = detail.getByTestId('checklist-add');
    await add.fill('milk');
    await add.press('Enter');
    await expect.poll(texts).toEqual(['milk']);
    // A line edited, an empty one below it, a line typed but not added: off at once.
    await items.first().getByLabel('Checklist item').click();
    await a.keyboard.type(' and honey');
    await a.keyboard.press('Enter');
    await expect.poll(texts).toEqual(['milk and honey', '']);
    await add.fill('eggs');
    await toggle.click();
    await expect(boxes).toHaveText(['milk and honey', 'eggs']);

    // On again: the same lines, nothing more.
    await toggle.click();
    await expect.poll(texts).toEqual(['milk and honey', 'eggs']);
    await expect(detail.getByLabel('Description')).toHaveText('');
    await toggle.click();
    await expect(boxes).toHaveText(['milk and honey', 'eggs']);

    // A line deleted, and Undo only once it's text: the line is back among the others (kzi5E7I1).
    await toggle.click();
    await items.last().hover();
    await items.last().getByTestId('checklist-delete').click();
    await expect.poll(texts).toEqual(['milk and honey']);
    await toggle.click();
    await expect(boxes).toHaveText(['milk and honey']);
    await toast(a, 'Checklist item deleted').getByRole('button', { name: 'Undo' }).click();
    await expect(boxes).toHaveText(['milk and honey', 'eggs']);
  });
  await ctx.close();
});

// @feature:tasks.checklist
test('phone checklist: tap to edit, hold to drag, swipe left to delete, Completed folded', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-checklist-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await touchAgain(a);
  await a.getByRole('button', { name: 'Add a task' }).tap();
  await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Picnic');
  await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Picnic' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Picnic' }).getByTestId('task-title').tap();
  const detail = a.getByTestId('task-detail');
  await detail.getByTestId('checklist-toggle').tap();
  const add = detail.getByTestId('checklist-add');
  for (const t of ['milk', 'eggs', 'bread']) {
    await add.fill(t);
    await add.press('Enter');
  }
  const items = detail.getByTestId('checklist-item');
  const texts = async () =>
    (await items
      .locator('textarea')
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))) as string[];
  await expect.poll(texts).toEqual(['milk', 'eggs', 'bread']);
  await add.blur();
  // No ring at 0 %: it looked like a stray radio button (A10)
  await expect(ring(detail)).toHaveCount(0);
  await expectLineText(items);

  // No grip on a touch screen; a tap on the text edits it.
  await expect(items.first().getByRole('button', { name: 'Drag to reorder' })).toBeHidden();
  const field = items.first().getByLabel('Checklist item');
  await items.first().tap({ position: { x: 120, y: 18 } });
  await expect(field).toBeFocused();
  // Tighter lines still leave the focused line's ring, the boxes and the x uncut.
  await expect.poll(() => clippedEdges(a, '[data-testid=checklist]')).toEqual([]);
  await field.blur();

  const cdp = await ctx.newCDPSession(a);
  const touch = (type: string, points: { x: number; y: number }[] = []) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  const middle = async (i: number) => {
    const b = (await items.nth(i).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  // Held a moment, "eggs" is dragged to the top.
  const from = await middle(1);
  const to = await middle(0);
  await touch('touchStart', [from]);
  await a.waitForTimeout(450);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [{ x: from.x, y: from.y + ((to.y - 8 - from.y) * i) / 12 }]);
    await a.waitForTimeout(16);
  }
  await touch('touchEnd');
  await expect.poll(texts).toEqual(['eggs', 'milk', 'bread']);

  // Swiped left, "bread" is deleted (with Undo, as the x: tested on a desktop above). On the
  // screen: a touch moved off it left Chrome eating the next tap.
  const swipeLeft = async (i: number) => {
    const at = await middle(i);
    await touch('touchStart', [at]);
    for (let n = 1; n <= 10; n++) {
      await touch('touchMove', [{ x: at.x - 15 * n, y: at.y }]);
      await a.waitForTimeout(16);
    }
    await touch('touchEnd');
  };
  await swipeLeft(2);
  await expect.poll(texts).toEqual(['eggs', 'milk']);
  // No Undo while the sheet is open (c1iH8zyZ: it covers the bar's pill, so its Undo is hidden;
  // yto7235d had put one in the sheet's bottom row).
  await settled(a);
  await expect(a.getByRole('button', { name: /^Undo/ }).filter({ visible: true })).toHaveCount(0);
  // Its ring and the bottom row uncut.
  await expect.poll(() => clippedEdges(a, '[data-testid=task-detail]')).toEqual([]);

  // Ticked, a line goes under Completed (open). Once the lines below the deleted one
  // stopped moving up: a tap mid-glide lands beside the box.
  let lastY = NaN;
  await expect
    .poll(async () => {
      const y = (await items.nth(1).getByRole('checkbox').boundingBox())?.y;
      const still = y === lastY;
      lastY = y ?? NaN;
      return still;
    })
    .toBe(true);
  await items.nth(1).getByRole('checkbox').tap();
  await expect(detail.getByTestId('checklist-done')).toHaveText('Done (1)');
  await expect.poll(texts).toEqual(['eggs', 'milk']);
  await expect(ring(detail)).toHaveAttribute('aria-valuenow', '1');
  await expectRingByTitle(detail);
  expect(await ringDone(detail)).toBe(false);

  // All ticked: the ring is full, still grey.
  await items.first().getByRole('checkbox').tap();
  await expect(ring(detail)).toHaveAttribute('aria-valuenow', '2');
  await expect.poll(() => ringDone(detail)).toBe(true);
  // The card open on a phone, nothing of the ring or the lines cut.
  await expect.poll(() => clippedEdges(a, '[data-testid=task-detail]')).toEqual([]);

  await ctx.close();
});

// A tap took the focus off the line, which hid its x before the click: nothing was deleted (7LkRk0aN).
// @feature:tasks.checklist
test('phone checklist: the x deletes the line typed in, and the cursor goes on to the line above', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-checklist-x-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Picnic', checklistMode: true }]),
  );
  await a.setViewportSize({ width: 390, height: 800 });
  await touchAgain(a);
  await tasks(a).filter({ hasText: 'Picnic' }).getByTestId('task-title').tap();
  const detail = a.getByTestId('task-detail');
  const items = detail.getByTestId('checklist-item');
  const fields = items.getByLabel('Checklist item');
  const texts = () => fields.evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
  const add = detail.getByTestId('checklist-add');
  for (const line of ['milk', 'eggs', 'bread']) {
    await add.fill(line);
    await add.press('Enter');
    await expect(fields.last()).toHaveValue(line);
  }
  await expect.poll(texts).toEqual(['milk', 'eggs', 'bread']);
  // Any time nothing is typed in, a phone's keyboard would close.
  await a.evaluate(() => {
    const w = window as unknown as { left: number };
    w.left = 0;
    document.addEventListener('focusout', (e) => (w.left += e.relatedTarget ? 0 : 1));
  });

  await items.nth(2).tap({ position: { x: 120, y: 18 } });
  await expect(fields.nth(2)).toBeFocused();
  // What was typed last isn't written to the line that goes.
  await a.keyboard.type(' rolls');
  await items.nth(2).getByTestId('checklist-delete').tap();
  await expect.poll(texts).toEqual(['milk', 'eggs']);
  await expect(fields.nth(1)).toBeFocused();
  await items.nth(1).getByTestId('checklist-delete').tap();
  await expect.poll(texts).toEqual(['milk']);
  await expect(fields.first()).toBeFocused();
  // From the first line to the field for the next one.
  await items.first().getByTestId('checklist-delete').tap();
  await expect(items).toHaveCount(0);
  await expect(add).toBeFocused();
  expect(await a.evaluate(() => (window as unknown as { left: number }).left)).toBe(0);
  await ctx.close();
});

test('pins, links in titles, Markdown descriptions, drag right to make a subtask', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-pins-${Date.now()}`);
  const add = async (title: string) => {
    await addTask(a, title);
  };
  for (const t of ['First', 'Read [the docs](https://example.com/docs)', 'Third']) await add(t);
  const titles = a.getByTestId('task-title');
  await expect(titles).toHaveText(['First', 'Read the docs', 'Third']);

  // A link in a title opens the link, not the task.
  const link = tasks(a).filter({ hasText: 'Read' }).getByTestId('title-link');
  await expect(link).toHaveAttribute('href', 'https://example.com/docs');
  const popup = a.waitForEvent('popup');
  await link.click();
  await (await popup).close();
  await expect(a.getByTestId('task-detail')).toHaveCount(0);

  // Pinned: first, under its own heading, whatever the order.
  await tasks(a).filter({ hasText: 'Third' }).click({ button: 'right' });
  await a.getByTestId('pin').click();
  await expect(a.getByTestId('group').first()).toContainText('Pinned');
  await expect(titles).toHaveText(['Third', 'First', 'Read the docs']);

  // The description is Markdown, edited as formatted text.
  await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail.getByRole('textbox', { name: 'Description' }).click();
  await a.keyboard.type('**Bold** words');
  await expect(detail.locator('.tiptap strong')).toHaveText('Bold');
  // A click anywhere below the text puts the cursor at its end.
  await detail.getByRole('textbox', { name: 'Title' }).click({ position: { x: 6, y: 8 } });
  await detail.getByTestId('description-rest').click();
  await a.keyboard.type(' and more');
  await expect(detail.locator('.tiptap')).toHaveText(/Bold words and more$/);

  // Dragged a little to the right onto the task above, it becomes its subtask.
  await a.keyboard.press('Escape');
  const row = tasks(a).filter({ hasText: 'Read the docs' });
  const handle = await row.getByTestId('task-title').boundingBox();
  await a.mouse.move(handle!.x + 4, handle!.y + 4);
  await a.mouse.down();
  await a.mouse.move(handle!.x + 14, handle!.y + 6, { steps: 3 });
  await a.mouse.move(handle!.x + 90, handle!.y + 6, { steps: 8 });
  await a.mouse.up();
  await expect(a.getByTestId('subtasks').getByTestId('task-title')).toHaveText(['Read the docs']);
  await expect(toast(a, 'Now a subtask of "First"')).toBeVisible();

  // Checked off, it stays a moment, then leaves; Completed in the filter bar shows it again.
  await tasks(a).filter({ hasText: 'Third' }).getByRole('checkbox').click();
  await expect(tasks(a).filter({ hasText: 'Third' })).toHaveCount(0);
  await a.getByTestId('done-filter-chip').click();
  await expect(tasks(a).filter({ hasText: 'Third' }).getByRole('checkbox')).toBeChecked();

  await ctx.close();
});

test(
  'long titles wrap in rows, details and on the board',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await setUp(a, `e2e-wrap-${Date.now()}`);
    const long =
      'A very long task title that goes on and on so that it cannot possibly fit on one line of the list, not even on a wide screen, and certainly not on a board card';
    await addTask(a, 'Short one');
    await addTask(a, long);
    const row = tasks(a).filter({ hasText: 'goes on and on' });
    const short = tasks(a).filter({ hasText: 'Short one' });
    await expect(row.getByTestId('task-title')).toHaveText(long);
    const height = async (l: Locator) => (await l.boundingBox())!.height;
    // At least two lines (desktop text is a little smaller, so it may need only two). Polled: a
    // task just added slides in.
    await expect.poll(async () => (await height(row)) / (await height(short))).toBeGreaterThan(1.3);

    // The details' title wraps too, and stays one line: Enter finishes it.
    await row.getByTestId('task-title').click();
    const title = a.getByTestId('task-detail').getByLabel('Title', { exact: true });
    await expect(title).toHaveValue(long);
    expect(await height(title)).toBeGreaterThan(40);
    await a.screenshot({ path: test.info().outputPath('list.png') });
    await a.getByTestId('task-detail').getByTestId('detail-close').click();

    await setLayout(a, 'Board');
    await expect(a.getByTestId('column')).toHaveCount(1);
    // Two lines, then cut (the view option's default; view-rows.spec has the others).
    await expect.poll(async () => (await height(row)) / (await height(short))).toBeGreaterThan(1.3);
    await expect(row.locator('[data-title-area]')).toHaveAttribute('data-clamped');
    await a.screenshot({ path: test.info().outputPath('board.png') });

    await ctx.close();
  },
);

// @feature:tasks.selection
test('selecting several tasks: Ctrl- and Shift-click, then act on all of them', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-multi-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Four', 'Three', 'Two', 'One']),
  );
  const row = (t: string) => tasks(a).filter({ hasText: t }).getByTestId('task-title');
  const panel = a.getByTestId('batch-bar');
  const count = panel.getByTestId('batch-count');
  // Added in that order: Four, Three, Two, One. Ctrl-click selects even one task: the bar shows.
  await row('One').click({ modifiers: ['ControlOrMeta'] });
  await expect(count).toHaveText('1');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await panel.getByTestId('batch-clear').click();
  await expect(panel).toHaveCount(0);
  await row('Four').click();
  await row('Two').click({ modifiers: ['ControlOrMeta'] });
  await expect(count).toHaveText('2');
  await expect(a.getByLabel('Task title')).toHaveCount(0);
  // A range from the last one picked (Two).
  await row('Four').click({ modifiers: ['Shift'] });
  await expect(count).toHaveText('3');
  // No text selected between the clicks, and no focus ring on the clicked task.
  expect(await a.evaluate(() => getSelection()?.toString() ?? '')).toBe('');
  await expect(tasks(a).locator(':focus-visible')).toHaveCount(0);
  await expect(tasks(a).and(a.locator(':focus-visible'))).toHaveCount(0);
  await row('Three').click({ modifiers: ['ControlOrMeta'] });
  await expect(count).toHaveText('2');
  await expect(tasks(a).and(a.locator('[data-selected]'))).toHaveCount(2);

  // Desktop: the main actions are labelled buttons, Delete last; the rest is in ⋯ (2EvLTa1T).
  await expect(panel.getByRole('button')).toHaveText([
    'Done',
    'Move',
    /^\s*Date\s*$/,
    /^\s*Tag\s*$/,
    'Priority',
    '',
    'Delete',
    '',
  ]);
  // Priority for both; then to the trash and back with one Undo.
  await panel.getByTestId('batch-priority').click();
  await a.getByRole('menuitem', { name: 'High' }).click();
  for (const t of ['Four', 'Two'])
    await expect(tasks(a).filter({ hasText: t }).getByRole('checkbox')).toHaveAttribute(
      'data-priority',
      '3',
    );
  await expect(tasks(a).filter({ hasText: 'One' }).getByRole('checkbox')).not.toHaveAttribute(
    'data-priority',
  );
  await panel.getByTestId('batch-delete').click();
  await expect(tasks(a)).toHaveCount(2);
  await toast(a, '2 tasks moved to the trash').getByRole('button', { name: 'Undo' }).click();
  await expect(tasks(a)).toHaveCount(4);
  await expect(tasks(a)).toHaveText(['Four', 'Three', 'Two', 'One']);

  // Both checked off, and open again with one Undo.
  await a.keyboard.press('Escape');
  await row('Four').click({ modifiers: ['ControlOrMeta'] });
  await row('Two').click({ modifiers: ['ControlOrMeta'] });
  await panel.getByTestId('batch-done').click();
  await expect(tasks(a)).toHaveCount(2);
  await toast(a, '2 tasks done').getByRole('button', { name: 'Undo' }).click();
  await expect(tasks(a)).toHaveText(['Four', 'Three', 'Two', 'One']);

  // Both into notes and back with one Undo; picked notes offer the way back instead.
  await a.keyboard.press('Escape');
  await row('Four').click({ modifiers: ['ControlOrMeta'] });
  await row('Two').click({ modifiers: ['ControlOrMeta'] });
  const notes = tasks(a).filter({ has: a.getByTestId('note-icon') });
  await panel.getByTestId('batch-more').click();
  await expect(a.getByRole('menuitem', { name: 'Turn into a task' })).toHaveCount(0);
  await a.getByRole('menuitem', { name: 'Turn into a note' }).click();
  await expect(notes).toHaveText(['Four', 'Two']);
  await expect(count).toHaveText('2');
  await toast(a, '2 items turned into notes').getByRole('button', { name: 'Undo' }).click();
  await expect(notes).toHaveCount(0);
  await panel.getByTestId('batch-more').click();
  await a.getByRole('menuitem', { name: 'Turn into a note' }).click();
  await expect(notes).toHaveText(['Four', 'Two']);
  await panel.getByTestId('batch-more').click();
  await expect(a.getByRole('menuitem', { name: 'Turn into a note' })).toHaveCount(0);
  await a.getByRole('menuitem', { name: 'Turn into a task' }).click();
  await expect(notes).toHaveCount(0);
  await toast(a, '2 items turned into tasks').getByRole('button', { name: 'Undo' }).click();
  await expect(notes).toHaveText(['Four', 'Two']);
  await panel.getByTestId('batch-more').click();
  await a.getByRole('menuitem', { name: 'Turn into a task' }).click();
  await expect(notes).toHaveCount(0);

  // Dragging one selected task takes the others along, right after it.
  await a.keyboard.press('Escape');
  await row('Four').click({ modifiers: ['ControlOrMeta'] });
  await row('Two').click({ modifiers: ['ControlOrMeta'] });
  await row('Four').hover();
  await a.mouse.down();
  const last = (await tasks(a).filter({ hasText: 'One' }).boundingBox())!;
  await a.mouse.move(last.x + 40, last.y + last.height / 2, { steps: 6 });
  await expect(a.getByTestId('drag-many')).toHaveText('2 tasks');
  // (The other selected one is out of the list now: measured again.)
  await aimDrag(a, 'Four', 'One', true);
  await a.mouse.up();
  await expect(tasks(a)).toHaveText(['Three', 'One', 'Four', 'Two']);
  await expect(a.getByTestId('drag-many')).toHaveCount(0);
  await saved(a);
  await a.reload();
  await expect(tasks(a)).toHaveText(['Three', 'One', 'Four', 'Two']);

  // Dragging the lower one of two selected: both land at the drop position, in their old order.
  await a.keyboard.press('Escape');
  await row('Four').click({ modifiers: ['ControlOrMeta'] });
  await row('Two').click({ modifiers: ['ControlOrMeta'] });
  await row('Two').hover();
  await a.mouse.down();
  const top = (await tasks(a).filter({ hasText: 'Three' }).boundingBox())!;
  await a.mouse.move(top.x + 40, top.y + top.height / 2, { steps: 6 });
  await expect(a.getByTestId('drag-many')).toHaveText('2 tasks');
  await aimDrag(a, 'Two', 'Three', false);
  await a.mouse.up();
  await expect(tasks(a)).toHaveText(['Four', 'Two', 'Three', 'One']);
  // The list shows the new order at once; storing it (one write for all) takes a moment.
  await expect(a.getByTestId('drag-many')).toHaveCount(0);
  await saved(a);
  await a.reload();
  await expect(tasks(a)).toHaveText(['Four', 'Two', 'Three', 'One']);

  // A click outside the tasks lets go too; one on the bar or in its menu doesn't.
  await row('Four').click({ modifiers: ['ControlOrMeta'] });
  await row('Two').click({ modifiers: ['ControlOrMeta'] });
  const list = (await tasks(a).last().boundingBox())!;
  const beside = () => a.mouse.click(list.x + 40, list.y + list.height + 60);
  // (A click beside an open menu only closes the menu.)
  await panel.getByTestId('batch-more').click();
  await expect(a.getByRole('menu')).toBeVisible();
  await beside();
  await expect(a.getByRole('menu')).toHaveCount(0);
  await panel.getByTestId('batch-count').click();
  await expect(count).toHaveText('2');
  await beside();
  await expect(panel).toHaveCount(0);
  await expect(tasks(a).and(a.locator('[data-selected]'))).toHaveCount(0);

  // Escape lets go; a plain click opens just that task.
  await row('Four').click();
  await row('Three').click({ modifiers: ['ControlOrMeta'] });
  await expect(panel).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await row('One').click();
  await expect(a.getByTestId('task-detail').getByLabel('Title', { exact: true })).toHaveValue(
    'One',
  );
  await ctx.close();
});

test('rows: a tap on the date opens the task; Completed lines up without sections; no ⋯ on touch', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rowtap-${Date.now()}`);
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 800 });
  for (const title of ['Buy stamps tomorrow', 'Done already']) {
    await a.getByRole('button', { name: 'Add a task' }).tap();
    await a.getByTestId('new-task-sheet').getByLabel('Title').fill(title);
    await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: title.split(' ')[0]! })).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  }
  // The date isn't the title, but opens the task too.
  await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('due').tap();
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet.getByLabel('Title')).toHaveValue('Buy stamps');
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // A done task lines up with the open ones in a list without sections.
  await tasks(a).filter({ hasText: 'Done already' }).getByRole('checkbox').tap();
  await expect(tasks(a).filter({ hasText: 'Done already' })).toHaveCount(0);
  await a.getByTestId('done-filter-chip').tap();
  const done = tasks(a).filter({ hasText: 'Done already' });
  const x = async (row: Locator) => (await row.getByRole('checkbox').boundingBox())!.x;
  await expect(done.getByRole('checkbox')).toBeChecked();
  expect(await x(done)).toBe(await x(tasks(a).filter({ hasText: 'Buy stamps' })));

  // (The Inbox has no ⋯ at all: a list of one's own; its clicks made this a mouse device.)
  await inNewList(a);
  await touchAgain(a);
  // Touch: lists in the drawer (a phone on its side) have no ⋯ (a long press opens their menu).
  await a.setViewportSize({ width: 700, height: 390 });
  await a.getByRole('button', { name: 'Open menu' }).tap();
  await expect(a.getByRole('button', { name: 'List menu' })).toHaveCount(1); // the page header's
  await expect(
    a
      .getByTestId('list')
      .filter({ hasNotText: 'Inbox' })
      .first()
      .getByRole('button', { name: 'List menu' }),
  ).toBeHidden();
  // A mouse that moves makes it a mouse device (⋯ shows again); taps alone never do.
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  await a.mouse.move(5, 5);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
  await expect(
    a
      .getByTestId('list')
      .filter({ hasNotText: 'Inbox' })
      .first()
      .getByRole('button', { name: 'List menu' }),
  ).toBeAttached();
  await ctx.close();
});

// @feature:notes.add @feature:tasks.convert-note
test('notes: add from the add bar or with "note:", write, preview, convert, not counted', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-notes-${Date.now()}`);
  // Due today, so Today counts it (grey numbers are Today's alone; lists show missed deadlines).
  await addTask(a, 'Buy milk today');

  // "note:" in front makes a note; the new note opens to write it.
  await addTask(a, 'note: Trip ideas');
  const note = tasks(a).filter({ hasText: 'Trip ideas' });
  await expect(note.getByTestId('note-icon')).toBeVisible();
  await expect(note.getByRole('checkbox')).toHaveCount(0);
  const detail = a.getByTestId('task-detail');
  await expect(detail.getByRole('textbox', { name: 'Title' })).toHaveValue('Trip ideas');
  await expect(detail.getByRole('checkbox')).toHaveCount(0);
  await detail.getByRole('textbox', { name: 'Note' }).click();
  await a.keyboard.type('# Lisbon');
  await a.keyboard.press('Enter');
  await a.keyboard.type('Tram **28**');
  // In its row: its first line below its title, as written (no Markdown marks), instead of the
  // mark a task's description gets (the redesign, 1Gbh2nbZ).
  await expect(note.getByTestId('task-description')).toHaveText('Lisbon');
  await expect(note.getByTestId('notes-mark')).toHaveCount(0);

  // Another one.
  await addTask(a, 'note: Packing list');
  await expect(tasks(a).filter({ hasText: 'Packing list' }).getByTestId('note-icon')).toBeVisible();
  await expect(a.getByTestId('task-title')).toHaveText(['Buy milk', 'Trip ideas', 'Packing list']);

  // Only tasks count, and only on Today: the Inbox has no grey number (AmevSSyf).
  const item = (name: string) =>
    a.locator('[data-sidebar="menu-item"]').filter({ hasText: name }).first();
  const today = item('Today');
  await expect(today.locator('[data-sidebar="menu-badge"]')).toHaveText('1');
  await expect(item('Inbox').locator('[data-sidebar="menu-badge"]')).toHaveCount(0);

  // A note's menu has nothing to finish or date; it turns into a task and back.
  await note.click({ button: 'right' });
  const menu = a.getByTestId('task-menu');
  await expect(menu.getByTestId('menu-done')).toHaveCount(0);
  await expect(menu.getByTestId('menu-dates')).toHaveCount(0);
  await menu.getByTestId('more-expand').click();
  await a.getByTestId('detail-convert').click();
  await expect(note.getByRole('checkbox')).toBeVisible();
  // A task now, but without a date: still not counted.
  await expect(today.locator('[data-sidebar="menu-badge"]')).toHaveText('1');
  await note.getByTestId('task-title').click();
  await detail.getByRole('button', { name: 'More' }).click();
  await a.getByTestId('more-expand').click();
  await a.getByTestId('detail-convert').click();
  await expect(note.getByTestId('note-icon')).toBeVisible();
  await expect(detail.getByRole('textbox', { name: 'Note' })).toContainText('Tram 28');
  await ctx.close();
});

// @feature:tasks.selection
test('selected tasks dragged into another section move together; the bar sets tag and date', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-multisec-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  for (const title of ['Alpha', 'Beta', 'Gamma']) {
    await addTask(a, title);
  }
  const inSection = (i: number) => a.getByTestId('section-tasks').nth(i).getByTestId('task');
  await headerAdd(a, 'section');
  await a.getByLabel('Section name').fill('Later');
  await a.getByLabel('Section name').press('Enter');
  // The name is stored after Enter: a menu opened before keeps the section "Untitled" (1nKPTerT).
  await expect(a.getByTestId('section-name')).toHaveText('Later');
  await tasks(a).filter({ hasText: 'Gamma' }).click({ button: 'right' });
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Move to section' }).click();
  await a.getByRole('menuitem', { name: 'Later' }).click();
  await expect(inSection(1)).toHaveText(['Gamma']);
  await expect(inSection(0)).toHaveText(['Alpha', 'Beta']);

  const row = (t: string) => tasks(a).filter({ hasText: t }).getByTestId('task-title');
  const bar = a.getByTestId('batch-bar');
  await row('Alpha').click({ modifiers: ['ControlOrMeta'] });
  await row('Beta').click({ modifiers: ['ControlOrMeta'] });
  // Dragged by the second one, dropped above Gamma: both go, in their old order.
  await row('Beta').hover();
  await a.mouse.down();
  const gamma = (await tasks(a).filter({ hasText: 'Gamma' }).boundingBox())!;
  await a.mouse.move(gamma.x + 40, gamma.y + gamma.height / 2, { steps: 10 });
  // (Under it what the drop changes: the section, Later.)
  await expect(a.getByTestId('drag-many')).toHaveText(/^2 tasks\s*Later$/);
  // (Under load Beta landed below Gamma: aimed at where Gamma was mid-slide, a3ZboNIW.)
  await aimDrag(a, 'Beta', 'Gamma', false);
  await a.mouse.up();
  await expect(inSection(1)).toHaveText(['Alpha', 'Beta', 'Gamma']);
  // Stored before the reload: one under load came first and lost the move (a3ZboNIW).
  await expect(a.getByTestId('drag-many')).toHaveCount(0);
  await saved(a);
  await a.reload();
  // (A reload on a busy runner: the list came after 5 s, all three in Later, 1nKPTerT.)
  await expect(inSection(1)).toHaveText(['Alpha', 'Beta', 'Gamma'], { timeout: 15_000 });

  // The bar: the count alone, a tag and a date for both.
  await row('Alpha').click({ modifiers: ['ControlOrMeta'] });
  await row('Beta').click({ modifiers: ['ControlOrMeta'] });
  await expect(bar.getByTestId('batch-count')).toHaveText('2');
  await bar.getByRole('button', { name: 'Add tag' }).click();
  await a.getByPlaceholder(/tag/i).fill('trip');
  await a.keyboard.press('Enter');
  await expect(tasks(a).locator('[data-testid=task-tags][aria-label*="trip"]')).toHaveCount(2);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('tag-popover')).toHaveCount(0);
  await expect(bar).toBeVisible();
  // Its Undo sits above the bar, not over its buttons.
  const barTop = (await bar.boundingBox())!.y;
  await expect
    .poll(async () => {
      const note = (await a.getByTestId('undo-dock').getByRole('group').boundingBox())!;
      return note.y + note.height;
    })
    .toBeLessThanOrEqual(barTop);
  await bar.getByRole('button', { name: /^When\b/ }).click();
  await a.getByRole('button', { name: 'Tomorrow' }).first().click();
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  await expect(tasks(a)).toHaveCount(2);
  await expect(tasks(a).first()).toContainText('Alpha');
  await ctx.close();
});

test(
  "rows: details beside a one-line title, after a wrapped title's last line",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 700 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-inline-meta-${Date.now()}`);
    const long =
      'Renew the passport before the trip, the appointment needs the old one and two photos, and the form from the website printed out';
    // Four short ones and the long one: under half the list needs a line of its own, so each row
    // decides for itself (half or more and all of them would go below).
    for (const t of ['Buy stamps', 'Call Anna', 'Water the plants', 'Pay rent'])
      await addTask(a, `${t} tomorrow`);
    await addTask(a, `${long} tomorrow #admin`);
    await viewOptions(a);
    await viewMore(a);
    await a.getByTestId('view-options-menu').getByTestId('title-lines-0').click();
    await a.keyboard.press('Escape');
    const place = (name: string) =>
      tasks(a)
        .filter({ hasText: name })
        .evaluate((li) => {
          const title = li.querySelector('[data-testid=task-title]')!;
          const t = title.getBoundingClientRect();
          const last = [...title.getClientRects()].at(-1)!;
          const d = li.querySelector('[data-testid=due]')!.getBoundingClientRect();
          return {
            title: { left: t.left, right: t.right, top: t.top, bottom: t.bottom },
            last: { right: last.right, top: last.top, bottom: last.bottom },
            due: d,
          };
        });
    // A short title has its date beside it, on its line; the long one wraps on a phone, its
    // details go after its last line, which has the room (details-place.ts).
    await a.setViewportSize({ width: 1280, height: 700 });
    await expect(async () => {
      const { title, due } = await place('Buy stamps');
      expect(due.left).toBeGreaterThan(title.right);
      expect(Math.abs(due.top + due.height / 2 - (title.top + title.bottom) / 2)).toBeLessThan(6);
    }).toPass({ timeout: 5_000 });
    await a.setViewportSize({ width: 390, height: 700 });
    await expect(async () => {
      const { title, last, due } = await place('Renew');
      const short = await place('Buy stamps');
      expect(short.due.left).toBeGreaterThan(short.title.right);
      expect(last.top).toBeGreaterThan(title.top + 1);
      expect(due.left).toBeGreaterThan(last.right);
      expect(Math.abs(due.top + due.height / 2 - (last.top + last.bottom) / 2)).toBeLessThan(6);
    }).toPass({ timeout: 5_000 });
    await ctx.close();
  },
);

test(
  "rows: details that don't fit after the title go to a line of their own, flush left, on one line",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await setUp(a, `e2e-meta-wrap-${Date.now()}`);
    await addTask(a, 'Is there a version format that obtainium knows tomorrow #agents #android');
    await addTask(
      a,
      'Many details tomorrow #alpha #bravo #charlie #delta #echo #foxtrot #golf #hotel #india',
    );
    // A narrow phone.
    await a.setViewportSize({ width: 360, height: 740 });
    for (const name of ['obtainium', 'Many details']) {
      const row = tasks(a).filter({ hasText: name });
      await expect(row.getByTestId('due')).toBeVisible();
      await expect(async () => {
        const { title, meta, parts, last } = await row.evaluate((li) => {
          const t = li.querySelector('[data-testid=task-title]')!;
          const m = li.querySelector<HTMLElement>('[data-testid=task-meta]')!;
          const box = (r: DOMRect) => ({
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
          });
          return {
            title: box(t.getClientRects()[0]!),
            last: box([...t.getClientRects()].at(-1)!),
            meta: box(m.getBoundingClientRect()),
            parts: [...m.querySelectorAll('[data-testid=task-tags], [data-testid=due]')].map((el) =>
              box(el.getBoundingClientRect()),
            ),
          };
        });
        // All of it on the screen.
        for (const p of parts) expect(p.right).toBeLessThanOrEqual(360);
        expect(meta.right).toBeLessThanOrEqual(360);
        // Below the title's last line: as one block, starting where the title starts.
        if (meta.top >= last.bottom - 2) expect(Math.abs(meta.left - title.left)).toBeLessThan(1);
        // Beside it: after its last word.
        else expect(meta.left).toBeGreaterThan(last.right);
        // A block wraps in itself: its lines start at its left edge.
        // (A part starts a line when it's below the one before it.)
        const starts = parts.filter((p, i) => i === 0 || p.top >= parts[i - 1]!.bottom - 2);
        for (const p of starts) expect(Math.abs(p.left - meta.left)).toBeLessThan(1);
      }).toPass({ timeout: 5_000 });
    }
    // Nine tags: the first and "+8", the label names them all, and the details stay on one line.
    const many = tasks(a).filter({ hasText: 'Many details' }).getByTestId('task-meta');
    await expect(many.getByTestId('task-tags')).toHaveCount(1);
    await expect(many.getByTestId('task-tags')).toHaveAttribute(
      'aria-label',
      /^Tags: (\S+, ){8}\S+$/,
    );
    expect((await many.boundingBox())!.height).toBeLessThanOrEqual(24);
    // No ring or border of a tag cut by the row.
    expect(await clippedEdges(a, '[data-testid=task]')).toEqual([]);
    await ctx.close();
  },
);

test(
  'rows: a task without details has no empty line under its title, whatever the width',
  { tag: '@visual' },
  async ({ browser }) => {
    // jE1JhQfg: the empty details block came after the title's last word; when that line was
    // full, it took a line of its own.
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await setUp(a, `e2e-meta-empty-${Date.now()}`, (s) =>
      s.tasks(s.inbox, ['i think the new shelf in the hallway is wayyy too high for the kids']),
    );
    const row = tasks(a).filter({ hasText: 'wayyy' });
    await expect(row).toBeVisible();
    for (let width = 300; width <= 520; width++) {
      await a.setViewportSize({ width, height: 740 });
      const { lines, area, meta } = await row.evaluate((li) => {
        const t = li.querySelector('[data-testid=task-title]')!;
        const m = li.querySelector<HTMLElement>('[data-testid=task-meta]')!;
        const area = t.closest('[data-title-area]')!.getBoundingClientRect();
        return {
          lines: [...t.getClientRects()].at(-1)!.bottom,
          area: area.bottom,
          meta: m.getClientRects().length,
        };
      });
      expect(meta, `details block at ${width}px`).toBe(0);
      // The paragraph ends with the title (its padding below).
      expect(area - lines, `space under the title at ${width}px`).toBeLessThan(12);
    }
    await ctx.close();
  },
);

// @feature:tasks.copy-link
test('copy link: the details menu copies a link that opens the task', async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const a = await ctx.newPage();
  await setUp(a, `e2e-copylink-task-${Date.now()}`, (s) => s.tasks(s.inbox, ['Share me']));
  await tasks(a).filter({ hasText: 'Share me' }).getByTestId('task-title').click();
  await fromMore(a, 'more-copy-link');
  // The item says so, then the menu closes.
  await expect(a.getByTestId('more-copy-link')).toHaveText(/Copied/);
  await expect(a.getByTestId('more-copy-link')).toHaveCount(0);
  const link = await a.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/t\/[0-9A-Za-z]{8}$/);
  await a.goto(link);
  await expect(a.getByTestId('task-detail')).toBeVisible();
  await expect(a.getByTestId('task-detail').getByLabel('Title')).toHaveValue('Share me');

  // Moved to another list (a copy under a new ID), the link still opens it, there.
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Elsewhere');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Elsewhere');
  // A change shows before it's stored (gMAtEoIl): a load right away could come before its write.
  await saved(a);
  await a.goto(link);
  await a.getByTestId('task-detail').getByTestId('detail-more').click();
  await a.getByTestId('more-move').click();
  await a.getByRole('menuitem', { name: 'Elsewhere' }).click();
  await expect(tasks(a).filter({ hasText: 'Share me' })).toHaveCount(0);
  // The move is a copy, then the original's purge, each written after the row has gone: a load
  // before the purge is stored finds the original still in the Inbox (8dbzy5xD).
  await saved(a);
  await a.goto('/today');
  await a.goto(link);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Elsewhere');
  await expect(a.getByTestId('task-detail').getByLabel('Title')).toHaveValue('Share me');
  // The address bar moves on to its new link.
  // (It does so once the task is found under its new ID: a check right away still saw the old
  // link in a release run.)
  await expect.poll(() => a.url()).not.toBe(link);
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  await ctx.close();
});

// @feature:tasks.quick-add-parsing
test('quick add: "~list" adds to another list, a part of the day sets a time', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-quick-list-${Date.now()}`);
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Errands');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  // From a view like Anytime (its card would add to the Inbox).
  await openHidden(a, 'anytime');
  await addTask(a, 'Buy stamps ~err tomorrow evening');
  await a.getByTestId('list').filter({ hasText: 'Errands' }).click();
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Buy stamps']);

  // Without a list of that name, it's part of the title (the list's card reads it too).
  await addTask(a, 'Ask ~nobody');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Buy stamps', 'Ask ~nobody']);

  // Anytime groups by list: the chevron at a list's heading opens the list.
  await openHidden(a, 'anytime');
  const errands = a.getByTestId('group').filter({ hasText: 'Errands' });
  await errands.getByTestId('group-open-list').click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Errands');
  await ctx.close();
});

// @feature:tasks.title
test('a link in the title: in the details, the mouse resting on it offers to open, copy, edit or remove it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const a = await ctx.newPage();
  await setUp(a, `e2e-title-link-menu-${Date.now()}`);
  await addTask(a, 'Read https://example.com/docs soon');
  await tasks(a)
    .filter({ hasText: 'Read' })
    .click({ position: { x: 60, y: 10 } });
  const detail = a.getByTestId('task-detail');
  // Opened from the title it's being edited: elsewhere, it shows its links.
  await detail.getByRole('textbox', { name: 'Description' }).click();
  const link = detail.getByTestId('detail-title').getByTestId('title-link');
  await link.hover();
  const menu = a.getByTestId('link-menu');
  await expect(menu).toContainText('https://example.com/docs');
  // The title stays as it is shown, not edited.
  await expect(detail.getByTestId('detail-title')).toBeVisible();

  await menu.getByRole('button', { name: 'Copy link' }).click();
  await expect(menu.getByRole('button', { name: 'Link copied' })).toBeVisible();
  expect(await a.evaluate(() => navigator.clipboard.readText())).toBe('https://example.com/docs');

  await menu.getByRole('button', { name: 'Edit link' }).click();
  await menu.getByLabel('Text').fill('the docs');
  await menu.getByLabel('Link address').fill('https://example.com/guide');
  await menu.getByRole('button', { name: 'Save' }).click();
  await expect(menu).toHaveCount(0);
  await expect(link).toHaveText('the docs');
  await expect(link).toHaveAttribute('href', 'https://example.com/guide');
  await expect(tasks(a).getByTestId('task-title')).toHaveText('Read the docs soon');

  await link.hover();
  await menu.getByRole('button', { name: 'Remove link' }).click();
  await expect(detail.getByTestId('title-link')).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText('Read the docs soon');
  await ctx.close();
});

test("rows in views across lists show the task's list with its icon", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-row-list-icon-${Date.now()}`);
  await addTask(a, 'Call Bob tomorrow');
  // Upcoming groups by day (Today by list).
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  const list = tasks(a).filter({ hasText: 'Call Bob' }).getByTestId('task-list');
  await expect(list).toHaveText('Inbox');
  await expect(list.locator('[data-list-icon]')).toBeVisible();
  await ctx.close();
});

test("a link in a board card's description: its menu shows by the link", async ({ browser }) => {
  // The card moves (transformed), and the menu was placed from it: off screen (xbxIEBqY).
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-link-menu-board-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  await setLayout(a, 'Board');
  await addTask(a, 'Read up');
  await tasks(a).filter({ hasText: 'Read up' }).getByTestId('task-title').click();
  const description = a.getByTestId('task-detail').getByLabel('Description');
  await description.click({ position: { x: 4, y: 4 } });
  await a.keyboard.type('See https://example.com/docs and more');
  const link = description.locator('a[href="https://example.com/docs"]');
  await link.hover();
  const menu = a.getByTestId('link-menu');
  await expect(menu).toBeVisible();
  // Measured once it has come in (it slides 4 px from above and grows: mid-way it was 2 px off).
  await settled(a);
  const at = (await link.boundingBox())!;
  const box = (await menu.boundingBox())!;
  // Right below the link (it opened far away, xbxIEBqY)
  expect(box.y).toBeGreaterThanOrEqual(at.y + at.height - 1);
  expect(box.y).toBeLessThan(at.y + at.height + 40);
  expect(box.x + box.width).toBeLessThanOrEqual(1400);
  await menu.getByRole('button', { name: 'Edit link' }).click();
  await menu.getByLabel('Text').fill('the docs');
  await menu.getByRole('button', { name: 'Save' }).click();
  await expect(menu).toHaveCount(0);
  const edited = description.locator('a[href="https://example.com/docs"]');
  await expect(edited).toHaveText('the docs');
  await expect(description).toHaveText('See the docs and more');
  // Escape closes the menu, not the card too.
  await edited.hover();
  await expect(menu).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(a.getByTestId('card-detail')).toBeVisible();
  await ctx.close();
});

// @feature:keys.title-fields
test('Ctrl+Enter in the title or description saves and closes; the Move button; icon-only Undo', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-ctrl-enter-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Chores');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  // In a list with a section (the Inbox has none), so Undo has to put it back there.
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Home');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await a.getByTestId('list').filter({ hasText: 'Home' }).click();
  await headerAdd(a, 'section');
  await a.getByLabel('Section name').fill('Later');
  await a.getByLabel('Section name').press('Enter');
  await addTask(a, 'Dust');

  // From the title: saved, closed.
  await tasks(a).filter({ hasText: 'Dust' }).getByTestId('task-title').click();
  await detail.getByLabel('Title').fill('Dust shelves');
  await detail.getByLabel('Title').press('Control+Enter');
  await expect(detail).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Dust shelves']);

  // From the description: the text is saved, Enter alone still makes a new line.
  await tasks(a).filter({ hasText: 'Dust' }).getByTestId('task-title').click();
  await detail.getByLabel('Description').click();
  await a.keyboard.type('top shelf');
  await a.keyboard.press('Enter');
  await a.keyboard.type('and the rest');
  await expect(detail).toBeVisible();
  await a.keyboard.press('Control+Enter');
  await expect(detail).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Dust' }).getByTestId('task-title').click();
  await expect(detail.getByLabel('Description')).toContainText('top shelf');
  await expect(detail.getByLabel('Description')).toContainText('and the rest');

  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Dust' }).click({ button: 'right' });
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Move to section' }).click();
  await a.getByRole('menuitem', { name: 'Later' }).click();
  const inLater = a.getByTestId('section-tasks').nth(1).getByTestId('task-title');
  await expect(inLater).toHaveText(['Dust shelves']);
  await tasks(a).filter({ hasText: 'Dust' }).getByTestId('task-title').click();

  // The Move button next to the date, tags and ⋯: the same menu as ⋯ → Move to.
  await detail.getByTestId('detail-place').click();
  await a.getByRole('menuitem', { name: 'Chores' }).click();
  await expect(tasks(a)).toHaveCount(0);
  await expect(toast(a, 'Moved to Chores')).toBeVisible();

  // Undo is an icon without text, still named Undo, at the bottom of the list pane (not over the
  // sidebar), with a Show that goes to the list the task went to.
  const undo = toast(a, 'Moved to Chores').getByRole('button', { name: 'Undo' });
  await expect(undo).toHaveText('');
  await expect(a.getByRole('button', { name: 'Show in Chores' })).toBeVisible();
  const box = (await undo.boundingBox())!;
  const sidebar = (await a.locator('[data-slot=sidebar-container]').boundingBox())!;
  expect(box.x).toBeGreaterThan(sidebar.x + sidebar.width);
  expect(box.y).toBeGreaterThan(600);
  await a.screenshot({ path: test.info().outputPath('toast-desktop.png') });
  await undo.click();
  await expect(inLater).toHaveText(['Dust shelves']);
  await ctx.close();
});

// @feature:views.page-filter
test('page filter: F or the ⋯ menu opens a field that hides what does not match as you type; Escape or emptying it ends it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-filter-tasks-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Write report', 'Call Bob', { title: 'Buy milk', tags: ['shop'] }]),
  );
  await expect(tasks(a)).toHaveCount(3);

  // F opens the field, focused; the letters of a title in order are enough.
  await a.keyboard.press('f');
  const field = a.getByTestId('filter-input');
  await expect(field).toBeFocused();
  await field.fill('rpt');
  await expect(tasks(a).filter({ visible: true })).toHaveText([/Write report/]);
  // Tags count too; every word must match.
  await field.fill('shop');
  await expect(tasks(a).filter({ visible: true })).toHaveText([/Buy milk/]);
  await field.fill('shop bob');
  await expect(tasks(a).filter({ visible: true })).toHaveCount(0);

  // Escape ends it: everything is back.
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(tasks(a).filter({ visible: true })).toHaveCount(3);

  // The list's ⋯ menu opens it too; emptied after typing, it goes away.
  await a.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await a.getByTestId('menu-filter').click();
  await expect(a.getByTestId('filter-input')).toBeFocused();
  await a.keyboard.type('c');
  await expect(tasks(a).filter({ visible: true })).not.toHaveCount(3);
  await a.keyboard.press('Backspace');
  await expect(a.getByTestId('filter-input')).toHaveCount(0);
  // Another view closes it.
  await a.keyboard.press('f');
  await a.getByTestId('filter-input').fill('call');
  await expect(tasks(a).filter({ visible: true })).toHaveCount(1);
  await a.getByTestId('view').filter({ hasText: 'Today' }).first().click();
  await expect(a.getByTestId('filter-input')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.complete
test('done: the row is washed, is wiped away, Undo brings it back; checked off while open in place, the card closes first, then the row is checked off; nothing follows it down', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 700 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await setUp(a, `e2e-check-open-${Date.now()}`, (s) => s.tasks(s.inbox, ['Keep me', 'Finish me']));
  const finish = tasks(a).filter({ hasText: 'Finish me' });
  await finish.getByRole('checkbox').click();
  // Checked in place first, with the wash behind it.
  await expect(finish).toHaveAttribute('data-checking', 'true');
  await expect(finish.getByRole('checkbox')).toBeChecked();
  // Then it's gone from the open tasks; the other row stays. Undo brings it back, open.
  await expect(finish).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Keep me' })).toBeVisible();
  await toast(a, 'Done').getByRole('button', { name: 'Undo' }).click();
  await expect(finish).toHaveCount(1);
  await expect(finish.getByRole('checkbox')).not.toBeChecked();

  await tasks(a).filter({ hasText: 'Finish me' }).getByTestId('task-title').click();
  const card = a.getByTestId('inline-detail');
  await expect(card).toBeVisible();
  await card.getByRole('checkbox').first().click();
  await expect(card).toHaveCount(0);
  const row = tasks(a).filter({ hasText: 'Finish me' });
  await expect(row).toHaveAttribute('data-checking', 'true');
  await expect(row).toHaveCount(0);
  await expect(a.getByTestId('inline-detail')).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Keep me' })).toBeVisible();
  await ctx.close();
});

test("desktop: a chip's x clears the date, deadline or priority", async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-chip-clear-${Date.now()}`);
  await addTask(a, 'Pay rent tomorrow !high');
  await tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const chips = detail.getByTestId('detail-chips');
  await expect(chips.getByRole('button', { name: /^When\b/ })).toContainText('Tomorrow');

  const clearDue = chips.getByTestId('clear-due');
  await clearDue.hover();
  await clearDue.click();
  await expect(chips.getByTestId('clear-due')).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('due')).toHaveCount(0);

  await chips.getByTestId('clear-priority').hover();
  await chips.getByTestId('clear-priority').click();
  await expect(chips.getByTestId('clear-priority')).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Pay rent' }).getByRole('checkbox')).not.toHaveAttribute(
    'data-priority',
    '3',
  );
  await ctx.close();
});

test(
  "a task dragged into another section doesn't stay faded once it has landed",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await setUp(a, `e2e-drop-fade-${Date.now()}`, async (s) => s.open(await s.list('Sections')));
    for (const name of ['Alpha', 'Bravo']) {
      await headerAdd(a, 'section');
      await a.getByLabel('Section name').fill(name);
      await a.getByLabel('Section name').press('Enter');
      for (const n of [1, 2]) {
        await a.getByRole('button', { name: `Add a task to ${name}` }).click();
        await a.keyboard.type(`${name} ${n}`);
        await a.keyboard.press('Enter');
        await a.keyboard.press('Escape');
      }
    }
    const opacity = (title: string) =>
      tasks(a)
        .filter({ hasText: title })
        .evaluate((row) => {
          let op = 1;
          for (let e: Element | null = row; e; e = e.parentElement)
            op *= parseFloat(getComputedStyle(e).opacity);
          return op;
        });
    // (The last new card still closing: Bravo 2 measured mid-way, the drop could miss Bravo.)
    await settled(a);
    await tasks(a).filter({ hasText: 'Alpha 1' }).getByTestId('task-title').hover();
    await a.mouse.down();
    // Measured once the drag is on (it starts after 5 px), where the rows are while it lasts.
    const start = (await tasks(a).filter({ hasText: 'Alpha 1' }).boundingBox())!;
    await a.mouse.move(start.x + 60, start.y + start.height / 2 + 10, { steps: 3 });
    const to = (await tasks(a).filter({ hasText: 'Bravo 2' }).boundingBox())!;
    await a.mouse.move(to.x + 60, to.y + to.height - 4, { steps: 20 });
    // Held there until dnd-kit has found Bravo under it (under load the drop could come first).
    await expect(a.getByTestId('section-tasks').last()).toContainText('Alpha 1');
    // How many rows `tasks` finds for it on every change from the drop on: never two (the copy
    // stays in dnd-kit's overlay, hidden, a moment after it has landed: no5wAZD6).
    await a.evaluate((rows) => {
      const w = window as unknown as { rowsSeen: number };
      w.rowsSeen = 0;
      const count = () =>
        (w.rowsSeen = Math.max(
          w.rowsSeen,
          [...document.querySelectorAll(rows)].filter((r) => r.textContent?.includes('Alpha 1'))
            .length,
        ));
      new MutationObserver(count).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
      });
    }, TASK_ROWS);
    await a.mouse.up();
    // Into Bravo, the last section: a new row there.
    await expect(a.getByTestId('section-tasks').last()).toContainText('Alpha 1');
    await expect.poll(() => opacity('Alpha 1')).toBe(1);
    await expect(a.locator('[data-dnd-overlay] [data-testid=task]')).toHaveCount(0);
    expect(await a.evaluate(() => (window as unknown as { rowsSeen: number }).rowsSeen)).toBe(1);
    // The next drag's copy shows under the pointer (the landing hid the overlay it's shown in).
    await tasks(a).filter({ hasText: 'Bravo 1' }).getByTestId('task-title').hover();
    await a.mouse.down();
    await a.mouse.move(to.x + 60, to.y - 40, { steps: 10 });
    const copy = a.locator('.drag-lift').filter({ hasText: 'Bravo 1' });
    await expect(copy).toBeVisible();
    await a.mouse.up();
    await ctx.close();
  },
);

/** The cursors over a grid of points across `el` (what the mouse would show there). */
const cursorsOver = (el: Locator) =>
  el.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const seen = new Set<string>();
    for (let x = box.left + 2; x < box.right - 1; x += 12)
      for (const y of [box.top + 2, box.top + box.height / 2, box.bottom - 2]) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || !node.contains(hit)) continue;
        seen.add(
          `${getComputedStyle(hit).cursor}${hit.closest('[role=checkbox]') ? ' (checkbox)' : ''}`,
        );
      }
    return [...seen].sort();
  });

test(
  'desktop: all of a task row shows the pointer, in a list, on a board and in the calendar',
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await (
      await browser.newContext({ viewport: { width: 1400, height: 900 } })
    ).newPage();
    await setUp(a, `e2e-cursor-${Date.now()}`);
    await inNewList(a);
    await addTask(a, 'Pay rent today #home !1');
    await a.mouse.move(5, 5);
    await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
    const row = tasks(a).filter({ hasText: 'Pay rent' });
    await expect(row.getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: home');
    await expect.poll(() => cursorsOver(row)).toEqual(['pointer', 'pointer (checkbox)']);
    // Rows that can't be dragged too (no sortable [role=button] around them): Completed's.
    await addTask(a, 'Done one');
    await tasks(a).filter({ hasText: 'Done one' }).getByRole('checkbox').click();
    const doneChip = a.getByTestId('done-filter-chip');
    await expect(doneChip).toHaveText(/Completed\s*1/);
    await doneChip.click();
    await doneChip.click();
    const done = a.getByTestId('completed-list').getByTestId('task');
    await expect(done).toHaveCount(1);
    await expect.poll(() => cursorsOver(done)).toEqual(['pointer', 'pointer (checkbox)']);

    await setLayout(a, 'Board');
    const card = tasks(a).filter({ hasText: 'Pay rent' });
    await expect(card).toBeVisible();
    await expect.poll(() => cursorsOver(card)).toEqual(['pointer', 'pointer (checkbox)']);

    await a.getByTestId('tool-calendar').click();
    const chip = a.getByTestId('calendar-task').filter({ hasText: 'Pay rent' });
    await expect(chip).toBeVisible();
    await expect.poll(() => cursorsOver(chip)).toEqual(['pointer', 'pointer (checkbox)']);
    // A click beside its title opens it, as the pointer says. Measured once the calendar stands:
    // the lists sidebar folds away and it glides left meanwhile.
    await settled(a);
    const box = (await chip.boundingBox())!;
    await a.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
    await expect(a.getByTestId('task-detail')).toBeVisible();
  },
);

test("a change the device can't store says so", async ({ page }) => {
  await setUp(page, `e2e-save-failed-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Water the plants']);
  });
  const row = tasks(page).filter({ hasText: 'Water the plants' });
  await row.getByTestId('task-title').click();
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
  // On the problem card (CrashCard), not a banner.
  const notice = page
    .getByTestId('crash-toast')
    .filter({ hasText: "Your last change wasn't saved" });
  await expect(notice).toBeVisible();
  // With what to do about it: the device is full.
  await expect(notice).toContainText('This device is out of space. Free some up, then try again.');
});

test('a full disk closes the database: a tick says so, and it goes on once there is room (zrVb0iBW)', async ({
  page,
}) => {
  // As Chrome does it: the open database closes, and opening it fails until there's room.
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    const opened = new Set<IDBDatabase>();
    let full = false;
    IDBFactory.prototype.open = function (...args) {
      const req = open.apply(this, args);
      req.addEventListener('success', (event) => {
        if (!full) return void opened.add(req.result);
        event.stopImmediatePropagation();
        req.result.close();
        const error = new DOMException(
          'Internal error opening backing store for indexedDB.open.',
          'UnknownError',
        );
        Object.defineProperty(req, 'error', { value: error });
        req.dispatchEvent(new Event('error', { cancelable: true }));
      });
      return req;
    };
    Object.assign(window, {
      fillDisk(is: boolean) {
        full = is;
        if (!is) return;
        for (const db of opened) {
          db.close();
          db.dispatchEvent(new Event('close'));
        }
        opened.clear();
      },
    });
  });
  const fill = (is: boolean) =>
    page.evaluate((v) => (window as unknown as { fillDisk(v: boolean): void }).fillDisk(v), is);
  await setUp(page, `e2e-disk-full-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Water the plants']);
  });
  const row = tasks(page).filter({ hasText: 'Water the plants' });
  await expect(row).toBeVisible();
  await fill(true);
  await row.getByRole('checkbox').click();
  const card = page.getByTestId('crash-toast');
  await expect(card).toContainText("Your last change wasn't saved");
  await expect(card).toContainText('This device is out of space. Free some up, then try again.');
  await expect(row).toBeVisible();
  // Room again: no reload needed, and nothing is doubled.
  await fill(false);
  await expect(async () => {
    await row.getByRole('checkbox').click();
    await expect(row).toBeHidden({ timeout: 2000 });
  }).toPass();
  await addTask(page, 'Buy soil');
  await page.keyboard.press('Escape');
  await settled(page);
  await reload(page);
  await expect(tasks(page).filter({ hasText: 'Buy soil' })).toHaveCount(1);
  await expect(row).toBeHidden();
});
