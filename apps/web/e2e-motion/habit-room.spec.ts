/**
 * Part of `pnpm motion:check`: a habit card dragged into another category, the cards making room
 * by HabitsPage's own FLIP (`habit-flip`) and nothing else. dnd-kit's sortable played its own
 * glide over it, from its droppable shapes, which are stale while the cards move: under load a
 * card restarted from a column away, a 369 px jump (https://app.ensydo.com/t/rJNXoPhD). Here no
 * other glide may move a card, every glide starts where its card was drawn on the frame before,
 * none starts anew toward the place it's already going to (it stood still for a frame), and
 * nothing but Svelte moves the cards in the DOM. CPU 4× slower (HABIT_ROOM_THROTTLE).
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use(DESKTOP);

const THROTTLE = Number(process.env.HABIT_ROOM_THROTTLE ?? 4);

test('habits making room glide from where they are', async ({ page }) => {
  const stage = await openStage(page, 'habit-drag', { init: spy });
  await stage.cpu(THROTTLE);
  await stage.act('habit-drag');
  await stage.cpu(1);
  await page.waitForTimeout(600);
  const w = await page.evaluate(
    () =>
      (
        window as unknown as {
          habitRoom: {
            offs: unknown[];
            moves: string[];
            foreign: string[];
            restarts: string[];
            glides: number;
          };
        }
      ).habitRoom,
  );
  console.log(JSON.stringify(w));
  expect(w.glides).toBeGreaterThan(2);
  expect(w.moves).toEqual([]);
  expect(w.foreign).toEqual([]);
  expect(w.restarts).toEqual([]);
  expect(w.offs).toEqual([]);
});

/** Each glide's start against where its card was drawn on the frame before; DOM moves by others */
function spy() {
  const w = {
    offs: [] as unknown[],
    moves: [] as string[],
    foreign: [] as string[],
    restarts: [] as string[],
    glides: 0,
  };
  // The place in the layout each card's last glide went to, and the glide
  const aims = new Map<Element, { place: string; glide: Animation }>();
  (window as unknown as { habitRoom: typeof w }).habitRoom = w;
  const name = (el: Element) =>
    el.querySelector('[data-testid=habit-name]')?.textContent?.trim() ?? '?';
  // Where each card was drawn, and how far it moved, on the last frame (read before the page's own
  // callbacks of that frame: registered a frame earlier, so this one runs first).
  let seen = new Map<Element, { x: number; y: number; step: number }>();
  const frame = () => {
    const now = new Map<Element, { x: number; y: number; step: number }>();
    for (const el of document.querySelectorAll('[data-habit-grid] > [data-habit-id]')) {
      const r = el.getBoundingClientRect();
      const was = seen.get(el);
      const step = was ? Math.hypot(r.left - was.x, r.top - was.y) : 0;
      now.set(el, { x: r.left, y: r.top, step });
    }
    seen = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, keyframes, options) {
    // (A motion of the runtime's says which it is: its id is the runtime's own, lib/motion/runtime.)
    const o = typeof options === 'object' ? (options as { id?: string; motion?: string }) : {};
    const id = o.id === 'motion-runtime' ? o.motion : o.id;
    const was = seen.get(this);
    const ms = typeof options === 'object' ? Number(options.duration ?? 0) : Number(options ?? 0);
    if (id !== 'habit-flip' && ms > 0 && was && JSON.stringify(keyframes).includes('translate'))
      w.foreign.push(`${name(this)} ${JSON.stringify(keyframes)}`);
    if (id === 'habit-flip' && was && Array.isArray(keyframes)) {
      const t = String((keyframes[0] as { translate?: string }).translate ?? '');
      const [dx = 0, dy = 0] = t.split(' ').map(parseFloat);
      if (t) {
        w.glides++;
        // Started anew toward the place it was already gliding to: it stands still for a frame.
        const el = this as HTMLElement;
        const place = `${el.offsetLeft} ${el.offsetTop}`;
        const aim = aims.get(this);
        if (aim?.place === place && aim.glide.playState !== 'finished') w.restarts.push(name(this));
        const r = this.getBoundingClientRect();
        const off = Math.round(Math.hypot(r.left + dx - was.x, r.top + dy - was.y));
        // A glide under way moves on between that frame and this one: by about a frame's step.
        if (off > was.step * 2 + 8) w.offs.push({ habit: name(this), off, step: was.step });
      }
    }
    const a = animate.call(this, keyframes, options);
    if (id === 'habit-flip' && a.effect instanceof KeyframeEffect) {
      const el = this as HTMLElement;
      aims.set(this, { place: `${el.offsetLeft} ${el.offsetTop}`, glide: a });
    }
    return a;
  };
  // dnd-kit's sortable plugin moves the dragged element in the DOM itself (OptimisticSorting).
  const insert = Element.prototype.insertAdjacentElement;
  Element.prototype.insertAdjacentElement = function (this: Element, where, el) {
    if (el.matches('[data-habit-id]') || this.matches('[data-habit-id]'))
      w.moves.push(`${name(el)} ${where} ${name(this)}`);
    return insert.call(this, where, el);
  };
}
