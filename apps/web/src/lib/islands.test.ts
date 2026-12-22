import { describe, expect, it } from 'vitest';
import {
  PILL_OPTICAL_DY,
  TABS_INSET,
  tabsInPill,
  centredLayout,
  FOLDED_ROOM,
  MORE_ROWS,
  moreBelow,
  nextScrolled,
  placeLayout,
  releaseOf,
  THRESHOLD,
} from './islands';

describe('moreBelow: "to the bottom" while enough rows lie below (EhHzs5GI)', () => {
  const row = 2.75 * 17;
  it('needs MORE_ROWS rows below the view, at the root size', () => {
    expect(moreBelow(0, 17)).toBe(false);
    expect(moreBelow(MORE_ROWS * row - 0.5, 17)).toBe(false);
    expect(moreBelow(MORE_ROWS * row + 0.5, 17)).toBe(true);
    // (A bigger root font: bigger rows, more px)
    expect(moreBelow(MORE_ROWS * row, 20)).toBe(false);
  });
  it('once there, goes only below one row fewer (no coming and going at the edge)', () => {
    expect(moreBelow(MORE_ROWS * row - 0.5, 17, true)).toBe(true);
    expect(moreBelow((MORE_ROWS - 1) * row + 0.5, 17, true)).toBe(true);
    expect(moreBelow((MORE_ROWS - 1) * row - 0.5, 17, true)).toBe(false);
  });
});

describe('nextScrolled: the header pill on scroll, all or nothing', () => {
  it('comes past the threshold and goes only back near the top', () => {
    expect(THRESHOLD).toBe(10);
    expect(nextScrolled(false, 0)).toBe(false);
    expect(nextScrolled(false, 10)).toBe(false);
    expect(nextScrolled(false, 11)).toBe(true);
    // Back up a little: it stays
    expect(nextScrolled(true, 5)).toBe(true);
    expect(nextScrolled(true, 3)).toBe(false);
  });

  it('doesn’t flicker for a view resting near the threshold', () => {
    let on = nextScrolled(false, 12);
    for (const top of [9, 11, 8, 12, 10]) on = nextScrolled(on, top);
    expect(on).toBe(true);
  });

  it('releases at a third of the threshold, at most 8 px', () => {
    expect(releaseOf(10)).toBe(3);
    expect(releaseOf(60)).toBe(8);
    expect(releaseOf(0)).toBe(0);
  });
});

