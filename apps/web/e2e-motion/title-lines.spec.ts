/**
 * A card closing in place hands its title over to its row line by line (LB7TQgjt: closing a task caused a jump in the wrapped rows, the line spacing was not
 * consistent). The card scales its title down to the row's size as it lands, so its
 * first line met the row's, but its lines were further apart than the row's even scaled (16.5 px
 * on 26 against 16 on 22): the second line jumped 3 px up as the row took over, the third 6.
 *
 * Every frame of the close, the card's title lines and the row's: the card's last frame against
 * the row's first one after it, the step from each line to the next. (Where the first line lands
 * is title-rest's and title-glide's: they see the letters. Here a field's lines are counted from
 * its line height, which the browser's rounding of the half leading puts up to half a pixel off
 * the letters.)
 */
import { expect, test } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { openStage, PHONE } from './stage';

/** A title of two lines in its row, and one the row cuts (four lines there, more in the card) */
const IDS = ['path-phone-two', 'path-phone-cut'];

test.use({ channel: 'chromium' });

type Frame = { card: number[] | null; row: number[] | null };

for (const id of IDS) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id)!;
  test(`a closing card's title lines land on its row's: ${id}`, async ({ browser }) => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    const stage = await openStage(page, id);
    await stage.act('open');
    await stage.settled();
    await page.evaluate(
      (start) => ((window as unknown as { start: string }).start = start),
      scenario.task!.slice(0, 20),
    );
    const seen = await stage.watch((): Frame => {
      const start = (window as unknown as { start: string }).start;
      // The card's title (a field): its lines' middles, as drawn (scaled as it lands)
      const field = [
        ...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-detail-title]'),
      ].find((f) => f.value.startsWith(start) && !f.closest('.warm-card'));
      let card: number[] | null = null;
      if (field && field.offsetHeight) {
        const r = field.getBoundingClientRect();
        const cs = getComputedStyle(field);
        const k = r.height / field.offsetHeight;
        const top = r.top + (parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth)) * k;
        const lh = parseFloat(cs.lineHeight) * k;
        const n = Math.round(
          (field.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) /
            parseFloat(cs.lineHeight),
        );
        card = Array.from({ length: n }, (_, i) => top + (i + 0.5) * lh);
      }
      // The row's title (inline text): each line box's middle
      const title = [...document.querySelectorAll<HTMLElement>('[data-testid=task-title]')].find(
        (t) => t.textContent?.trim().startsWith(start),
      );
      let row: number[] | null = null;
      if (title) {
        const range = document.createRange();
        range.selectNodeContents(title);
        const tops = new Map<number, number>();
        for (const q of range.getClientRects())
          if (q.height) tops.set(Math.round(q.top), q.top + q.height / 2);
        row = [...tops.values()].sort((a, b) => a - b);
      }
      return { card, row };
    });
    await stage.act('close-back');
    await stage.settled();
    const frames = await seen();

    const last = frames.findLastIndex((f) => f.card);
    expect(last, 'the card was seen closing').toBeGreaterThan(0);
    const after = frames.slice(last + 1).find((f) => f.row);
    expect(after, 'its row took over').toBeTruthy();
    const card = frames[last]!.card!;
    const row = after!.row!;
    expect(row.length, 'the title wraps in its row').toBeGreaterThan(1);
    expect(card.length, 'the card shows every line its row does').toBeGreaterThanOrEqual(
      row.length,
    );
    // From each line to the next, the row's step as the card's, within half a pixel (before, 3).
    const steps = row.slice(1).map((mid, i) => mid - row[i]! - (card[i + 1]! - card[i]!));
    expect(
      steps.every((d) => Math.abs(d) < 0.5),
      `row's step minus the card's, line by line: ${steps.map((d) => d.toFixed(2)).join(', ')}`,
    ).toBe(true);
    await context.close();
  });
}
