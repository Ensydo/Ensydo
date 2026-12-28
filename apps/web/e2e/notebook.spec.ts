import { expect, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import {
  frameLumas,
  NOT_WARM,
  reload,
  saved,
  settled,
  setUp,
  tasks,
  test,
  withMotion,
} from './helpers';

/**
 * The notebook layout (a notebook, the Notes view): a new note is made at once as
 * "New note <date>" and opened beside the notes (a sheet on phones), its title focused and
 * selected, so typing replaces it (S0eHUMHo). The notes' details are always on a line of their
 * own, never beside the title (xeHwMxDC).
 */

async function notebook(
  browser: Browser,
  phone = false,
  { notes = [], context }: { notes?: string[]; context?: BrowserContextOptions } = {},
) {
  const ctx = await browser.newContext({
    ...(phone
      ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
      : { viewport: { width: 1280, height: 800 } }),
    ...context,
  });
  const a = await ctx.newPage();
  let id = '';
  await setUp(a, `e2e-notebook-${phone ? 'phone' : 'desk'}-${Date.now()}`, async (s) => {
    const list = await s.list('Ideas', {
      tasks: [
        { title: 'Garden', kind: 'note', tags: ['home'], priority: 2 },
        ...notes.map((title) => ({ title, kind: 'note' as const, body: 'Seeds and tools' })),
      ],
    });
    id = list.id;
    s.open(list);
  });
  // A notebook on this device (its look, as New → Notebook sets it).
  await a.evaluate((id) => {
    localStorage.setItem(
      'ensydo:list-looks',
      JSON.stringify({
        [id]: {
          layout: 'list',
          notebook: true,
          view: { group: 'none', sort: 'changed', dir: 'asc' },
        },
      }),
    );
  }, id);
  await reload(a);
  await expect(tasks(a).filter({ hasText: 'Garden' })).toBeVisible();
  return { ctx, a };
}

/** The open note's title field: its text, and whether all of it is selected with the focus in it */
const titleState = (a: Page) =>
  a.locator(`[data-detail-title]${NOT_WARM}`).evaluate((el) => {
    const text =
      el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
        ? el.value
        : (el.textContent ?? '');
    const all =
      el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
        ? el.selectionStart === 0 && el.selectionEnd === el.value.length
        : getSelection()?.toString() === text;
    return { text, focused: document.activeElement === el, all };
  });

async function writesNewNote(a: Page, open: () => Promise<void>, typed = 'Trip plans') {
  await open();
  const row = tasks(a).filter({ hasText: 'New note ' });
  await expect(row).toHaveCount(1);
  await expect
    .poll(() => titleState(a))
    .toEqual({ text: expect.stringMatching(/^New note \S+/), focused: true, all: true });
  // Typing replaces it.
  await a.keyboard.type(typed);
  await expect.poll(async () => (await titleState(a)).text).toBe(typed);
  await a.keyboard.press('Tab');
  await saved(a);
  await expect(tasks(a).filter({ hasText: typed })).toHaveCount(1);
  await expect(tasks(a).filter({ hasText: 'New note ' })).toHaveCount(0);
}

// @feature:notes.notebook
test('desktop notebook: a new note opens in the panel as "New note <date>", its title selected (S0eHUMHo)', async ({
  browser,
}) => {
  const { ctx, a } = await notebook(browser);
  await writesNewNote(a, async () => {
    await a.getByTestId('add-row').first().click();
    await expect(a.getByTestId('detail-panel')).toBeVisible();
  });
  // No card was written in the list for it.
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);

  // The Notes view (no list of its own), with N: the same, into the Inbox.
  await a.locator('[data-view-id=notes]').first().click();
  await expect(tasks(a).filter({ hasText: 'Trip plans' })).toBeVisible();
  await a.keyboard.press('Escape');
  await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await writesNewNote(
    a,
    async () => {
      await a.keyboard.press('n');
      await expect(a.getByTestId('detail-panel')).toBeVisible();
    },
    'Packing list',
  );
  await ctx.close();
});

// @feature:notes.notebook
test('desktop notebook: a title being typed keeps its caret where it is as it saves (xDzlhfj8)', async ({
  browser,
}) => {
  const { ctx, a } = await notebook(browser);
  await tasks(a).filter({ hasText: 'Garden' }).click();
  const title = a.locator(`[data-detail-title]${NOT_WARM}`);
  await expect(title).toBeFocused();
  await a.keyboard.press('Home');
  await a.keyboard.type('My ');
  await expect(tasks(a).filter({ hasText: 'My Garden' })).toHaveCount(1);
  await saved(a);
  // (It went to the title's end)
  await a.keyboard.type('own ');
  await expect(title).toHaveValue('My own Garden');
  await ctx.close();
});