describe('centredLayout: the list centred or at the left', () => {
  const base = {
    list: 760,
    island: 304,
    gap: 24,
    margin: 10,
    min: 480,
    align: 'centre' as const,
  };

  it('centres the list when the islands fit beside it', () => {
    const at = centredLayout({ ...base, width: 1920, panel: 400 })!;
    expect(at.how).toBe('list');
    expect(at.column).toBe((1920 - 760) / 2);
    // The island ends a gap before the column, the panel starts a gap after it.
    expect(at.island + 304 + 24).toBe(at.column);
    expect(at.panel).toBe(at.column + 760 + 24);
    expect(at.list).toBe(760);
  });

  it('narrows the list where the window has no room for it, down to 480 px', () => {
    const at = centredLayout({ ...base, width: 1440, panel: 400 })!;
    expect(at.how).toBe('group');
    expect(at.list).toBe(1440 - 20 - 304 - 24 - 24 - 400);
    expect(at.island).toBe(10);
    expect(at.panel! + 400).toBe(1440 - 10);
    // 480 still fits; one px less and it's the normal layout
    const least = 20 + 304 + 24 + 480 + 24 + 400;
    expect(centredLayout({ ...base, width: least, panel: 400 })?.list).toBe(480);
    expect(centredLayout({ ...base, width: least - 1, panel: 400 })).toBeNull();
  });

  it('full width: the list fills the room between the islands', () => {
    const at = centredLayout({ ...base, list: Infinity, width: 1600, panel: 400 })!;
    expect(at.list).toBe(1600 - 20 - 304 - 48 - 400);
    expect(at.panel! + 400).toBe(1600 - 10);
  });

  it('left: the list right after the island, the panel right after the list', () => {
    const at = centredLayout({ ...base, width: 1920, panel: 400, align: 'left' })!;
    expect(at).toMatchObject({ how: 'left', island: 10, column: 10 + 304 + 24, list: 760 });
    expect(at.panel).toBe(10 + 304 + 24 + 760 + 24);
    expect(centredLayout({ ...base, width: 900, panel: 400, align: 'left' })).toBeNull();
  });

  it('centres the three as a group when a centred list leaves no room', () => {
    const at = centredLayout({ ...base, width: 1280, panel: null })!;
    expect(at.how).toBe('group');
    const total = 304 + 24 + 760 + 24;
    expect(at.island).toBe((1280 - total) / 2);
    expect(at.panel).toBeNull();
  });

  it('folded: the room left for the sidebar (none: its button is at the bottom) is the island', () => {
    const at = centredLayout({ ...base, island: FOLDED_ROOM, width: 1280, panel: null })!;
    expect(at.how).toBe('list');
    expect(at.island + FOLDED_ROOM + 24).toBe(at.column);
  });

  describe('the gaps grow where the window has the room (gIxH2bSE)', () => {
    const roomy = { ...base, roomy: 48 };

    it('48 px each side of the list in a wide window', () => {
      const at = centredLayout({ ...roomy, width: 1920, panel: 400, align: 'left' })!;
      expect(at.gap).toBe(48);
      expect(at.column).toBe(10 + 304 + 48);
      expect(at.panel).toBe(at.column + 760 + 48);
    });

    it('narrower: the gaps shrink before the list does, down to 24 px', () => {
      // Room for the list and 24 + 10 px more on each side
      const width = 20 + 304 + 760 + 400 + 2 * (24 + 10);
      const at = centredLayout({ ...roomy, width, panel: 400, align: 'left' })!;
      expect(at.gap).toBe(34);
      expect(at.list).toBe(760);
      const tight = centredLayout({ ...roomy, width: 1440, panel: 400 })!;
      expect(tight.gap).toBe(24);
      expect(tight.list).toBe(1440 - 20 - 304 - 24 - 24 - 400);
    });

    it('centred: the gaps grow only as far as the list stays in the middle', () => {
      // 1440 px, no panel, an island of 268 and a list of 827 (layout.spec): 24 px gaps keep the
      // list centred, 48 would push the island off the window and centre the group instead
      const at = centredLayout({ ...roomy, island: 268, list: 827, width: 1440, panel: null })!;
      expect(at.how).toBe('list');
      expect(Math.abs(at.column + at.list / 2 - 720)).toBeLessThanOrEqual(1);
      expect(at.gap).toBe(Math.floor((1440 - 827) / 2 - 268 - 10));
      expect(at.island).toBeGreaterThanOrEqual(10);
      // Wide enough: the full 48, still centred
      const wide = centredLayout({ ...roomy, island: 268, list: 827, width: 1920, panel: null })!;
      expect([wide.how, wide.gap]).toEqual(['list', 48]);
      // With a panel the right side bounds it too
      const panel = centredLayout({ ...roomy, list: 760, width: 1920, panel: 400 })!;
      expect(panel.how).toBe('list');
      expect(panel.panel! + 400).toBeLessThanOrEqual(1920 - 10);
      expect(panel.gap).toBe(48);
    });

    it('full width: the list fills between gaps of 48 px', () => {
      const at = centredLayout({ ...roomy, list: Infinity, width: 1600, panel: 400 })!;
      expect(at.gap).toBe(48);
      expect(at.list).toBe(1600 - 20 - 304 - 96 - 400);
    });
  });
});

