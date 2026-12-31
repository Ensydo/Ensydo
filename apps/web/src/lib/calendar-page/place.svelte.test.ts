import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '#lib/tasks.js';
import { calendarPlacing } from './place.svelte';
import type { CalendarPage } from './view.svelte';

// Unit tests run Svelte's server build: effects don't run (+ dragged in is e2e's, calendar-view).

const task = (id: string, o: Record<string, unknown> = {}) =>
  ({ id, title: id, start: null, duration: null, ...o }) as unknown as Task;

function setUp(range = 'week') {
  const cal = {
    range,
    phone: false,
    HOUR: 44,
    act: { change: vi.fn() },
    sel: { open: vi.fn() },
    shell: { wide: true },
    addBar: { newCard: null, newCardAnchor: null, openNewCard: vi.fn() },
    data: {
      view: { inbox: { id: 'inbox', open: [] } },
      edit: vi.fn(async (fn: () => unknown) => fn()),
      engine: vi.fn(),
    },
  };
  return { cal, place: calendarPlacing(cal as unknown as CalendarPage) };
}

describe('calendarPlacing', () => {
  it('places the picked task at the hour or the day tapped, once', () => {
    const { cal, place } = setUp();
    place.pickToPlace(task('a'));
    expect(place.placing?.id).toBe('a');
    place.placeAt('2026-11-04', 9 * 60 + 30);
    expect(cal.act.change).toHaveBeenCalledWith('a', {
      start: { date: '2026-11-04', time: '09:30' },
      someday: false,
    });
    expect(place.placing).toBeNull();
    place.placeAt('2026-11-04', null);
    expect(cal.act.change).toHaveBeenCalledOnce();
  });

  it('puts the task picked after a free stretch was tapped into it, and closes the sheet', () => {
    const { cal, place } = setUp();
    place.planSheet = true;
    place.slot = { day: '2026-11-05', start: 14 * 60 };
    place.pickToPlace(task('b'));
    expect(cal.act.change).toHaveBeenCalledWith('b', {
      start: { date: '2026-11-05', time: '14:00' },
      someday: false,
    });
    expect([place.slot, place.planSheet, place.placing]).toEqual([null, false, null]);
  });

  it('opens a new task’s card at the day and time, in the Inbox', () => {
    const { cal, place } = setUp();
    place.newTask('2026-11-04', 8 * 60, 60);
    expect(cal.addBar.openNewCard).toHaveBeenCalledWith(
      { section: null },
      {
        listId: 'inbox',
        at: { day: '2026-11-04', start: 480, duration: 60 },
        group: { key: 'calendar', due: { date: '2026-11-04', time: '08:00' } },
        expanded: false,
      },
    );
    expect(place.newAt).toBeNull();
  });

  describe("the month's press for a new task", () => {
    /** A window to listen on, and the day cell under the pointer as it moves */
    function stubPointer() {
      const win = new EventTarget();
      let over = '';
      vi.stubGlobal('window', win);
      vi.stubGlobal('document', {
        elementFromPoint: () => ({ closest: () => ({ dataset: { day: over } }) }),
      });
      /** A left press on the day's empty room itself */
      const press = () => {
        const target = {};
        return {
          target,
          currentTarget: target,
          button: 0,
          preventDefault: () => {},
        } as unknown as PointerEvent;
      };
      const moveTo = (day: string) => {
        over = day;
        win.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 0, clientY: 0 }));
      };
      const letGo = () => win.dispatchEvent(new Event('pointerup'));
      return { press, moveTo, letGo };
    }
    afterEach(() => vi.unstubAllGlobals());

    it('one day pressed: that day is the press’s, with no bar over days', () => {
      const { place } = setUp('month');
      const { press, letGo } = stubPointer();
      place.startSpanning(press(), '2026-11-04');
      expect(place.pressDay).toBe('2026-11-04');
      expect(place.draftSpan).toBeNull();
      letGo();
      expect(place.pressDay).toBeNull();
    });

    it('dragged over two days: a bar over both, and no single day pressed', () => {
      const { cal, place } = setUp('month');
      const { press, moveTo, letGo } = stubPointer();
      place.startSpanning(press(), '2026-11-05');
      moveTo('2026-11-04');
      expect(place.draftSpan).toEqual({ from: '2026-11-04', to: '2026-11-05' });
      expect(place.pressDay).toBeNull();
      letGo();
      // The new task's card: from the first day, over both
      expect(cal.addBar.openNewCard).toHaveBeenCalledWith(
        { section: null },
        expect.objectContaining({ at: { day: '2026-11-04', start: null, duration: 2 * 24 * 60 } }),
      );
    });
  });

  it.each([
    ['is dragged', false],
    ['stays where it is when it’s only to look at, and a click opens it (TZUZD20X)', true],
  ])('a task %s', (_, lookOnly) => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', {
      elementFromPoint: () => ({
        closest: () => ({ dataset: { calDrop: 'day', day: '2026-11-05' } }),
      }),
    });
    const { cal, place } = setUp('month');
    place.grab(
      {
        button: 0,
        pointerType: 'mouse',
        clientX: 0,
        clientY: 0,
        target: { closest: () => null },
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as PointerEvent,
      task('a', lookOnly ? { lookOnly } : {}),
      'move',
    );
    win.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 50, clientY: 50 }));
    expect(!!place.drag?.moved).toBe(!lookOnly);
    win.dispatchEvent(new Event('pointerup'));
    expect(cal.act.change).toHaveBeenCalledTimes(lookOnly ? 0 : 1);
    expect(cal.sel.open).toHaveBeenCalledTimes(lookOnly ? 1 : 0);
    vi.unstubAllGlobals();
  });

  it('shows where a dragged task would land only on the target under it', () => {
    const { place } = setUp();
    expect(place.dropHere({ kind: 'tray' })).toBe(false);
    place.drag = {
      task: task('a'),
      mode: 'move',
      x: 0,
      y: 0,
      moved: true,
      grab: 0,
      target: { kind: 'day', day: '2026-11-04' },
      duration: 30,
    };
    expect(place.dropHere({ kind: 'day', day: '2026-11-04' })).toBe(true);
    expect(place.dropHere({ kind: 'day', day: '2026-11-05' })).toBe(false);
    expect(place.dropHere({ kind: 'tray' })).toBe(false);
    place.drag.mode = 'resize';
    expect(place.dropHere({ kind: 'day', day: '2026-11-04' })).toBe(false);
  });

  it('points the new task’s card at its ghost while it’s there', () => {
    const { cal, place } = setUp();
    const el = {} as HTMLElement;
    const off = place.anchorNewCard(el);
    expect(cal.addBar.newCardAnchor).toBe(el);
    off();
    expect(cal.addBar.newCardAnchor).toBeNull();
  });
});
