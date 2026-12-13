import { expect, type Browser, type Page } from '@playwright/test';
import { test, reload, settled, setUp, tasks, touchDrag } from './helpers';

// Phones: a notebook's note opens in a sheet only as tall as it needs, at most three quarters of
// the screen (SHEET_NOTE), and can still go all the way up (oZtyoQIa). Before, every note opened
// three quarters high, a short one with an empty half sheet under it.

const H = 800;

async function notebook(browser: Browser) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: H },
  });
  const a = await ctx.newPage();
  let id = '';
  await setUp(a, `e2e-note-sheet-${Date.now()}`, async (s) => {
    const list = await s.list('Ideas', {
      tasks: [
        { title: 'Short one', kind: 'note' },
        {
          title: 'Long one',
          kind: 'note',
          body: Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a long note.`).join('\n\n'),
        },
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
  await expect(tasks(a).filter({ hasText: 'Short one' })).toBeVisible();
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, a };
}

/** Opens a note's sheet and waits for it to rest half open; how much of the screen it covers */
async function open(a: Page, title: string) {
  await tasks(a).filter({ hasText: title }).getByTestId('task-title').first().tap();
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet).toHaveAttribute('data-half', '');
  await settled(a);
  // (Where it rests, as the sheet itself writes it.)
  return { sheet, covers: Number(await sheet.getAttribute('data-covers')) };
}

test(
  'phone: a note’s sheet opens as tall as the note, at most three quarters, and a drag still takes it all the way up (oZtyoQIa)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await notebook(browser);

    // Short: under what a task's sheet would take (SHEET_HALF, 62%), and all of it in sight.
    const short = await open(a, 'Short one');
    expect(short.covers).toBeLessThan(H * 0.62 - 40);
    const scroller = short.sheet.locator('[data-sheet-scroll]');
    const end = await scroller.evaluate((el) =>
      Math.max(...[...el.children].map((c) => c.getBoundingClientRect().bottom)),
    );
    expect(end).toBeLessThanOrEqual(H + 1);
    // A drag up from its top takes it all the way up, as a user does it.
    const top = H - short.covers;
    await touchDrag(a, 195, top + 12, 40, 300);
    await expect(short.sheet).not.toHaveAttribute('data-half', '');
    await settled(a);
    expect(Number(await short.sheet.getAttribute('data-covers'))).toBeGreaterThan(H - 60);
    await a.keyboard.press('Escape');
    await expect(short.sheet).toBeHidden();

    // Long: three quarters of the screen, no more.
    const long = await open(a, 'Long one');
    expect(Math.abs(long.covers - H * 0.75)).toBeLessThanOrEqual(2);
    await ctx.close();
  },
);
