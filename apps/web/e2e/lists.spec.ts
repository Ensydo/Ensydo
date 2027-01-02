import { expect, type Page } from '@playwright/test';
import {
  account,
  addTask,
  allLists,
  clippedEdges,
  deleteFromDetail,
  frames,
  headerAdd,
  historyTool,
  holdWrites,
  inNewList,
  landed,
  layers,
  newList,
  openHistory,
  openHidden,
  openSettings,
  phoneTool,
  phoneView,
  reload,
  saved,
  scrolledAway,
  seenMidway,
  setLayout,
  settingsTab,
  settled,
  setUp,
  syncNow,
  tasks,
  test,
  toast,
  viewChoice,
  viewOptions,
  viewOrder,
  withMotion,
  signedInOnly,
  unlock,
} from './helpers';

// @feature:lists.create @feature:lists.edit @feature:lists.menu @feature:tasks.move
test('lists: add, describe, reorder, move tasks, rename, icon, right-click menus', async ({
  browser,
}) => {
  const user = `e2e-lists-${Date.now()}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await setUp(a, user);
  const lists = a.getByTestId('list');
  const heading = a.getByRole('heading', { level: 1 });
  const detail = a.getByTestId('task-detail');
  const add = async (title: string) => {
    await addTask(a, title);
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
  };

  // No lists of your own yet: a hint where to add one. The Inbox is with the smart views.
  await expect(a.getByText('No lists yet.')).toBeVisible();
  // A new list, with tasks: only the name (and icon) to set, colouring its tasks in mixed views
  // waits for Edit (dgYDt0Q5).
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Work');
  await expect(a.getByRole('dialog').getByTestId('list-mark-tasks')).toHaveCount(0);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(lists).toHaveText([/Inbox/, /Work/]);
  await expect(heading).toHaveText('Work');
  await add('Write report');
  // The description under the title: empty they still take their line, the placeholder shows on hover only
  // (always on touch screens); added from the menu, kept after a reload.
  const notes = a.getByTestId('list-notes');
  const placeholderOpacity = () =>
    notes.locator('p.is-editor-empty').evaluate((el) => getComputedStyle(el, '::before').opacity);
  expect((await notes.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  // They sit below the row of title and buttons, which stay level with the title.
  const titleBox = (await heading.boundingBox())!;
  const menuBox = (await a.getByRole('button', { name: 'List menu' }).last().boundingBox())!;
  expect(
    Math.abs(menuBox.y + menuBox.height / 2 - (titleBox.y + titleBox.height / 2)),
  ).toBeLessThan(4);
  expect((await notes.boundingBox())!.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 2);
  await a.mouse.move(700, 600);
  await expect.poll(placeholderOpacity).toBe('0');
  await notes.hover();
  await expect.poll(placeholderOpacity).toBe('1');
  await a.mouse.move(700, 600);
  await a.getByRole('button', { name: 'List menu' }).last().click();
  await a.getByRole('menuitem', { name: 'Add description' }).click();
  await expect(notes.getByRole('textbox')).toBeFocused();
  await a.keyboard.type('Q3 **goals** here');
  await expect(notes.locator('strong')).toHaveText('goals');
  await a.waitForTimeout(600);
  await a.reload();
  await expect(notes.locator('strong')).toHaveText('goals');
  await expect(notes).toContainText('Q3 goals here');
  await a.getByRole('button', { name: 'List menu' }).last().click();
  await expect(a.getByRole('menuitem', { name: 'Edit description' })).toBeVisible();
  await a.keyboard.press('Escape');
  // Right under the title, above the tasks' Add a task.
  expect((await notes.boundingBox())!.y).toBeLessThan(
    (await a.locator('main [data-add-row][data-fallback]').boundingBox())!.y,
  );
  // The description is content, not header: visible at the top, scrolled away with a long list,
  // while the title stays in sight. (A window this low makes the one task a long list: at 160 px
  // the list scrolled only 20 px, and a quarter of the description still showed.)
  const viewport = a.viewportSize()!;
  await a.setViewportSize({ width: viewport.width, height: 120 });
  await expect(notes).toBeInViewport();
  await notes.evaluate((el) => {
    const s = el.closest('.overflow-y-auto')!;
    s.scrollTop = s.scrollHeight;
  });
  await expect.poll(() => scrolledAway(notes)).toBe(true);
  await expect(heading).toBeInViewport();
  await a.setViewportSize(viewport);
  await add('Move me');
  // A list counts only missed deadlines: none here.
  await expect(
    lists.filter({ hasText: 'Work' }).locator('[data-sidebar="menu-badge"]'),
  ).toHaveCount(0);
  await expect(tasks(a)).toHaveText(['Write report', 'Move me']);

  // Reorder by dragging the row itself (there's no handle).
  await expect(tasks(a).getByRole('button', { name: 'Drag to reorder' })).toHaveCount(0);
  const dragRow = async (title: string, onto: string, below: boolean) => {
    // (Rows still sliding from the last drop: measured mid-way, the drop missed under load.)
    await settled(a);
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').hover();
    await a.mouse.down();
    const box = (await tasks(a).filter({ hasText: onto }).boundingBox())!;
    await a.mouse.move(box.x + 40, below ? box.y + box.height - 2 : box.y + 2, { steps: 10 });
    await a.mouse.up();
  };
  await dragRow('Move me', 'Write report', false);
  await expect(tasks(a)).toHaveText(['Move me', 'Write report']);
  // A drag isn't a click: no task opened.
  await expect(detail).toHaveCount(0);
  await dragRow('Move me', 'Write report', true);
  await expect(tasks(a)).toHaveText(['Write report', 'Move me']);
  await saved(a);
  await a.reload();
  await expect(tasks(a)).toHaveText(['Write report', 'Move me']);

  // Move a task to the Inbox.
  await tasks(a).filter({ hasText: 'Move me' }).getByTestId('task-title').click();
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-move').click();
  await a.getByRole('menuitem', { name: 'Inbox' }).click();
  await expect(tasks(a)).toHaveText(['Write report']);
  await lists.filter({ hasText: 'Inbox' }).click();
  await expect(tasks(a)).toHaveText(['Move me']);

  // Rename the list.
  await lists.filter({ hasText: 'Work' }).click();
  await a.getByRole('button', { name: 'List menu' }).last().click();
  await a.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const editor = a.getByRole('dialog');
  await editor.getByLabel('Name').fill('Job');
  // The icon and its colour are behind the icon button, beside the name.
  await editor.getByRole('button', { name: 'Icon and colour' }).click();
  const picker = a.getByTestId('list-icon-popover');
  await picker
    .getByRole('radiogroup', { name: 'Colour' })
    .getByRole('radio', { name: 'Blue' })
    .click();
  // A custom colour: the rainbow swatch opens a hue slider, starting at the colour picked.
  await picker.getByRole('radio', { name: 'Custom colour' }).click();
  const hue = picker.getByRole('slider');
  await expect(hue).toHaveAttribute('aria-valuenow', '255');
  await hue.press('ArrowRight');
  await expect(hue).toHaveAttribute('aria-valuenow', '260');
  await picker.getByRole('radio', { name: 'Soft' }).click();
  await expect(picker.getByRole('radio', { name: 'Soft' })).toBeChecked();
  await picker.getByRole('radio', { name: 'Blue' }).click();
  await expect(hue).toBeHidden();
  // On a short window it still fits the viewport, the grid scrolling inside it.
  const fullSize = a.viewportSize()!;
  for (const height of [720, 600, 500]) {
    await a.setViewportSize({ width: fullSize.width, height });
    await expect(async () => {
      const r = (await picker.boundingBox())!;
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.y + r.height).toBeLessThanOrEqual(height);
    }).toPass();
    await expect(picker.getByRole('tablist', { name: 'Icon type' })).toBeInViewport({
      ratio: 1,
    });
  }
  await a.setViewportSize(fullSize);
  // Its Icons/Emoji switch fits inside it.
  const box = (await picker.boundingBox())!;
  const switcher = (await picker.getByRole('tablist', { name: 'Icon type' }).boundingBox())!;
  expect(switcher.x + switcher.width).toBeLessThanOrEqual(box.x + box.width);
  await picker
    .getByRole('tablist', { name: 'Icon type' })
    .getByRole('tab', { name: 'Emoji' })
    .click();
  await picker.getByPlaceholder('Search emojis').fill('briefcase');
  await picker.getByRole('radio', { name: 'Briefcase' }).click();
  await a.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  // Its colour on its tasks in mixed views: the same colour, switched on.
  await editor
    .getByRole('switch', {
      name: 'Show the list colour on its tasks in Today and other mixed views',
    })
    .click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(lists.filter({ hasText: 'Job' })).toContainText('💼');
  // On desktop, clicking a task opens it in the side panel with the caret in its title in the
  // row, where it was clicked (fL2fwmHL); the panel follows what's typed there.
  const rowTitle = tasks(a).filter({ hasText: 'Write report' }).getByTestId('task-title');
  await rowTitle.click({ position: { x: 1, y: 8 } });
  await expect(detail.getByLabel('Title')).toHaveValue('Write report');
  await expect(rowTitle).toBeFocused();
  expect(await a.evaluate(() => getSelection()?.focusOffset)).toBe(0);
  await a.keyboard.type('Now: ');
  await expect(detail.getByLabel('Title')).toHaveValue('Now: Write report');
  // Typing on after a pause (the title saved meanwhile): the caret stays put (RHudcbpZ).
  await a.waitForTimeout(600);
  await a.keyboard.type('x');
  await a.waitForTimeout(600);
  await a.keyboard.type('y');
  await expect(detail.getByLabel('Title')).toHaveValue('Now: xyWrite report');
  await detail.getByLabel('Title').fill('Write the report');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Write the report']);
  await expect(detail.getByLabel('Title')).toHaveValue('Write the report');
  // A long title typed in its row keeps the row's lines (the field scrolls inside), so the rows
  // below don't move (RHudcbpZ).
  const long =
    'Write the report about the riverside path, the new bridge and the bike lanes '.repeat(4);
  await detail.getByLabel('Title').fill(long.trim());
  const reportRow = tasks(a).filter({ hasText: 'Write the report' });
  await expect(reportRow.locator('[data-clamped]')).toHaveCount(1);
  const before = (await reportRow.boundingBox())!.height;
  await reportRow.getByTestId('task-title').click();
  await expect(reportRow.getByTestId('task-title')).toBeFocused();
  await a.keyboard.press('ControlOrMeta+End');
  await a.keyboard.type(' and more');
  await expect(detail.getByLabel('Title')).toHaveValue(`${long.trim()} and more`);
  expect((await reportRow.boundingBox())!.height).toBe(before);
  await detail.getByLabel('Title').fill('Write the report');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Write the report']);
  // Right-click on a list opens the same menu.
  await lists.filter({ hasText: 'Job' }).click({ button: 'right' });
  await expect(a.getByRole('menuitem', { name: 'Edit', exact: true })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(heading).toHaveText('Job');

  // Right-click on a task: the common actions without opening it.
  const report = tasks(a).filter({ hasText: 'Write the report' });
  const taskMenu = a.getByTestId('task-menu');
  await report.getByTestId('task-title').click({ button: 'right' });
  await taskMenu.getByRole('menuitemradio', { name: 'Tomorrow' }).click();
  await expect(report.getByTestId('due')).toHaveText('Tomorrow');
  await report.getByTestId('task-title').click({ button: 'right' });
  await taskMenu.getByTestId('more-due').click();
  await a.getByTestId('due-editor').getByRole('button', { name: 'Clear dates' }).click();
  await expect(report.getByTestId('due')).toHaveCount(0);

  await ctxA.close();
});

// @feature:lists.create @feature:notes.add
test('New ▾: task, note, routine, then area, list and filter; New list picks list, board or notebook; each new one starts with its icon and a colour not yet used (8eC7tjR2, AdH2mvz4, 7JWccrgq, zmhqYSSn)', async ({
  page: a,
}) => {
  await setUp(a, `e2e-new-menu-${Date.now()}`);
  await a.getByTestId('sidebar-new').click();
  const menu = a.getByRole('menu');
  // The rows and the hairlines between them, top to bottom
  await expect
    .poll(() =>
      menu
        .locator('[role=menuitem], [role=separator]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? '—')),
    )
    .toEqual([
      'sidebar-new-task',
      'sidebar-new-note',
      'sidebar-new-routine',
      '—',
      'new-area',
      'new-list',
      'new-filter',
    ]);

  const editor = a.getByTestId('list-editor');
  const icon = editor.getByTestId('list-icon-button').locator('[data-list-icon]');
  /** What New list as `kind` starts with: the icon's name and its colour's classes; then it's made */
  const make = async (kind: 'list' | 'board' | 'notebook', name: string, button: string) => {
    await a.getByTestId('sidebar-new').click();
    await a.getByTestId('new-list').click();
    await expect(icon).toBeVisible();
    // The title stays New list whatever is picked (option A, zmhqYSSn)
    await expect(editor.getByTestId('list-kind-list')).toHaveAttribute('aria-checked', 'true');
    if (kind !== 'list') await editor.getByTestId(`list-kind-${kind}`).click();
    await expect(editor.getByTestId(`list-kind-${kind}`)).toHaveAttribute('aria-checked', 'true');
    await expect(editor.getByRole('heading', { name: 'New list' })).toBeVisible();
    const look = {
      icon: await icon.getAttribute('data-list-icon'),
      tint: ((await icon.getAttribute('class')) ?? '')
        .split(' ')
        .filter((c) => c.startsWith('tint-'))
        .join(' '),
    };
    await editor.getByLabel('Name', { exact: true }).fill(name);
    await editor.getByRole('button', { name: button }).click();
    await expect(a.getByRole('heading', { level: 1 })).toHaveText(name);
    // Made with that icon and colour: its row in the sidebar shows them
    const shown = a.getByTestId('list').filter({ hasText: name }).locator('[data-list-icon]');
    await expect(shown).toHaveAttribute('data-list-icon', look.icon ?? '');
    await expect(shown).toHaveClass(new RegExp(look.tint));
    return look;
  };
  await a.keyboard.press('Escape');
  const board = await make('board', 'Sprint', 'Create list');
  await expect(a.getByTestId('board')).toBeVisible();
  const notebook = await make('notebook', 'Ideas', 'Create list');
  await expect(a.getByTestId('board')).toHaveCount(0);
  // A notebook on this device (its look)
  await expect
    .poll(() =>
      a.evaluate(
        () =>
          Object.values(
            JSON.parse(localStorage.getItem('ensydo:list-looks') ?? '{}') as Record<
              string,
              { notebook?: boolean }
            >,
          ).filter((l) => l.notebook).length,
      ),
    )
    .toBe(1);
  const list = await make('list', 'Errands', 'Create list');
  expect(board.icon).toBe('square-kanban');
  expect(notebook.icon).toBe('notebook-pen');
  expect(list.icon).toBe('list');
  // A colour each, none another's
  const tints = [board.tint, notebook.tint, list.tint];
  for (const t of tints) expect(t).toMatch(/tint-h-\d+/);
  expect(new Set(tints).size).toBe(3);
  // An area starts with the layers New area shows, on a colour of its own too
  await a.getByTestId('sidebar-new').click();
  await a.getByTestId('new-area').click();
  const square = editor.getByTestId('list-icon-button').getByTestId('area-icon');
  await expect(square.locator('[data-list-icon]')).toHaveAttribute('data-list-icon', 'layers');
  await expect(square).toHaveClass(/bg-tint tint-h-\d+/);
  const areaTint = /tint-h-\d+/.exec((await square.getAttribute('class')) ?? '')![0];
  await editor.getByLabel('Name', { exact: true }).fill('Hobbies');
  await editor.getByRole('button', { name: 'Create area' }).click();
  const made = a
    .locator('[data-testid=area]')
    .filter({ hasText: 'Hobbies' })
    .getByTestId('area-icon');
  await expect(made).toHaveClass(new RegExp(areaTint));
  await expect(made.locator('[data-list-icon]')).toHaveAttribute('data-list-icon', 'layers');

  // A new routine starts with a colour too, a hue none of those has
  await a.getByTestId('tool-habits').click();
  await a.getByRole('button', { name: 'New routine' }).first().click();
  const routineIcon = a
    .getByTestId('habit-editor')
    .getByTestId('habit-icon-button')
    .locator('[data-list-icon]');
  await expect(routineIcon).toHaveClass(/tint-h-\d+/);
  const hue = (c: string) => /tint-h-\d+/.exec(c)?.[0];
  const taken = [...tints, areaTint].map(hue);
  expect(taken).not.toContain(hue((await routineIcon.getAttribute('class')) ?? ''));
});

// This and the next test had been the end of the one above, which took ~57 s of its 60 on a quiet
// runner and ran out of time under load (0.578.0's release run, a3ZboNIW).
// @feature:history.trash @feature:lists.delete @feature:capture.share-target
test('trash, another device, share target, settings', async ({ browser }) => {
  const user = `e2e-trash-${Date.now()}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await setUp(a, user);
  const lists = a.getByTestId('list');
  const heading = a.getByRole('heading', { level: 1 });
  const detail = a.getByTestId('task-detail');
  await addTask(a, 'Move me');
  await expect(tasks(a)).toHaveText(['Move me']);
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Job');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(heading).toHaveText('Job');
  await addTask(a, 'Write the report');
  await expect(tasks(a)).toHaveText(['Write the report']);

  // Trash: a deleted task can be restored.
  const trashed = a.getByTestId('trashed');
  await tasks(a).filter({ hasText: 'Write the report' }).getByTestId('task-title').click();
  await deleteFromDetail(detail);
  await expect(tasks(a)).toHaveCount(0);
  await toast(a, 'Task moved to the trash').getByRole('button', { name: 'Undo' }).click();
  await expect(tasks(a)).toHaveText(['Write the report']);
  await tasks(a).filter({ hasText: 'Write the report' }).getByTestId('task-title').click();
  await deleteFromDetail(detail);
  await expect(tasks(a)).toHaveCount(0);
  await openHistory(a, 'Trash');
  await expect(heading).toHaveText('Archive');
  await expect(trashed).toHaveText([/Write the report.*In Job.*30 days/]);
  await a.getByRole('button', { name: 'Restore task' }).click();
  await expect(trashed).toHaveCount(0);
  await a.getByTestId('tool-tasks').click();
  await lists.filter({ hasText: 'Job' }).click();
  await expect(tasks(a)).toHaveText(['Write the report']);

  // So can a deleted list, with its tasks; or it's deleted for good.
  await a.getByRole('button', { name: 'List menu' }).last().click();
  await a.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(lists).toHaveText([/Inbox/]);
  await expect(heading).toHaveText('Inbox');
  await openHistory(a, 'Trash');
  await expect(trashed).toHaveText([/Job.*List with 1 task/]);
  await a.getByRole('button', { name: 'Restore list' }).click();
  await expect(lists).toHaveText([/Inbox/, /Job/]);
  await a.getByTestId('tool-tasks').click();
  await lists.filter({ hasText: 'Job' }).click();
  await a.getByRole('button', { name: 'List menu' }).last().click();
  await a.getByRole('menuitem', { name: 'Delete' }).click();
  await openHistory(a, 'Trash');
  // Deleting for good waits for the Undo toast to go.
  await a.getByRole('button', { name: 'Delete list for good' }).click();
  await expect(trashed).toHaveCount(0);
  await toast(a, 'List deleted for good').getByRole('button', { name: 'Undo' }).click();
  await expect(trashed).toHaveText([/Job/]);
  await a.getByRole('button', { name: 'Delete list for good' }).click();
  await expect(trashed).toHaveCount(0);

  // Empty the trash.
  await a.getByTestId('tool-tasks').click();
  await lists.filter({ hasText: 'Inbox' }).click();
  await tasks(a).filter({ hasText: 'Move me' }).getByTestId('task-title').click();
  await deleteFromDetail(detail);
  await openHistory(a, 'Trash');
  await expect(trashed).toHaveCount(1);
  await a.getByRole('button', { name: 'Empty trash' }).click();
  await expect(a.getByText('The trash is empty.')).toBeVisible();
  await expect(toast(a, 'Trash emptied')).toBeHidden({ timeout: 10_000 });
  await syncNow(a);

  // Another device sees the same: only the Inbox, nothing in it or in the trash.
  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  await signedInOnly(b, user);
  await unlock(b);
  await expect(b.getByTestId('list')).toHaveText([/Inbox/]);
  await expect(tasks(b)).toHaveCount(0);
  await openHistory(b, 'Trash');
  await expect(b.getByText('The trash is empty.')).toBeVisible();
  await ctxB.close();

  // Share target: a shared page becomes a task in the Inbox linking to it, shown right away.
  await a.goto('/share?title=A%20shared%20page&text=https%3A%2F%2Fexample.com%2Fpage');
  // The Inbox, with the new task open (in the URL once it shows).
  await expect(a).toHaveURL(/\/(t\/\w+)?$/);
  await expect(heading).toHaveText('Inbox');
  await expect(tasks(a)).toHaveText(['A shared page']);
  // The title links to the page.
  await expect(tasks(a).getByRole('link', { name: 'A shared page' })).toHaveAttribute(
    'href',
    'https://example.com/page',
  );
  // Open, with the caret at its title's end, to put it in other words. The title is a link, so
  // it's edited as shown (RichTitle): the caret after the link.
  const title = a.getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).toBeFocused();
  await expect(title).toHaveText('A shared page');
  expect(
    await title.evaluate((el) => {
      const sel = getSelection();
      if (!sel?.isCollapsed || !sel.anchorNode || !el.contains(sel.anchorNode)) return false;
      const before = document.createRange();
      before.selectNodeContents(el);
      before.setEnd(sel.anchorNode, sel.anchorOffset);
      return before.toString() === el.textContent;
    }),
  ).toBe(true);

  // Theme: per device, survives a reload.
  const html = a.locator('html');
  await account(a, 'Settings');
  // The lists' progress pies are off until switched on (synced like the counts; the quick
  // switcher below shows them).
  await settingsTab(a, 'Appearance');
  await expect(a.getByLabel('Show list progress in the sidebar')).not.toBeChecked();
  await a.getByLabel('Show list progress in the sidebar').click();
  await settingsTab(a, 'Appearance');
  await a.getByRole('radio', { name: 'Dark' }).click();
  await expect(html).toHaveClass(/dark/);
  await a.reload();
  await expect(html).toHaveClass(/dark/);
  // The URL has the settings and their section: open again.
  await expect(a.getByRole('tab', { name: 'Appearance' })).toHaveAttribute('aria-selected', 'true');
  await a.getByRole('radio', { name: 'System' }).click();
  await expect(html).not.toHaveClass(/dark/);
  await a.keyboard.press('Escape');

  await ctxA.close();
});

