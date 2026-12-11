/**
 * Switching lists only fades the new list in: nothing slides, on any platform (https://app.ensydo.com/t/8izG2YQm). Fakes just enough DOM for lib/list-switch.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Played = { el: FakeElement; keyframes: Keyframe | PropertyIndexedKeyframes; timing: object };
const played: Played[] = [];

class FakeElement {
  children: FakeElement[] = [];
  style: Record<string, string> = {};
  constructor(
    public tagName: string,
    public position = 'static',
    public attrs: string[] = [],
  ) {}
  hasAttribute(name: string) {
    return this.attrs.includes(name);
  }
  animate(keyframes: Keyframe | PropertyIndexedKeyframes, timing: object) {
    played.push({ el: this, keyframes, timing });
    return { cancel() {}, finished: new Promise(() => {}) };
  }
}

const column = () => {
  const c = Object.assign(new FakeElement('DIV'), {
    isConnected: true,
    getBoundingClientRect: () => ({ width: 400, height: 800 }),
  });
  const main = new FakeElement('MAIN');
  main.children = [
    new FakeElement('HEADER'),
    new FakeElement('UL'),
    new FakeElement('DIV', 'fixed'),
  ];
  // (The header is laid over the view: absolute, routes/glass.css.)
  c.children = [
    new FakeElement('HEADER', 'absolute', ['data-page-top']),
    new FakeElement('NAV'),
    main,
    new FakeElement('DIV', 'absolute'),
  ];
  return c;
};

beforeEach(() => {
  played.length = 0;
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('getComputedStyle', (el: FakeElement) => ({ position: el.position }));
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
});
afterEach(() => vi.unstubAllGlobals());

describe('listSwitching', () => {
  for (const motion of ['full', 'reduced'])
    it(`only fades the new list in (${motion} motion)`, async () => {
      document.documentElement.dataset.motion = motion;
      const { listSwitching, SWITCH_MS } = await import('./list-switch');
      const col = column();
      listSwitching(col as unknown as HTMLElement)!();
      // The column's parts and main's, the list's header (its title and tools) too, not what
      // floats (the undo dock, the batch bar).
      expect(played.map((p) => p.el.tagName)).toEqual(['HEADER', 'NAV', 'HEADER', 'UL']);
      for (const p of played) {
        // (Only opacity, whichever form the keyframes take: the motion runtime writes a list.)
        const frames = Array.isArray(p.keyframes) ? p.keyframes : [p.keyframes];
        const props = new Set(frames.flatMap((k) => Object.keys(k)));
        for (const k of ['offset', 'easing', 'composite']) props.delete(k);
        expect([...props]).toEqual(['opacity']);
        expect(p.timing).toMatchObject({ duration: SWITCH_MS });
      }
    });

  it('plays nothing when the column is off the screen', async () => {
    const { listSwitching } = await import('./list-switch');
    const col = Object.assign(column(), { getBoundingClientRect: () => ({ width: 0, height: 0 }) });
    expect(listSwitching(col as unknown as HTMLElement)).toBeUndefined();
  });
});
