import { expect, type Browser, type BrowserContextOptions, type Locator } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

// A quick scroll (a fling, a dragged scrollbar) through a long list with sections showed next to
// no rows for 200–400 ms: the list's title and empty space, then the rows (iUmzdQDR, a
// long list in Brave on a laptop). Rows past a section's first screen are empty boxes
// (WindowedRows) until they come near; a fling lands farther than the observer's margin, and the
// chunks in sight then waited behind every other section's queued ones, a chunk every ~2 frames.

/** Sections, rows in each: more than a section renders whole (2 × CHUNK) */
const SECTIONS = ['Backlog', 'Todo', 'Doing', 'Review'];
const PER = 120;

/** Quick flings: frames of scrolling, screens a frame (up when negative) */
const FLINGS = [
  [3, 2.5],
  [4, 2.5],
  [3, -2.5],
  [2, 3],
  [6, -3],
  [5, 3],
] as const;

/** A new account with the long list open; its scroller */
async function longList(browser: Browser, opts: BrowserContextOptions) {
  const ctx = await browser.newContext(opts);
  const a = await ctx.newPage();
  await setUp(a, `e2e-fling-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, async (s) => {
    const list = await s.list('Long', { sections: SECTIONS });
    await s.tasks(
      list,
      SECTIONS.flatMap((section) =>
        Array.from({ length: PER }, (_, i) => ({ title: `${section} ${i + 1}`, section })),
      ),
    );
    s.open(list);
  });
  await expect(tasks(a).first()).toBeVisible();
  const scroller = a.locator('main .overflow-y-auto').first();
  await expect(scroller.locator('[data-rows-hidden]').first()).toBeAttached();
  return { ctx, scroller };
}

/**
 * Flings by `screens` screens a frame for `frames` frames (or brings the row titled `back` to
 * the top), then counts the frames with an empty box (rows not built) in sight: while it
 * scrolls (after the first frame) and after it landed; and the row it landed on.
 */
const fling = (scroller: Locator, frames: number, screens: number, back?: string) =>
  scroller.evaluate(
    (el, { frames, screens, back }) =>
      new Promise<{ during: number; frames: string; late: number; row: string }>((done) => {
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const view = () => el.getBoundingClientRect();
        /** Whether an empty box (a chunk not built) shows in the scroller's visible part */
        const blank = () => {
          const v = view();
          return [...el.querySelectorAll<HTMLElement>('[data-rows-hidden]')].some((box) => {
            const r = box.getBoundingClientRect();
            return r.height > 0 && r.bottom > v.top && r.top < v.bottom;
          });
        };
        const rows = () => [...el.querySelectorAll<HTMLElement>('[data-testid=task]')];
        void (async () => {
          let during = 0;
          /** Each frame checked while it scrolls: x with empty space, . without */
          let seen = '';
          for (let i = 0; i < frames; i++) {
            if (back !== undefined) {
              const row = rows().find((r) => r.textContent?.includes(back));
              // (Not built any more: what the jump back checks.)
              if (!row) return done({ during: -1, frames: '', late: -1, row: '' });
              el.scrollTop += row.getBoundingClientRect().top - view().top;
            } else el.scrollTop += screens * el.clientHeight;
            await frame();
            if (i === frames - 1 || i === 0) continue;
            const empty = blank();
            seen += empty ? 'x' : '.';
            if (empty) during++;
          }
          // Landed: what each frame shows from here on.
          const v = view();
          const row =
            rows()
              .find((r) => r.getBoundingClientRect().top >= v.top)
              ?.querySelector('[data-testid=task-title]')?.textContent ?? '';
          let late = 0;
          while (blank() && late < 120) {
            await frame();
            late++;
          }
          // (Settled before the next fling, as a person reads before flinging again.)
          await new Promise((r) => setTimeout(r, 400));
          done({ during, frames: seen, late, row });
        })();
      }),
    { frames, screens, back },
  );

test(
  'desktop: rows are there right after a fling through a long list with sections',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(180_000);
    const { ctx, scroller } = await longList(browser, { viewport: { width: 1280, height: 800 } });
    const results = [];
    for (const [frames, screens] of FLINGS) results.push(await fling(scroller, frames, screens));
    // The frame after landing may still show what the observer hadn't reported; the one after it
    // must have the rows.
    const late = results.map((r) => r.late);
    expect(Math.max(...late), `frames after landing with empty space: ${late}`).toBeLessThanOrEqual(
      1,
    );

    // Back to rows it showed before (where the first fling landed, far from where it is), in one
    // jump: a desktop keeps them built, so none is an empty box again, not even for a frame.
    const first = results[0]!.row;
    expect(first).toMatch(/^\w+ \d+$/);
    const back = await fling(scroller, 1, 0, first);
    expect(back.late, `frames with empty space back at ${first}`).toBe(0);
    await ctx.close();
  },
);

// Scrolling a little over a screen a frame (a quick swipe), each chunk comes near a frame before
// it's in sight: it's queued then, and was built only in its turn behind those queued before it,
// so a screen of empty space went by (iUmzdQDR). Now it's built the moment it's in sight: as the
// scroll that brings it there happens, not a frame later when an observer reports it (each chunk
// was empty for a frame as it came in, 2–3 frames running at the start, 0RgR2UO2).
test(
  'phone: a quick swipe shows rows, not empty space, as it goes',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(180_000);
    const { ctx, scroller } = await longList(browser, {
      viewport: { width: 412, height: 915 },
      isMobile: true,
      hasTouch: true,
    });
    const swipe = await fling(scroller, 11, 1.2);
    expect(swipe.during, `frames with empty space while scrolling: ${swipe.frames}`).toBe(0);
    expect(swipe.late, 'frames with empty space after it').toBeLessThanOrEqual(1);
    await ctx.close();
  },
);
