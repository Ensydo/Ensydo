/**
 * Where rows put their details (lib/details-place.ts), on the /dev/row-wrap stage's rows, like a long
 * list's (eWoQgqwy): (after the last line, half a section, cut titles keep
 * their details after their …, narrow details after a full last line cut a title of two lines to
 * stay beside it). A one-line title is never cut for them (A21, 17Oj2x7D): it keeps its text whole and its details go on the line below.
 *
 * A cut title is cut as late as its details let it: the line clamp with a float keeping their room
 * broke the last line before "title/description)," and left ~76 px empty after the details on a
 * 708 px desktop row. The details are never squeezed or cut by the row's edge either.
 */
import { expect, test, type Page } from './fixtures';
import { clippedEdges } from '../e2e/helpers';
import { openStage } from './stage';

async function stage(page: Page, scenario: string, theme: 'light' | 'dark') {
  const stage = await openStage(page, scenario, { theme, listView: { lines: 2 }, rest: 0 });
  await page.evaluate(() => document.fonts.ready);
  await stage.settled();
}

/** Each row's paragraph: where its details went, and how they sit in it */
function rows(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-details-place]')].map((p) => {
      const title = p.querySelector<HTMLElement>(':scope > [data-testid=task-title]')!;
      const meta = p.querySelector<HTMLElement>(':scope > [data-testid=task-meta]')!;
      const box = p.getBoundingClientRect();
      const t = title.getBoundingClientRect();
      const m = meta.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(title).lineHeight);
      const range = document.createRange();
      range.selectNodeContents(title);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      const lines = new Set(rects.map((r) => Math.round(r.top)));
      return {
        title: title.textContent!.trim(),
        below: p.hasAttribute('data-details-below'),
        cut: p.hasAttribute('data-details-cut'),
        cutText: p.getAttribute('data-cut-text') ?? '',
        /** Where the drawn cut line (with its …) ends, from the title's left */
        cutEnd:
          parseFloat(p.style.getPropertyValue('--cut-x')) +
          (p.querySelector(':scope > [data-cut-line]')?.getBoundingClientRect().width ?? NaN) -
          (t.left - box.left),
        /** The details' middle, in the title's lines (0: its first) */
        line: Math.floor((m.top + m.height / 2 - t.top) / lh),
        titleLines: p.hasAttribute('data-details-cut')
          ? Number(p.style.getPropertyValue('--cut-lines'))
          : lines.size,
        left: m.left - t.left,
        /** The details' width, and where the title's text ends (from the paragraph's left) */
        metaW: m.width,
        textEnd: (rects.at(-1)?.right ?? t.left) - box.left,
        width: box.width,
        /** An uncut title's details beside it: from its text's end */
        after: m.left - (rects.at(-1)?.right ?? m.left),
        gapAfter: box.right - m.right,
        squeezed: [...meta.querySelectorAll<HTMLElement>('.truncate')].some(
          (e) => e.scrollWidth > e.clientWidth,
        ),
      };
    }),
  );
}

const CUT = 'make a mood board';
const NARROW = 'Bike: the gears skip';
const FULL = 'Energy bill:';
const RESEARCH = 'research: how much would';

/** The rows' paragraphs' width (they're all as wide) */
const rowWidth = (page: Page) =>
  page.evaluate(
    () => document.querySelector('[data-details-place]')!.getBoundingClientRect().width,
  );

/**
 * The titles below were picked for a 712 px paragraph (the full layout's row at 1280 px, the
 * centred layout's at 1090 px with a 264 px sidebar; BOuZt1bm): the dark desktop case sizes its
 * window until its rows are that wide, whatever the sidebar's width (it was made wider once).
 * Picked again for 16 px text on desktops (from 17 px, 99a5a59f; eZLsZ4zG).
 */
const PICKED = 712;

for (const [viewport, scenario, theme, width] of [
  ['desktop', 'row-wrap', 'dark', PICKED],
  ['desktop', 'row-wrap', 'light', 1100],
  ['phone', 'phone-row-wrap', 'light', 390],
  ['phone', 'phone-row-wrap', 'dark', 412],
] as const)
  test(`rows' details after their titles, cut titles cut as late as can be (${viewport} ${width === PICKED ? `${PICKED} px rows` : width}, ${theme})`, async ({
    page,
  }) => {
    const picked = width === PICKED;
    const height = viewport === 'phone' ? 844 : 900;
    await page.setViewportSize({ width: picked ? 1100 : width, height });
    await stage(page, scenario, theme);
    if (picked) {
      // The rows grow with the window one for one (the centred layout's list takes what's left)
      await page.setViewportSize({ width: 1100 + PICKED - (await rowWidth(page)), height });
      await expect.poll(() => rowWidth(page)).toBe(PICKED);
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
    }
    const all = await rows(page);
    const row = (start: string) => {
      const r = all.find((r) => r.title.startsWith(start));
      expect(r, start).toBeTruthy();
      return r!;
    };

    // How far a title's details sit after its text (details-place's gap), from a row that isn't cut
    const beside = all.find((r) => !r.cut && !r.below && r.titleLines === 1 && r.line === 0);
    expect(beside, 'a one-line row with its details beside it').toBeTruthy();
    const gap = beside!.after;
    // A real Todo section: no row of two or more lines puts its details on a line of their own (a
    // third of them used to send the whole section below); only a one-line title, whole, may.
    for (const r of all.slice(0, 7))
      if (r.below) {
        expect({ lines: r.titleLines, cut: r.cut }, r.title).toEqual({ lines: 1, cut: false });
        // ...and only because they don't fit beside it.
        expect(r.textEnd + gap + r.metaW, r.title).toBeGreaterThan(r.width);
      }
    // The wrapped "research:" row: after its last line (or after its … where it's cut).
    const research = row(RESEARCH);
    expect(research.line).toBe(research.titleLines - 1);

    // The one-line title filling its 712 px row: not cut for its narrow details (A21), they go
    // below it.
    if (picked) {
      const full = row(FULL);
      expect({ below: full.below, cut: full.cut, lines: full.titleLines }, FULL).toEqual({
        below: true,
        cut: false,
        lines: 1,
      });
      expect(full.textEnd + gap + full.metaW, FULL).toBeGreaterThan(full.width);
    }
    // The cut title and the one filling its 2 lines: details on the last kept line, right after
    // the cut, up to the row's end.
    for (const start of [CUT, NARROW]) {
      const r = row(start);
      expect(r.cut, start).toBe(true);
      expect(r.line, start).toBe(r.titleLines - 1);
      expect(r.squeezed, start).toBe(false);
      expect(r.gapAfter, start).toBeGreaterThanOrEqual(-0.5);
      // A letter's width at most (the next one didn't fit): 76 px on the 708 px row before.
      expect(r.gapAfter, start).toBeLessThan(14);
      // Its last line drawn whole up to the …, the details right after it, as far as after an
      // uncut title.
      expect(r.cutText, start).toMatch(/[^\s,]\u2026$/);
      expect(r.cutEnd, start).toBeLessThanOrEqual(r.left);
      expect(Math.abs(r.left - r.cutEnd - gap), start).toBeLessThan(1.5);
    }

    expect(await clippedEdges(page, 'main')).toEqual([]);
    // Details nowhere squeezed.
    expect(all.filter((r) => r.squeezed).map((r) => r.title)).toEqual([]);
  });
