/**
 * What recedes around an open task stays put while another task opens straight from it
 * (MST5iRZh: when switching tasks directly, on desktop by clicking on a new task, the
 * background does not fade in and back out during that switch). Only opening from
 * nothing and closing to nothing fade it.
 *
 * - The page's shade (PageRecede) under a board's floating card: on every frame of the switch as
 *   strong as before it. (The task panel over a board shades nothing since Z7qUYCV7.)
 * - The other rows of a list (desktops' data-float-quiet): on every frame as faded as before it.
 * - Opening from nothing fades the shade in (frames between none and all of it).
 *
 * Desktops only: on phones a tap on another row closes the card, it doesn't switch.
 * Sampled on every frame at 1×.
 */
import { expect, test, type Page } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use({ channel: 'chromium' });

/** Clicks a row by its title, as a person would (its title's first line; float-switch.spec.ts) */
async function clickRow(page: Page, title: string) {
  const at = await page.evaluate((t) => {
    const row = [...document.querySelectorAll('main [data-testid=task]')].find(
      (r) => r.querySelector('[data-testid=task-title]')?.textContent?.trim() === t,
    );
    const r = (row?.querySelector('[data-title-area]') ?? row)?.getBoundingClientRect();
    return r && { x: r.left + Math.min(24, r.width / 2), y: r.top + Math.min(10, r.height / 2) };
  }, title);
  expect(at, title).toBeTruthy();
  await page.mouse.click(at!.x, at!.y);
}

/** The open task's title: its row's, which is selected wherever it opens (in place, beside, the panel) */
const openTitle = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main [data-testid=task][data-selected]')]
      .map((r) => r.querySelector('[data-testid=task-title]')?.textContent?.trim())
      .join(' + '),
  );

// `from` and `to`: rows clicked to open and to switch (the scenario's task and other otherwise;
// on `board-float` its card covers the other's column, so two cards of one column)
const CASES = [
  {
    name: 'board, floating card',
    scenario: 'board-float',
    prefs: undefined,
    what: 'shade',
    rows: ['Record a demo', 'Fix the typo'],
  },
  { name: 'list, in place', scenario: 'list', prefs: undefined, what: 'rows', rows: null },
] as const;

for (const c of CASES) {
  test(`switching tasks keeps what recedes as it is: ${c.name}`, async ({ browser }) => {
    const context = await browser.newContext(DESKTOP);
    const page = await context.newPage();
    const stage = await openStage(page, c.scenario, c.prefs ? { prefs: c.prefs } : {});
    // How strong what recedes is, on this frame: the shade's opacity, or the most opaque of the
    // other rows (not the open one, the one switched to, or one under the pointer). Self-contained
    // (`watch` runs it in the page): the case and the two rows' titles are on the window.
    const look = () => {
      const { zzWhat: what, zzSkip: titles } = window as unknown as {
        zzWhat: 'shade' | 'rows';
        zzSkip: string[];
      };
      if (what === 'shade') {
        const shades = [...document.querySelectorAll<HTMLElement>('[data-testid=page-recede]')];
        return {
          o: Math.max(0, ...shades.map((el) => Number(getComputedStyle(el).opacity))),
          on: shades.some((el) => el.hasAttribute('data-on')),
          // Its opacity on its way by a transition of its own (not there at once)
          fades: shades.some((el) =>
            el
              .getAnimations()
              .some(
                (a) =>
                  (a as CSSTransition).transitionProperty === 'opacity' &&
                  Number(a.effect?.getTiming().duration) >= 100,
              ),
          ),
        };
      }
      const rows = [
        ...document.querySelectorAll<HTMLElement>('main li[data-testid=task][data-task-id]'),
      ].filter(
        (r) =>
          !r.hasAttribute('data-selected') &&
          !r.matches(':hover') &&
          !r.closest('[data-float-card]') &&
          r.getBoundingClientRect().bottom > 0 &&
          r.getBoundingClientRect().top < innerHeight,
      );
      // (Not the two rows of the switch, by their titles)
      const others = rows.filter(
        (r) =>
          !titles.includes(r.querySelector('[data-testid=task-title]')?.textContent?.trim() ?? ''),
      );
      return {
        o: Math.max(0, ...others.map((r) => Number(getComputedStyle(r).opacity))),
        on: !!document.querySelector('[data-list-pane] > main[data-float-quiet]'),
        fades: false,
      };
    };
    await page.evaluate(
      ({ what, rows }) => {
        const s = window.motionStage!.scenario;
        Object.assign(window, { zzWhat: what, zzSkip: rows ?? [s.task, s.other ?? ''] });
      },
      { what: c.what, rows: c.rows as readonly string[] | null },
    );
    // Opening from nothing fades it in (frames between none and all of it), not at once
    const opening = await stage.watch(look);
    if (c.rows) await clickRow(page, c.rows[0]);
    else await stage.act('open');
    await stage.settled();
    const from = await openTitle(page);
    expect(from, 'a task is open').toBeTruthy();
    const before = await page.evaluate(look);
    expect(before.on, 'it recedes under the open task').toBe(true);
    if (c.what === 'shade') expect(before.o, 'the page is shaded').toBe(1);
    else expect(before.o, 'the other rows are faded').toBeLessThan(0.6);
    // The shade fades in, from none to all of it. (The rows: as before this change, they step
    // back as the card opens, not in its motion; not checked here.)
    const fading = await opening();
    const between = fading.filter((f) => f.o > 0.05 && f.o < 0.95);
    // Fewer, as a busy renderer draws a frame every 50–150 ms (one or two of the fade then, and
    // frame times can't tell it from a jump: its clock runs on through a stall, bX2Xckz4): then
    // its opacity was seen on its way by a transition of its own. A shade there at once has none.
    if (c.what === 'shade' && between.length <= 2)
      expect(
        fading.some((f) => f.fades),
        `the shade fades in as the task opens (opacity per frame): ${fading.map((f) => f.o.toFixed(2)).join(', ')}`,
      ).toBe(true);

    // The switch: what recedes stays as it is on every frame, not even a frame off (a few frames
    // off would move the eased opacity by less than a hundredth: the state is checked too)
    const seen = await stage.watch(look);
    if (c.rows) await clickRow(page, c.rows[1]);
    else await stage.act('switch');
    await stage.settled();
    const frames = await seen();
    // (It did switch: another task is open, not the same one, nor none)
    const to = await openTitle(page);
    expect(to, 'another task is open after the switch').toBeTruthy();
    expect(to, 'another task is open after the switch').not.toBe(from);
    expect(frames.length, 'frames sampled').toBeGreaterThan(5);
    expect(
      frames.filter((f) => !f.on),
      'frames it stops receding on during the switch',
    ).toEqual([]);
    const moved = frames.filter((f) =>
      c.what === 'shade' ? f.o < before.o - 1e-3 : f.o > before.o + 1e-3,
    );
    expect(moved, 'frames it fades back on during the switch').toEqual([]);
    expect((await page.evaluate(look)).o, 'after the switch').toBeCloseTo(before.o, 2);
    await context.close();
  });
}
