import { expect } from '@playwright/test';
import { test, setUp, anotherDevice, tasks, syncNow, saved } from './helpers';

// A task moved to another list on one device, while another device of the same account wrote in
// it offline (W1W0v2AG): moving copies the task under a new ID and deletes the old one for good,
// which used to throw the offline device's description and comment away when it came back.

// @feature:tasks.move
test('a task moved on one device keeps what another wrote in it offline meanwhile (W1W0v2AG)', async ({
  browser,
}) => {
  const user = `e2e-move-offline-${Date.now()}`;
  const a = await (await browser.newContext()).newPage();
  await setUp(a, user, async (s) => {
    const home = await s.list('Home', { tasks: [{ title: 'Plan trip', body: 'Flights' }] });
    await s.list('Holidays');
    s.open(home);
  });
  await expect(tasks(a).filter({ hasText: 'Plan trip' })).toBeVisible();

  // The other device; service workers blocked, as Playwright's offline mode doesn't apply to
  // requests that pass through one.
  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  await anotherDevice(b, user);
  await b.getByTestId('list').filter({ hasText: 'Home' }).click();

  // B, offline (in the train): notes in the description and a comment.
  await ctxB.setOffline(true);
  await tasks(b).filter({ hasText: 'Plan trip' }).getByTestId('task-title').click();
  const detail = b.getByTestId('task-detail');
  const description = detail.getByLabel('Description');
  await description.fill('Flights\nNotes from the train');
  await description.blur();
  await detail.getByTestId('detail-more').click();
  await b.getByTestId('add-comment').click();
  const comment = detail.getByRole('textbox', { name: 'Add a comment' });
  await comment.fill('Seats booked');
  await comment.press('Enter');
  await expect(detail.getByTestId('comment').last()).toContainText('Seats booked');
  await saved(b);

  // A, meanwhile: moves it to Holidays.
  await tasks(a).filter({ hasText: 'Plan trip' }).click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Move to', exact: true }).click();
  await a.getByRole('menuitem', { name: 'Holidays', exact: true }).click();
  await expect(tasks(a).filter({ hasText: 'Plan trip' })).toHaveCount(0);
  await saved(a);
  await syncNow(a);

  // B back online: its notes and comment go where the task went, on both devices.
  await ctxB.setOffline(false);
  await syncNow(b);
  await syncNow(a);
  for (const page of [a, b]) {
    await expect(tasks(page).filter({ hasText: 'Plan trip' })).toHaveCount(0);
    await page.getByTestId('list').filter({ hasText: 'Holidays' }).click();
    await tasks(page).filter({ hasText: 'Plan trip' }).getByTestId('task-title').click();
    const card = page.getByTestId('task-detail');
    await expect(card.getByLabel('Description')).toContainText('Flights');
    await expect(card.getByLabel('Description')).toContainText('Notes from the train');
    await expect(card.getByTestId('comment')).toHaveText([/Seats booked/]);
  }
});