// @feature:views.phone-bar
test('phone: bottom navigation, drawer, settings sheet, quick switcher, new-task sheet', async ({
  browser,
}) => {
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await setUp(a, `e2e-lists-phone-${Date.now()}`);
  const lists = a.getByTestId('list');
  const heading = a.getByRole('heading', { level: 1 });
  const detail = a.getByTestId('task-detail');
  // The quick switcher's progress pies are off until switched on.
  await account(a, 'Settings');
  await settingsTab(a, 'Appearance');
  await a.getByLabel('Show list progress in the sidebar').click();
  await expect(a.getByLabel('Show list progress in the sidebar')).toBeChecked();
  await a.keyboard.press('Escape');
  await a.goto('/');

  // Phone: the bottom bar (Inbox · Today · + · Search · Browse); lists are in Browse.
  await a.setViewportSize({ width: 390, height: 800 });
  // (The closed drawer stays built, out of sight to the left.)
  await expect(lists.first()).not.toBeInViewport();
  await phoneView(a, 'Inbox');
  await expect(heading).toHaveText('Inbox');
  await expect(a.getByTestId('fab-places')).toBeVisible();
  await phoneView(a, 'Upcoming');
  await expect(heading).toHaveText('Upcoming');
  // No drawer button there: Browse has the lists.
  await expect(a.getByRole('button', { name: 'Open menu' })).toBeHidden();
  // On a phone, Settings is a sheet on the screen.
  await phoneTool(a, 'settings');
  const settings = a.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await a.waitForTimeout(400);
  const settingsBox = (await settings.boundingBox())!;
  expect(settingsBox.y).toBeGreaterThanOrEqual(0);
  expect(settingsBox.y + settingsBox.height).toBeLessThanOrEqual(a.viewportSize()!.height);
  await settings.getByRole('tab').first().click();
  await a.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await (await allLists(a)).getByTestId('sidebar-new').click();
  await a.getByTestId('new-sheet').getByTestId('new-list').click();
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Errands');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(heading).toHaveText('Errands');
  await expect(lists.first()).not.toBeInViewport();

  // Browse has the sidebar's rows: the Inbox and the views on top, the lists with their
  // progress pies under them.
  const quick = await allLists(a);
  await expect(quick.locator('[data-testid=view], [data-testid=list]')).toHaveText([
    /Inbox/,
    /Today/,
    /Upcoming/,
    /Notes/,
    /Errands/,
  ]);
  const errands = quick.getByTestId('list').filter({ hasText: 'Errands' });
  await expect(errands.getByRole('link')).toHaveAttribute('aria-current', 'page');
  await expect(errands.getByTestId('list-progress')).toBeVisible();
  await errands.click();
  await expect(quick).toHaveCount(0);

  // Phone: the big + opens the task sheet for a new task, with the title focused and a date
  // (Today in Today, or read from the title), its list at the bottom and Add instead of Done;
  // the task opens in a drawer, with Delete in its ⋯ menu.
  await phoneView(a, 'Today');
  await expect(heading).toHaveText('Today');
  await a.getByRole('button', { name: 'Add a task' }).click();
  const sheet = a.getByTestId('new-task-sheet');
  const newTitle = sheet.getByLabel('Title');
  await expect(newTitle).toBeFocused();
  // Like an open task, with the checkbox (one already done can be written down).
  await expect(sheet.getByRole('checkbox', { name: 'Mark as done' })).toHaveCount(1);
  // ⋯ holds the priority, even with nobody to assign.
  await expect(sheet.getByRole('button', { name: 'More' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^When\b/ })).toHaveText(/Today/);
  // A send button adds it (closing the sheet keeps it as a draft: kept-draft.spec).
  await expect(sheet.getByTestId('draft-send')).toBeDisabled();
  // The chips line up as in an open task's sheet, with the checkbox; nobody to assign in a list
  // of one's own.
  const chipX = (await sheet.getByRole('button', { name: /^When\b/ }).boundingBox())!.x;
  const boxX = (await sheet.getByRole('checkbox', { name: 'Mark as done' }).boundingBox())!.x;
  // (The chip's box starts at its padding, a few px before its outline.)
  expect(Math.abs(chipX - boxX)).toBeLessThan(6);
  await expect(sheet.getByTestId('assignee')).toHaveCount(0);
  // Marks showing up keep the field (a new one dropped the keyboard's word: the y of "tomorrow").
  await newTitle.pressSequentially('Buy stamps tomorro');
  await newTitle.evaluate((el) => (el.dataset.same = '1'));
  await newTitle.press('w');
  await expect(sheet.getByRole('button', { name: /^When\b/ })).toHaveText(/Tomorrow/);
  await expect(sheet.getByTestId('field-marks').locator('mark')).toHaveText('tomorrow');
  await expect(newTitle).toHaveAttribute('data-same', '1');
  await expect(newTitle).toBeFocused();
  await sheet.getByTestId('detail-place').click();
  await a.getByTestId('place-sheet').getByRole('button', { name: 'Errands' }).click();
  await expect(sheet.getByTestId('detail-place')).toHaveText(/Errands/);
  // Send once the list sheet has left its history entry (it closes the new-task sheet's).
  await expect.poll(() => layers(a)).toBe(1);
  await sheet.getByTestId('draft-send').click();
  await expect(sheet).toBeHidden();
  await phoneView(a, 'Errands');
  await expect(tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title')).toHaveText(
    'Buy stamps',
  );
  await expect(tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('due')).toHaveText(
    /Tomorrow/,
  );
  await phoneView(a, 'Today');
  await a.getByRole('button', { name: 'Add a task' }).click();
  await newTitle.fill('Water the plants');
  // A new task can get a checklist too; send adds it with it.
  await sheet.getByTestId('checklist-toggle').click();
  // The cursor goes straight to the checklist's first line.
  await expect(sheet.getByTestId('checklist-add')).toBeFocused();
  await sheet.getByTestId('checklist-add').fill('ferns');
  await sheet.getByTestId('checklist-add').press('Enter');
  await sheet.getByTestId('draft-send').click();
  await expect(sheet).toBeHidden();
  await expect(
    tasks(a).filter({ hasText: 'Water the plants' }).getByTestId('checklist-count'),
  ).toHaveText('0/1');
  await tasks(a).filter({ hasText: 'Water the plants' }).getByTestId('task-title').click();
  // On phones, ⋯ opens a sheet of its own.
  await detail.getByRole('button', { name: 'More' }).click();
  await a.getByTestId('more-sheet').getByTestId('detail-delete').click();
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toHaveCount(0);
  // The task went to the trash: its sheet closes with it.
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);

  await ctxA.close();
});

