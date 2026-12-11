import { expect } from '@playwright/test';
import { addTask, setUp, tasks, test } from './helpers';

test('keyboard: a sheet keeps Tab inside and gives the focus back; Space opens calendar tasks; the undo note is read out', async ({
  browser,
}) => {
  // A narrow window with a keyboard: sheets instead of dialogs.
  const a = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
  await setUp(a, `e2e-a11y-${Date.now()}`);

  const fab = a.getByRole('button', { name: 'Add a task' });
  await fab.focus();
  await a.keyboard.press('Enter');
  const sheet = a.getByTestId('new-task-sheet');
  await expect(sheet.getByLabel('Title')).toBeFocused();
  const inSheet = () =>
    a.evaluate(() => !!document.activeElement?.closest('[data-testid=new-task-sheet]'));
  for (let i = 0; i < 25; i++) {
    await a.keyboard.press('Tab');
    expect(await inSheet()).toBe(true);
  }
  for (let i = 0; i < 25; i++) {
    await a.keyboard.press('Shift+Tab');
    expect(await inSheet()).toBe(true);
  }
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(fab).toBeFocused();

  // The undo note's words go to a live region that's there before them.
  const status = a.getByTestId('feedback-status');
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText('');
  await a.setViewportSize({ width: 1400, height: 900 });
  await addTask(a, 'Book train');
  const row = tasks(a).filter({ hasText: 'Book train' });
  await row.getByRole('checkbox').click();
  await expect(status).toContainText(/\S/);
  await expect(status).toHaveText((await a.getByTestId('undo-dock').innerText()).split('\n')[0]!);

  // Calendar: the title is the button (Space too), the checkbox next to it, not in it.
  await a.keyboard.press('Control+z');
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await a.getByTestId('tool-calendar').click();
  // Undated tasks wait in To schedule, which Plan mode shows (its toggle works by keyboard too).
  const planToggle = a.getByTestId('calendar-page').getByTestId('calendar-plan');
  await planToggle.focus();
  await a.keyboard.press('Enter');
  await expect(planToggle).toHaveAttribute('aria-pressed', 'true');
  const item = a.getByTestId('tray-task').filter({ hasText: 'Book train' });
  await expect(item).toBeVisible();
  await expect(item).not.toHaveAttribute('role', 'button');
  const open = item.getByRole('button', { name: /Book train/ });
  await expect(open.getByRole('checkbox')).toHaveCount(0);
  await open.focus();
  await a.keyboard.press('Space');
  await expect(a.getByLabel('Title', { exact: true })).toHaveValue('Book train');
});
