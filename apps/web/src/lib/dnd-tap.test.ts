// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { clickWhatWasPressed, wasTap } from './dnd';

/** A finger's event `t` ms in, `x` px along */
const at = (type: string, t: number, x = 0, pointerType = 'touch') => {
  const e = new PointerEvent(type, { clientX: x, clientY: 0, pointerType });
  Object.defineProperty(e, 'timeStamp', { value: t });
  return e;
};

describe('a drag that a tap began (IkdPATd9)', () => {
  const down = at('pointerdown', 1000);
  it.each([
    ['lifted after 50 ms, however late the page hears of it', at('pointerup', 1050), true],
    ['held for the whole hold', at('pointerup', 1250), false],
    ['moved on the way: a drag', at('pointerup', 1200, 30), false],
    ['a mouse, which drags by moving', at('pointerup', 1050, 0, 'mouse'), false],
  ])('%s', (_, up, tap) => expect(wasTap(down, up)).toBe(tap));

  it('a drag begun without a pointer (the keyboard) is none', () => {
    expect(wasTap(new KeyboardEvent('keydown'), at('pointerup', 10))).toBe(false);
    expect(wasTap(null, at('pointerup', 10))).toBe(false);
  });
});

describe('the click of a tap that had begun a drag (AGvzrtMO)', () => {
  const page = () => {
    document.body.innerHTML = '<button id="day"></button><div id="row"><b id="title"></b></div>';
    const clicks: string[] = [];
    for (const id of ['day', 'row', 'title'])
      document.getElementById(id)!.addEventListener('click', () => clicks.push(id));
    const el = (id: string) => document.getElementById(id)!;
    const click = (id: string) =>
      el(id).dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true }));
    const press = (id: string) => {
      let down!: PointerEvent;
      el(id).addEventListener('pointerdown', (e) => (down = e), { once: true });
      el(id).dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
      );
      return down;
    };
    return { clicks, el, click, press };
  };

  it("goes to what was pressed, not to what's under the finger by then", () => {
    const { clicks, click, press } = page();
    clickWhatWasPressed(press('title'));
    click('day');
    expect(clicks).toEqual(['title', 'row']);
    // Only that one.
    click('day');
    expect(clicks).toEqual(['title', 'row', 'day']);
  });

  it('is left alone where nothing moved', () => {
    const { clicks, click, press } = page();
    clickWhatWasPressed(press('title'));
    click('title');
    expect(clicks).toEqual(['title', 'row']);
  });

  it("isn't the next press's click, when none came", () => {
    const { clicks, click, press } = page();
    clickWhatWasPressed(press('title'));
    press('day');
    click('day');
    expect(clicks).toEqual(['day']);
  });

  it('stays where it is when what was pressed is gone', () => {
    const { clicks, el, click, press } = page();
    clickWhatWasPressed(press('title'));
    el('title').remove();
    click('day');
    expect(clicks).toEqual(['day']);
  });

  it('stays swallowed when the app swallowed it (the tap closed a card)', () => {
    const { clicks, click, press } = page();
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener('click', swallow, { capture: true, once: true });
    clickWhatWasPressed(press('title'));
    click('day');
    expect(clicks).toEqual([]);
  });

  it("isn't a later click's that no press began (a key's)", () => {
    vi.useFakeTimers();
    try {
      const { clicks, click, press } = page();
      clickWhatWasPressed(press('title'));
      vi.advanceTimersByTime(1500);
      click('day');
      expect(clicks).toEqual(['day']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps its keys (Ctrl picks a task)', () => {
    const { el, press } = page();
    let ctrl = false;
    el('title').addEventListener('click', (e) => (ctrl = e.ctrlKey));
    clickWhatWasPressed(press('title'));
    el('day').dispatchEvent(new PointerEvent('click', { bubbles: true, ctrlKey: true }));
    expect(ctrl).toBe(true);
  });
});
