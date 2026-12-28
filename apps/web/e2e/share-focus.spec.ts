import { expect } from '@playwright/test';
import { NOT_WARM, openHistory, setUp, syncStatus, test, tasks } from './helpers';

// A share opens the app as its task at once, from this device's data, without the server's answer
// (WDYeGRm7: it waited for the first sync, a second or more on a phone's network after the app
// had shown).
// @feature:capture.share-target
test('a share opens as its task without waiting for the server', async ({ page }) => {
  await setUp(page, `e2e-share-slow-${Date.now()}`);
  await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced');
  // The server too slow to answer while the shared page opens.
  await page.route('**/api/**', () => {});
  await page.goto('/share?text=Buy%20oat%20milk');
  await expect(tasks(page)).toHaveText(['Buy oat milk']);
  // Open, the caret in its title
  await expect(page.locator(`[data-detail-title]${NOT_WARM}`)).toBeFocused();
  // Any page can open this link: it says what it did, and Undo takes the task out again (osTSPFyK).
  const undo = page.getByTestId('undo-dock');
  await expect(undo).toContainText('Shared text saved to the Inbox');
  await expect(undo.getByTestId('undo-detail')).toHaveText('Buy oat milk');
  await undo.getByRole('button', { name: 'Undo' }).click();
  await expect(tasks(page)).toHaveCount(0);
  await expect(page.locator('[data-detail-title]')).toHaveCount(0);
  // Into the Trash: it opened for typing, so it may hold more than the link brought.
  await openHistory(page, 'Trash');
  await expect(page.getByText('Buy oat milk')).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