// @feature:lists.archive @feature:history.archive @feature:views.completed-toggle @feature:views.sort-group
test('sidebar views: archive a list, completed, group and sort', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:show-progress', 'true'));
  await setUp(a, `e2e-views-${Date.now()}`);
  const add = async (title: string) => {
    await addTask(a, title);
    await expect(tasks(a).filter({ hasText: title.split(' ')[0]! })).toBeVisible();
  };
  const lists = a.getByTestId('list');

  // Archived lists leave the sidebar and live in the Archive, where they still open.
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Old stuff');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  // (Shown first: T before that wrote it in the view before, A2UeaoMz.)
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Old stuff');
  await add('Dusty task');
  // A touchpad tap holds the button ~300 ms without moving: it opens the list, no drag.
  await lists.filter({ hasText: 'Inbox' }).click();
  await expect(tasks(a).filter({ hasText: 'Dusty' })).toHaveCount(0);
  await lists.filter({ hasText: 'Old stuff' }).click({ delay: 400 });
  await expect(tasks(a).filter({ hasText: 'Dusty' })).toHaveCount(1);
  await lists.filter({ hasText: 'Old stuff' }).click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(lists.filter({ hasText: 'Old stuff' })).toHaveCount(0);
  await openHistory(a, 'Archived lists');
  await a
    .getByTestId('archive')
    .getByRole('button', { name: /Old stuff/ })
    .click();
  await expect(tasks(a)).toHaveText(['Dusty task']);
  // History comes back on the tab shown last.
  await historyTool(a);
  await expect(a.getByTestId('archive')).toBeVisible();
  await a.getByTestId('archive').getByRole('button', { name: 'Take out of the archive' }).click();
  await expect(lists.filter({ hasText: 'Old stuff' })).toHaveCount(1);

  // Completed collects done tasks from every list.
  await a.getByTestId('tool-tasks').click();
  await lists.filter({ hasText: 'Old stuff' }).click();
  await expect(lists.filter({ hasText: 'Old stuff' }).getByTestId('list-progress')).toHaveAttribute(
    'data-percent',
    '0',
  );
  await tasks(a).filter({ hasText: 'Dusty task' }).getByRole('checkbox').click();
  // The list's pie in the sidebar is full now; the Inbox has none.
  const pie = lists.filter({ hasText: 'Old stuff' }).getByTestId('list-progress');
  await expect(pie).toHaveAttribute('data-percent', '100');
  await expect(pie).toHaveAttribute('aria-label', '100% done');
  await expect(lists.filter({ hasText: 'Inbox' }).getByTestId('list-progress')).toHaveCount(0);
  await openHistory(a, 'Completed');
  // The URLs open History on their tab; the account menu's History returns to the one shown last.
  await openHistory(a, 'Trash');
  await expect(a).toHaveURL(/\/trash$/);
  await a.goto('/archive');
  await expect(a.getByRole('tab', { name: 'Archived lists', selected: true })).toBeVisible();
  await a.getByTestId('tool-tasks').click();
  await historyTool(a);
  await expect(a.getByRole('tab', { name: 'Archived lists', selected: true })).toBeVisible();
  await openHistory(a, 'Completed');
  await expect(a.getByTestId('completed-view').getByTestId('task-title')).toHaveText([
    'Dusty task',
  ]);

  // Group and sort: by priority in the Inbox. Dropped into another group, a task takes its
  // priority (rUfbJOtm); the empty Medium group shows while dragging.
  await a.getByTestId('tool-tasks').click();
  await lists.filter({ hasText: 'Inbox' }).click();
  await add('Low one !low');
  await add('High one !high');
  await add('Plain one');
  await viewOptions(a);
  await viewChoice(a, 'Group', 'Priority');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('group')).toHaveText([/^\s*High/, /^\s*Low/, /^\s*No priority/]);
  const plain = tasks(a).filter({ hasText: 'Plain one' });
  const start = (await plain.getByTestId('task-title').boundingBox())!;
  await a.mouse.move(start.x + 10, start.y + start.height / 2);
  await a.mouse.down();
  await a.mouse.move(start.x + 10, start.y + start.height / 2 - 10, { steps: 3 });
  await expect(a.getByTestId('group')).toHaveText([
    /^\s*High/,
    /^\s*Medium/,
    /^\s*Low/,
    /^\s*No priority/,
  ]);
  const high = (await tasks(a).filter({ hasText: 'High one' }).boundingBox())!;
  await a.mouse.move(start.x + 10, high.y + 4, { steps: 8 });
  await a.mouse.up();
  await expect(toast(a, 'Priority: High')).toBeVisible();
  await expect(a.getByTestId('group')).toHaveText([/^\s*High/, /^\s*Low/]);
  // Both in High (no count in its heading now, 3KkysFsI): Low's one task is the last row.
  await expect(tasks(a).getByTestId('task-title').last()).toHaveText('Low one');
  await toast(a, 'Priority: High').getByRole('button', { name: 'Undo' }).click();
  await expect(a.getByTestId('group')).toHaveText([/^\s*High/, /^\s*Low/, /^\s*No priority/]);
  // Sorted by title, descending, without groups.
  await viewOptions(a);
  await viewChoice(a, 'Group', 'None');
  await viewChoice(a, 'Sort', 'Title');
  await viewOrder(a, 'Z→A');
  await a.keyboard.press('Escape');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Plain one', 'Low one', 'High one']);
  // By last change, ascending: the most recently changed first.
  await viewOptions(a);
  await viewChoice(a, 'Sort', 'Last changed');
  await viewOrder(a, 'Newest first');
  await a.keyboard.press('Escape');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Plain one', 'High one', 'Low one']);
  // Its title typed in its row (saved after a pause) keeps it in place, the field focused; it
  // moves once the field is left (RHudcbpZ).
  const low = tasks(a).filter({ hasText: 'Low one' }).getByTestId('task-title');
  await low.click();
  await expect(low).toBeFocused();
  await a.keyboard.press('End');
  await a.keyboard.type('!');
  await a.waitForTimeout(800);
  await expect(low).toBeFocused();
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    'Plain one',
    'High one',
    'Low one!',
  ]);
  await a.keyboard.press('Enter');
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    'Low one!',
    'Plain one',
    'High one',
  ]);
  // By section, sorted by title: the sections' own view (the same as in manual order), each
  // section sorted. A task dragged within its section changes nothing: the sorting decides.
  await viewOptions(a);
  await viewChoice(a, 'Group', 'Section');
  await viewChoice(a, 'Sort', 'Title');
  await a.keyboard.press('Escape');
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    'High one',
    'Low one!',
    'Plain one',
  ]);
  await expect(a.locator('main [data-add-group]').first()).toBeVisible();
  await tasks(a).first().getByTestId('task-title').hover();
  await a.mouse.down();
  const top = (await tasks(a).first().boundingBox())!;
  await a.mouse.move(top.x + 10, top.y + top.height + 30, { steps: 5 });
  await a.mouse.up();
  await expect(toast(a, 'Dragging is disabled here')).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    /^High one/,
    /^Low one/,
    /^Plain one/,
  ]);

  await ctx.close();
});

