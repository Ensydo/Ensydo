// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { wasTap } from './dnd';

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
