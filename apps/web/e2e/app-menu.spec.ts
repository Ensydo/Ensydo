import { expect, type Page } from '@playwright/test';
import { test, setUp, clippedEdges } from './helpers';

/**
 * Desktop: the account menu at the top of the sidebar has Get the apps (the site's downloads) and,
 * under Help, the app's own links (the tool rail's app icon had them, hID4XxuF): the website and
 * Reload page, by mouse and by keyboard (D2); nothing of the menu or the account's
 * focus ring is cut off. History is the clock beside the bell, not in the menu. Light and dark
 * shots attached.
 */
test.use({ viewport: { width: 1440, height: 900 } });

const SITE = 'https://ensydo.com/';

/** Where the focus is, the account button's state, what's open: a failure's context */
const keyState = (a: Page) =>
  a.evaluate(() => {
    const f = document.activeElement as HTMLElement | null;
    const icon = document.querySelector('[data-testid=sidebar-account]');
    return [
      `focus: ${f ? `${f.localName}[data-testid=${f.dataset.testid ?? ''}]` : 'none'}`,
      `account: ${icon ? `aria-expanded=${icon.getAttribute('aria-expanded')} data-state=${icon.getAttribute('data-state')} connected=${icon.isConnected}` : 'gone'}`,
      `open: ${[...document.querySelectorAll('[role=menu],[role=dialog]')].map((m) => `${m.getAttribute('role')}:${m.getAttribute('data-state')}`).join(' ') || 'nothing'}`,
      `url: ${location.pathname}, ${Math.round(performance.now())} ms after the page's start`,
    ].join('\n');
  });