test(
  'sections: the last task dragged out of No section, the list moves as it lands, not when it is stored (PwNspcTo)',
  { tag: '@visual' },
  async ({ page: a }) => {
    await setUp(
      a,
      `e2e-sections-flat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      async (s) => s.open(await s.list('Project', { tasks: ['Loose end'] })),
    );
    await expect(tasks(a).filter({ hasText: 'Loose end' })).toBeVisible();
    await headerAdd(a, 'section');
    await a.getByLabel('Section name').fill('Home');
    await a.getByLabel('Section name').press('Enter');
    await expect(a.getByTestId('section-name')).toHaveText(['Home']);
    await saved(a);
    const heading = a.getByTestId('section').filter({ hasText: 'Home' });
    // The drop is stored late (a busy device): the list keeps its place meanwhile.
    const release = await holdWrites(a);
    await tasks(a).filter({ hasText: 'Loose end' }).getByTestId('task-title').hover();
    await a.mouse.down();
    const into = (await a.getByTestId('section-tasks').nth(1).boundingBox())!;
    await a.mouse.move(into.x + 20, into.y + into.height / 2, { steps: 15 });
    await a.mouse.up();
    await expect(a.getByTestId('section-tasks').nth(1).getByTestId('task')).toHaveText([
      'Loose end',
    ]);
    await landed(a);
    await settled(a);
    const dropped = (await heading.boundingBox())!.y;
    await release();
    await saved(a);
    await settled(a);
    // (No section, now empty, takes no room above the first heading, from the drop on.)
    expect((await heading.boundingBox())!.y).toBe(dropped);
  },
);

// @feature:sections.manage
test('sections: add, rename, move tasks in, drag between, collapse, delete with Undo', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-sections-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  const add = async (title: string) => {
    await addTask(a, title);
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
  };
  const sections = a.getByTestId('section');
  const inSection = (i: number) => a.getByTestId('section-tasks').nth(i).getByTestId('task');

  await add('Loose end');
  await add('Groceries');
  await add('Book flights');

  // A new section starts with its name selected for typing.
  await headerAdd(a, 'section');
  await a.getByLabel('Section name').fill('Trip');
  await a.getByLabel('Section name').press('Enter');
  await expect(a.getByTestId('section-name')).toHaveText(['Trip']);

  // Into the section with the right-click menu.
  await tasks(a).filter({ hasText: 'Book flights' }).click({ button: 'right' });
  // (Under More since xwLID0Cr)
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Move to section' }).click();
  await a.getByRole('menuitem', { name: 'Trip' }).click();
  await expect(inSection(1)).toHaveText(['Book flights']);

  // Dragging a task into the section.
  await tasks(a).filter({ hasText: 'Groceries' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const target = (await tasks(a).filter({ hasText: 'Book flights' }).boundingBox())!;
  await a.mouse.move(target.x + 20, target.y + target.height - 4, { steps: 15 });
  await a.mouse.up();
  await expect(inSection(1).getByTestId('task-title')).toContainText(['Groceries']);
  await expect(inSection(0).getByTestId('task-title')).toHaveText(['Loose end']);
  await saved(a);
  await a.reload();
  await expect(inSection(1)).toHaveCount(2);

  // Collapsing hides its tasks (remembered on this device).
  await a.getByRole('button', { name: 'Show or hide Trip' }).click();
  await expect(inSection(1)).toHaveCount(0);
  await a.getByRole('button', { name: 'Show or hide Trip' }).click();
  await expect(inSection(1)).toHaveCount(2);
  // So does a click anywhere else in its heading's row (not on ⋯ or +, at its end): on its line.
  const tripHeading = sections.filter({ hasText: 'Trip' });
  const row = (await tripHeading.boundingBox())!;
  await a.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
  await expect(inSection(1)).toHaveCount(0);
  await a.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
  await expect(inSection(1)).toHaveCount(2);
  await tripHeading.getByRole('button', { name: 'Section menu' }).click();
  await expect(a.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(inSection(1)).toHaveCount(2);

  // Reordering sections from their menu. "No section" stays above them, even when empty.
  await headerAdd(a, 'section');
  await a.getByLabel('Section name').fill('Home');
  await a.getByLabel('Section name').press('Enter');
  await expect(a.getByTestId('section-name')).toHaveText(['Trip', 'Home']);
  await sections.nth(0).getByRole('button', { name: 'Section menu' }).click();
  await expect(a.getByRole('menuitem', { name: 'Move up' })).toHaveCount(0);
  await a.getByRole('menuitem', { name: 'Move down' }).click();
  await expect(a.getByTestId('section-name')).toHaveText(['Home', 'Trip']);
  await sections.nth(1).getByRole('button', { name: 'Section menu' }).click();
  await a.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(a.getByTestId('section-name')).toHaveText(['Trip', 'Home']);
  // Dragged into the empty section (its drop area isn't its heading's, which takes sections only).
  await tasks(a).filter({ hasText: 'Loose end' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const homeDrop = (await a.getByTestId('section-tasks').nth(2).boundingBox())!;
  await a.mouse.move(homeDrop.x + 20, homeDrop.y + homeDrop.height / 2, { steps: 15 });
  await a.mouse.up();
  await expect(inSection(2)).toHaveText(['Loose end']);
  await landed(a);
  // Dragged by its heading: a section shows its name and how many tasks go with it, the sections
  // fold meanwhile, and open again once it's dropped.
  // (Once the menu has let go of the page, and the sections are done gliding up to where the
  // emptied No section left them: the heading is taken where it rests.)
  await expect(a.locator('body')).not.toHaveCSS('pointer-events', 'none');
  await settled(a);
  const home = (await sections
    .filter({ hasText: 'Home' })
    .getByTestId('section-name')
    .boundingBox())!;
  await a.mouse.move(home.x + 10, home.y + home.height / 2);
  await a.mouse.down();
  await a.mouse.move(home.x + 10, home.y + home.height / 2 - 10, { steps: 3 });
  await expect(a.getByTestId('drag-section')).toHaveText(/Home\s*1 task/);
  await expect(inSection(1)).toHaveCount(0);
  const tripHead = (await sections.filter({ hasText: 'Trip' }).boundingBox())!;
  await a.mouse.move(tripHead.x + 60, tripHead.y + 2, { steps: 12 });
  await a.mouse.up();
  await expect(a.getByTestId('section-name')).toHaveText(['Home', 'Trip']);
  await expect(inSection(2)).toHaveCount(2);
  // (Stored first: a reload under load came before the write and lost the move.)
  await saved(a);
  await a.reload();
  await expect(a.getByTestId('section-name')).toHaveText(['Home', 'Trip']);
  await expect(inSection(1)).toHaveText(['Loose end']);
  await sections.nth(0).getByRole('button', { name: 'Section menu' }).click();
  await a.getByRole('menuitem', { name: 'Move down' }).click();
  await expect(a.getByTestId('section-name')).toHaveText(['Trip', 'Home']);
  // Still there to drag tasks out of the sections into, without a heading of its own.
  await expect(a.getByTestId('no-section')).toHaveCount(0);
  await expect(a.getByTestId('section-tasks')).toHaveCount(3);
  // Dragged up across a folded section, a task doesn't get stuck in it.
  await a.getByRole('button', { name: 'Show or hide Trip' }).click();
  await expect(inSection(1)).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Loose end' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const trip = (await sections.filter({ hasText: 'Trip' }).boundingBox())!;
  await a.mouse.move(trip.x + 60, trip.y + trip.height + 4, { steps: 8 });
  const loose = (await a.getByTestId('section-tasks').nth(0).boundingBox())!;
  await a.mouse.move(loose.x + 60, loose.y + loose.height / 2, { steps: 12 });
  await a.mouse.up();
  await expect(inSection(0)).toHaveText(['Loose end']);
  await a.getByRole('button', { name: 'Show or hide Trip' }).click();
  await expect(inSection(1)).toHaveCount(2);
  await tasks(a).filter({ hasText: 'Loose end' }).click({ button: 'right' });
  // (Under More since xwLID0Cr)
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Move to section' }).click();
  await a.getByRole('menuitem', { name: 'Home' }).click();
  await expect(inSection(2)).toHaveText(['Loose end']);
  // Dropped on Completed, a task is checked off.
  await tasks(a).filter({ hasText: 'Book flights' }).getByTestId('task-title').hover();
  await a.mouse.down();
  await a.mouse.move(trip.x + 60, trip.y + 60, { steps: 5 });
  const drop = (await a.getByTestId('complete-drop').boundingBox())!;
  await a.mouse.move(drop.x + 60, drop.y + drop.height / 2, { steps: 10 });
  await a.mouse.up();
  await expect(inSection(1)).toHaveText(['Groceries']);
  await a.getByTestId('done-filter-chip').click();
  const booked = tasks(a).filter({ hasText: 'Book' });
  await expect(booked.getByRole('checkbox')).toBeChecked();
  await booked.getByRole('checkbox').click();
  // Round to off: in a Completed section, then hidden.
  await a.getByTestId('done-filter-chip').click();
  await a.getByTestId('done-filter-chip').click();
  await expect(inSection(1)).toHaveCount(2);

  // Deleting the section keeps its tasks; Undo brings it back with them.
  await sections.filter({ hasText: 'Trip' }).getByRole('button', { name: 'Section menu' }).click();
  await a.getByRole('menuitem', { name: 'Delete section' }).click();
  await expect(a.getByTestId('section-name')).toHaveText(['Home']);
  await expect(tasks(a)).toHaveCount(3);
  await toast(a, 'Section deleted').getByRole('button', { name: 'Undo' }).click();
  await expect(inSection(1)).toHaveCount(2);

  await ctx.close();
});

test("a view not grouped by section shows each task's section beside its title", async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-section-prop-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: ['Loose end', { title: 'Book flights', section: 'Trip' }],
      }),
    ),
  );
  // Grouped by section, the heading says it.
  await expect(a.getByTestId('task-section')).toHaveCount(0);

  await viewOptions(a);
  await viewChoice(a, 'Group', 'None');
  await a.keyboard.press('Escape');
  await expect(tasks(a).filter({ hasText: 'Book flights' }).getByTestId('task-section')).toHaveText(
    'Trip',
  );
  await expect(tasks(a).filter({ hasText: 'Loose end' }).getByTestId('task-section')).toHaveCount(
    0,
  );
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/row.png` });

  // Views across lists show it too; grouped by list, the heading names the list, not the section.
  await openHidden(a, 'anytime');
  const flights = tasks(a).filter({ hasText: 'Book flights' });
  await expect(flights.getByTestId('task-section')).toHaveText('Trip');
  await viewOptions(a);
  await viewChoice(a, 'Group', 'List');
  await a.keyboard.press('Escape');
  await expect(flights.getByTestId('task-list')).toHaveCount(0);
  await expect(flights.getByTestId('task-section')).toHaveText('Trip');
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/anytime.png` });
  await ctx.close();
});

test("desktop: a section's Add a task and N over a task write a new task in place", async ({
  browser,
}) => {
  // (With motion: it checks an animation.)
  const ctx = await browser.newContext(withMotion);
  const a = await ctx.newPage();
  await setUp(a, `e2e-section-add-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: ['Loose end', { title: 'Pack', section: 'Trip' }],
      }),
    ),
  );
  const trip = a.getByTestId('section-tasks').nth(1).getByTestId('task-title');
  await expect(trip).toHaveText(['Pack']);

  // One Add a task shows at a time: the section's while it's hovered, else the one of the tasks
  // without a section, while the pointer is over the list (brA9mCfX). Both keep their room. (The
  // rows fade as a whole: `row` is the section's.)
  const plus = a.getByRole('button', { name: 'Add a task to Trip' });
  const row = a.locator('main [data-add-row]', { has: plus });
  const loose = a.locator('main [data-add-row][data-fallback]');
  await a.mouse.move(5, 5);
  await expect(row).toHaveCSS('opacity', '0');
  await expect(loose).toHaveCSS('opacity', '0');
  await a.getByTestId('task-title').filter({ hasText: 'Loose end' }).hover();
  await expect(row).toHaveCSS('opacity', '0');
  await expect(loose).toHaveCSS('opacity', '1');
  await a.getByTestId('section-name').hover();
  await expect(row).toHaveCSS('opacity', '1');
  await expect(loose).toHaveCSS('opacity', '0');

  // It opens a new task in place at the end of the section, title focused; Enter adds it.
  await plus.click();
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  // Meanwhile it's hidden, in its room (9cy4QWb8)
  await expect(plus).toBeHidden();
  await a.keyboard.type('Book flights');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(trip).toHaveText(['Pack', 'Book flights']);
  await expect(plus).toBeVisible();

  // Ticked off while it's written, it stays open; once added, it's with the completed ones.
  await plus.click();
  await a.keyboard.type('Paid the deposit');
  await card.getByRole('checkbox', { name: 'Mark as done' }).click();
  await expect(card.getByRole('checkbox', { name: 'Mark as not done' })).toBeChecked();
  await expect(card).toHaveCount(1);
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(trip).toHaveText(['Pack', 'Book flights']);
  await expect(a.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);

  // N over a task: a new one right below it. Escape throws it away.
  await a.getByTestId('task-title').filter({ hasText: 'Book flights' }).hover();
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Never mind');
  // It folds away rather than vanishing (once it has unfolded: focused, it may still be growing).
  await settled(a);
  const fold = await frames(a, '[data-testid=new-task-card]', () => a.keyboard.press('Escape'));
  // Less than half its height on the way, or no frame drawn for half the fold's 240 ms: a busy
  // runner drew a frame at its start and the next only once it was gone (bX2Xckz4). That can be the
  // only frame it was there on, so their number says nothing; vanishing at once, it'd be gone
  // a frame later, which seenMidway doesn't take.
  expect(fold.length, 'frames with the card').toBeGreaterThan(0);
  const half = fold[0]!.height / 2;
  expect(
    seenMidway(fold, (f) => f.height < half, 120),
    JSON.stringify(fold),
  ).toBe(true);
  await expect(card).toHaveCount(0);
  await expect(trip).toHaveText(['Pack', 'Book flights']);

  // N over a section's heading: a new task card at the end of that section (ZxXsCbuv). What was
  // thrown away is kept: it starts with that, until its chip starts it empty.
  await a.getByTestId('section-name').hover();
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toBeFocused();
  {
    // (Measured once the card has opened and the rows below have made room.)
    await settled(a);
    const [c, last] = await Promise.all([card.boundingBox(), trip.last().boundingBox()]);
    expect(c!.y).toBeGreaterThan(last!.y);
  }
  await expect(card.getByLabel('Title')).toHaveValue('Never mind');
  await card.getByTestId('draft-restored').click();
  await expect(card.getByLabel('Title')).toHaveValue('');
  await expect(card.getByTestId('draft-restored')).toHaveCount(0);
  await card.getByLabel('Title').click({ position: { x: 6, y: 8 } });
  await a.keyboard.type('Top of the section');
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(trip).toHaveText(['Pack', 'Book flights']);
  // Its trash button throws it away for good.
  await a.getByTestId('section-name').hover();
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toHaveValue('Top of the section');
  await deleteFromDetail(card);
  await expect(card).toHaveCount(0);

  // A click outside adds what's written.
  await a.getByTestId('task-title').filter({ hasText: 'Book flights' }).hover();
  await a.keyboard.press('t');
  await a.keyboard.type('Pick a hotel');
  await a.getByRole('main').getByRole('heading').first().click();
  await expect(card).toHaveCount(0);
  await expect(trip).toHaveText(['Pack', 'Book flights', 'Pick a hotel']);

  // So does a click on another task, which opens nothing else.
  await a.getByTestId('task-title').filter({ hasText: 'Book flights' }).hover();
  await a.keyboard.press('t');
  await a.keyboard.type('Rent a car');
  await a.getByTestId('task-title').filter({ hasText: 'Pack' }).click();
  await expect(card).toHaveCount(0);
  await expect(trip).toHaveText(['Pack', 'Book flights', 'Rent a car', 'Pick a hotel']);
  await expect(tasks(a).filter({ hasText: 'Pack' })).not.toHaveAttribute('data-selected');
  await expect(a.getByTestId('detail-panel').getByRole('textbox', { name: 'Title' })).toHaveCount(
    0,
  );

  // N elsewhere: the card at the end of the tasks without a section, above the sections.
  await a.mouse.move(5, 5);
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toBeFocused();
  await settled(a);
  {
    const looseEnd = a.getByTestId('section-tasks').first().getByTestId('task-title').last();
    const [c, end, first] = await Promise.all([
      card.boundingBox(),
      looseEnd.boundingBox(),
      trip.first().boundingBox(),
    ]);
    expect(c!.y).toBeGreaterThan(end!.y);
    expect(c!.y).toBeLessThan(first!.y);
  }
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  // The Add a task of the tasks without a section: at their end.
  await loose.getByTestId('add-row-task').click();
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('From the row');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(a.getByTestId('section-tasks').first().getByTestId('task-title')).toHaveText([
    'Loose end',
    'From the row',
  ]);

  // Move to: a list with sections opens a menu of them.
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Errands');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await a.getByTestId('list').filter({ hasText: 'Project' }).click();
  await tasks(a).filter({ hasText: 'Loose end' }).click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Move to', exact: true }).click();
  await a.getByTestId('move-list').filter({ hasText: 'Project' }).click();
  await a.getByTestId('move-section').filter({ hasText: 'Trip' }).click();
  await expect(trip).toHaveCount(5);
  await expect(trip.filter({ hasText: 'Loose end' })).toHaveCount(1);
  // Within its list as to another: Undo says where it went, and offers to show it there.
  await expect(a.getByTestId('undo-dock')).toContainText('Moved to Trip');
  await expect(a.getByTestId('undo-show')).toBeVisible();
  // Again: its list comes first with its sections, plain lines under its name that start where
  // the name does (GbL1FWbG), above a hairline, the one it's in checked.
  await trip.filter({ hasText: 'Loose end' }).click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Move to', exact: true }).click();
  const near = a.getByTestId('move-near');
  await expect(a.getByTestId('move-near-list')).toHaveText('Project');
  await expect(near).toHaveText(['Trip']);
  // (Only the check: no section icon.)
  await expect(near.locator('svg')).toHaveCount(1);
  // (Both in one frame: the menu may still be growing open, and each moves with it.)
  const [listLeft, nearLeft] = await a
    .locator(':is([data-testid=move-near-list], [data-testid=move-near]) span.truncate')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
  expect(nearLeft).toBeCloseTo(listLeft!, 0);
  await expect(a.getByRole('menu').last().getByRole('separator')).toHaveCount(1);
  await a.screenshot({ path: test.info().outputPath('move-menu-near.png') });
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');

  // Open in the side panel, moved out of its section with the Move button: it stays in its list,
  // so it stays open (yP1ir6Yy).
  await trip.filter({ hasText: 'Loose end' }).click();
  const detail = a.getByTestId('task-detail');
  await expect(detail).toBeVisible();
  await detail.getByTestId('detail-place').click();
  await a.getByTestId('move-menu').getByTestId('move-list').filter({ hasText: 'Project' }).click();
  await a.getByTestId('move-target').filter({ hasText: 'Project' }).click();
  await expect(trip.filter({ hasText: 'Loose end' })).toHaveCount(0);
  await expect(detail.getByLabel('Title')).toHaveValue('Loose end');
  await expect(a.getByTestId('undo-dock')).toContainText('Moved to No section');

  await ctx.close();
});

