import { expect } from '@playwright/test';
import { test, setUp, signedInOnly, syncNow, tasks } from './helpers';

// @feature:account.unlock-other-device
test('a new device unlocks by showing a QR code to an unlocked one', async ({ browser }) => {
  const user = `e2e-link-${Date.now()}`;
  const ctxA = await browser.newContext({ serviceWorkers: 'block' });
  const a = await ctxA.newPage();
  await setUp(a, user, (s) => s.tasks(s.inbox, ['Only on A so far']));
  await syncNow(a);

  // B is signed in and shows its code instead of typing the password.
  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  await signedInOnly(b, user);
  await b.getByRole('button', { name: 'Unlock with another device' }).click();
  const qr = b.getByTestId('device-link-qr');
  await expect(qr.locator('svg')).toBeVisible();
  const url = (await qr.getAttribute('data-url'))!;
  expect(url).toMatch(/\/link#[\w-]{22}\.[\w-]{43}\.[\w-]{22}$/);

  // A opens it (as its camera would): it asks first; cancelling sends nothing.
  await a.goto(url);
  const ask = a.getByTestId('device-link-ask');
  await expect(ask).toBeVisible();
  expect(new URL(a.url()).pathname).toBe('/');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(b.getByText('Waiting for the other device…')).toBeVisible();

  await a.goto(url);
  await a.getByTestId('device-link-ask').getByRole('button', { name: 'Unlock it' }).click();
  // (The undo dock shows it; an sr-only live region repeats it for screen readers.)
  await expect(a.getByTestId('undo-dock').getByText('The other device is unlocked.')).toBeVisible();
  await expect(tasks(b).filter({ hasText: 'Only on A so far' })).toBeVisible({ timeout: 10_000 });

  // B is bound to its session now: a reload opens without asking.
  await b.reload();
  await expect(tasks(b).filter({ hasText: 'Only on A so far' })).toBeVisible();

  // The code was used up: opening it again says so.
  await a.goto(url);
  await a.getByTestId('device-link-ask').getByRole('button', { name: 'Unlock it' }).click();
  await expect(a.getByText(/expired or was used/)).toBeVisible();
  await ctxA.close();
  await ctxB.close();
});
