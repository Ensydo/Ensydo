/**
 * Part of `pnpm motion:check`: + dragged slowly up a list with sections and back down, by touch, a
 * few px a frame as a finger does. The room for the new task moves from row to row while the rows
 * still glide from its last move, and so does the outline. Each such glide must play on the
 * compositor: one added onto those still running (composite 'add') played on the main thread
 * (Chrome tracing: `Animation` compositeFailed 16 | 64, ~130 in phone-fab-drag), so on a busy
 * frame the rows stood still, then jumped (kZqxBaSm). And the rows still get where they're going:
 * a glide started over from where it is each time, at rest, never got anywhere.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use({ ...PHONE, channel: 'chromium' });

/** Chrome's reasons an animation isn't composited (cc/animation, CompositorAnimations) */
const NON_REPLACE = 16;
const INCOMPATIBLE = 64;

test('phone: the room of + glides on the compositor while a finger sweeps', async ({
  page,
  browser,
}) => {
  const stage = await openStage(page, 'phone-fab-sections');
  const fab = (await page.getByTestId('fab-add').boundingBox())!;
  const x = fab.x + fab.width / 2;
  const y0 = fab.y + fab.height / 2;
  const finger = await stage.finger();
  /** On each step: the furthest a row is from where it's laid out, in px */
  const behind: number[] = [];
  let glides = 0;
  const step = async (y: number) => {
    await finger.move(x, y);
    const [far, n] = await page.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('main [data-testid=task]')];
      const off = rows.map(
        (r) => Math.abs(parseFloat(getComputedStyle(r).translate.split(' ')[1] ?? '0')) || 0,
      );
      const moving = rows.flatMap((r) => r.getAnimations()).length;
      return [Math.max(0, ...off), moving] as const;
    });
    behind.push(far);
    glides = Math.max(glides, n);
  };
  await browser.startTracing(page, { categories: ['devtools.timeline', 'blink.animations'] });
  await finger.down(x, y0);
  let y = y0;
  while (y > 200) await step((y -= 4));
  while (y < y0 - 150) await step((y += 4));
  await finger.up();
  await stage.settled();
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: {
      name: string;
      id2?: { local?: string };
      id?: string;
      args?: { data?: { nodeName?: string; compositeFailed?: number } };
    }[];
  };

  expect(glides, 'rows that glided at once').toBeGreaterThan(1);
  // Which animation each event is of, and what it moved (the first event of one names its node).
  const id = (e: (typeof trace.traceEvents)[number]) => e.id2?.local ?? e.id ?? '';
  const nodes = new Map<string, string>();
  for (const e of trace.traceEvents)
    if (e.name === 'Animation' && e.args?.data?.nodeName) nodes.set(id(e), e.args.data.nodeName);
  expect(nodes.size, 'animations traced').toBeGreaterThan(0);
  const failed = trace.traceEvents
    .filter(
      (e) =>
        e.name === 'Animation' &&
        (e.args?.data?.compositeFailed ?? 0) & (NON_REPLACE | INCOMPATIBLE),
    )
    .map((e) => `${e.args!.data!.compositeFailed} ${(nodes.get(id(e)) ?? '?').slice(0, 80)}`);
  // (Nothing else moves by an added animation here: + follows the finger by its own translate.)
  expect(failed, 'glides played on the main thread').toEqual([]);
  // Never more than two rooms behind (a room is ~56 px; restarted at rest, they fell further).
  expect(Math.max(...behind), 'px a row was behind where it is laid out').toBeLessThan(130);
});