// @feature:tasks.move
test('a task dragged onto a list in the sidebar moves there', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-drop-on-list-${Date.now()}`);
  const lists = a.getByTestId('list');
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Work');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await lists.filter({ hasText: 'Inbox' }).click();
  for (const t of ['Go to work', 'Stay']) {
    await addTask(a, t);
  }
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Go to work', 'Stay']);

  await tasks(a).filter({ hasText: 'Go to work' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const work = (await lists.filter({ hasText: 'Work' }).boundingBox())!;
  await a.mouse.move(work.x + work.width / 2, work.y + work.height / 2, { steps: 12 });
  // The list it would go to is lit.
  await expect(lists.filter({ hasText: 'Work' })).toHaveAttribute('data-drop-target', '');
  await a.mouse.up();
  await expect(lists.filter({ hasText: 'Work' })).not.toHaveAttribute('data-drop-target');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Stay']);
  await expect(toast(a, 'Moved to Work')).toBeVisible();
  await lists.filter({ hasText: 'Work' }).click();
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Go to work']);
  await ctx.close();
});

// @feature:onboarding.empty-states
test('an empty list offers what to start with: a new task right there, a section, the board', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-empty-${Date.now()}`);
  const empty = a.getByTestId('empty-list');
  await expect(empty).toBeVisible();
  await expect(empty.getByTestId('empty-new-task')).toContainText('N');
  // The Inbox has no sections: none to add here.
  await expect(empty.getByTestId('empty-add-section')).toHaveCount(0);

  // New task writes it in place: its place in the list, its card over it.
  await empty.getByTestId('empty-new-task').click();
  await expect(a.getByRole('main').getByTestId('new-task-place')).toHaveCount(1);
  const card = a.getByTestId('new-task-card');
  await expect(card).toBeVisible();
  await a.keyboard.type('First one');
  await a.keyboard.press('Enter');
  await expect(tasks(a).filter({ hasText: 'First one' })).toBeVisible();
  await expect(empty).toHaveCount(0);

  // Everything done is empty too; completed tasks shown stay below the empty state.
  const first = tasks(a).filter({ hasText: 'First one' });
  await first.getByRole('checkbox').click();
  await expect(first).toHaveCount(0);
  await expect(empty).toBeVisible();
  const chip = a.getByTestId('done-filter-chip');
  const below = async () => {
    await expect(empty).toBeVisible();
    // (Switching where they show, the leaving row goes while the new one comes.)
    await expect(first).toHaveCount(1);
    await expect(first.getByRole('checkbox')).toBeChecked();
    expect((await first.boundingBox())!.y).toBeGreaterThan((await empty.boundingBox())!.y);
  };
  await chip.click();
  await below();
  await chip.click();
  await expect(a.getByTestId('completed-list').getByTestId('task-title')).toHaveText(['First one']);
  await below();
  // Open again: not empty.
  await first.getByRole('checkbox').click();
  await expect(empty).toHaveCount(0);
  await ctx.close();
});

