// The privacy policy (https://app.ensydo.com/t/ySnjDHzo): Google Play and the extension stores link
// to https://ensydo.com/privacy, and their reviewers may read it without JavaScript, so it must be
// all there in the static HTML, in English and German, and the footer must reach it.
import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false });

const policies = [
  {
    path: '/privacy/',
    h1: 'Privacy policy',
    headings: ['Who is responsible', 'What only you can read', 'Diagnostics', 'Your rights'],
    footer: 'Privacy',
  },
  {
    path: '/de/privacy/',
    h1: 'Datenschutzerklärung',
    headings: ['Verantwortlich', 'Was nur du lesen kannst', 'Diagnosedaten', 'Deine Rechte'],
    footer: 'Datenschutz',
  },
];

for (const p of policies) {
  test(`${p.path} is readable without JavaScript`, async ({ page }) => {
    const res = await page.goto(p.path);
    expect(res?.status()).toBe(200);
    const policy = page.getByTestId('privacy-policy');
    await expect(policy.getByRole('heading', { level: 1 })).toHaveText(p.h1);
    for (const h of p.headings)
      await expect(policy.getByRole('heading', { name: h })).toBeVisible();
    // Who is responsible, and where requests go.
    await expect(policy).toContainText('Christoph Schorn');
    await expect(policy.getByRole('link', { name: 'support@ensydo.com' }).first()).toBeVisible();
    // When it last changed.
    await expect(policy.locator('time[datetime]')).toHaveCount(1);
  });

  test(`the footer of ${p.path === '/privacy/' ? '/' : '/de/'} links to ${p.path}`, async ({
    page,
  }) => {
    await page.goto(p.path === '/privacy/' ? '/' : '/de/');
    const link = page.getByRole('navigation', { name: 'Footer' }).getByRole('link', {
      name: p.footer,
      exact: true,
    });
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${p.path.replaceAll('/', '\\/')}$`));
    await expect(page.getByTestId('privacy-policy')).toBeVisible();
  });
}

test('the delete-account page links to the policy in its language', async ({ page }) => {
  await page.goto('/de/delete-account/');
  await page.getByRole('link', { name: 'Datenschutzerklärung' }).click();
  await expect(page).toHaveURL(/\/de\/privacy\/$/);
});
