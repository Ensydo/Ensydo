import { expect } from '@playwright/test';
import { test, setUp, TASK_ROWS } from './helpers';

// A board's first frame after its data is read built a screen of list rows (the shortest a row
// can be) in every column, though its cards are taller: ~3× the cards that fit, and the long
// frame billed to IndexedDB's onsuccess (the read the first render follows) was the biggest
// source of long frames in the field (80TYXFAJ: hundreds of ms on boards of a hundred cards or more).
// The next chunk of a long column, a screen ahead, came in right after it in one
// IntersectionObserver callback (another ~a screen of cards in one frame). Now a column gets the
// cards that fit at this device's card height (remembered from the last board drawn), and chunks
// that come near out of sight are built one a frame. Counted, not timed: cards built per frame.

/** Cards in each column: more than WindowedRows renders at once (2 × CHUNK), so in chunks */
const N = 110;
/** Frames without a new card that count as built */
const STILL_FRAMES = 60;

test('desktop: a board builds about the cards that fit in its first frame, and the rest a chunk a frame', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  // The cards in the page, sampled each frame from the start; chunks of rows likewise.
  await a.addInitScript((rows) => {
    const w = window as unknown as { __rows: number[]; __chunks: number[] };
    w.__rows = [];
    w.__chunks = [];
    const sample = () => {
      w.__rows.push(document.querySelectorAll(rows).length);
      w.__chunks.push(document.querySelectorAll('main [data-rows-chunk]').length);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, `main ${TASK_ROWS}`);
  // Cards as on a real board: a description, a tag and a date under the title.
  const card = (i: number, column: string) => ({
    title: `${column} task ${i + 1}`,
    body: 'Some notes about it',
    tags: ['work'],
    start: { date: '2030-01-15', time: null },
    section: column,
  });
  const columns = ['Backlog', 'Todo', 'Doing', 'Review'];
  await setUp(
    a,
    `e2e-board-first-rows-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      const list = await s.list('Board', {
        layout: 'board',
        sections: columns,
        tasks: columns.flatMap((c) => Array.from({ length: N }, (_, i) => card(i, c))),
      });
      s.open(list);
    },
  );
  // Built: cards there and none added for a while, counted in frames, not seconds. The app adds a
  // batch or chunk a frame while it builds, so a still stretch of frames means it's done however
  // slow the frames come. (A count unchanged over two polls a second apart, within the 5 s of an
  // expect, timed out on a busy runner: the reload alone took 2–5 s to the first card, and the
  // rest still came in 300–500 ms apart, MDjmjrRw.)
  const settled = () =>
    a.waitForFunction(
      (still) => {
        const rows = (window as unknown as { __rows: number[] }).__rows;
        const last = rows.at(-1) ?? 0;
        return last > 0 && rows.length > still && rows.slice(-still).every((n) => n === last);
      },
      STILL_FRAMES,
      { polling: 'raf', timeout: 0 },
    );
  await settled();
  // The card height the next first frame goes by, remembered a second after the board was built
  // (data.svelte.ts #rest): reloading before it came built list rows' worth again.
  await a.waitForFunction(() => localStorage.getItem('ensydo:board-cards'));

  // A start of the board as it's opened again (it has been drawn on this device before).
  await a.reload();
  await settled();
  const { rows, chunks, onScreen } = await a.evaluate((sel) => {
    const w = window as unknown as { __rows: number[]; __chunks: number[] };
    const cards = [...document.querySelectorAll<HTMLElement>(sel)];
    return {
      rows: w.__rows,
      chunks: w.__chunks,
      onScreen: cards.filter((c) => {
        const r = c.getBoundingClientRect();
        return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      }).length,
    };
  }, `main ${TASK_ROWS}`);
  const first = rows.find((n) => n > 0)!;
  const at = rows.indexOf(first);
  /** Chunks added in one frame, after the first */
  const chunkSteps = chunks.slice(at + 1).map((n, i) => n - chunks[at + i]!);
  const report = `cards per frame: ${rows.filter((n, i) => n > 0 && n !== rows[i - 1]).join(' ')}; chunks: ${chunks.filter((n, i) => n !== chunks[i - 1]).join(' ')}; on screen ${onScreen}`;
  expect(onScreen, report).toBeGreaterThan(20);
  // The first frame: the cards on the screen and a few more each column, not ~3× them.
  expect(first, report).toBeLessThanOrEqual(onScreen + 6 * columns.length);
  // A chunk at a time after it.
  expect(Math.max(0, ...chunkSteps), `chunks came after it; ${report}`).toBeGreaterThan(0);
  expect(Math.max(...chunkSteps), report).toBeLessThanOrEqual(1);
  await ctx.close();
});
