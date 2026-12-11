import { afterEach, describe, expect, it, vi } from 'vitest';
import { MIN_WIDTH, placeBubble, seenArea, type SeenArea } from './bubble-place';

const anchor = (top: number, left = 100, width = 40, height = 30) => ({
  top,
  bottom: top + height,
  left,
  width,
});
const screen: SeenArea = { top: 0, bottom: 900, width: 400 };
/** The same screen with a keyboard over its lower half */
const keyboard: SeenArea = { top: 0, bottom: 480, width: 400 };

describe('placeBubble', () => {
  it('sits above what it points at, the point on its middle', () => {
    const p = placeBubble(anchor(500), 200, 80, screen)!;
    expect(p.below).toBe(false);
    expect(p.top + 80).toBeLessThanOrEqual(500);
    expect(p.left + p.arrow).toBe(120);
  });

  it('goes below when there is no room above', () => {
    const p = placeBubble(anchor(20), 200, 80, screen)!;
    expect(p.below).toBe(true);
    expect(p.top).toBeGreaterThanOrEqual(50);
  });

  it('goes below when asked and there is room, else stays above', () => {
    expect(placeBubble(anchor(500), 200, 80, screen, 12, true)!.below).toBe(true);
    expect(placeBubble(anchor(820), 200, 80, screen, 12, true)!.below).toBe(false);
  });

  it('stays inside the screen at its edges', () => {
    const p = placeBubble(anchor(500, 380, 20), 200, 80, screen)!;
    expect(p.left + 200).toBeLessThanOrEqual(400 - 12);
  });

  it('never leaves the screen at the bottom', () => {
    const p = placeBubble(anchor(880), 200, 80, screen, 12, true)!;
    expect(p.top + 80).toBeLessThanOrEqual(900 - 12);
  });

  it('without an anchor: low in the middle, no point', () => {
    const p = placeBubble(null, 200, 80, screen)!;
    expect(p).toMatchObject({ left: 100, arrow: -1 });
  });

  describe('with the keyboard up', () => {
    it('stays above the keyboard, even when it would rather go below', () => {
      // A new task's title just above the keyboard: no room below, so above it.
      const p = placeBubble(anchor(420), 200, 80, keyboard, 12, true)!;
      expect(p.below).toBe(false);
      expect(p.top + 80).toBeLessThanOrEqual(420);
    });

    it('never reaches under the keyboard', () => {
      const p = placeBubble(anchor(60), 200, 80, keyboard, 12, true)!;
      expect(p.top + 80).toBeLessThanOrEqual(480 - 12);
    });

    it('shows nothing for an anchor the keyboard covers', () => {
      expect(placeBubble(anchor(600), 200, 80, keyboard)).toBeNull();
    });

    it('without an anchor: low in what can be seen, not behind the keyboard', () => {
      const p = placeBubble(null, 200, 80, keyboard)!;
      expect(p.top + 80).toBeLessThanOrEqual(480);
    });

    it('keeps to a visual viewport scrolled down (the keyboard pushed the page up)', () => {
      const p = placeBubble(anchor(250), 200, 80, { top: 200, bottom: 600, width: 400 })!;
      expect(p.top).toBeGreaterThanOrEqual(200 + 12);
    });
  });

  it('shows nothing for an anchor scrolled off the screen', () => {
    expect(placeBubble(anchor(-100), 200, 80, screen)).toBeNull();
    expect(placeBubble(anchor(950), 200, 80, screen)).toBeNull();
  });
});

