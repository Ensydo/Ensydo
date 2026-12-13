import { expect, type Locator, type Page } from '@playwright/test';
import { phoneView, setUp, test, touchAgain } from './helpers';

test(
  'the opened Inbox shows its icon in the Inbox colour, on phones and desktops',
  { tag: '@visual' },
  async ({ browser }) => {
    // mIJg0EZv: the sidebar drew the Inbox's icon blue, the opened Inbox's header in the plain text
    // colour. No colour restated: the header must match the app's own Inbox colour (`text-inbox`).
    // (The sidebar, Browse on a phone, and the phone bar's slots draw the Inbox and the smart views
    // without colour: the header keeps the Inbox's.)
    const colour = (l: Locator) => l.evaluate((el) => getComputedStyle(el).color);
    /** The Inbox's colour as the app's stylesheet has it */
    const inboxColour = (page: Page) =>
      page.evaluate(() => {
        const probe = document.createElement('span');
        probe.className = 'text-inbox';
        document.body.append(probe);
        const c = getComputedStyle(probe).color;
        probe.remove();
        return c;
      });

    const phone = await browser.newContext({ hasTouch: true, isMobile: true });
    const p = await phone.newPage();
    await setUp(p, `e2e-inbox-blue-phone-${Date.now()}`);
    await p.setViewportSize({ width: 390, height: 800 });
    await touchAgain(p);
    await phoneView(p, 'Inbox');
    const phoneHeader = await colour(p.locator('header [data-list-icon]'));
    expect(phoneHeader).toBe(await inboxColour(p));
    await phone.close();

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-inbox-blue-${Date.now()}`);
    const row = a.getByTestId('list').filter({ hasText: 'Inbox' });
    await row.getByTestId('list-name').click();
    const header = a.locator('header [data-list-icon]');
    await expect(header).toBeVisible();
    const desktopHeader = await colour(header);
    // (The plain text colour isn't the Inbox's: else this proves nothing.)
    expect(desktopHeader).not.toBe(
      await a
        .getByTestId('list-name')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    );
    expect(desktopHeader).toBe(await inboxColour(a));
    expect(desktopHeader).toBe(phoneHeader);
    await ctx.close();
  },
);