describe('placeLayout: the island at the left, the task panel (gjwzs0xU)', () => {
  // The numbers picked for the list width: a 268 px island, Normal = 808 px
  const base = {
    list: 808,
    island: 268,
    folded: null,
    panel: null,
    gap: 24,
    roomy: 48,
    margin: 10,
    min: 480,
  };
  const panel = (set: number | null) => ({ set, min: 320, max: 2000 });

  it('the island always at the window’s left, the list right after it, at any width', () => {
    for (const width of [1440, 1830, 1920, 2560]) {
      const at = placeLayout({ ...base, width })!;
      expect(at.how).toBe('left');
      expect(at.island).toBe(10);
      expect(at.column).toBe(10 + 268 + at.gap);
      expect(at.list).toBe(808);
    }
    // Full: fills the room
    const full = placeLayout({ ...base, list: Infinity, width: 2560 })!;
    expect(full.island).toBe(10);
    expect(full.column + full.list + full.gap).toBe(2560 - 10);
  });

  it('the panel never moves the island or the list', () => {
    for (const width of [1440, 1830, 1920, 2560])
      for (const set of [null, 400, 900]) {
        const shut = placeLayout({ ...base, width })!;
        const open = placeLayout({ ...base, width, panel: panel(set) })!;
        expect(open.island).toBe(shut.island);
        expect(open.column).toBe(shut.column);
      }
  });

  it("a notebook's panel (fill) takes all the free room right of its column", () => {
    for (const width of [1280, 1440, 1920]) {
      const at = placeLayout({
        ...base,
        width,
        list: 382,
        min: 382,
        align: 'left',
        panel: { set: null, min: 320, max: 600, fill: true },
      })!;
      expect(at.list).toBe(382);
      expect(at.panel).toBe(at.column + 382 + at.gap);
      expect(at.panel! + at.panelWidth!).toBe(width - 10);
    }
    // Too narrow for the panel's minimum: the normal layout
    expect(
      placeLayout({
        ...base,
        width: 900,
        list: 382,
        min: 382,
        align: 'left',
        panel: { set: null, min: 320, max: 600, fill: true },
      }),
    ).toBeNull();
  });

  it('a panel never resized takes the free room, 400 to 500 px', () => {
    // 1920: 1920 - 10 - (326 + 808 + 48) = 728 px free, 500 of it
    expect(placeLayout({ ...base, width: 1920, panel: panel(null) })).toMatchObject({
      column: 326,
      list: 808,
      panel: 1182,
      panelWidth: 500,
    });
    // 1600: 408 free
    expect(placeLayout({ ...base, width: 1600, panel: panel(null) })!.panelWidth).toBe(408);
    // Less room than 400: the list narrows from its right to make it
    const tight = placeLayout({ ...base, width: 1440, panel: panel(null) })!;
    expect(tight).toMatchObject({ column: 326, panelWidth: 400 });
    expect(tight.column + tight.list + tight.gap + 400).toBe(1440 - 10);
  });

  it('a resized panel keeps its width; the list narrows from its right, never slides', () => {
    const at = placeLayout({ ...base, width: 1920, panel: panel(800) })!;
    expect(at).toMatchObject({ column: 326, list: 736, panel: 1110, panelWidth: 800 });
    // Down to 480 px; then the panel stops growing
    const most = placeLayout({ ...base, width: 1440, panel: panel(900) })!;
    expect(most).toMatchObject({ column: 326, list: 480 });
    expect(most.panel! + most.panelWidth!).toBe(1440 - 10);
  });

  it('folded: the list moves to the window’s left', () => {
    for (const width of [1440, 1920]) {
      const at = placeLayout({ ...base, folded: FOLDED_ROOM, width })!;
      expect(at).toMatchObject({ island: 10, column: 10 + FOLDED_ROOM + at.gap });
    }
  });

  it('too narrow for the list and a panel: the normal layout', () => {
    expect(placeLayout({ ...base, width: 1100, panel: panel(null) })).toBeNull();
  });
});

describe('placeLayout centred: the list in the middle of the room between the islands (IcS9gLDL)', () => {
  const base = {
    list: 808,
    island: 268,
    folded: null,
    panel: null,
    gap: 24,
    roomy: 48,
    margin: 10,
    min: 480,
    align: 'centre' as const,
  };
  const panel = (set: number | null) => ({ set, min: 320, max: 2000 });
  /** The room left and right of the list, inside the gaps */
  const sides = (
    at: NonNullable<ReturnType<typeof placeLayout>>,
    width: number,
  ): [number, number] => {
    const start = at.island + base.island + at.gap;
    const end = (at.panel ?? width - base.margin) - at.gap;
    return [at.column - start, end - (at.column + at.list)];
  };

  it('centres the list between the island and the window’s edge, the island where it was', () => {
    for (const width of [1440, 1830, 1920, 2560]) {
      const left = placeLayout({ ...base, align: undefined, width })!;
      const at = placeLayout({ ...base, width })!;
      expect(at.how).toBe('centre');
      expect(at.island).toBe(left.island);
      expect(at.list).toBe(left.list);
      const [a, b] = sides(at, width);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    }
  });

  it('with a panel: the panel at the window’s edge, the list centred in the room before it', () => {
    for (const width of [1440, 1600, 1920, 2560])
      for (const set of [null, 400, 900]) {
        const left = placeLayout({ ...base, align: undefined, width, panel: panel(set) })!;
        const at = placeLayout({ ...base, width, panel: panel(set) })!;
        // The same widths as on the left
        expect(at.list).toBe(left.list);
        expect(at.panelWidth).toBe(left.panelWidth);
        expect(at.panel! + at.panelWidth!).toBe(width - 10);
        const [a, b] = sides(at, width);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
      }
  });

  it('folded: centred in the room from the window’s left', () => {
    const at = placeLayout({ ...base, folded: FOLDED_ROOM, width: 1920 })!;
    const start = 10 + FOLDED_ROOM + at.gap;
    expect(at.column - start).toBe(Math.floor((1920 - 10 - at.gap - start - at.list) / 2));
  });

  it('full width: fills the room, as on the left', () => {
    const at = placeLayout({ ...base, list: Infinity, width: 2560 })!;
    expect(at.column).toBe(10 + 268 + at.gap);
    expect(at.column + at.list + at.gap).toBe(2560 - 10);
  });
});

