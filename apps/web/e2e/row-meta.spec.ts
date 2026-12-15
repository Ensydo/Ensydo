import { expect, type Page } from '@playwright/test';
import { test, addTask, setUp, tasks } from './helpers';

const shot = (page: Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined;

// @feature:tasks.row-meta-menus
test("desktop: a row's date and tags open their menus there", async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-rowmeta-${Date.now()}`);
  await addTask(a, 'Plan trip tomorrow #travel');
  const row = tasks(a).filter({ hasText: 'Plan trip' });
  const detail = a.getByTestId('task-detail');

  // The date has an icon; the tag a dot and its name.
  await expect(row.getByTestId('due').locator('svg')).toHaveCount(1);
  await expect(row.getByTestId('task-tags')).toHaveText('travel');

  // The date: When, at the date, without opening the task.
  await row.getByTestId('due').click();
  const when = a.getByTestId('due-editor');
  await expect(when).toBeVisible();
  await shot(a, 'when');
  await expect(detail).toHaveCount(0);
  await when.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(when).toBeHidden();
  await expect(row.getByTestId('due')).toHaveText(/Today/);

  // A tag: the tag picker, its tags ticked (picking one takes it off, and it stays open:
  // tag-menu.spec), new ones added.
  await row.getByTestId('task-tags').click();
  const tags = a.getByTestId('tag-popover');
  await expect(tags).toBeVisible();
  await shot(a, 'tags');
  await tags.getByPlaceholder('Tag').fill('home');
  await tags.getByRole('option', { name: 'home' }).click();
  await expect(row.getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: travel, home');
  await tags.getByTestId('tag-option').filter({ hasText: 'travel' }).click();
  await expect(row.getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: home');
  await a.keyboard.press('Escape');
  await expect(tags).toHaveCount(0);
  await expect(detail).toHaveCount(0);

  // The title still opens the task.
  await row.getByTestId('task-title').click();
  await expect(detail).toBeVisible();

  await ctx.close();
});

// @feature:tasks.row-meta-menus
test('desktop: nested menus open when the mouse rests on them, and by keyboard', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-subhover-${Date.now()}`, (s) => s.tasks(s.inbox, ['Hover me']));
  const row = tasks(a).filter({ hasText: 'Hover me' });
  const sub = a.locator('[data-slot="dropdown-menu-sub-content"]');

  // The task's ⋯ menu: every nested menu opens on a resting mouse, no click (1mk1TZxf).
  await row.getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail.getByTestId('detail-more').click();
  for (const [trigger, item] of [
    ['more-move', 'Inbox'],
    ['more-expand', 'Turn into a note'],
  ] as const) {
    await a.getByTestId(trigger).hover();
    await expect(sub.getByRole('menuitem', { name: item }).first()).toBeVisible();
    await shot(a, `hover-${trigger}`);
  }
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('more-menu')).toHaveCount(0);

  // Keyboard: → on Move to opens it, ← closes it again.
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-move').focus();
  await a.keyboard.press('ArrowRight');
  await expect(sub.getByRole('menuitem', { name: 'Inbox' }).first()).toBeFocused();
  await a.keyboard.press('ArrowLeft');
  await expect(sub).toHaveCount(0);
  await expect(a.getByTestId('more-move')).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('more-menu')).toHaveCount(0);

  // A row's right-click menu: its priorities are in the menu itself, no submenu.
  await row.click({ button: 'right' });
  const menu = a.getByTestId('task-menu');
  await menu.getByRole('menuitemradio', { name: 'High' }).click();
  await expect(row.getByRole('checkbox')).toHaveAttribute('data-priority', '3');

  await ctx.close();
});
