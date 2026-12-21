import { describe, expect, it } from 'vitest';
import { SwipeActionSchema } from '@ensydo/kernel';
import { SWIPE_ACTIONS, swipeFits, swipeable, type SwipeState } from './swipe';

/** A row 300 px wide: it acts from 105 px on (35 % of its width, at most 110 px). */
function setUp(o: { enabled?: (dir: 'left' | 'right') => boolean; paused?: boolean } = {}) {
  /** Where the row's touch is followed (its events reach it from wherever they go) */
  const doc = new EventTarget();
  const el = Object.assign(new EventTarget(), {
    ownerDocument: doc,
    offsetWidth: 300,
    /** What a press starts on: the drag handle or the checkbox don't swipe */
    onHandle: false,
    closest: () => (el.onHandle ? el : null),
    setPointerCapture: () => {},
  });
  const state: SwipeState = { dx: 0, active: false, armed: false };
  const swiped: string[] = [];
  const opts = {
    state,
    enabled: o.enabled ?? (() => true),
    onswipe: (dir: 'left' | 'right') => void swiped.push(dir),
    paused: () => !!o.paused,
  };
  const detach = swipeable(opts)(el as unknown as HTMLElement) as () => void;
  const fire = (type: string, x = 0, y = 0, extra: Record<string, unknown> = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), {
      pointerType: 'touch',
      pointerId: 1,
      clientX: x,
      clientY: y,
      ...extra,
    });
    // (On the page, the row's events go through the document on their way.)
    if (type === 'pointerdown' || type === 'click') el.dispatchEvent(e);
    else doc.dispatchEvent(e);
    return e;
  };
  /** A swipe from 100 to `to` (px), let go there */
  const swipe = (to: number, dy = 0) => {
    fire('pointerdown', 100, 100);
    fire('pointermove', 100 + (to - 100) / 2, 100 + dy / 2);
    fire('pointermove', to, 100 + dy);
  };
  return { el, doc, state, swiped, fire, swipe, detach, o };
}

