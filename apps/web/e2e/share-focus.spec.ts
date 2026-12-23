import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { NOT_WARM, openHistory, setUp, syncStatus, test, tasks } from './helpers';

// Something shared into the Android app while it runs opens as a new Inbox task with the caret at
// the end of its title, ready to be put in other words (lNcSbQRd: the keyboard came up, but no
// field had the caret). The task opens in place, and its card is built hidden until it's placed
// (FloatTaskCard): the title's focus came while it was hidden, and a hidden field takes none.
//
// The Android app as far as the web code can tell: Capacitor's bridge (platform android) with the
// share plugin (ShareIntentPlugin.kt), which hands over what was shared and tells the app.

/** The caret sits collapsed at the very end of the title's text */
const caretAtEnd = (title: Locator) =>
  title.evaluate((el) => {
    if (el instanceof HTMLTextAreaElement)
      return el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    const sel = getSelection();
    if (!sel?.isCollapsed || !sel.anchorNode || !el.contains(sel.anchorNode)) return false;
    const before = document.createRange();
    before.selectNodeContents(el);
    before.setEnd(sel.anchorNode, sel.anchorOffset);
    return before.toString() === el.textContent;
  });

/**
 * A phone's page that Capacitor's bridge (platform android) with the share plugin makes the
 * Android app as far as the web code can tell. `takeHangs`: the plugin's calls wait (they run one
 * at a time, behind every other call the app makes as it comes back: WDYeGRm7).
 */
async function androidApp(browser: Browser, takeHangs = false) {
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  await a.addInitScript((hangs) => {
    const w = globalThis as unknown as Record<string, unknown>;
    let pending: unknown = null;
    const listeners: ((data: unknown) => void)[] = [];
    // The app's own setting: tasks open in place (the helpers start specs with the sheet).
    localStorage.removeItem('ensydo:phone-details');
    w.androidBridge = { postMessage() {} };
    w.Capacitor = {
      // The app's own files, as its local server hands them to the WebView (routed below)
      convertFileSrc: (path: string) => path.replace('file://', '/_capacitor_file_'),
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      PluginHeaders: [
        {
          name: 'ShareIntent',
          methods: [
            { name: 'take', rtype: 'promise' },
            { name: 'files', rtype: 'promise' },
            { name: 'setTask', rtype: 'promise' },
            { name: 'fileDone', rtype: 'promise' },
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativePromise: async (_plugin: string, method: string) => {
        if (hangs && w.started) return new Promise(() => {});
        if (method === 'files') return { shares: [] };
        const shared = pending;
        pending = null;
        return shared ? { shared } : {};
      },
      nativeCallback: (_p: string, _m: string, _o: unknown, cb: (d: unknown) => void) => {
        listeners.push(cb);
        return String(listeners.length);
      },
    };
    /**
     * What ShareIntentPlugin does on a share while the app runs: the text comes with the event
     * (`inEvent`, since WDYeGRm7), or the app takes it.
     */
    w.shareIntoApp = (shared: unknown, inEvent: boolean) => {
      w.started = true;
      if (!inEvent) pending = shared;
      for (const cb of listeners) cb(inEvent ? { shared } : {});
    };
    /** Files shared while the app runs: the app's list of them comes with the event (hb4sVXgG) */
    w.shareFilesIntoApp = (files: unknown) => {
      w.started = true;
      for (const cb of listeners) cb({ files });
    };
  }, takeHangs);
  await a.route('**/_capacitor_file_/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: PNG }),
  );
  await a.goto('/');
  await a.getByRole('button', { name: 'Get started' }).click();
  await expect(a.getByRole('heading', { name: 'Inbox' })).toBeVisible();
  return { ctx, a };
}

/** A 1 × 1 picture */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const shareIntoApp = (a: Page, shared: unknown, inEvent: boolean) =>
  a.evaluate(
    ([s, e]) =>
      (globalThis as unknown as { shareIntoApp(s: unknown, e: boolean): void }).shareIntoApp(s, e),
    [shared, inEvent] as const,
  );

for (const [what, shared, text] of [
  ['plain text', { title: '', text: 'Buy oat milk', url: '' }, 'Buy oat milk'],
  [
    'a link',
    { title: 'A shared page', text: 'https://example.com/page', url: '' },
    'A shared page',
  ],
] as const) {
  // @feature:capture.share-target
  test(`android: ${what} shared into the running app opens with the caret at its title's end`, async ({
    browser,
  }) => {
    const { ctx, a } = await androidApp(browser);
    // Running, as when something is shared from another app (an older APK: the app takes it).
    await shareIntoApp(a, shared, false);
    await expect(tasks(a)).toHaveText([text]);
    const title = a.getByRole('textbox', { name: 'Title', exact: true });
    await expect(title).toBeFocused();
    expect(await caretAtEnd(title)).toBe(true);
    await ctx.close();
  });
}

// The text comes with the plugin's event (WDYeGRm7): taking it with a call of its own waited
// behind every plugin call the app makes as it comes back to the front, up to seconds.
// @feature:capture.share-target
test('android: a share into the running app opens without waiting for the plugin', async ({
  browser,
}) => {
  const { ctx, a } = await androidApp(browser, true);
  await shareIntoApp(a, { title: '', text: 'Buy oat milk', url: '' }, true);
  await expect(tasks(a)).toHaveText(['Buy oat milk']);
  await expect(a.getByRole('textbox', { name: 'Title', exact: true })).toBeFocused();
  await ctx.close();
});

// hb4sVXgG: a picture shared into the running app opened only after three of the plugin's calls
// (take, files, setTask), each waiting its turn behind the app's own as it comes back, and showed
// only once uploaded and downloaded back. The list comes with the event, the picture from its bytes.
// @feature:capture.share-target
test('android: a picture shared into the running app opens with it, without waiting for the plugin', async ({
  browser,
}) => {
  const { ctx, a } = await androidApp(browser, true);
  await a.evaluate(() =>
    (globalThis as unknown as { shareFilesIntoApp(f: unknown): void }).shareFilesIntoApp([
      {
        id: 's1',
        title: '',
        text: '',
        taskId: null,
        files: [
          { path: '/data/shared/s1/0-shot.png', name: 'shot.png', type: 'image/png', size: 70 },
        ],
      },
    ]),
  );
  await expect(tasks(a)).toHaveText(['shot.png']);
  await expect(a.getByRole('textbox', { name: 'Title', exact: true })).toBeFocused();
  const picture = a.locator(`[data-testid=attachment-uploading] img, [data-testid=attachment] img`);
  await expect(picture.first()).toBeVisible();
  await expect
    .poll(() => picture.first().evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(1);
  await ctx.close();
});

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
