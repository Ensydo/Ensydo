import { describe as group, expect, it } from 'vitest';
import {
  describe,
  shiftAttributes,
  shiftSources,
  shiftTarget,
  type ShiftElement,
} from './telemetry-shift';

/** A plain stand-in for an Element: tag, attributes in order, children */
function el(tag: string, attrs: Record<string, string> = {}, parent: ShiftElement | null = null) {
  const list = Object.entries(attrs).map(([name, value]) => ({ name, value }));
  return {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    parentElement: parent,
    attributes: list,
    getAttribute: (name: string) => attrs[name] ?? null,
  } satisfies ShiftElement;
}

const CANARY = 'Zebracanary';

group('shiftTarget', () => {
  it('names the element by test id, slot and markers, no classes', () => {
    const main = el('main', { class: 'flex flex-1 min-h-0', 'data-list-pane': '' });
    const scroll = el('div', { class: 'overflow-y-auto', 'data-column-scroll': 'abc' }, main);
    const row = el(
      'div',
      { 'data-testid': 'task-row', 'data-open': '', 'data-task-id': 'x1' },
      scroll,
    );
    const inner = el('div', { 'data-slot': 'card-content' }, row);
    expect(shiftTarget(inner)).toBe('div#task-row[data-task-id] > div[data-slot=card-content]');
    expect(shiftTarget(scroll)).toBe('main[data-list-pane] > div[data-column-scroll]');
  });

  it('goes a few elements up when nothing has a test id', () => {
    let node: ShiftElement | null = el('body');
    for (const tag of ['main', 'section', 'ul', 'li', 'div']) node = el(tag, {}, node);
    expect(shiftTarget(node)).toBe('section > ul > li > div');
  });

  it('counts a text node as its parent', () => {
    const p = el('p', { 'data-testid': 'empty-list' });
    expect(shiftTarget({ nodeType: 3, parentElement: p })).toBe('p#empty-list');
    expect(shiftTarget({ nodeType: 3, parentElement: null })).toBeUndefined();
    expect(shiftTarget(null)).toBeUndefined();
  });

  it('never sends values that could be typed text', () => {
    const odd = el('div', {
      'data-testid': `list-${CANARY} groceries`,
      'data-slot': CANARY,
      'data-list-name': CANARY,
      title: CANARY,
      id: CANARY,
      class: CANARY,
      [`data-${CANARY}`]: '',
    });
    const target = describe(odd);
    expect(target).toBe('div[data-testid][data-list-name]');
    expect(target).not.toContain(CANARY);
  });

  it('sends no list or other record IDs from test IDs', () => {
    const list = '7194f51f-a83b-447d-83f7-7534d1b4a35b';
    const dialog = el('div', { 'data-testid': 'habit-editor' });
    const button = el('button', { 'data-testid': `habit-list-${list}` }, dialog);
    expect(describe(button)).toBe('button#habit-list-id');
    expect(shiftTarget(el('span', {}, button))).toBe('button#habit-list-id > span');
  });

  it('keeps at most two markers per element and a bounded length', () => {
    expect(describe(el('div', { 'data-a': '', 'data-b': '', 'data-c': '' }))).toBe(
      'div[data-a][data-b]',
    );
    let node: ShiftElement | null = null;
    for (let i = 0; i < 4; i++) {
      node = el('div', { [`data-${'x'.repeat(40)}`]: '', [`data-${'y'.repeat(40)}`]: '' }, node);
    }
    const target = shiftTarget(node)!;
    expect(target.length).toBeLessThanOrEqual(240);
    expect(target.startsWith('…')).toBe(true);
  });
});

group('shiftAttributes', () => {
  it('tells a move from a growth', () => {
    expect(
      shiftAttributes([{}, {}, {}], {
        previousRect: { top: 100.4, height: 40 },
        currentRect: { top: 220.6, height: 40 },
      }),
    ).toEqual({
      'ensydo.shift.sources': 3,
      'ensydo.shift.top_from': 100,
      'ensydo.shift.top_to': 221,
      'ensydo.shift.height_from': 40,
      'ensydo.shift.height_to': 40,
    });
  });

  it('sends the count alone without rects', () => {
    expect(shiftAttributes(undefined, undefined)).toEqual({ 'ensydo.shift.sources': 0 });
  });
});

group('shiftSources', () => {
  it('names every source with its move, and no text', () => {
    const pane = el('div', { 'data-add-rows': '', class: 'overflow-y-auto' });
    const section = el('div', { class: 'flow-root' }, pane);
    const outline = el('nav', { 'data-testid': 'section-outline', title: CANARY }, pane);
    const text = {
      nodeType: 3,
      tagName: '',
      parentElement: section,
      attributes: [],
      getAttribute: () => null,
    };
    const got = shiftSources([
      {
        node: section,
        previousRect: { top: 1266.4, height: 195 },
        currentRect: { top: 1140, height: 321.2 },
      },
      { node: outline, previousRect: { top: 0, height: 0 }, currentRect: { top: 0, height: 801 } },
      { node: text },
      { node: null, previousRect: { top: 1, height: 2 }, currentRect: { top: 3, height: 4 } },
    ]);
    expect(got).toEqual([
      'div[data-add-rows] > div y 1266→1140 h 195→321',
      'nav#section-outline y 0→0 h 0→801',
      'div[data-add-rows] > div',
      '? y 1→3 h 2→4',
    ]);
    expect(JSON.stringify(got)).not.toContain(CANARY);
  });

  it('says a sideways move', () => {
    const column = el('main', { 'data-list-pane': '' });
    expect(
      shiftSources([
        {
          node: column,
          previousRect: { top: 60, height: 800, left: 320.4, width: 900 },
          currentRect: { top: 60, height: 800, left: 20, width: 1200 },
        },
      ]),
    ).toEqual(['main[data-list-pane] x 320→20 w 900→1200 y 60→60 h 800→800']);
  });

  it('is empty without sources', () => {
    expect(shiftSources(undefined)).toEqual([]);
  });
});