describe('swipeable', () => {
  it('follows a horizontal swipe and acts once it went far enough', () => {
    const t = setUp();
    t.swipe(250);
    expect(t.state).toEqual({ dx: 150, active: true, armed: true });
    t.fire('pointerup', 250, 100);
    expect(t.swiped).toEqual(['right']);
    expect(t.state).toEqual({ dx: 0, active: false, armed: false });
  });

  it('springs back from a short swipe', () => {
    const t = setUp();
    t.swipe(40);
    expect(t.state).toMatchObject({ dx: -60, active: true, armed: false });
    t.fire('pointerup', 40, 100);
    expect(t.swiped).toEqual([]);
  });

  it('leaves vertical moves to scrolling', () => {
    const t = setUp();
    t.swipe(115, 80);
    expect(t.state).toEqual({ dx: 0, active: false, armed: false });
    t.fire('pointerup', 115, 180);
    expect(t.swiped).toEqual([]);
    // Too little to tell: nothing yet.
    t.fire('pointerdown', 100, 100);
    t.fire('pointermove', 105, 102);
    expect(t.state.active).toBe(false);
  });

  it('resists where swiping does nothing, and doesn’t act there', () => {
    const t = setUp({ enabled: (dir) => dir === 'right' });
    t.swipe(-500);
    expect(t.state.dx).toBe(-100);
    expect(t.state.armed).toBe(false);
    t.fire('pointerup', -500, 100);
    expect(t.swiped).toEqual([]);
  });

  it('only for touch, and not from the handle or the checkbox', () => {
    const t = setUp();
    t.fire('pointerdown', 100, 100, { pointerType: 'mouse' });
    t.fire('pointermove', 300, 100, { pointerType: 'mouse' });
    expect(t.state.active).toBe(false);
    t.el.onHandle = true;
    t.swipe(300);
    expect(t.state.active).toBe(false);
  });

  it('follows only the finger it started with, and stops when cancelled', () => {
    const t = setUp();
    t.fire('pointerdown', 100, 100);
    t.fire('pointermove', 300, 100, { pointerId: 2 });
    expect(t.state.active).toBe(false);
    t.fire('pointermove', 250, 100);
    expect(t.state.armed).toBe(true);
    t.fire('pointerup', 250, 100, { pointerId: 2 });
    expect(t.state.armed).toBe(true);
    t.fire('pointercancel');
    expect(t.state).toEqual({ dx: 0, active: false, armed: false });
    expect(t.swiped).toEqual([]);
  });

  it('springs back when detached mid-swipe, and doesn’t act', () => {
    const t = setUp();
    t.swipe(250);
    expect(t.state.armed).toBe(true);
    t.detach();
    expect(t.state).toEqual({ dx: 0, active: false, armed: false });
    t.fire('pointerup', 250, 100);
    expect(t.swiped).toEqual([]);
  });

  it('starts afresh with a first touch after one that ended unseen (CNUNel4v)', () => {
    const t = setUp();
    // A swipe whose end never reached the row.
    t.swipe(150);
    expect(t.state.dx).toBe(50);
    // The next touch is the first one again (no other finger down): it's followed from its start.
    t.fire('pointerdown', 200, 100, { pointerId: 2, isPrimary: true });
    expect(t.state).toEqual({ dx: 0, active: false, armed: false });
    t.fire('pointermove', 180, 100, { pointerId: 2 });
    t.fire('pointermove', 80, 100, { pointerId: 2 });
    expect(t.state).toEqual({ dx: -120, active: true, armed: true });
    t.fire('pointerup', 80, 100, { pointerId: 2 });
    expect(t.swiped).toEqual(['left']);
    expect(t.state).toEqual({ dx: 0, active: false, armed: false });
  });

  it('leaves a second finger alone', () => {
    const t = setUp();
    t.swipe(150);
    t.fire('pointerdown', 300, 100, { pointerId: 2, isPrimary: false });
    t.fire('pointermove', 260, 100);
    expect(t.state.dx).toBe(160);
    t.fire('pointerup', 260, 100);
    expect(t.swiped).toEqual(['right']);
  });

  it('stops while the row is being dragged', () => {
    const t = setUp({ paused: true });
    t.swipe(250);
    expect(t.state.active).toBe(false);
  });

  it('swallows the click that ends a swipe, but not later ones', () => {
    const t = setUp();
    t.swipe(250);
    t.fire('pointerup', 250, 100);
    expect(t.fire('click').defaultPrevented).toBe(true);
    expect(t.fire('click').defaultPrevented).toBe(false);
    // A tap isn't a swipe: its click goes through.
    t.fire('pointerdown', 100, 100);
    t.fire('pointerup', 100, 100);
    expect(t.fire('click').defaultPrevented).toBe(false);
  });

  it('lets go of the row when detached', () => {
    const t = setUp();
    t.detach();
    t.swipe(250);
    expect(t.state.active).toBe(false);
  });

  it('offers every action with a label', () => {
    expect(SWIPE_ACTIONS.map((a) => a.value)).toEqual([
      'select',
      'complete',
      'delete',
      'today',
      'tomorrow',
      'date',
      'menu',
      'none',
    ]);
    for (const a of SWIPE_ACTIONS) expect(a.label()).toBeTruthy();
  });

  it('offers the same actions as the synced setting allows (U7GCY2G4)', () => {
    expect(SWIPE_ACTIONS.map((a) => a.value)).toEqual(SwipeActionSchema.options);
  });

  it('on a note: only select, delete and its menu (no done, no date)', () => {
    const fits = SWIPE_ACTIONS.filter((a) => swipeFits(a.value, 'note')).map((a) => a.value);
    expect(fits).toEqual(['select', 'delete', 'menu']);
    const onTask = SWIPE_ACTIONS.filter((a) => swipeFits(a.value, 'task')).map((a) => a.value);
    expect(onTask).toEqual(SWIPE_ACTIONS.map((a) => a.value).filter((v) => v !== 'none'));
    expect(swipeFits('date', undefined)).toBe(true);
  });
});
