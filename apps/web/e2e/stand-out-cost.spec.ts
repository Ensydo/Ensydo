import { expect, type Locator } from '@playwright/test';
import { againstVeil, setUp, test, touchAgain } from './helpers';

/**
 * Phones: a new task's card in place, or a task open in place, stands out by the list receding
 * under one veil (MainPane `.row-veil`, layout.css), from the frame after the tap, as the card
 * starts to grow (JSixEdrs). Not by each row fading: every row that stepped back was restyled in
 * that frame and faded on a layer of its own (~30 in sight, ~80 and their headings on long lists
 * before 4yqDa6nV), dropped frames of the card's opening on a Galaxy S23, and the layers made in
 * the card's first frame left strips of the list unpainted for a frame or two on a phone (the rows
 * "dimming twice", QMapSEmm).
 *
 * Counted, not timed: no row starts a fade (opacity transition) while the card opens, and the veil
 * covers the list's view.
 */

test(
  'phone: + and a task open in place recede the list under one veil, no row fading',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 412, height: 915 },
    });
    const a = await ctx.newPage();
    await a.addInitScript(() => {
      localStorage.setItem('ensydo:phone-details', '"inline"');
      // The rows whose fade (opacity) starts, per frame
      const w = window as unknown as { zzFades: Map<unknown, number> };
      w.zzFades = new Map();
      addEventListener(
        'transitionrun',
        (e) => {
          const t = e.target as Element;
          if (e.propertyName !== 'opacity' || !t.matches('main li[data-testid=task]')) return;
          const frame = document.timeline.currentTime;
          w.zzFades.set(frame, (w.zzFades.get(frame) ?? 0) + 1);
        },
        true,
      );
    });
    await setUp(a, `e2e-stand-out-cost-${Date.now()}`, async (s) => {
      s.open(
        await s.list('Home', {
          tasks: Array.from({ length: 120 }, (_, i) => `Task number ${i + 1}`),
        }),
      );
    });
    await touchAgain(a);
    await expect(a.locator('main [data-testid=task]').first()).toBeVisible();
    // At the list's end, where + writes the new task (its rows built as they come near)
    await expect
      .poll(() =>
        a.evaluate(() => {
          const list = document.querySelector<HTMLElement>('[data-glass-scroller]')!;
          list.scrollTop = list.scrollHeight;
          return document.querySelector('main [data-testid=task]:last-of-type')
            ? [...document.querySelectorAll('main [data-testid=task-title]')].some(
                (t) => t.textContent?.trim() === 'Task number 120',
              ) && list.scrollTop + list.clientHeight >= list.scrollHeight - 1
            : false;
        }),
      )
      .toBe(true);
    await a.waitForTimeout(1000);
    const fades = () =>
      a.evaluate(() => {
        const w = window as unknown as { zzFades: Map<unknown, number> };
        return [...w.zzFades.values()].reduce((x, y) => x + y, 0);
      });
    const clear = () =>
      a.evaluate(() => (window as unknown as { zzFades: Map<unknown, number> }).zzFades.clear());
    /** The veil is up, over all of the list's view and the screen below it */
    const veiled = () =>
      expect
        .poll(() =>
          a.evaluate(() => {
            const veil = document.querySelector<HTMLElement>('[data-testid=row-veil]');
            if (!veil) return 'no veil';
            const v = document.querySelector('[data-glass-scroller]')!.getBoundingClientRect();
            const b = veil.getBoundingClientRect();
            const s = getComputedStyle(veil);
            if (s.visibility !== 'visible' || Number(s.opacity) < 0.999) return `veil ${s.opacity}`;
            return b.top <= v.top &&
              b.bottom >= innerHeight &&
              b.left <= v.left &&
              b.right >= v.right
              ? 'over the list'
              : `veil ${JSON.stringify(b)} list ${JSON.stringify(v)}`;
          }),
        )
        .toBe('over the list');
    /**
     * What the veil must leave as it is: the rows, their headings and what steps back keep their own
     * opacity (no per-row dimming), the card and the header's pill are drawn over it, a row under it
     */
    const asItShould = async (card: Locator) => {
      const faded = await a.evaluate(
        () =>
          [
            ...document.querySelectorAll<HTMLElement>(
              'main li[data-testid=task], main [data-section-heading] > *, main [data-steps-back]',
            ),
          ]
            .filter(
              (el) => !el.closest('[data-float-card]') && el.getBoundingClientRect().height > 0,
            )
            .filter((el) => getComputedStyle(el).opacity !== '1').length,
      );
      expect(faded, 'rows and headings faded each on their own').toBe(0);
      expect(await againstVeil(card), 'the card').toBe('over');
      expect(await againstVeil(a.getByRole('heading', { level: 1 })), "the header's pill").toBe(
        'over',
      );
      expect(
        await againstVeil(
          a.locator('main [data-testid=task-title]', { hasText: /^Task number 105$/ }).first(),
        ),
        'a row',
      ).toBe('under');
    };
    const unveiled = () =>
      expect
        .poll(() =>
          a.evaluate(
            () => getComputedStyle(document.querySelector('[data-testid=row-veil]')!).visibility,
          ),
        )
        .toBe('hidden');

    const card = a.getByTestId('new-task-card');
    for (const round of [1, 2]) {
      await clear();
      await a.getByTestId('fab-add').tap();
      await expect(card).toBeVisible();
      await expect(card).not.toHaveAttribute('data-floating');
      await expect(a.locator('main[data-dim-rows]')).toHaveCount(1);
      await veiled();
      expect(await fades(), `+, round ${round}: rows that faded`).toBe(0);
      await asItShould(card);
      await a.keyboard.press('Escape');
      await expect(card).toHaveCount(0);
      await expect(a.locator('main[data-dim-rows]')).toHaveCount(0);
      await unveiled();
      expect(await fades(), `+, round ${round}: rows that faded coming back`).toBe(0);
    }

    // A task open in place, the same
    for (const round of [1, 2]) {
      await clear();
      await a
        .locator('main [data-testid=task-title]', { hasText: /^Task number 110$/ })
        .first()
        .tap();
      await expect(a.locator('[data-float-card]')).toBeVisible();
      await veiled();
      expect(await fades(), `open, round ${round}: rows that faded`).toBe(0);
      await asItShould(a.locator('[data-float-card]'));
      await a.goBack();
      await expect(a.locator('[data-float-card]')).toHaveCount(0);
      await unveiled();
      expect(await fades(), `open, round ${round}: rows that faded coming back`).toBe(0);
    }
    await ctx.close();
  },
);
