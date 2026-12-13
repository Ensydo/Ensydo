import { expect, type Page } from '@playwright/test';
import { localDay, setUp, tasks, test } from './helpers';

// The When chip in a task's bottom row (TaskDetailFooter): its colours are fixed whatever the
// accent (VBFnoNnj: grey, blue = today, red = overdue), as its row's dates are
// (RlOgrnxn: a start on an earlier day, or a deadline today or missed, is late). Relations only,
// never the colours themselves: late, today and the rest differ from each other, and none of
// them changes with the accent. A later deadline in a plain chip isn't red on its own either.

const at = (date: string) => ({ date, time: null });
const ACCENTS = ['orange', 'blue', 'green', 'neutral'] as const;

async function chipColours(a: Page, title: string) {
  await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
  const chip = a
    .locator('button:has([data-testid=when-start]), button:has([data-testid=when-deadline])')
    .filter({ visible: true });
  await expect(chip).toHaveCount(1);
  await expect.poll(() => chip.evaluate((el) => el.getAnimations().length)).toBe(0);
  const read = () =>
    chip.evaluate((el) => {
      const flag = el.querySelector('[data-testid=when-deadline]');
      return {
        text: getComputedStyle(el).color,
        fill: getComputedStyle(el).backgroundColor,
        deadline: flag ? getComputedStyle(flag).color : null,
      };
    });
  const byAccent = {} as Record<(typeof ACCENTS)[number], Awaited<ReturnType<typeof read>>>;
  for (const accent of ACCENTS) {
    await a.evaluate((x) => (document.documentElement.dataset.accent = x), accent);
    byAccent[accent] = await read();
  }
  await a.keyboard.press('Escape');
  return byAccent;
}

for (const scheme of ['light', 'dark'] as const) {
  test(
    `the When chip: late, today and later read apart, whatever the accent (${scheme})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        colorScheme: scheme,
        viewport: { width: 1280, height: 800 },
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-when-chip-${scheme}-${Date.now()}`, async (s) => {
        await s.tasks(s.inbox, [
          { title: 'Started yesterday', start: at(localDay(-1)) },
          { title: 'Starts today', start: at(localDay(0)) },
          { title: 'Starts next week', start: at(localDay(7)) },
          { title: 'Due today', deadline: at(localDay(0)) },
          { title: 'Later with a deadline', start: at(localDay(7)), deadline: at(localDay(14)) },
        ]);
      });
      const late = await chipColours(a, 'Started yesterday');
      const today = await chipColours(a, 'Starts today');
      const later = await chipColours(a, 'Starts next week');
      const due = await chipColours(a, 'Due today');
      const withDeadline = await chipColours(a, 'Later with a deadline');

      for (const c of [late, today, later, due, withDeadline]) {
        // Not following the accent.
        for (const accent of ACCENTS) expect(c[accent]).toEqual(c.orange);
      }
      const { orange: l } = late;
      const { orange: t } = today;
      const { orange: p } = later;
      expect(new Set([l.text, t.text, p.text]).size, 'three different text colours').toBe(3);
      expect(l.fill, 'late and today on different fills').not.toBe(t.fill);
      // A deadline today is late, as in its row.
      expect(due.orange.text).toBe(l.text);
      // A later deadline in a plain chip: plain, its deadline in the chip's colour.
      expect(withDeadline.orange.text).toBe(p.text);
      expect(withDeadline.orange.deadline).toBe(p.text);
      await ctx.close();
    },
  );
}