// @feature:account.menu @feature:settings.get-apps @feature:sync.status
test('the account menu: Get the apps, Help with Website and Reload page; Sync now keeps the focus', async ({
  page: a,
  context,
}, testInfo) => {
  await context.route(`${SITE}**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>site</title>' }),
  );
  await setUp(a, `e2e-app-menu-${Date.now()}`);
  await test.step('the account menu has Get the apps, and Help with Website and Reload page (hID4XxuF)', async () => {
    const icon = a.getByTestId('sidebar-account');
    const menu = a.getByRole('menu');

    // By keyboard: Tab reaches the account, Enter opens the menu, the arrows walk it, Escape closes
    // it and gives the focus back.
    await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 20 && !(await icon.evaluate((el) => el === document.activeElement)); i++)
      await a.keyboard.press('Tab');
    await expect(icon).toBeFocused();
    await expect(icon).toHaveAccessibleName(/^Account: e2e-app-menu-/);
    expect(await clippedEdges(a, '[data-testid=sidebar-head]')).toEqual([]);
    await a.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    // Completed and History aren't in it (Archive at the sidebar's foot has them), nor a second
    // Downloads (Get the apps opens that page).
    await expect(
      menu.getByRole('menuitem', { name: /^(Completed|History|Downloads)$/ }),
    ).toHaveCount(0);
    // Send feedback (ouzTWmji), then Help, then Log out at the end; → on Help opens
    // it: Help & tips, Shortcuts, Get the apps, Website, Reload.
    // (The menu moves the focus to an item a tick after it shows: pressed again until End lands.)
    await expect(async () => {
      await a.keyboard.press('End');
      await expect(menu.getByRole('menuitem', { name: 'Log out' })).toBeFocused({ timeout: 500 });
    }).toPass();
    await a.keyboard.press('ArrowUp');
    await expect(a.getByTestId('menu-help-more')).toBeFocused();
    await a.keyboard.press('ArrowRight');
    const help = a.locator('[data-slot=dropdown-menu-sub-content]');
    // (Each item's text starts with its icon's whitespace.)
    await expect(help.getByRole('menuitem')).toHaveText([
      /^\s*Help & tips\s*$/,
      /^\s*Keyboard shortcuts/,
      /^\s*Get the apps\s*$/,
      /^\s*Website\s*$/,
      /^\s*Reload page\s*$/,
    ]);
    expect(await clippedEdges(a, '[data-slot=dropdown-menu-content]')).toEqual([]);
    for (const scheme of ['light', 'dark'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      await expect
        .poll(() => a.evaluate(() => document.documentElement.classList.contains('dark')))
        .toBe(scheme === 'dark');
      await testInfo.attach(`app-menu-${scheme}`, {
        body: await a.screenshot({ clip: { x: 0, y: 0, width: 360, height: 760 } }),
        contentType: 'image/png',
      });
    }
    await a.emulateMedia({ colorScheme: 'light' });
    await a.keyboard.press('Escape');
    await a.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(icon).toBeFocused();

    // The website and Get the apps (the downloads), both under Help, open in a new tab.
    for (const [item, url, under] of [
      ['Website', SITE, true],
      ['Get the apps', `${SITE}download/`, true],
    ] as const) {
      await icon.click();
      if (under) await a.getByTestId('menu-help-more').click();
      const opened = context.waitForEvent('page');
      await a.getByRole('menuitem', { name: item }).click();
      const tab = await opened;
      await expect.poll(() => tab.url()).toBe(url);
      await tab.close();
      await expect(menu).toHaveCount(0);
    }

    // History: the button beside the fold at the sidebar's foot.
    await a.getByTestId('sidebar-history').click();
    await expect(a.getByTestId('sidebar-history')).toHaveAttribute('aria-current', 'page');
    await expect(a.getByRole('tab', { name: 'Completed' })).toBeVisible();

    // Reload page, chosen by keyboard: the page loads again.
    await a.evaluate(() => ((window as unknown as { before?: true }).before = true));
    await icon.focus();
    await a.keyboard.press('Enter');
    await expect(menu)
      .toBeVisible()
      .catch(async (e: Error) => {
        // (Flaky on CI, never locally: where the Enter went and what the trigger says, VZbYkqFI.)
        e.message += `\n${await keyState(a)}`;
        throw e;
      });
    // (The menu moves the focus to an item a tick after it shows: keys pressed before that went to
    // the menu itself, and Reload page wasn't reached; AhmccAkR. Pressed again until it has.)
    const loaded = a.waitForEvent('load');
    await expect(async () => {
      await a.keyboard.press('End');
      await expect(menu.getByRole('menuitem', { name: 'Log out' })).toBeFocused({ timeout: 500 });
    }).toPass();
    await a.keyboard.press('ArrowUp'); // Help
    await a.keyboard.press('ArrowRight');
    await a.keyboard.press('End');
    await expect(a.getByRole('menuitem', { name: 'Reload page' })).toBeFocused();
    await a.keyboard.press('Enter');
    await loaded;
    expect(await a.evaluate(() => (window as unknown as { before?: true }).before)).toBeUndefined();
    await expect(icon).toBeVisible();
  });

  await test.step('Sync now chosen by keyboard keeps the focus while it syncs: the menu still takes its keys (eFQ3y4eN)', async () => {
    const icon = a.getByTestId('sidebar-account');
    const menu = a.getByRole('menu');
    const sync = menu.getByTestId('sync-now');
    // The sync is held until the keys below are pressed, so it's syncing meanwhile.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await a.route('**/api/sync/**', async (route) => {
      await held;
      await route.continue();
    });
    try {
      // (Right after the reload the app may still be starting and take the focus back: opened
      // again until the menu shows.)
      await expect(async () => {
        await icon.focus();
        await a.keyboard.press('Enter');
        await expect(menu).toBeVisible({ timeout: 1000 });
      }).toPass();
      // A background sync, or Sync now itself, while its button has the focus (opening the menu by
      // keyboard puts it there): the focus fell to the page and the menu's keys went nowhere.
      await sync.focus();
      await a.keyboard.press('Enter');
      await expect(menu.getByTestId('sync-card')).toHaveAttribute('data-state', 'syncing');
      await expect(sync).toBeFocused();
      await a.keyboard.press('End');
      await expect(menu.getByRole('menuitem', { name: 'Log out' })).toBeFocused();
    } finally {
      release();
    }
    await expect(menu.getByTestId('sync-card')).toHaveAttribute('data-state', 'synced');
  });

  await test.step('The arrow keys reach Sync now and the theme in the account menu, which stays open; the focus comes back (THFMQleI)', async () => {
    const icon = a.getByTestId('sidebar-account');
    const menu = a.getByRole('menu');
    const html = a.locator('html');
    await a.keyboard.press('Home');
    await expect(menu.getByRole('menuitem', { name: 'Sync now' })).toBeFocused();
    await a.keyboard.press('ArrowDown');
    const theme = menu.getByRole('group', { name: 'Theme' });
    const light = theme.getByRole('menuitemradio', { name: 'Light' });
    await expect(light).toBeFocused();
    await a.keyboard.press('ArrowDown');
    const dark = theme.getByRole('menuitemradio', { name: 'Dark' });
    await expect(dark).toBeFocused();
    // The choices lie side by side: Left and Right go through them too.
    await a.keyboard.press('ArrowLeft');
    await expect(light).toBeFocused();
    await a.keyboard.press('ArrowRight');
    await expect(dark).toBeFocused();
    await a.keyboard.press('Enter');
    await expect(dark).toBeChecked();
    await expect(html).toHaveClass(/dark/);
    await expect(dark).toBeFocused();
    await a.keyboard.press('ArrowDown');
    await a.keyboard.press('Space');
    await expect(theme.getByRole('menuitemradio', { name: 'System' })).toBeChecked();
    await expect(html).not.toHaveClass(/dark/);
    await a.keyboard.press('ArrowDown');
    await expect(menu.getByTestId('open-settings')).toBeFocused();
    // Everything in the menu is an item of it.
    await expect(menu.locator('button:not([role^=menuitem])')).toHaveCount(0);
    await a.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(icon).toBeFocused();
  });
});
