import { expect } from '@playwright/test';
import {
  test,
  account,
  addTask,
  setUp,
  settingsTab,
  syncNow,
  tasks,
  signedInOnly,
  PASSWORD,
} from './helpers';

// @feature:updates.own-devices
test('a change on another of my devices: a capsule with the device that opens into what changed, folded; a setting turns it off', async ({
  browser,
}) => {
  test.slow(); // two devices, several syncs
  const user = `own-${Date.now()}`;
  const ctxA = await browser.newContext({ serviceWorkers: 'block' });
  const a = await ctxA.newPage();
  await setUp(a, user);
  await addTask(a, 'Call the plumber');
  await addTask(a, 'Buy stamps');
  await syncNow(a);

  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  await signedInOnly(b, user);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(tasks(b).filter({ hasText: 'Buy stamps' })).toBeVisible();
  // Both devices are on the user's list of their devices.
  await syncNow(b);
  await syncNow(a);
  // B itself: nothing to tell about the tasks it just pulled (catch-up and made before it came).
  await expect(b.getByTestId('activity-card')).toHaveCount(0);

  // Done on A: B says so, from which device, about which task.
  await tasks(a).filter({ hasText: 'Call the plumber' }).getByRole('checkbox').click();
  await syncNow(a);
  const card = b.getByTestId('activity-card');
  // (By kind: the browser and system Playwright's user agent names.)
  await expect(card.getByTestId('activity-title')).toHaveText(/^Chrome on \w+$/, {
    timeout: 10_000,
  });
  await expect(card.getByTestId('activity-device')).toHaveAttribute('data-device', 'computer');
  // A capsule first, one line (bJcSv1Do); a click opens it into the card with what changed.
  await expect(card.getByTestId('activity-line')).toHaveCount(0);
  await card.getByTestId('activity-capsule').click();
  await expect(card.getByTestId('activity-capsule')).toHaveCount(0);
  await expect(card.getByTestId('activity-line')).toHaveText(['“Call the plumber” Completed']);
  // A's own screen says nothing about its own change.
  await expect(a.getByTestId('activity-card')).toHaveCount(0);

  // A second change while the card shows folds into it: one card, a line per task.
  await tasks(a).filter({ hasText: 'Buy stamps' }).getByRole('checkbox').click();
  await syncNow(a);
  await expect(card.getByTestId('activity-title')).toHaveText(/^Chrome on \w+ · 2 tasks$/, {
    timeout: 10_000,
  });
  await expect(card.getByTestId('activity-line')).toHaveText([
    '“Call the plumber” Completed',
    '“Buy stamps” Completed',
  ]);
  await expect(b.getByTestId('activity-card')).toHaveCount(1);
  await card.getByTestId('activity-close').click();
  await expect(card).toHaveCount(0);

  // Off in Settings › Notifications (synced): no card.
  await account(b, 'Settings');
  await settingsTab(b, 'Notifications');
  const toggle = b.locator('#notify-own-devices');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await b.keyboard.press('Escape');
  await addTask(a, 'Water the plants');
  await syncNow(a);
  await expect(tasks(b).filter({ hasText: 'Water the plants' })).toBeVisible({ timeout: 10_000 });
  await b.waitForTimeout(500);
  await expect(card).toHaveCount(0);

  await ctxA.close();
  await ctxB.close();
});
