import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, localDay } from './helpers';

/**
 * A board card's details (lib/details-place.ts, `CARD`; AwJ6voj3): after the title's last line, a
 * wrapped title's too, when they fit there with room to spare, else on a line of their own below
 * it. Icon-only details (the notes mark) stay beside the title whenever they fit, without counting
 * toward the column's third; once a third of the others need a line of their own, all of those
 * get one. A cut title (the view's two lines) keeps its details below it (ZweX02Pa).
 */

// (Two lines in a 320 px column, the second a few words: room there for a tag or an icon)
const WRAPS = 'A title long enough that it wraps onto a second line here';
const WRAPS_2 = 'Another title that is long enough to wrap onto a line: ok';
// (Cut at the view's two lines)
const CUT =
  'A very long title that goes on and on over many lines of the card, more than the two lines the view shows, so it is cut';
// (Wider than the room after the last line of WRAPS: a tag and its +2, a priority and a date)
const WIDE = {
  tags: ['groceries', 'household', 'weekend'],
  priority: 3,
  deadline: { date: localDay(3), time: null },
};

/** Where a card's details are: beside the title, below it, after a cut title; and its title's lines */
async function placed(a: Page, title: string) {
  const p = tasks(a)
    .filter({ has: a.getByText(title, { exact: true }) })
    .locator('[data-details-place]');
  await expect(p).toHaveCount(1);
  return p.evaluate((el) => {
    const t = el.querySelector<HTMLElement>('[data-testid=task-title]')!;
    const meta = el.querySelector<HTMLElement>('[data-testid=task-meta]')!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(t);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const tops = new Set(rects.map((r) => Math.round(r.top)));
    const last = Math.max(...rects.map((r) => r.bottom));
    const mid = (meta.top + meta.bottom) / 2;
    const ends = rects.filter((r) => last - r.bottom < 2).map((r) => r.right);
    return {
      // (Not compared: shown when it fails, the room after the last line and the details' width)
      room: `${Math.round(el.getBoundingClientRect().right - Math.max(...ends))} for ${Math.round(meta.width)}`,
      below: el.hasAttribute('data-details-below'),
      clamped: el.hasAttribute('data-clamped'),
      lines: tops.size,
      // (The details' middle within the title's last line: on it, not under it)
      onLastLine: mid < last && mid > last - parseFloat(getComputedStyle(t).lineHeight),
    };
  });
}

const beside = { below: false, onLastLine: true };

async function board(a: Page) {
  // (The default column width, pinned: the titles are written for it)
  await a.addInitScript(() => localStorage.setItem('ensydo:board-column-w', '320'));
  await setUp(a, `e2e-card-details-${Date.now()}`, async (s) => {
    const list = await s.list('Project', {
      layout: 'board',
      sections: ['Fits', 'Crowded', 'Long'],
      tasks: [
        // Fits: one text card of four can't fit (less than a third): only it goes below.
        { title: 'Android widget for habits', section: 'Fits', body: 'Some notes' },
        { title: WRAPS, section: 'Fits', body: 'Some notes' },
        { title: WRAPS_2, section: 'Fits', tags: ['home'] },
        { title: 'Pack', section: 'Fits', tags: ['travel'] },
        { title: 'Clean up', section: 'Fits', tags: ['home'] },
        { title: `${WRAPS} too`, section: 'Fits', ...WIDE },
        // Crowded: two text cards of three can't: all three go below, the icons stay beside.
        { title: `${WRAPS} and more`, section: 'Crowded', ...WIDE },
        { title: `${WRAPS_2} and more`, section: 'Crowded', ...WIDE },
        { title: 'Short one', section: 'Crowded', tags: ['home'] },
        { title: 'Short with notes', section: 'Crowded', body: 'Some notes' },
        // Long: a cut title keeps its details below.
        { title: CUT, section: 'Long', tags: ['home'] },
      ],
    });
    s.open(list);
  });
}

test(
  'board cards: details after a wrapped title’s last line when they fit, icons beside whatever the column does, a cut title’s below (AwJ6voj3)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await board(a);
    await expect(a.getByTestId('board')).toBeVisible();
    const at = (title: string) => expect.poll(() => placed(a, title));

    // Fits: icons beside a one-line and a wrapped title, words after a wrapped title's last line.
    await at('Android widget for habits').toMatchObject({ ...beside, lines: 1 });
    await at(WRAPS).toMatchObject({ ...beside, lines: 2, clamped: false });
    await at(WRAPS_2).toMatchObject({ ...beside, lines: 2, clamped: false });
    await at('Pack').toMatchObject({ ...beside, lines: 1 });
    await at('Clean up').toMatchObject({ ...beside, lines: 1 });
    // (Too wide for the room after its last line: a line of its own, the others stay)
    await at(`${WRAPS} too`).toMatchObject({ below: true, lines: 2, clamped: false });

    // Crowded: a third or more can't fit, so every text card's details go below, the short one's
    // too; the icon-only card's stay beside its title.
    await at(`${WRAPS} and more`).toMatchObject({ below: true, lines: 2, clamped: false });
    await at(`${WRAPS_2} and more`).toMatchObject({ below: true, lines: 2, clamped: false });
    await at('Short one').toMatchObject({ below: true, lines: 1 });
    await at('Short with notes').toMatchObject({ ...beside, lines: 1 });

    // Long: cut at two lines, the tag below it.
    await at(CUT).toMatchObject({ below: true, clamped: true });
    await ctx.close();
  },
);
