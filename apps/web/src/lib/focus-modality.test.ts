import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackModality } from './focus-modality';

/**
 * Every element under `:root[data-modality]` is restyled when the attribute is written, so a tap
 * must not write it: a page's first tap restyled the whole page in the frame its card was to start
 * moving (ABX7CmlI, e2e-motion/first-frame.spec.ts).
 */
describe('trackModality', () => {
  let win: EventTarget;
  let stop: (() => void) | undefined;
  beforeEach(() => {
    win = new EventTarget();
    vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
    vi.stubGlobal('removeEventListener', win.removeEventListener.bind(win));
    // (Only for its text-field check: a key's target here is no element)
    for (const c of ['HTMLElement', 'HTMLTextAreaElement', 'HTMLInputElement'])
      vi.stubGlobal(c, class {});
  });
  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.unstubAllGlobals();
  });

  /** A root whose data-modality writes are recorded */
  function root(start?: string) {
    const written: string[] = [];
    const data: Record<string, string> = start ? { modality: start } : {};
    const dataset = new Proxy(data, {
      set: (t, k, v: string) => (written.push(v), (t[k as string] = v), true),
    });
    return { el: { dataset } as unknown as HTMLElement, written };
  }
  const tap = () => win.dispatchEvent(new Event('pointerdown'));
  const key = (k: string) => {
    const e = new Event('keydown') as Event & { key: string };
    Object.assign(e, { key: k, ctrlKey: false, metaKey: false, altKey: false });
    win.dispatchEvent(e);
  };

  it('starts at pointer, and taps write nothing more', () => {
    const r = root();
    stop = trackModality(r.el);
    expect(r.el.dataset.modality).toBe('pointer');
    tap();
    tap();
    expect(r.written).toEqual(['pointer']);
  });

  it("keeps app.html's pointer: no write at the start or on a tap", () => {
    const r = root('pointer');
    stop = trackModality(r.el);
    tap();
    expect(r.written).toEqual([]);
  });

  it('writes once when Tab moves to the keyboard, and once when a tap comes back', () => {
    const r = root('pointer');
    stop = trackModality(r.el);
    key('Tab');
    key('ArrowDown');
    tap();
    tap();
    expect(r.written).toEqual(['keyboard', 'pointer']);
  });
});