// @feature:notes.notebook
test('phone notebook: + opens the new note in its sheet, its title selected (S0eHUMHo)', async ({
  browser,
}) => {
  const { ctx, a } = await notebook(browser, true);
  await writesNewNote(a, async () => {
    await a.getByTestId('fab-add').tap();
    await expect(a.getByTestId('task-sheet')).toBeVisible();
  });
  await ctx.close();
});

test(
  'a notebook’s and the Notes view’s rows have their details on a line of their own (xeHwMxDC)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await notebook(browser);
    /** The short title's row: its details below the title, not beside it */
    const below = () =>
      tasks(a)
        .filter({ hasText: 'Garden' })
        .evaluate((row) => {
          const title = row.querySelector('[data-testid=task-title]')!.getBoundingClientRect();
          const meta = row.querySelector('[data-testid=task-meta]')!.getBoundingClientRect();
          return meta.width > 0 && meta.top >= title.bottom - 1;
        });
    await expect.poll(below).toBe(true);
    await a.locator('[data-view-id=notes]').first().click();
    await expect(tasks(a).filter({ hasText: 'Garden' })).toBeVisible();
    await expect.poll(below).toBe(true);
    await ctx.close();
  },
);

test(
  'a note’s text starts where its mark does, and a notebook’s note has no minimize (IBFfyGAR)',
  { tag: '@visual' },
  async ({ browser }) => {
    for (const phone of [false, true]) {
      const { ctx, a } = await notebook(browser, phone, { notes: ['Market'] });
      const row = tasks(a).filter({ hasText: 'Market' }).getByTestId('task-title');
      await (phone ? row.tap() : row.click());
      const detail = a.locator(`[data-testid=task-detail]${NOT_WARM}`).filter({ visible: true });
      const text = detail.getByRole('textbox', { name: 'Note' });
      await expect(text).toContainText('Seeds and tools');
      await settled(a);
      const mark = (await detail.locator('[data-note-icon]').boundingBox())!;
      const line = (await text.locator('p').first().boundingBox())!;
      expect(Math.abs(line.x - mark.x), phone ? 'phone' : 'desktop').toBeLessThan(1);
      // Minimize did nothing in a notebook: its notes always open in the panel.
      if (!phone) {
        await expect(a.getByTestId('detail-panel')).toBeVisible();
        await expect(detail.getByTestId('detail-close')).toBeVisible();
        await expect(detail.getByTestId('detail-inline')).toHaveCount(0);
      }
      await ctx.close();
    }
  },
);

test(
  'desktop notebook: a hovered note opened goes from the hover’s wash to the open look, never darker between (IBFfyGAR)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await notebook(browser, false, {
      notes: ['Market'],
      context: { ...withMotion, colorScheme: 'dark' },
    });
    await tasks(a).filter({ hasText: 'Garden' }).getByTestId('task-title').click();
    await expect(a.getByTestId('detail-panel')).toBeVisible();
    const market = tasks(a).filter({ hasText: 'Market' });
    const title = market.getByTestId('task-title');
    await title.hover();
    await settled(a);
    // Beside the title, left of ⋯: only the row's colour there.
    const r = (await market.boundingBox())!;
    const t = (await title.boundingBox())!;
    const box = { x: r.x + r.width * 0.55, y: t.y + 2, w: r.width * 0.2, h: t.height - 4 };
    const cdp = await ctx.newCDPSession(a);
    const decoder = await ctx.newPage();
    await a.bringToFront();
    const hovered = (await frameLumas(a, decoder, cdp, box, async () => {})).at(-1)!;
    const lumas = await frameLumas(a, decoder, cdp, box, () => title.click());
    await expect(market).toHaveAttribute('data-selected', 'true');
    expect(lumas.length, `frames ${lumas.join(' ')}`).toBeGreaterThanOrEqual(3);
    // Hovered (before) and open (after): every frame between at least as light as the darker of
    // them. (The wash went at once while the open look faded in: the page's colour between.)
    const open = lumas.at(-1)!;
    expect(Math.min(...lumas), `${hovered} → ${open}`).toBeGreaterThan(Math.min(hovered, open) - 3);
    await ctx.close();
  },
);
