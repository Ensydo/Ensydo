import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { setUp, saved, test, tasks } from './helpers';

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

// A share fills in a new task at once, from this device's data, without the server's answer
// (WDYeGRm7: it waited for the first sync, a second or more on a phone's network after the app
// had shown). /share opens from any site's link, so the task is only there once it's added, and
// leaving the sheet leaves nothing behind (osTSPFyK).
// @feature:capture.share-target
test('a share fills in a new task without waiting for the server, saved only by Add', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUp(page, `e2e-share-slow-${Date.now()}`);
  await saved(page);
  // The server too slow to answer while the shared page opens.
  await page.route('**/api/**', () => {});
  await page.goto('/share?text=Buy%20oat%20milk');
  const title = page
    .getByTestId('new-task-sheet')
    .getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).toHaveValue('Buy oat milk');
  await expect(tasks(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(tasks(page)).toHaveText(['Buy oat milk']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// Any page can open /share, so what it wrote and nobody changed isn't saved by a click beside its
// card, nor kept over a new task written before; its link isn't read for dates; and what the user
// changed stays as the card is enlarged (osTSPFyK).
// @feature:capture.share-target
test("a share's card left as it came leaves nothing behind", async ({ page }) => {
  await setUp(page, `e2e-share-card-${Date.now()}`);
  await saved(page);
  const card = page.getByTestId('new-task-card');
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  // One's kept from before.
  await page.keyboard.press('t');
  await title.fill('Half written');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  const share =
    '/share?title=Release%20%23big&text=https%3A%2F%2Fexample.com%2F2030%2F12%2F24%2Fpost';
  const linked = '[Release #big](https://example.com/2030/12/24/post)';
  await page.goto(share);
  await expect(title).toHaveValue(linked);
  await expect(card).not.toContainText(/24|big/);
  await page.mouse.click(5, 5);
  await expect(card).toHaveCount(0);
  await expect(tasks(page)).toHaveCount(0);
  await page.keyboard.press('t');
  await expect(title).toHaveValue('Half written');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  await page.goto(share);
  await expect(title).toHaveValue(linked);
  await title.fill('Read the release');
  await card.getByRole('button', { name: 'Open in side panel' }).click();
  const inPanel = page
    .getByTestId('new-task-panel')
    .getByRole('textbox', { name: 'Title', exact: true });
  await expect(inPanel).toHaveValue('Read the release');
  await inPanel.press('Enter');
  await expect(tasks(page)).toHaveText(['Read the release']);
});
