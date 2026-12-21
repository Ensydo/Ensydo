import { expect } from '@playwright/test';
import { linkCode } from '@ensydo/kernel';
import { addTask, layoutShifts, settled, setUp, tasks, test, toast, withMotion } from './helpers';

/**
 * Phones: what moves on its own, without a tap (layout-shift entries without recent input, what
 * CLS counts and the telemetry's `layout shift` spans report). Each case was among the largest
 * in telemetry (QnPanCOH).
 */

test(
  "phone: the pill's shape changing by itself (Undo's end folding away) moves no box",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    const shifts = await layoutShifts(a);
    await setUp(a, `e2e-pill-shift-${Date.now()}`);
    // (Added at the default size: addTask types into the desktop's new-task row.)
    for (const title of ['Second', 'First']) await addTask(a, title);
    await a.setViewportSize({ width: 432, height: 936 });
    await settled(a);
    await shifts.read();
    // Done: Undo shows over the pill (after the tap: not counted); 6 s later it goes by itself. The
    // pill's box once grew around Undo and back: its top-left moved (8flN8qv7, shift 0.11–0.32 in
    // telemetry).
    await tasks(a).filter({ hasText: 'First' }).getByRole('checkbox').tap();
    await expect(toast(a, 'done').getByRole('button', { name: 'Undo' })).toBeVisible();
    // (The done row leaving the list is the tap's. Undo's ring turns until it goes: no settled().)
    await a.waitForTimeout(1500);
    await shifts.read();
    await expect(a.getByTestId('undo')).toHaveCount(0, { timeout: 15_000 });
    await settled(a);
    await a.waitForTimeout(500);
    const { total, moved } = await shifts.read();
    expect(total, moved).toBeLessThan(0.001);
    await ctx.close();
  },
);

test(
  'phone: closing a task open in place without a tap (Back) moves no box, the header coming back neither',
  { tag: '@visual' },
  async ({ browser }) => {
    // (With motion: it checks an animation.)
    const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    // (With input too: the header takes its place as its slide ends, under 500 ms after Back here,
    // later on a slow phone, where it counts.)
    const shifts = await layoutShifts(a, { withInput: true });
    await setUp(a, `e2e-header-shift-${Date.now()}`, (s) =>
      s.tasks(s.inbox, ['Third', 'Second', 'First']),
    );
    await a.setViewportSize({ width: 432, height: 936 });
    await settled(a);
    await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').tap();
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    await settled(a);
    await a.waitForTimeout(600);
    await shifts.read();
    // Back (the phone's, not a tap on the page): the card closes, the page's header slides back in
    // over the list and then takes its place in the layout, the list's scroll making up for it. But
    // <main> itself moved down by the header's height (bH3dsoti, main the largest shift in
    // telemetry).
    await a.goBack();
    await expect(a.getByTestId('inline-detail')).toHaveCount(0);
    await settled(a);
    await a.waitForTimeout(600);
    const { total, moved } = await shifts.read();
    expect(total, moved).toBeLessThan(0.001);
    await ctx.close();
  },
);

test(
  'desktop: opening the list, or a link to a task far down it, moves no box as the rest of the rows come in',
  { tag: '@visual' },
  async ({ browser }) => {
    // A long real-world list's shape: sections of a few to dozens of tasks.
    const sections: [string, number][] = [
      ['Doing', 2],
      ['Review', 15],
      ['Todo', 19],
      ['Backlog', 41],
      ['Later', 29],
    ];
    // (900 px: the link's row lands with the next section's heading and Add a task row at the
    // window's bottom edge, ssaw5QPV.)
    const ctx = await browser.newContext({ viewport: { width: 1707, height: 900 } });
    const a = await ctx.newPage();
    const shifts = await layoutShifts(a);
    let list = '';
    let far = '';
    await setUp(a, `e2e-start-shift-${Date.now()}`, async (s) => {
      const l = await s.list('Projects', {
        sections: sections.map(([name]) => name),
        tasks: sections.flatMap(([section, n]) =>
          Array.from({ length: n }, (_, i) => ({ title: `${section} ${i}`, section })),
        ),
      });
      list = l.path;
      far = `/t/${linkCode(l.tasks['Backlog 30']!)}`;
      s.open(l);
    });
    await settled(a);
    // A start: rows in sight were laid out at a phone's row height first (content-visibility's
    // placeholder) and shrank on the next frame, the rows below with them (0.034, 8tOWbDF1).
    await a.goto(list);
    await expect(tasks(a).first()).toBeVisible();
    await settled(a);
    await a.waitForTimeout(1000);
    let { total, moved } = await shifts.read();
    expect(total, moved).toBeLessThan(0.001);
    // A link to a task far down: its section is built down to its row and scrolled to, the
    // sections above it had only their first rows and grew a frame later, pushing it out of sight
    // (0.45; in telemetry 0.14–0.4 on each task link opened). The section below it, in sight under
    // it, had none of the first rows (handed out from the list's top): its heading and Add a task
    // row at the window's edge went out of sight as its rows came in a frame later (ssaw5QPV).
    await a.goto(far);
    await expect(a).toHaveURL(new RegExp(far));
    await expect(tasks(a).filter({ hasText: 'Backlog 30' })).toBeInViewport();
    await settled(a);
    await a.waitForTimeout(1000);
    ({ total, moved } = await shifts.read());
    expect(total, moved).toBeLessThan(0.001);
    await ctx.close();
  },
);

test(
  'desktop: starting on a board of short columns moves no box (New task under each column stays put)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
    const a = await ctx.newPage();
    const shifts = await layoutShifts(a);
    // More columns than fit, a few cards each: those out of sight are skipped (content-visibility).
    const columns = ['Backlog', 'Todo', 'Doing', 'Review', 'Waiting', 'Done', 'Ideas', 'Later'];
    let board = '';
    await setUp(a, `e2e-board-shift-${Date.now()}`, async (s) => {
      const l = await s.list('Board', {
        layout: 'board',
        sections: columns,
        tasks: columns.flatMap((section) =>
          Array.from({ length: 3 }, (_, i) => ({ title: `${section} ${i}`, section })),
        ),
      });
      board = l.path;
      s.open(l);
    });
    await settled(a);
    // A start on it: each column's scroller was laid out at the skipped one's 60vh in its first
    // frame, the New task below it near the window's bottom, and jumped up ~540 px on the next
    // (CLS ~0.2 on most desktop starts on a board in telemetry, 5mp0mZGw).
    await shifts.read();
    await a.goto(board);
    await expect(a.getByTestId('column-below').first()).toBeVisible();
    await settled(a);
    await a.waitForTimeout(1000);
    const { total, moved } = await shifts.read();
    expect(total, moved).toBeLessThan(0.001);
    await ctx.close();
  },
);
