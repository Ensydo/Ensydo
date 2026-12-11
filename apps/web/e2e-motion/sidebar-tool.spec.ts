/**
 * Part of `pnpm motion:check`: the button at the sidebar's foot and Ctrl/⌘+\\ fold the sidebar
 * to its icon strip, Ctrl/⌘+\\ brings it back (scenario sidebar). The page beside it moves with
 * the sidebar island's edge, frame by frame: from where the old page's title was, Upcoming
 * (centred) slid 365 px under a 240 px column, overtaking its edge and then catching up (WyIEcUxi).
 *
 * Since the islands (BOuZt1bm) the sidebar is a floating island at the window's left; folding, it
 * narrows to its left edge and the list (right after the island) glides with that edge, so the
 * island's width is what slides, and the page keeps to its right edge.
 *
 * Tasks ↔ Habits in the sidebar's head (scenario sidebar-tool): since the tool rail is in the
 * sidebar, the sidebar stays in every tool, so neither the island nor the page beside
 * it moves. (When the sidebar came and went with the Tasks tool, the pane snapped to its place and
 * the sidebar's inside came after, hr8Ym8Yn.)
 */
import { expect, test, type Page } from './fixtures';

// Full Chromium: it draws what the compositor plays, as the user's browser does.
test.use({ channel: 'chromium' });

type Frame = {
  t: number;
  gap: number;
  /** The island's width as drawn */
  edge: number;
  /** Its right edge */
  right: number;
  active: boolean;
  title: string;
};

/**
 * Per frame from the click until things rest: the page title's distance from the sidebar's edge.
 * Until the edge has kept still for 400 ms after it moved (or 5 s; `still`: 1.5 s, nothing should
 * move): a fixed second from before the click cut the slide off on a busy runner, where the click
 * alone took most of it.
 */
async function framesOf(page: Page, press: () => Promise<void>, still = false) {
  await page.evaluate((still) => {
    const w = window as { frames?: Frame[]; rested?: boolean };
    w.frames = [];
    w.rested = false;
    const start = performance.now();
    let moved = 0;
    requestAnimationFrame(function frame(t) {
      // The sidebar as drawn: its inside, less what its clip cuts off at the right (the
      // redesign's G2: folding clips it to the icon strip; the container stays in place)
      const inner = document.querySelector('[data-probe=sidebar] > [data-slot=sidebar-inner]')!;
      const r = inner.getBoundingClientRect();
      const px = (v: string) => {
        const calc = /^calc\(\s*(-?[\d.]+)%\s*([+-])\s*(-?[\d.]+)px\s*\)$/.exec(v);
        if (calc) return (+calc[1]! / 100) * r.width + (calc[2] === '-' ? -1 : 1) * +calc[3]!;
        if (v.endsWith('%')) return (parseFloat(v) / 100) * r.width;
        return parseFloat(v) || 0;
      };
      const inset = /^inset\((.*?)(?:\s+round\b.*)?\)$/.exec(getComputedStyle(inner).clipPath);
      // (Its values, split at the spaces outside calc()'s parentheses: top right bottom left)
      const parts = inset ? (inset[1]!.match(/calc\([^)]*\)|\S+/g) ?? []) : [];
      const cut = parts.length >= 2 ? px(parts[1]!) : parts.length ? px(parts[0]!) : 0;
      const left = r.left;
      const right = r.right - cut;
      const title = document.querySelector('main h1, [data-slot=sidebar-inset] h1');
      const prev = w.frames!.at(-1);
      const edge = Math.round((right - left) * 100) / 100;
      if (prev && (prev.edge !== edge || prev.right !== right)) moved = t;
      w.frames!.push({
        t,
        gap: title ? title.getBoundingClientRect().left - right : NaN,
        title: title?.textContent?.trim() ?? '',
        edge,
        right,
        active: !!document.querySelector(
          '[data-probe=sidebar] [data-sidebar=menu-button][data-active]:not([data-active=false])',
        ),
      });
      const waited = performance.now() - start;
      if ((moved && t - moved > 400) || waited > 5000 || (still && !moved && waited > 1500))
        w.rested = true;
      else requestAnimationFrame(frame);
    });
  }, still);
  await press();
  await page.waitForFunction(() => (window as { rested?: boolean }).rested, null, {
    timeout: 10_000,
  });
  return page.evaluate(() => (window as { frames?: Frame[] }).frames!);
}

/** The islands' layout (the list right after the island) and, narrower, the full layout */
const WIDTHS = [1920, 1100];

/**
 * (The fold buttons and Ctrl+\\ one after the other on one stage: the same fold. Light only: what's
 * checked are edges in px, which the theme doesn't move; sidebar-tool's own scenario is dark.)
 */
