/**
 * Part of `pnpm motion:check`: what a phone's tap that opens a task in place costs before its first
 * frame (meGiPFrQ). A phone spent 90–220 ms in that tap; at 4× CPU here it was
 * ~290 ms, half of it the browser restyling the page between the tap's reads and writes.
 *
 * Counted, not timed (a loaded runner's milliseconds say little): from a Chrome trace of the tap,
 * the elements restyled in it. A sibling rule ending in `*` (`.tiptap > * + *`, `peer-hover:`)
 * made Chrome restyle the whole list for each row whose attributes changed: ~650 elements per
 * restyle on the user's list (style-cost.test.ts bans them now). And the card's Tiptap editor isn't
 * built in the tap (MarkdownEditor `late`: 17–47 ms of it at 4×), only once the card has opened.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium', ...PHONE });

/**
 * Elements restyled in the tap, at most: ~350 (the stage's Agents list is shorter than the user's);
 * with `.tiptap > * + *` back, ~620.
 */
const RESTYLED = 480;

type TraceEvent = {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  tid: number;
  args?: { elementCount?: number; data?: { type?: string; elementCount?: number } };
};

test('phone: the tap that opens a task in place restyles little and builds no editor', async ({
  page,
  browser,
}) => {
  const stage = await openStage(page, 'path-agents-middle', { rest: 0 });
  for (let run = 0; run < 2; run++) {
    await page.waitForTimeout(300);
    await stage.cpu(4);
    // At the first frame after the tap: whether the card has its editor already.
    await page.evaluate(() => {
      const w = window as unknown as { editorAt?: string };
      w.editorAt = undefined;
      addEventListener(
        'click',
        () =>
          requestAnimationFrame(() => {
            const card = document.querySelector('[data-float-card]:not([data-closing])');
            w.editorAt = !card ? 'no card' : card.querySelector('.ProseMirror') ? 'built' : 'later';
          }),
        { once: true, capture: true },
      );
    });
    await browser.startTracing(page, {
      categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'],
    });
    await stage.act('open');
    const editorAt = await (
      await page.waitForFunction(() => (window as unknown as { editorAt?: string }).editorAt)
    ).jsonValue();
    const trace = JSON.parse((await browser.stopTracing()).toString()) as {
      traceEvents: TraceEvent[];
    };
    await stage.cpu(1);

    const events = trace.traceEvents;
    const click = events.find(
      (e) => e.name === 'EventDispatch' && e.ph === 'X' && e.args?.data?.type === 'click',
    );
    expect(click, `run ${run + 1}: no click in the trace`).toBeTruthy();
    const end = click!.ts + (click!.dur ?? 0);
    const restyles = events.filter(
      (e) =>
        e.name === 'UpdateLayoutTree' && e.tid === click!.tid && e.ts >= click!.ts && e.ts <= end,
    );
    const restyled = restyles.reduce(
      (n, e) => n + (e.args?.elementCount ?? e.args?.data?.elementCount ?? 0),
      0,
    );
    console.log(
      `run ${run + 1}: tap ${Math.round((click!.dur ?? 0) / 1000)} ms at 4×, ${restyles.length} restyles, ${restyled} elements, editor ${editorAt}`,
    );
    expect(editorAt, `run ${run + 1}: the editor at the first frame`).toBe('later');
    expect(restyled, `run ${run + 1}: elements restyled in the tap`).toBeLessThanOrEqual(RESTYLED);

    await stage.run('close-back');
  }
});