describe('seenArea', () => {
  /** A 400×900 window, with what the browser says about the keyboard */
  const stub = (
    vv: { offsetTop: number; height: number } | null,
    keyboard?: { overlaysContent: boolean; boundingRect: { y: number; height: number } },
  ) => {
    vi.stubGlobal('innerWidth', 400);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('window', { visualViewport: vv });
    vi.stubGlobal('navigator', keyboard ? { virtualKeyboard: keyboard } : {});
  };
  afterEach(() => vi.unstubAllGlobals());

  it('the whole window without a keyboard', () => {
    stub({ offsetTop: 0, height: 900 });
    expect(seenArea()).toEqual({ top: 0, bottom: 900, width: 400 });
  });

  it('ends where the visual viewport ends (a keyboard the page wasn’t resized for)', () => {
    stub({ offsetTop: 0, height: 520 });
    expect(seenArea().bottom).toBe(520);
  });

  it('starts where a visual viewport pushed up by the keyboard starts', () => {
    stub({ offsetTop: 200, height: 500 });
    expect(seenArea()).toMatchObject({ top: 200, bottom: 700 });
  });

  it('ends at the keyboard while it overlays the page (VirtualKeyboard)', () => {
    stub(
      { offsetTop: 0, height: 900 },
      { overlaysContent: true, boundingRect: { y: 480, height: 420 } },
    );
    expect(seenArea().bottom).toBe(480);
  });

  it('ignores the keyboard rect while the page resizes for it', () => {
    stub(
      { offsetTop: 0, height: 900 },
      { overlaysContent: false, boundingRect: { y: 480, height: 420 } },
    );
    expect(seenArea().bottom).toBe(900);
  });

  it('falls back to the window when nothing sensible is left', () => {
    stub({ offsetTop: 0, height: 10 });
    expect(seenArea()).toEqual({ top: 0, bottom: 900, width: 400 });
  });

  it('works without a visual viewport', () => {
    stub(null);
    expect(seenArea()).toEqual({ top: 0, bottom: 900, width: 400 });
  });
});

describe("placeBubble beside a note (X6hx668Y: Routines comes beside the tick's Done note)", () => {
  // The phone of the user's report: 412 wide, the Done note bottom left, Browse in the bar at x 282.
  const phone: SeenArea = { top: 0, bottom: 915, width: 412 };
  const browse = { top: 845, bottom: 885, left: 262, width: 40 };
  const done = { left: 12, top: 759, right: 134, bottom: 831 };
  const overlaps = (p: { left: number; top: number }, w: number, h: number) =>
    p.left < done.right && done.left < p.left + w && p.top < done.bottom && done.top < p.top + h;

  it('would cover the note where it sits by itself', () => {
    const p = placeBubble(browse, 289, 90, phone)!;
    expect(overlaps(p, 289, 90)).toBe(true);
  });

  it('moves right of it, narrower, still pointing at its anchor', () => {
    const p = placeBubble(browse, 289, 90, phone, 12, false, [done])!;
    const w = p.width ?? 289;
    expect(w).toBeLessThan(289);
    expect(w).toBeGreaterThanOrEqual(MIN_WIDTH);
    expect(overlaps(p, w, 90)).toBe(false);
    expect(p.left + w).toBeLessThanOrEqual(412 - 12);
    expect(p.left + p.arrow).toBe(282);
  });

  it('keeps its width and place when nothing is in the way', () => {
    const far = { left: 12, top: 100, right: 134, bottom: 160 };
    expect(placeBubble(browse, 289, 90, phone, 12, false, [far])).toEqual(
      placeBubble(browse, 289, 90, phone),
    );
  });

  it('goes left of a note on the right when there is no room right of it', () => {
    const left = { top: 845, bottom: 885, left: 90, width: 40 };
    const note = { left: 250, top: 759, right: 400, bottom: 831 };
    const p = placeBubble(left, 289, 90, phone, 12, false, [note])!;
    const w = p.width ?? 289;
    expect(p.left + w).toBeLessThanOrEqual(note.left - 12);
    expect(w).toBeGreaterThanOrEqual(MIN_WIDTH);
    expect(p.left + p.arrow).toBe(110);
  });

  it('stays where it is when its side has another note in the way', () => {
    const other = { left: 150, top: 700, right: 400, bottom: 780 };
    expect(placeBubble(browse, 289, 90, phone, 12, false, [done, other])).toEqual(
      placeBubble(browse, 289, 90, phone),
    );
  });

  it('stays where it is when beside would be too narrow or miss its anchor', () => {
    const wide = { left: 12, top: 759, right: 260, bottom: 831 };
    const p = placeBubble(browse, 289, 90, phone, 12, false, [wide])!;
    expect(p).toEqual(placeBubble(browse, 289, 90, phone));
  });
});
