import { expect } from '@playwright/test';
import { test, account, setUp, settingsTab } from './helpers';

// Anonymous usage statistics (pYYOGHqD). The e2e server takes them
// (dev/e2e-server.sh, ENSYDO_USAGE_STATS).
// @feature:onboarding.usage-stats-offer @feature:settings.privacy-security
test('usage statistics: asked once after the first day, sent without a session, a switch in Settings', async ({
  page,
}) => {
  await page.addInitScript(() => {
    // The app was first used here yesterday: the question is due (not on the first day). Not the
    // helpers' never-due day.
    if (localStorage.getItem('ensydo:usage-since') === '9999-12-31')
      localStorage.setItem('ensydo:usage-since', '2000-01-01');
  });
  await setUp(page, `e2e-usage-${Date.now()}`);
  const offer = page.getByText('Help improve Ensydo: share anonymous usage statistics?');
  await expect(offer).toBeVisible();

  const sent = page.waitForRequest((r) => r.url().endsWith('/api/usage') && r.method() === 'POST');
  // The offer's own button (other Share buttons exist).
  await page
    .getByTestId('notice')
    .filter({ has: offer })
    .getByRole('button', { name: 'Share', exact: true })
    .click();
  const request = await sent;
  const body = request.postDataJSON() as {
    device: string;
    platform: string;
    days: { day: string; events: string[] }[];
  };
  expect(body.device).toMatch(/^[0-9a-f-]{36}$/);
  expect(body.platform).toBe('web');
  expect(body.days.at(-1)!.events).toContain('active');
  // Nothing but these: no account, no session sent along.
  expect(Object.keys(body).sort()).toEqual(['days', 'device', 'platform']);
  expect((await request.allHeaders()).cookie).toBeUndefined();
  expect((await request.response())!.status()).toBe(204);
  await expect(offer).toBeHidden();

  // Settings › Privacy & security shows the yes; turning it off forgets the device's ID.
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy');
  const share = page.locator('#usage-stats');
  await expect(share).toBeChecked();
  await share.click();
  await expect(share).not.toBeChecked();
  expect(
    await page.evaluate(() => [
      localStorage.getItem('ensydo:usage-share'),
      localStorage.getItem('ensydo:usage-device'),
    ]),
  ).toEqual(['no', null]);

  // Always send crash reports: next to Ask to send a report, off until switched on.
  const always = page.locator('#always-reports');
  await expect(always).not.toBeChecked();
  await always.click();
  await expect(always).toBeChecked();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('ensydo:always-reports')))
    .toBe('true');
});