const CASES = [
  { name: 'Tasks ↔ Habits', scenario: 'sidebar-tool', steps: ['tool-tasks', 'tool-habits'] },
  {
    name: 'the fold buttons, Ctrl+\\',
    scenario: 'sidebar',
    // (Folded, the way back is the icon strip, hovered, or the shortcut: the round button at the
    // bottom left went with the redesign)
    steps: ['sidebar-close', 'Control+Backslash', 'Control+Backslash', 'Control+Backslash'],
  },
] as const;

const theme = 'light';
for (const width of WIDTHS)
  for (const c of CASES)
    test(`${c.name}: the page keeps to the sidebar island's edge (${width} px)`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport: { width, height: 936 } });
      const page = await context.newPage();
      await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
      await page.addInitScript(
        ([theme, scenario]) => {
          window.name = 'motion-stage';
          window.motionLabConfig = { scenario, speed: 1, theme };
        },
        [theme, c.scenario] as const,
      );
      await page.goto('/?motion-stage');
      await page.waitForFunction(() => !!window.motionStage, null, { timeout: 60_000 });
      await page.evaluate(() => window.motionStage!.ready);
      if (c.scenario === 'sidebar-tool')
        await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible();

      for (const step of c.steps) {
        const tool = c.scenario === 'sidebar-tool';
        const all = await framesOf(
          page,
          () => (step.includes('+') ? page.keyboard.press(step) : page.getByTestId(step).click()),
          tool,
        );
        // (Tasks ↔ Habits: only the frames with the new page; the click's own frames still show
        // the old one.)
        const frames = tool
          ? all.filter((f) => (f.title === 'Routines') === (step === 'tool-habits'))
          : all;
        if (step === 'tool-tasks')
          await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toHaveCount(0);
        if (step === 'tool-habits')
          await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible();
        const moving = all.filter((f, i) => i > 0 && f.edge !== all[i - 1]!.edge);
        const shown = JSON.stringify(
          all.map((f) => [
            Math.round(f.t),
            f.edge,
            Math.round(f.right),
            Math.round(f.gap),
            f.title,
          ]),
        );
        if (tool) {
          // Another tool: the island stays as it is, every frame, and so does the page beside it
          // once shown. (Its first frame or two can still have the old page's gutter: the islands
          // place the new page's header a frame after it came, 10 px between Habits and a list;
          // an open item, as before the rail went into the sidebar, where the sidebar's slide hid it.)
          expect(moving.length, `${step}: the island moved: ${shown}`).toBe(0);
          const shownNew = frames.slice(2);
          expect(
            shownNew.every((f) => Math.abs(f.gap - frames.at(-1)!.gap) <= 1),
            `${step}: the page moved: ${shown}`,
          ).toBe(true);
          await page.waitForTimeout(300);
          continue;
        }
        // Slid, not snapped: through places between its ends, over more than one frame's time.
        // By every frame from the click and by frame times, not counts: a busy runner draws a
        // 320 ms slide in as few as 4 frames, and sometimes none at all (3 s without a frame,
        // then the sidebar in its place): no slide to judge then, only where things ended.
        expect(moving.length, `${step}: the island changed`).toBeGreaterThan(0);
        const before = all[all.indexOf(moving[0]!) - 1]!;
        if (moving[0]!.t - before.t > 320)
          test.info().annotations.push({
            type: 'unseen',
            description: `${step}: no frame drawn during the slide: ${shown}`,
          });
        else {
          const ends = [all[0]!.edge, all.at(-1)!.edge];
          expect(
            moving.filter((f) => !ends.includes(f.edge)).length,
            `${step}: the island slid: ${shown}`,
          ).toBeGreaterThanOrEqual(1);
          expect(
            moving.at(-1)!.t - before.t,
            `${step}: the slide took (ms): ${shown}`,
          ).toBeGreaterThan(150);
        }
        // From the first frame with the new page to the last: the page keeps to the island's
        // edge. (The islands' gap beside the list may differ folded and open, 48 px where the
        // window has room, 24 px where it hasn't, gIxH2bSE: then it goes from one to the other,
        // never past either.)
        const last = frames.at(-1)!;
        const first = frames[0]!;
        const [lo, hi] = [Math.min(first.gap, last.gap), Math.max(first.gap, last.gap)];
        const off = frames.map((f) =>
          Math.round(f.gap < lo ? lo - f.gap : f.gap > hi ? f.gap - hi : 0),
        );
        expect(
          Math.max(...off),
          `${step}: the page left the island's edge by (${shown})`,
        ).toBeLessThanOrEqual(2);
        await page.waitForTimeout(300);
      }
      await context.close();
    });