describe('tabsInPill: Updates’ and History’s tabs in the header’s pill once scrolled', () => {
  // A phone: the pill 12 px from a 390 px screen's edges, the tabs' strip 16 px in, below it
  const phonePill = { x: 12, y: 6, w: 366, h: 54 };
  const phoneTabs = { x: 16, y: 70, w: 358, h: 50 };

  it('phones: right under the pill’s row, the pill grown down round them, inset alike', () => {
    const at = tabsInPill({
      phone: true,
      pill: phonePill,
      tabs: phoneTabs,
      titleEnd: 0,
      toolsStart: 0,
    });
    expect(at.tx).toBe(0);
    // Their top at the row's bottom
    expect(phoneTabs.y + at.ty).toBe(phonePill.y + phonePill.h);
    expect(at.pill).toEqual({ x: 12, y: 6, w: 366, h: 54 + 50 + TABS_INSET });
    // Inside the pill, TABS_INSET from its sides and bottom
    expect(phoneTabs.x - at.pill.x).toBe(TABS_INSET);
    expect(at.pill.x + at.pill.w - (phoneTabs.x + phoneTabs.w)).toBe(TABS_INSET);
    expect(at.pill.y + at.pill.h - (phoneTabs.y + at.ty + phoneTabs.h)).toBe(TABS_INSET);
  });

  it('phones: a strip wider than the pill widens it, never cuts the tabs', () => {
    const at = tabsInPill({
      phone: true,
      pill: phonePill,
      tabs: { ...phoneTabs, x: 8, w: 374 },
      titleEnd: 0,
      toolsStart: 0,
    });
    expect(at.pill.x).toBe(8 - TABS_INSET);
    expect(at.pill.x + at.pill.w).toBe(8 + 374 + TABS_INSET);
  });

  // A desktop: the pill round the header's row, the title ending at 120 px, ⋯ at 700 px
  const deskPill = { x: -10, y: 10, w: 760, h: 46 };
  const deskTabs = { x: 0, y: 80, w: 290, h: 38 };
  const desk = { phone: false, pill: deskPill, tabs: deskTabs, titleEnd: 120, toolsStart: 700 };

  it('desktops: in the pill’s row, right of the title, where the row sits in it', () => {
    const at = tabsInPill(desk);
    const left = deskTabs.x + at.tx;
    const top = deskTabs.y + at.ty;
    expect(left).toBeGreaterThan(desk.titleEnd);
    expect(left + deskTabs.w).toBeLessThanOrEqual(desk.toolsStart);
    // (As far below the middle as the row: PILL_OPTICAL_DY)
    expect(top - at.pill.y - PILL_OPTICAL_DY).toBe(
      at.pill.y + at.pill.h - (top + deskTabs.h) + PILL_OPTICAL_DY,
    );
    // The pill keeps its place and width, as tall as the strip and the room round it need
    expect(at.pill).toEqual({ x: -10, y: 10, w: 760, h: 46 });
  });

  it('desktops: a strip taller than the row makes the pill taller, about the same middle', () => {
    const at = tabsInPill({ ...desk, tabs: { ...deskTabs, h: 44 } });
    expect(at.pill.h).toBe(44 + 2 * TABS_INSET);
    expect(at.pill.y + at.pill.h / 2).toBe(deskPill.y + deskPill.h / 2);
  });

  it('desktops: where they don’t fit before the tools, under the row as on phones', () => {
    const at = tabsInPill({ ...desk, toolsStart: 300 });
    expect(at.tx).toBe(0);
    expect(deskTabs.y + at.ty).toBe(deskPill.y + deskPill.h);
  });
});