/** The open list exported from its menu (`item`: Export as JSON or CSV): the file's name and text */
async function exportList(page: Page, item: string) {
  await page.getByRole('button', { name: 'List menu' }).last().click();
  await page.getByRole('menuitem', { name: 'Copy & export' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: item }).click();
  const d = await download;
  const path = await d.path();
  const { readFile } = await import('node:fs/promises');
  return { name: d.suggestedFilename(), text: await readFile(path, 'utf8') };
}

// @feature:lists.export @feature:backup.export-json
test('export: a list as JSON and CSV, everything from Settings', async ({ page }) => {
  await setUp(page, `e2e-export-${Date.now()}`);
  await newList(page);
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Trip, 2026');
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trip, 2026');
  for (const title of ['Pack bags', 'Book hotel']) {
    await addTask(page, title);
    await expect(tasks(page).filter({ hasText: title })).toBeVisible();
  }

  const exportAs = (item: string) => exportList(page, item);

  const json = await exportAs('Export as JSON');
  expect(json.name).toMatch(/^Trip, 2026-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(json.text);
  expect(data).toMatchObject({ format: 'ensydo-export', version: 1, scope: 'list' });
  expect(data.exportedAt).toBeTruthy();
  expect(data.lists[0].name).toBe('Trip, 2026');
  expect(data.lists[0].tasks.map((t: { title: string }) => t.title).sort()).toEqual([
    'Book hotel',
    'Pack bags',
  ]);

  const csv = await exportAs('Export as CSV');
  expect(csv.name).toMatch(/\.csv$/);
  expect(csv.text).toContain('"Trip, 2026"');
  expect(csv.text).toContain('Pack bags');
  expect(csv.text.split('\r\n')[0]).toContain('Title');

  await openSettings(page);
  await settingsTab(page, 'Backup & export');
  const download = page.waitForEvent('download');
  await page.getByTestId('export-all').click();
  const all = JSON.parse(
    await (await import('node:fs/promises')).readFile(await (await download).path(), 'utf8'),
  );
  expect(all.scope).toBe('all');
  expect(all.lists.map((l: { name: string }) => l.name)).toContain('Trip, 2026');
});

// @feature:lists.export
test('export: a list has its tasks completed long ago too', async ({ page }) => {
  // Completed more than 30 days ago: the list's view doesn't read those until asked (cold).
  const longAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
  await setUp(page, `e2e-export-old-${Date.now()}`, async (s) => {
    s.open(
      await s.list('Moved house', {
        tasks: ['Hang the pictures', { title: 'Sign the lease', completedAt: longAgo }],
      }),
    );
  });
  await expect(tasks(page).filter({ hasText: 'Hang the pictures' })).toBeVisible();

  const json = JSON.parse((await exportList(page, 'Export as JSON')).text);
  expect(json.lists[0].tasks.map((t: { title: string }) => t.title).sort()).toEqual([
    'Hang the pictures',
    'Sign the lease',
  ]);
  expect(
    json.lists[0].tasks.find((t: { title: string }) => t.title === 'Sign the lease'),
  ).toMatchObject({ completed: true, completedAt: longAgo });
  const csv = (await exportList(page, 'Export as CSV')).text;
  expect(csv).toContain('Hang the pictures');
  expect(csv).toContain('Sign the lease');
});

// @feature:views.saved-filters
test('sidebar: a saved filter shows only the matching tasks, can be edited and deleted', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-filter-${Date.now()}`);
  const add = async (title: string, shown: string) => {
    await addTask(a, title);
    await expect(tasks(a).filter({ hasText: shown })).toBeVisible();
  };
  await add('Call Bob #work !high', 'Call Bob');
  await add('Email Ann #work', 'Email Ann');
  await add('Buy milk #home !high', 'Buy milk');

  // No filter yet: no section, but New ▾ makes one.
  await expect(a.getByTestId('saved-filters')).toHaveCount(0);
  await a.getByTestId('sidebar-new').click();
  await a.getByTestId('new-filter').click();
  const dialog = a.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('Urgent work');
  await dialog.getByRole('button', { name: 'work', exact: true }).click();
  await dialog.getByRole('button', { name: 'High', exact: true }).click();
  await dialog.getByTestId('filter-save').click();

  // It opens right away, with its own URL, and lists in the sidebar under the smart views.
  const heading = a.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Urgent work');
  await expect(a).toHaveURL(/\/f\/[0-9A-Za-z]{8}$/);
  await expect(tasks(a)).toHaveCount(1);
  await expect(tasks(a).first()).toContainText('Call Bob');
  const item = a.getByTestId('saved-filter').filter({ hasText: 'Urgent work' });
  await expect(item).toHaveCount(1);
  await expect(item.getByRole('link', { name: 'Urgent work' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // The heading folds the filters away (and back); its + makes another one.
  await a.getByTestId('filters-fold').click();
  await expect(a.getByTestId('filters-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect(item).toHaveCount(0);
  await a.getByTestId('filters-fold').click();
  await expect(item).toHaveCount(1);
  await a.getByTestId('filters-fold').hover();
  await a.getByTestId('filters-new').click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('');
  await a.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Edit: any priority now, so both tasks tagged work show.
  await a.getByTestId('filter-header-menu').click();
  await a.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Urgent work');
  await dialog.getByRole('button', { name: 'High', exact: true }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Work');
  await dialog.getByTestId('filter-save').click();
  await expect(heading).toHaveText('Work');
  await expect(tasks(a)).toHaveCount(2);
  await expect(tasks(a).filter({ hasText: 'Buy milk' })).toHaveCount(0);

  // Assignee chips go round when chosen again (32dNbc5z): Unassigned, then Assigned (somebody's:
  // none here); Me, then Not me (all of them here, nobody's).
  const edit = async () => {
    await a.getByTestId('filter-header-menu').click();
    await a.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  };
  const pill = (name: string) => dialog.getByTestId('filter-assignee').filter({ hasText: name });
  await edit();
  await pill('Unassigned').click();
  await pill('Unassigned').click();
  await expect(pill('Assigned')).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByTestId('filter-save').click();
  await expect(tasks(a)).toHaveCount(0);
  await edit();
  await pill('Assigned').click();
  await expect(pill('Unassigned')).toHaveAttribute('aria-pressed', 'false');
  await pill('Me').click();
  await pill('Me').click();
  await dialog.getByTestId('filter-save').click();
  await expect(tasks(a)).toHaveCount(2);
  await edit();
  await expect(pill('Not me')).toHaveAttribute('aria-pressed', 'true');
  await a.keyboard.press('Escape');

  // The sidebar's Inbox still has all three.
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(tasks(a)).toHaveCount(3);

  // Delete from the sidebar's menu: the filter is gone, with Undo.
  await a.getByTestId('saved-filter').filter({ hasText: 'Work' }).click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(a.getByTestId('saved-filter')).toHaveCount(0);
  await expect(toast(a, 'Filter "Work" deleted')).toBeVisible();
  await toast(a, 'Filter "Work" deleted').getByRole('button', { name: 'Undo' }).click();
  await expect(a.getByTestId('saved-filter')).toHaveCount(1);
});

test('desktop: the header’s + Task adds a task in one click, its arrow a note, a habit or a section, with their keys, the cursor in what it opened', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-add-menu-${Date.now()}`, async (s) => s.open(await s.list('Home')));
  const add = a.getByTestId('header-add');
  await expect(add).toHaveText('Task');
  await expect(add).toHaveAccessibleName('New task');
  await a.getByRole('button', { name: 'Add something else' }).click();
  const menu = a.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText([/Note\s*N/, /Routine\s*H/, /Section\s*S/]);
  // (Section: in a list grouped by section, the default.)
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // A task, one click: its card at the end, typed into straight away (iiHhNgwE).
  await add.click();
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Call plumber');
  await a.keyboard.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Call plumber' })).toHaveCount(1);
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  // A note, the same.
  await headerAdd(a, 'note');
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Door code');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  await expect(tasks(a).filter({ hasText: 'Door code' }).getByTestId('note-icon')).toBeVisible();
  // A habit: New habit over the list, going into it, its name typed straight away.
  await headerAdd(a, 'habit');
  const editor = a.getByTestId('habit-editor');
  await expect(editor.getByTestId('habit-row-list')).toContainText('Home');
  await expect(editor.getByLabel('Name', { exact: true })).toBeFocused();
  await a.keyboard.type('Stretch');
  await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('Stretch');
  await ctx.close();
});

// @feature:sections.manage @feature:views.completed-toggle
test('desktop: the header + adds a section at the end; Completed in the filter bar shows done tasks where they were', async ({
  browser,
}) => {
  // (Wide, without the side panel.)
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 800 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await setUp(a, `e2e-sparse-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  for (const name of ['Shell', 'Roof']) {
    await headerAdd(a, 'section');
    await a.getByLabel('Section name').fill(name);
    await a.getByLabel('Section name').press('Enter');
  }
  await expect(a.getByTestId('section-name')).toHaveText(['Shell', 'Roof']);

  // A section's Add a task adds at its end.
  const shell = a.getByTestId('section-tasks').nth(1).getByTestId('task-title');
  for (const title of ['Hire engineer', 'Permit', 'Order bricks']) {
    await a.getByTestId('section-name').filter({ hasText: 'Shell' }).hover();
    await a.getByRole('button', { name: 'Add a task to Shell' }).click();
    // The card just added may still be shrinking into its row (data-closing).
    const card = a.locator('[data-testid=new-task-card]:not([data-closing])');
    await card.getByLabel('Title').fill(title);
    await card.getByLabel('Title').press('Enter');
  }
  await expect(shell).toHaveText(['Hire engineer', 'Permit', 'Order bricks']);

  // Done, it leaves the list; the filter bar counts it.
  await tasks(a).filter({ hasText: 'Permit' }).getByRole('checkbox').click();
  await expect(shell).toHaveText(['Hire engineer', 'Order bricks']);
  const chip = a.getByTestId('done-filter-chip');
  await expect(chip).toHaveText(/Completed\s*1/);
  // Chosen: back in its place, ticked; again: in a Completed section at the end; again: gone.
  await chip.click();
  await expect(shell).toHaveText(['Hire engineer', 'Permit', 'Order bricks']);
  await expect(tasks(a).filter({ hasText: 'Permit' }).getByRole('checkbox')).toBeChecked();
  await expect(a.getByTestId('completed-section')).toHaveCount(0);
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(shell).toHaveText(['Hire engineer', 'Order bricks']);
  await expect(a.getByTestId('completed-list').getByTestId('task-title')).toHaveText(['Permit']);
  // Kept after a reload (synced), once it's stored.
  await reload(a);
  await expect(a.getByTestId('completed-list').getByTestId('task-title')).toHaveText(['Permit']);
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(a.getByTestId('completed-section')).toHaveCount(0);
  await expect(shell).toHaveText(['Hire engineer', 'Order bricks']);
  await ctx.close();
});

// The sections' outline in the margin (B6UPcQs4), back in the islands' centred list (SIUCvLNl).
// @feature:sections.jump-outline
test('desktop: the sections outline in the margin: names with room, ticks with less, none without; a click glides there (back after the islands, SIUCvLNl)', async ({
  browser,
}) => {
  // (B6UPcQs4. Short, so the list scrolls; no side panel, which takes the margin's room.)
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 520 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  const sections = Array.from({ length: 12 }, (_, i) =>
    i === 3 ? 'Things to sort out with the landlord' : `Section ${i + 1}`,
  );
  await setUp(a, `e2e-outline-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections,
        tasks: sections.flatMap((section, i) =>
          [1, 2, 3].map((n) => ({ title: `Task ${i + 1}.${n}`, section })),
        ),
      }),
    ),
  );
  const outline = a.getByTestId('section-outline');
  const items = outline.locator('[data-outline-id]');
  const list = a.locator('main .overflow-y-auto').filter({ has: a.getByTestId('task').first() });
  const headerSection = a.locator('main header').getByTestId('header-section');
  await expect(outline).toHaveAttribute('data-form', 'names');
  await expect(items).toHaveCount(12);
  // A long name is cut after 22 characters, its whole name in the tooltip.
  await expect(items.nth(3)).toHaveText('Things to sort out wi…');
  await expect(items.nth(3)).toHaveAttribute('title', 'Things to sort out with the landlord');
  // In the margin left of the tasks, room between them, the names 27 px apart.
  const place = async () =>
    a.evaluate(() => {
      const nav = document.querySelector('[data-testid=section-outline]')!.getBoundingClientRect();
      const row = document.querySelector('[data-testid=task]')!.getBoundingClientRect();
      const scroller = document.querySelector('[data-testid=task]')!.closest('.overflow-y-auto')!;
      const box = scroller.getBoundingClientRect();
      // (Its top from where the view starts: below the glass header.)
      const view = box.top + (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
      const tops = [...document.querySelectorAll('[data-outline-id]')].map(
        (b) => b.getBoundingClientRect().top,
      );
      // (The sidebar's island, at the window's left: the outline stays clear of it.)
      const island = document
        .querySelector('[data-slot=sidebar-container][data-probe=sidebar]')
        ?.getBoundingClientRect();
      return {
        gap: row.left - nav.right,
        edge: nav.left - box.left,
        clear: nav.left - (island?.right ?? 0),
        top: nav.top - view,
        tops,
      };
    });
  const at = await place();
  expect(at.clear).toBeGreaterThanOrEqual(16);
  expect(at.gap).toBeGreaterThanOrEqual(48);
  expect(at.edge).toBeGreaterThanOrEqual(32);
  expect(at.tops[1]! - at.tops[0]!).toBe(27);
  // The section in view in the list's colour; a click glides the list there, and the outline
  // stays at the list's top.
  await expect(items.first()).toHaveAttribute('aria-current', 'location');
  await items.nth(8).click();
  await expect(items.nth(8)).toHaveAttribute('aria-current', 'location');
  const headingTop = (name: string) =>
    a
      .getByTestId('section-name')
      .filter({ hasText: name })
      .evaluate((el) => {
        // (From where the view starts: below the glass header.)
        const list = el.closest('.overflow-y-auto')!;
        const view =
          list.getBoundingClientRect().top +
          (parseFloat(getComputedStyle(list).scrollPaddingTop) || 0);
        return Math.round(el.getBoundingClientRect().top - view);
      });
  await expect.poll(() => headingTop('Section 9')).toBeLessThan(40);
  expect(await headingTop('Section 9')).toBeGreaterThanOrEqual(0);
  // (Stuck 12 px down, give or take a pixel of the list's own edge.)
  expect(Math.abs((await place()).top - 12)).toBeLessThanOrEqual(1.5);
  // Nothing sticks over the tasks, and the header doesn't name the section: the outline does.
  await expect(list.locator('[data-sticky-heading], [data-sticky-top]')).toHaveCount(0);
  await expect(headerSection).toHaveCount(0);

  // Narrower: the form follows the room in the margin, names, then ticks, then nothing.
  const seen: string[] = [];
  let ticksAt = 0;
  for (let width = 1700; width >= 800; width -= 50) {
    await a.setViewportSize({ width, height: 520 });
    let shown = '';
    await expect
      .poll(async () => {
        const { room, form } = await a.evaluate(() => {
          const anchor = document.querySelector('[data-testid=section-outline-anchor]')!;
          const box = anchor.closest('.overflow-y-auto')!.getBoundingClientRect();
          const form =
            document.querySelector('[data-testid=section-outline]')?.getAttribute('data-form') ??
            'none';
          return { room: Math.round(anchor.getBoundingClientRect().left - box.left), form };
        });
        const want = room >= 48 + 150 + 32 ? 'names' : room >= 32 + 20 + 24 ? 'ticks' : 'none';
        shown = form;
        return form === want || `${form} at ${room} px, ${want} expected`;
      })
      .toBe(true);
    if (seen.at(-1) !== shown) seen.push(shown);
    if (shown === 'ticks' && !ticksAt) ticksAt = width;
  }
  expect(seen).toEqual(['names', 'ticks', 'none']);

  // Ticks: 14 px apart, their names beside them on hover; one picked glides the list there.
  await a.setViewportSize({ width: ticksAt, height: 520 });
  await expect(outline).toHaveAttribute('data-form', 'ticks');
  const ticks = await place();
  expect(ticks.tops[1]! - ticks.tops[0]!).toBe(14);
  await expect(items.nth(1)).toHaveAccessibleName('Section 2');
  const names = a.getByTestId('section-outline-names');
  await expect(names).toBeHidden();
  await items.first().hover();
  await expect(names).toBeVisible();
  await names.getByRole('button', { name: 'Section 3' }).click();
  await expect(items.nth(2)).toHaveAttribute('aria-current', 'location');
  await expect.poll(() => headingTop('Section 3')).toBeLessThan(40);

  // Without the names beside it, the header names the section in view, with a menu to jump.
  await expect(headerSection).toContainText('Section 3');
  await headerSection.click();
  await a.getByRole('menuitem', { name: 'Section 7' }).click();
  await expect.poll(() => headingTop('Section 7')).toBeLessThan(40);
  await expect(headerSection).toContainText('Section 7');
  // Back at the top, it goes: the first heading is in sight.
  await list.evaluate((el) => (el.scrollTop = 0));
  await expect(headerSection).toHaveCount(0);
  await ctx.close();
});

// Without the room for its names, the header names the section in view, below.

for (const [form, viewport, details] of [
  ['desktop, Task details beside', { width: 1800, height: 1015 }, 'panel'],
] as const)
  test(`${form}: scrolled past the first section, the header names the one in view and jumps to another`, async ({
    browser,
  }) => {
    // (B6UPcQs4: on a Mac. The side panel leaves the margin room for ticks only: the header
    // names the section. Phones don't: their header keeps the list's title, gJnCcgLc.)
    const ctx = await browser.newContext({ viewport });
    const a = await ctx.newPage();
    await a.addInitScript(
      (d) => localStorage.setItem('ensydo:task-details', JSON.stringify(d)),
      details,
    );
    const sections = ['Backlog', 'Todo', 'Doing', 'Review', 'Waiting'];
    await setUp(a, `e2e-header-section-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Project', {
          sections,
          tasks: [
            'Loose end',
            ...sections.flatMap((section) =>
              Array.from({ length: 10 }, (_, n) => ({ title: `${section} ${n + 1}`, section })),
            ),
          ],
        }),
      ),
    );
    const list = a.locator('main .overflow-y-auto').filter({ has: a.getByTestId('task').first() });
    const headerSection = a.locator('main header').getByTestId('header-section');
    const headingTop = (name: string) =>
      a
        .getByTestId('section-name')
        .filter({ hasText: name })
        .evaluate((el) => {
          // (From where the view starts: below the glass header.)
          const list = el.closest('.overflow-y-auto')!;
          const view =
            list.getBoundingClientRect().top +
            (parseFloat(getComputedStyle(list).scrollPaddingTop) || 0);
          return Math.round(el.getBoundingClientRect().top - view);
        });
    await expect(a.getByTestId('task').first()).toBeVisible();
    // (No names in the margin: beside the panel no room for them.)
    await expect(a.locator('[data-testid=section-outline][data-form=names]')).toHaveCount(0);
    // At the top, the first heading in sight: nothing in the header.
    await expect(headerSection).toHaveCount(0);
    // Scrolled into Doing: the header says so. (Once the list has all its rows, they come in
    // batches: before, the scroll stopped at the end of those there, with Doing not reached.)
    await expect(a.getByTestId('task')).toHaveCount(1 + 10 * sections.length);
    const doing = await headingTop('Doing');
    await list.evaluate((el, by) => el.scrollBy(0, by), doing + 60);
    await expect(headerSection).toContainText('Doing');
    // Its menu has all of them; one picked, the list goes there and the header follows.
    await headerSection.click();
    await expect(a.getByRole('menuitem')).toHaveText(sections);
    await a.getByRole('menuitem', { name: 'Todo' }).click();
    // (Todo is above: before the glide its heading is out of sight, far less than 60 too, so
    // both ends are waited for, bfn1Sr2G.)
    await expect
      .poll(async () => {
        const top = await headingTop('Todo');
        return top >= 0 && top < 60 ? 'in view' : top;
      })
      .toBe('in view');
    await expect(headerSection).toContainText('Todo');
    // Back at the top, it goes.
    await list.evaluate((el) => (el.scrollTop = 0));
    await expect(headerSection).toHaveCount(0);
    await ctx.close();
  });

// @feature:views.jump-menu
test('the list grows below without a scroll: the header names the section in view (AGvzrtMO)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const a = await ctx.newPage();
  const sections = ['Backlog', 'Todo', 'Doing', 'Review'];
  await setUp(a, `e2e-header-grows-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections,
        tasks: sections.flatMap((section) =>
          Array.from({ length: section === 'Review' ? 12 : 10 }, (_, n) => ({
            title: `${section} ${n + 1}`,
            section,
          })),
        ),
      }),
    ),
  );
  await expect(a.getByTestId('task')).toHaveCount(42);
  // At the end, the last section whose heading is in the list's upper half counts.
  const list = a.locator('main .overflow-y-auto').filter({ has: a.getByTestId('task').first() });
  const headerSection = a.locator('main header').getByTestId('header-section');
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(headerSection).toContainText('Review');
  // More below it (as rows still being built, or synced in): no longer the end, so the section
  // at the top counts again. It said Review until the next scroll.
  await a
    .locator('[data-section-id]')
    .last()
    .evaluate((el) => {
      el.style.paddingBottom = '600px';
    });
  await expect(headerSection).toContainText('Doing');
  await ctx.close();
});

// @feature:views.jump-menu
test('on a phone the pill grows a row naming the section under it, a menu to jump (3KkysFsI)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true });
  const a = await ctx.newPage();
  const sections = ['Backlog', 'Todo', 'Doing'];
  await setUp(a, `e2e-island-section-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections,
        tasks: [
          'Loose end',
          ...sections.flatMap((section) =>
            Array.from({ length: 30 }, (_, n) => ({ title: `${section} ${n + 1}`, section })),
          ),
        ],
      }),
    ),
  );
  const list = a.locator('main .overflow-y-auto').filter({ has: a.getByTestId('task').first() });
  const row = a.locator('main header [data-islands-section]');
  const button = a.getByTestId('island-section');
  await expect(a.getByTestId('task').first()).toBeVisible();
  // At the top: no section under the pill, the row folded away.
  await expect(row).toBeHidden();
  const top = (name: string) =>
    a
      .getByTestId('section-name')
      .filter({ hasText: name })
      .evaluate((el) => {
        const list = el.closest('.overflow-y-auto')!;
        const view =
          list.getBoundingClientRect().top +
          (parseFloat(getComputedStyle(list).scrollPaddingTop) || 0);
        return Math.round(el.getBoundingClientRect().top - view);
      });
  // Into Doing: the row names it, under the pill's title, inside the screen.
  // (Again until it holds: a long list may still be laying out its rows below.)
  await expect
    .poll(async () => {
      const at = await top('Doing');
      if (at > -60 || at < -120) await list.evaluate((el, by) => el.scrollBy(0, by), at + 80);
      return at;
    })
    .toBeLessThanOrEqual(-60);
  await expect(button).toBeVisible();
  await expect(button).toContainText('Doing');
  const [title, name] = await Promise.all([
    a.locator('main header [data-page-title]').boundingBox(),
    button.boundingBox(),
  ]);
  expect(name!.y).toBeGreaterThanOrEqual(title!.y + title!.height - 1);
  // Its menu: every section; one picked, the list goes there, its heading below the row.
  await button.click();
  await expect(a.getByTestId('island-section-menu').getByRole('menuitem')).toHaveText(sections);
  await a.getByRole('menuitem', { name: 'Todo' }).click();
  await expect(button).toContainText('Todo');
  // (Where the list came to rest: Todo's heading just below the row, not hidden under it.)
  const below = () =>
    Promise.all([
      row.boundingBox(),
      a.getByTestId('section-name').filter({ hasText: 'Todo' }).boundingBox(),
    ]).then(([r, h]) => Math.round(h!.y - (r!.y + r!.height)));
  let last = NaN;
  await expect
    .poll(async () => {
      const now = await below();
      const still = now === last;
      last = now;
      return still;
    })
    .toBe(true);
  expect(last).toBeGreaterThanOrEqual(-1);
  expect(last).toBeLessThan(40);
  // Back at the top, it folds away.
  await list.evaluate((el) => (el.scrollTop = 0));
  await expect(row).toBeHidden();
  await ctx.close();
  // A list that starts with a section: at rest there's no pill yet, so no row either.
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true });
  const b = await ctx2.newPage();
  await setUp(b, `e2e-island-section-first-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Sprint', {
        sections,
        tasks: sections.flatMap((section) =>
          Array.from({ length: 12 }, (_, n) => ({ title: `${section} ${n + 1}`, section })),
        ),
      }),
    ),
  );
  await expect(b.getByTestId('task').first()).toBeVisible();
  await expect(b.locator('main header [data-islands-section]')).toBeHidden();
  await ctx2.close();
  // On a desktop the header keeps its "Title › Section ▾": no row.
  const wide = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const d = await wide.newPage();
  await setUp(d, `e2e-island-section-wide-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { sections, tasks: ['Loose end'] })),
  );
  await expect(d.getByTestId('task').first()).toBeVisible();
  await expect(d.getByTestId('island-section')).toHaveCount(0);
  await wide.close();
});

test('a new section comes into view, in a long list and on a board', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 520 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-section-scroll-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', { tasks: Array.from({ length: 14 }, (_, i) => `Task ${14 - i}`) }),
    ),
  );
  await expect(tasks(a)).toHaveCount(14);
  await headerAdd(a, 'section');
  await expect(a.getByLabel('Section name')).toBeFocused();
  await expect(a.getByLabel('Section name')).toBeInViewport();
  await a.getByLabel('Section name').fill('Later');
  await a.getByLabel('Section name').press('Enter');

  // A board: the new column comes into view across.
  await setLayout(a, 'Board');
  for (const name of ['B', 'C', 'D', 'E', 'F']) {
    await headerAdd(a, 'section');
    await expect(a.getByLabel('Section name')).toBeInViewport();
    await a.getByLabel('Section name').fill(name);
    await a.getByLabel('Section name').press('Enter');
  }
  await ctx.close();
});

test('a folded section: Add a task on hover unfolds it for the new task; a link to a task in it unfolds it and opens the task', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-folded-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Holiday', {
        sections: ['Trip'],
        tasks: [{ title: 'Passport', section: 'Trip' }],
      }),
    ),
  );
  const trip = a.getByTestId('section-tasks').nth(1).getByTestId('task-title');
  await expect(trip).toHaveText(['Passport']);
  await trip.click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const link = a.url();
  await a.keyboard.press('Escape');

  // Desktop: folded, it still offers Add a task on hover, and unfolds for it.
  await a.getByRole('button', { name: 'Show or hide Trip' }).click();
  await expect(trip).toHaveCount(0);
  await a.getByTestId('section-name').filter({ hasText: 'Trip' }).hover();
  await a.getByRole('button', { name: 'Add a task to Trip' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').fill('Tickets');
  await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
  await expect(trip).toHaveText(['Passport', 'Tickets']);

  // Folded again, a link to a task in it unfolds it and opens the task.
  await a.keyboard.press('Escape');
  await a.getByRole('button', { name: 'Show or hide Trip' }).click();
  await expect(trip).toHaveCount(0);
  await a.goto('/today');
  await a.goto(link);
  await expect(trip).toHaveText(['Passport', 'Tickets']);
  await expect(a.getByTestId('task-detail').getByLabel('Title')).toHaveValue('Passport');
  await ctx.close();
});

test('a link to a completed task shows Completed and opens the task', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-done-link-${Date.now()}`, (s) => s.tasks(s.inbox, ['Already done']));
  const done = tasks(a).filter({ hasText: 'Already done' });
  await done.getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const link = a.url();
  await a.keyboard.press('Escape');
  await done.getByRole('checkbox').click();
  await expect(done).toHaveCount(0);
  await syncNow(a);

  // In place: from another view, and on a fresh start.
  for (const fresh of [false, true]) {
    if (fresh) {
      const b = await ctx.newPage();
      await b.goto(link);
      await expect(b.getByTestId('task-detail').getByLabel('Title')).toHaveValue('Already done');
      await expect(b.getByTestId('done-filter-chip')).toHaveAttribute('aria-pressed', 'true');
      await b.close();
      continue;
    }
    await a.goto('/today');
    await a.goto(link);
    await expect(done).toHaveCount(1);
    await expect(a.getByTestId('task-detail').getByLabel('Title')).toHaveValue('Already done');
  }
  await ctx.close();
});

test(
  'a section folded and unfolded at once keeps its rows in the layout',
  { tag: '@visual' },
  async ({ browser }) => {
    // The rows' outro was cut short by their coming back: Svelte sent no outroend, so they stayed
    // lifted out (absolute), taking no room, with the next heading laid over them (VKG1C5sL).
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await setUp(a, `e2e-refold-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Project', {
          sections: ['Trip', 'Later'],
          tasks: [
            { title: 'Passport', section: 'Trip' },
            { title: 'Tickets', section: 'Trip' },
            { title: 'Postcards', section: 'Later' },
          ],
        }),
      ),
    );
    const trip = a.getByTestId('section-tasks').nth(1).getByTestId('task');
    await expect(trip).toHaveCount(2);

    const toggle = a.getByRole('button', { name: 'Show or hide Trip' });
    await toggle.click();
    await toggle.click();
    await expect(trip).toHaveCount(2);
    await expect(a.locator('main [data-leaving-row]')).toHaveCount(0);
    const last = await trip.last().boundingBox();
    const later = await a.getByTestId('section-name').filter({ hasText: 'Later' }).boundingBox();
    expect(later!.y).toBeGreaterThanOrEqual(last!.y + last!.height - 1);
    await ctx.close();
  },
);

test("a pinned task doesn't show its section; deleting that section keeps it pinned (FPCGJqIc)", async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-pinned-section-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: ['Loose end', { title: 'Book flights', section: 'Trip' }],
      }),
    ),
  );
  const flights = tasks(a).filter({ hasText: 'Book flights' });
  await flights.click({ button: 'right' });
  await a.getByTestId('pin').click();
  const pinned = a.getByTestId('pinned-group');
  await expect(pinned.getByTestId('task-title')).toHaveText(['Book flights']);
  // In Pinned, not in Trip: no "Trip" beside it, here or across lists.
  await expect(flights.getByTestId('task-section')).toHaveCount(0);
  await openHidden(a, 'anytime');
  await expect(flights).toBeVisible();
  await expect(flights.getByTestId('task-section')).toHaveCount(0);
  await a.getByTestId('list').filter({ hasText: 'Project' }).click();

  // Its section deleted, it stays pinned; unpinned, it's a task without a section.
  await a
    .getByTestId('section')
    .filter({ hasText: 'Trip' })
    .getByRole('button', { name: 'Section menu' })
    .click();
  await a.getByRole('menuitem', { name: 'Delete section' }).click();
  await expect(a.getByTestId('section-name')).toHaveCount(0);
  await expect(pinned.getByTestId('task-title')).toHaveText(['Book flights']);
  await expect(flights.getByTestId('task-section')).toHaveCount(0);
  await flights.click({ button: 'right' });
  await a.getByTestId('pin').click();
  await expect(pinned).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(2);
  await viewOptions(a);
  await viewChoice(a, 'Group', 'None');
  await a.keyboard.press('Escape');
  await expect(flights.getByTestId('task-section')).toHaveCount(0);
  await ctx.close();
});

test('pinned: a pin by its name, loose tasks as far in as sectioned ones', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-pinned-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: ['Packing list', 'Loose end', { title: 'Book flights', section: 'Trip' }],
      }),
    ),
  );
  await tasks(a).filter({ hasText: 'Packing list' }).click({ button: 'right' });
  await a.getByTestId('pin').click();

  const pinned = a.getByTestId('pinned-group');
  const heading = pinned.getByTestId('group');
  await expect(heading).toContainText('Pinned');
  // A pin before the name.
  await expect(heading.locator('svg.lucide-pin')).toBeVisible();
  const shots = process.env.SHOTS;
  const shoot = async (name: string) => {
    await settled(a);
    if (shots) await a.screenshot({ path: `${shots}/${name}.png` });
  };

  const check = () =>
    expect(async () => {
      // The checkboxes line up: pinned, loose and sectioned tasks.
      const x = async (title: string) =>
        (await tasks(a).filter({ hasText: title }).getByRole('checkbox').boundingBox())!.x;
      const at = await x('Book flights');
      expect(await x('Packing list')).toBeCloseTo(at, 0);
      expect(await x('Loose end')).toBeCloseTo(at, 0);
      expect(await clippedEdges(a, 'main')).toEqual([]);
    }).toPass();
  await check();
  await shoot('desktop-light');
  await a.emulateMedia({ colorScheme: 'dark' });
  await shoot('desktop-dark');
  await a.emulateMedia({ colorScheme: 'light' });

  await a.setViewportSize({ width: 390, height: 800 });
  await a.reload();
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  await expect(heading).toBeVisible();
  await check();
  await shoot('phone-light');
  await a.emulateMedia({ colorScheme: 'dark' });
  await shoot('phone-dark');
  await ctx.close();
});

// @feature:views.completed-toggle
test('showing completed tasks is per list and kept (bxotNFbE)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-done-per-list-${Date.now()}`);
  const heading = a.getByRole('heading', { level: 1 });
  const chip = a.getByTestId('done-filter-chip');
  const titles = () => tasks(a).getByTestId('task-title');
  const listed = async (name: string) => {
    await a.getByTestId('list').filter({ hasText: name }).click();
    await expect(heading).toHaveText(name);
  };
  // Two lists with a completed task each.
  for (const name of ['Alpha', 'Beta']) {
    await inNewList(a, name);
    await addTask(a, `${name} done`);
    await addTask(a, `${name} open`);
    await tasks(a)
      .filter({ hasText: `${name} done` })
      .getByRole('checkbox')
      .click();
    await expect(titles()).toHaveText([`${name} open`]);
  }
  // Shown in Alpha...
  await listed('Alpha');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(titles()).toHaveText(['Alpha done', 'Alpha open']);
  // ...not in Beta...
  await listed('Beta');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(titles()).toHaveText(['Beta open']);
  // ...still in Alpha, and after a reload too.
  await listed('Alpha');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(titles()).toHaveText(['Alpha done', 'Alpha open']);
  await a.reload();
  await expect(heading).toHaveText('Alpha');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(titles()).toHaveText(['Alpha done', 'Alpha open']);
  await listed('Beta');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await ctx.close();
});
