import { describe, expect, it } from 'vitest';
import {
  analyze,
  anotherRun,
  navItemKey,
  roundInPercent,
  titlePath,
  type Box,
  type Frame,
  unhold,
} from './probe';

const area = { x: 0, y: 0, w: 1000, h: 1000 };
const box = (y: number, o = 1, h = 40): Box => ({ x: 100, y, w: 400, h, o });
/** Frames 16 ms apart, each with the given boxes */
const frames = (...each: Record<string, Box>[]): Frame[] =>
  each.map((boxes, i) => ({ t: i * 16, boxes }));

describe('analyze', () => {
  it('finds nothing in a steady motion, however fast', () => {
    const f = frames(...[0, 1, 2, 3, 4, 5].map((i) => ({ 'row:A': box(100 + i * 30) })));
    expect(analyze(f, area)).toEqual([]);
  });

  it('takes no held frame of an animation still pending for a stall (hD5UQvqy)', () => {
    // A row's glide (a Web Animation the compositor plays) made in a long task: its first frame on
    // the main thread reads a few ms in, the next the same, as long as it waits for the
    // compositor's start time; the screen moves on meanwhile (screencast: 602, 512, 370).
    const at = (t: number, y: number, pending?: true): Frame => ({
      t,
      boxes: { 'row:A': { ...box(y), ...(pending ? { pending } : {}) } },
    });
    const glide = [
      at(0, 631),
      at(5, 602, true),
      at(21, 602, true),
      at(38, 512),
      at(55, 420),
      at(71, 340),
      at(88, 280),
      at(104, 230),
      at(121, 195),
      at(138, 170),
      at(155, 150),
      at(171, 138),
      at(188, 130),
      at(204, 125),
      at(221, 122),
      at(238, 121),
    ];
    expect(analyze(glide, area)).toEqual([]);
    // Not pending, the held frame is one (the probe before).
    const held = glide.map((f) => ({
      ...f,
      boxes: { 'row:A': { ...f.boxes['row:A']!, pending: undefined } },
    }));
    expect(analyze(held, area).map((f) => [f.kind, f.frame])).toEqual([['jump', 1]]);
    // Its first frame still counts: an animation starting away from where the row was is a jump.
    const away = [at(0, 100), at(16, 100), at(32, 160, true), at(48, 160, true), at(64, 160)];
    expect(analyze(away, area).map((f) => [f.kind, f.frame])).toEqual([['jump', 2]]);
  });

  it('keeps the held frames of an animation pending that has not started (FqYZHFV5)', () => {
    // A phone's sheet closing, made before a long task: pending, it reads where it was (362) until
    // its start comes back, then closes fast (phone-habit-views › go-view). It was there on the
    // screen too: placed between 362 and 526, the next step (162 px) read as a jump.
    const at = (t: number, y: number, pending?: true): Frame => ({
      t,
      boxes: { 'nav:surface': { ...box(y), ...(pending ? { pending } : {}) } },
    });
    const close = [
      at(0, 362),
      at(12, 362),
      at(29, 362, true),
      at(412, 362, true),
      at(446, 526),
      at(462, 688),
      at(562, 759, true),
      at(596, 759),
    ];
    expect(unhold(close)).toEqual(close);
    expect(analyze(close, area).filter((f) => f.kind === 'jump')).toEqual([]);
  });

  it('finds a jump out of standing still', () => {
    const f = frames(
      { 'row:A': box(100) },
      { 'row:A': box(100) },
      { 'row:A': box(130) },
      { 'row:A': box(130) },
    );
    expect(analyze(f, area)).toMatchObject([{ kind: 'jump', key: 'row:A', frame: 2, amount: 30 }]);
  });

  it('counts the moves of what follows the pointer from the pointer (0Jrcf7Aw)', () => {
    // The dragged copy steps with each of a test's mouse moves, which come slower than frames on
    // a busy machine: the pointer's moves, no jump.
    const at = (y: number, py: number): Box => ({ ...box(y), p: [300, py] });
    const steps = frames(
      { 'row:A': at(100, 110) },
      { 'row:A': at(100, 110) },
      { 'row:A': at(108, 118) },
      { 'row:A': at(108, 118) },
      { 'row:A': at(108, 118) },
      { 'row:A': at(116, 126) },
      { 'row:A': at(116, 126) },
    );
    expect(analyze(steps, area)).toEqual([]);
    // Without the pointer, those steps are jumps (the probe before).
    const bare = steps.map((f) => ({
      ...f,
      boxes: { 'row:A': { ...f.boxes['row:A']!, p: undefined } },
    }));
    expect(analyze(bare, area).map((f) => f.kind)).toContain('jump');
    // Moving away from the pointer is one.
    const away = frames(
      { 'row:A': at(100, 110) },
      { 'row:A': at(100, 110) },
      { 'row:A': at(130, 110) },
      { 'row:A': at(130, 110) },
    );
    expect(analyze(away, area)).toMatchObject([{ kind: 'jump', key: 'row:A', frame: 2 }]);
  });

  it('calls a jump on a long frame jank, and a frame taking twice as long no jump', () => {
    const slow: Frame[] = [
      { t: 0, boxes: { 'row:A': box(100) } },
      { t: 16, boxes: { 'row:A': box(110) } },
      { t: 48, boxes: { 'row:A': box(130) } },
      { t: 64, boxes: { 'row:A': box(140) } },
      { t: 80, boxes: { 'row:A': box(140) } },
      { t: 200, boxes: { 'row:A': box(300) } },
      { t: 216, boxes: { 'row:A': box(300) } },
    ];
    expect(analyze(slow, area).map((f) => [f.kind, f.frame])).toEqual([['jank', 5]]);
  });

  it('calls a move next to a stalled frame jank, the same move between drawn frames a jump (jG4rVvFl)', () => {
    // A card's last step of growing before a switch stops it, a frame after a 316 ms stall (a
    // busy runner, a release run's switch-down › open-switch).
    const card = (t: number, h: number, busy?: number): Frame => ({
      t,
      boxes: { 'float:Call the plumber': { x: 100, y: 107 - (h - 34) / 10, w: 400, h, o: 1 } },
      ...(busy ? { busy } : {}),
    });
    const after = [card(0, 34), card(25, 34, 319), card(341, 34), card(358, 43), card(608, 43)];
    expect(analyze(after, area).map((f) => [f.kind, f.frame])).toEqual([['jank', 3]]);
    // The step before a long one: grown 9 then 21 px, then stopped by Escape over 266 ms
    // (path-desktop-one › open-close).
    const before = [
      card(0, 34),
      card(150, 34),
      card(200, 43),
      card(233, 64),
      card(500, 64),
      card(517, 64),
    ];
    expect(analyze(before, area).map((f) => [f.kind, f.frame])).toEqual([['jank', 3]]);
    // A frame worked on 320 ms after it: the list's header shrinking as the list scrolls in a
    // long frame (new › new).
    const title = (t: number, y: number, busy?: number): Frame => ({
      t,
      boxes: { 'pane-title': { x: 390, y, w: 1, h: 25, o: 1 } },
      ...(busy ? { busy } : {}),
    });
    const header = [
      title(0, 37.8),
      title(33, 37.8),
      title(133, 35.6),
      title(216, 25.4),
      title(266, 23.4, 320),
      title(666, 23.2),
    ];
    expect(analyze(header, area).map((f) => [f.kind, f.frame])).toEqual([['jank', 3]]);
    // Every frame drawn on time: the same step out of standing still is a jump.
    const drawn = [
      card(0, 34),
      card(17, 34),
      card(33, 34),
      card(50, 43),
      card(67, 43),
      card(83, 43),
    ];
    expect(analyze(drawn, area).map((f) => [f.kind, f.frame])).toEqual([['jump', 3]]);
  });

  it('calls a fast-starting curve over a missed vsync jank, but not a snap over it (bfn1Sr2G)', () => {
    // The phone bar's menu closing (120 ms, EASE.sheet: 330 of 404 px in its first 33 ms), its
    // first frame two vsyncs long on a busy runner, then on at 60 Hz.
    const at = (t: number, h: number): Frame => ({
      t,
      boxes: { 'nav:surface': box(500 - h, 1, h) },
    });
    const close = [at(0, 466), at(17, 466), at(50, 124), at(67, 90), at(83, 75), at(100, 65)];
    expect(analyze(close, area).map((f) => [f.kind, f.frame])).toEqual([['jank', 2]]);
    // At 60 Hz, nothing.
    const smooth = [at(0, 466), at(17, 466), at(33, 299), at(50, 124), at(67, 90), at(83, 75)];
    expect(analyze(smooth, area)).toEqual([]);
    // There at once over that frame, standing after it: a jump all the same.
    const snap = [at(0, 466), at(17, 466), at(50, 62), at(67, 62), at(83, 62)];
    expect(analyze(snap, area).map((f) => [f.kind, f.frame])).toEqual([['jump', 2]]);
  });

  it("calls the header's slide over a long frame jank, but not a glide's first frame", () => {
    // Fading as it slides (header-away.ts): its Web Animation went on through the long frame.
    const slide: Frame[] = [
      { t: 0, boxes: { 'pane-title': box(100, 1) } },
      { t: 66, boxes: { 'pane-title': box(99, 0.98) } },
      { t: 132, boxes: { 'pane-title': box(93, 0.88) } },
      { t: 199, boxes: { 'pane-title': box(74, 0.55) } },
      { t: 266, boxes: { 'pane-title': box(70, 0.5) } },
    ];
    expect(analyze(slide, area).map((f) => [f.kind, f.frame])).toEqual([['jank', 3]]);
    // Not fading (the sidebar's FLIP glide): its first frame is where it was, however long.
    const glide = slide.map((f) => ({
      ...f,
      boxes: { 'pane-title': { ...f.boxes['pane-title']!, o: 1 } },
    }));
    expect(analyze(glide, area).map((f) => [f.kind, f.frame])).toEqual([['jump', 3]]);
  });

  it("leaves rows the window's resize moved alone, but not a card (AdUlO6IO)", () => {
    const f = frames(
      { 'row:A': box(100), 'card:B': box(400) },
      { 'row:A': box(100), 'card:B': box(400) },
      { 'row:A': box(160), 'card:B': box(460) },
      { 'row:A': box(160), 'card:B': box(460) },
    );
    f[2]!.resized = true;
    expect(analyze(f, area)).toMatchObject([{ kind: 'jump', key: 'card:B', frame: 2 }]);
  });

  it('groups rows that jump together', () => {
    const at = (y: number) => ({ 'row:A': box(y), 'row:B': box(y + 50) });
    const [finding, ...rest] = analyze(frames(at(100), at(100), at(120), at(120)), area);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ kind: 'jump', also: ['row:B'] });
  });

  it('checks that a card takes over where its row was', () => {
    const good = frames(
      { 'row:A': box(100) },
      { 'card:A': box(100) },
      { 'card:A': box(100, 1, 44) },
    );
    expect(analyze(good, area)).toEqual([]);
    const bad = frames({ 'row:A': box(100) }, { 'card:A': box(120) });
    expect(analyze(bad, area)).toMatchObject([{ kind: 'handoff', key: 'card:A', amount: 20 }]);
  });

  it('lets a row take over from its card a frame further on, both gliding, not standing', () => {
    // The card closes into its row as both glide up with the list; the row is past the top a
    // frame on (out of sight, at the edge: no pop).
    const gliding = frames(
      { 'card:A': box(90) },
      { 'card:A': box(60) },
      { 'card:A': box(30) },
      { 'row:A': box(0) },
      {},
    );
    expect(analyze(gliding, area)).toEqual([]);
    const standing = frames({ 'card:A': box(30) }, { 'card:A': box(30) }, { 'row:A': box(0) });
    expect(analyze(standing, area)).toMatchObject([{ kind: 'handoff', key: 'row:A', amount: 30 }]);
  });

  it("counts a card's last step as going on in its row, not out of standing still", () => {
    // After a busy frame both glide (8 px, then the row 13 px on): no jump.
    const glide = frames(
      { 'card-title:A': box(142), 'row-title:A': box(142, 0) },
      { 'card-title:A': box(142), 'row-title:A': box(142, 0) },
      { 'card-title:A': box(134), 'row-title:A': box(134, 0) },
      { 'row-title:A': box(121) },
    );
    expect(analyze(glide, area).filter((f) => f.kind === 'jump')).toEqual([]);
    // Handed to a row that stands: the step is a jump.
    const step = glide.map((f, i) => (i === 3 ? { ...f, boxes: { 'row-title:A': box(134) } } : f));
    expect(analyze(step, area).filter((f) => f.kind === 'jump')).toMatchObject([
      { key: 'card-title:A', frame: 2 },
    ]);
  });

  it("counts a card's title leaving the screen as going on with its card, not into standing still", () => {
    // Swiped up and let go (phone-swipe-close, swipe-close-up): the card starts gliding off at the
    // screen's top, its title gone after the first step (out of the recorded area), the card on.
    const title = (y: number) => ({ ...box(y, 1, 15), x: 42 });
    const card = (y: number) => ({ ...box(y, 1, 186), x: 0 });
    const off = frames(
      { 'card:A': card(-25.9), 'card-title:A': title(-6.4) },
      { 'card:A': card(-25.9), 'card-title:A': title(-6.4) },
      { 'card:A': card(-29.3), 'card-title:A': title(-9.8) },
      { 'card:A': card(-36.3) },
      { 'card:A': card(-46.4) },
    );
    expect(analyze(off, area).filter((f) => f.key === 'title:A')).toEqual([]);
    // Its card standing on after the step: the title's step is a jump.
    const still = off.map((f, i) =>
      i > 2 ? { ...f, boxes: { 'card:A': card(-29.3) } } : f,
    ) as Frame[];
    expect(analyze(still, area).filter((f) => f.key === 'title:A')).toMatchObject([
      { kind: 'title', frame: 2 },
    ]);
  });

  it('finds a pop in the middle, but not at the edges or when fading', () => {
    const pop = frames({ 'row:A': box(500) }, {});
    expect(analyze(pop, area)).toMatchObject([{ kind: 'pop', key: 'row:A' }]);
    expect(analyze(frames({ 'row:A': box(990) }, {}), area)).toEqual([]);
    expect(analyze(frames({ 'row:A': box(500, 0.5) }, {}), area)).toEqual([]);
  });

  it('lets the phone bar go at once as the floating search lifts, nowhere else (Zvf5nZKB)', () => {
    const go = { 'nav:button:go': box(500) };
    const lifted = frames(go, {});
    lifted[1]!.searchLifted = true;
    expect(analyze(lifted, area)).toEqual([]);
    // Without the search: a pop. With it, only the bar's parts go unjudged.
    expect(analyze(frames(go, {}), area)).toMatchObject([{ kind: 'pop', key: 'nav:button:go' }]);
    const row = frames({ 'row:A': box(500) }, {});
    row[1]!.searchLifted = true;
    expect(analyze(row, area)).toMatchObject([{ kind: 'pop', key: 'row:A' }]);
    const card = frames({ 'nav:surface': box(500) }, {});
    card[1]!.searchLifted = true;
    expect(analyze(card, area)).toMatchObject([{ kind: 'pop', key: 'nav:surface' }]);
  });

  it("lets a task's card go (and come) as its row's strip over its row, nowhere else (azenI0jP)", () => {
    const row = box(500);
    // Gone over its row: its row takes over there.
    expect(analyze(frames({ 'float:A': box(500), 'row:A': row }, { 'row:A': row }), area)).toEqual(
      [],
    );
    // Come as its row's strip, over it.
    expect(analyze(frames({ 'row:A': row }, { 'float:A': box(501), 'row:A': row }), area)).toEqual(
      [],
    );
    // A new task's: into the row it was added as, and growing from a line.
    expect(
      analyze(frames({ 'float:new': box(500), 'row:B': row }, { 'row:B': row }), area),
    ).toEqual([]);
    expect(
      analyze(
        frames({}, ...[8, 12, 16, 20].map((h) => ({ 'float:new': box(504 - h / 2, 1, h) }))),
        area,
      ),
    ).toEqual([]);
    // Gone 30 px away from its row: a pop.
    expect(
      analyze(frames({ 'float:A': box(470), 'row:A': row }, { 'row:A': row }), area),
    ).toMatchObject([{ kind: 'pop', key: 'float:A' }]);
  });

  it('calls a row sliding out past an edge between two frames no pop, but one standing there a pop (z782Reux)', () => {
    // 48 px a frame: 36 px above the edge on one frame, past it on the next.
    const slide = frames(...[828, 876, 924].map((y) => ({ 'row:A': box(y) })), {});
    expect(analyze(slide, area)).toEqual([]);
    const still = frames(...[924, 924, 924].map((y) => ({ 'row:A': box(y) })), {});
    expect(analyze(still, area)).toMatchObject([{ kind: 'pop', key: 'row:A' }]);
    // In from the edge, too.
    const into = frames({}, ...[924, 876, 828].map((y) => ({ 'row:A': box(y) })));
    expect(analyze(into, area)).toEqual([]);
  });

  it('finds a flash', () => {
    const f = frames({ 'card:A': box(100, 1) }, { 'card:A': box(100, 0.2) });
    expect(analyze(f, area)).toMatchObject([{ kind: 'flash', key: 'card:A' }]);
  });

  it('calls a fade over a dropped frame jank, not a flash', () => {
    const f: Frame[] = [
      { t: 0, boxes: { 'card:A': box(100, 0.83) } },
      { t: 16, boxes: { 'card:A': box(100, 0.73) } },
      { t: 116, boxes: { 'card:A': box(100, 0.1) } },
      { t: 132, boxes: { 'card:A': box(100, 0) } },
    ];
    expect(analyze(f, area)).toMatchObject([{ kind: 'jank', key: 'card:A' }]);
  });

  it('takes items carried past an edge on their layer’s first moving frame for gone, not a pop (4skIKqmA)', () => {
    // Go to closing (phone-menus › menu-outside): its items ride down with the card's top edge, on
    // a curve that starts fast. Still for three frames, then 248 px in one: Inbox · Today ·
    // Upcoming, side by side at the card's foot, went past the screen's; the sections above them
    // came along, still in sight. Today, mid-row, had no speed of its own yet to be let off by.
    const phone = { x: 0, y: 0, w: 390, h: 844 };
    const item = (x: number, y: number, w: number, o = 1): Box => ({ x, y, w, h: 40, o });
    const sat = {
      'nav:item:section:Ship': item(18, 577, 354),
      'nav:item:place:Inbox': item(18, 659, 102),
      'nav:item:place:today': item(122, 659, 117),
      'nav:item:place:upcoming': item(240, 659, 132),
    };
    const f: Frame[] = [0, 10, 26].map((t) => ({ t, boxes: sat }));
    f.push({ t: 60, boxes: { 'nav:item:section:Ship': item(18, 825, 354, 0.99) } });
    f.push({ t: 76, boxes: {} });
    expect(analyze(f, phone)).toEqual([]);
    // Played back: carried in from past the edge, as a card opens.
    const opening = [...f].reverse().map((x, i) => ({ ...x, t: [0, 16, 50, 66, 76][i]! }));
    expect(analyze(opening, phone)).toEqual([]);
    // The same item gone where it stood, its row staying: still a pop.
    const { 'nav:item:place:today': _gone, ...rest } = sat;
    const stays: Frame[] = [...f.slice(0, 3), { t: 60, boxes: rest }, { t: 76, boxes: rest }];
    expect(analyze(stays, phone)).toMatchObject([{ kind: 'pop', key: 'nav:item:place:today' }]);
  });

  it('takes a card’s whole row that left with its edge on a late first frame for gone, not a pop (AGvzrtMO)', () => {
    // Browse closing (phone-undo › menu-again, recorded): its five lists at the card's foot are all
    // it has here. The card's top edge starts down one vsync late, 165 px in that frame, and they
    // are past the screen's foot at once, with none of them left to tell how far they went.
    const phone = { x: 0, y: 58, w: 390, h: 786 };
    const card = (y: number): Box => ({ x: 13, y, w: 364, h: 821 - y, o: 1 });
    const cells = Object.fromEntries(
      [27, 93, 158, 224, 289].map((x, i) => [
        `nav:item:cell:${i}`,
        { x, y: 698, w: 74, h: 52, o: 1 },
      ]),
    );
    const open = { 'nav:surface': card(423), ...cells };
    /** Open, then the card's top at each of these; the lists gone (but for `left`) from the first on */
    const closing = (late: number, tops: number[], left: Record<string, Box> = {}): Frame[] => [
      { t: 0, boxes: open },
      { t: 17, boxes: open },
      ...tops.map((y, i) => ({
        t: 17 + late + i * 17,
        boxes: { 'nav:surface': card(y), ...left },
      })),
    ];
    const pops = (f: Frame[]) => analyze(f, phone).filter((x) => x.kind === 'pop');
    expect(pops(closing(33, [588, 645, 682, 706]))).toEqual([]);
    // The card shut in one frame, however late: nothing carried them.
    expect(pops(closing(17, [757, 757, 757]))).toHaveLength(5);
    expect(pops(closing(33, [757, 757, 757]))).toHaveLength(5);
    // Nor did one that all but shut, and settles by a few px.
    expect(pops(closing(33, [750, 757, 757]))).toHaveLength(5);
    expect(pops(closing(33, [756.9, 757, 757]))).toHaveLength(5);
    // The fastest close there is goes on by a fifth (`missed`): carried.
    expect(pops(closing(33, [753, 814, 820]))).toEqual([]);
    // The card moving down whole: they'd still be in it.
    const whole = closing(33, [588, 645, 682]).map((f) => {
      const y = f.boxes['nav:surface']!.y;
      return { ...f, boxes: { ...f.boxes, 'nav:surface': { ...card(423), y } } };
    });
    expect(pops(whole)).toHaveLength(5);
    // Anything else of the bar gone on that frame didn't ride on the card.
    const button = { 'nav:button:add': { x: 160, y: 698, w: 52, h: 52, o: 1 } };
    const bar = closing(33, [588, 645, 682]).map((f, i) =>
      i < 2 ? { ...f, boxes: { ...f.boxes, ...button } } : f,
    );
    expect(pops(bar)).toMatchObject([{ key: 'nav:button:add' }]);
    // Gone before it took them out of sight, or on a frame in time.
    expect(pops(closing(33, [500, 570, 640]))).toHaveLength(5);
    expect(pops(closing(17, [588, 645, 682]))).toHaveLength(5);
    // The card standing still.
    expect(pops(closing(33, [423, 423]))).toHaveLength(5);
    // There at once as a card opens.
    const opening = closing(17, [757, 757]).reverse();
    expect(pops(opening.map((f, i) => ({ ...f, t: i * 17 })))).toHaveLength(5);
    // One gone while its neighbours stay: a pop, wherever the card goes.
    const { 'nav:item:cell:2': _gone, ...rest } = cells;
    expect(pops(closing(33, [588, 645], rest))).toMatchObject([{ key: 'nav:item:cell:2' }]);
  });

  it('takes the layer’s whole step for what carried an item off, also past a held frame (4skIKqmA)', () => {
    // phone-list-switch › go-recent (recorded): Go to's rows shifted as a recent list was picked,
    // then a long task held them (pending) before the close slid them down 267 px. The rows held
    // since they started moving are placed partway (`unhold`): the one nearest Today read 20 px.
    const phone = { x: 0, y: 58, w: 390, h: 786 };
    const item = (x: number, y: number, w: number, pending = false): Box => ({
      x,
      y,
      w,
      h: 38,
      o: 1,
      ...(pending ? { pending } : {}),
    });
    const held = (pending: boolean) => ({
      'nav:item:task:Reply': item(18, 427, 354, pending),
      'nav:item:recent:Launch plan': item(18, 573, 354, pending),
      'nav:item:place:today': item(122, 659, 117, pending),
    });
    const f: Frame[] = [
      {
        t: 51,
        boxes: {
          'nav:item:task:Reply': item(18, 250, 354),
          'nav:item:place:today': item(122, 659, 117),
        },
      },
      { t: 68, boxes: held(true) },
      { t: 468, boxes: held(true) },
      {
        t: 501,
        boxes: {
          'nav:item:task:Reply': item(18, 694, 354),
          'nav:item:recent:Launch plan': item(18, 840, 354),
        },
      },
      { t: 518, boxes: { 'nav:item:task:Reply': item(18, 786, 354) } },
    ];
    expect(analyze(f, phone).filter((x) => x.kind === 'pop')).toEqual([]);
  });

  it('calls a fade over one missed vsync jank, but not a pop over it', () => {
    // The phone bar's 120 ms fade as a drag starts, a frame missed between 208 and 241 ms.
    const fade = [1, 1, 1, 1, 0.38, 0.2, 0.09, 0.03, 0];
    const at = [158, 175, 191, 208, 241, 258, 275, 291, 308];
    const f: Frame[] = at.map((t, i) => ({ t, boxes: { 'nav:surface': box(100, fade[i]!) } }));
    expect(analyze(f, area)).toMatchObject([{ kind: 'jank', key: 'nav:surface' }]);
    // Gone at once in those 33 ms: more than half a vsync's worth.
    const pop = at.map((t, i) => ({ t, boxes: { 'nav:surface': box(100, i < 4 ? 1 : 0.1) } }));
    expect(analyze(pop, area)).toMatchObject([{ kind: 'flash', key: 'nav:surface' }]);
  });

  it('calls a fade out over a missed vsync jank when it is gone the next frame', () => {
    // A phone sheet's items fading as it closes on a busy runner (phone-tools, xKnVB8aJ): a frame
    // missed, then the sheet removed.
    const at = [158, 175, 191, 208, 241, 258];
    const fade = [1, 1, 1, 1, 0.38];
    const f: Frame[] = at.map((t, i) => ({
      t,
      boxes: (i < fade.length ? { 'nav:item:account': box(100, fade[i]!) } : {}) as Frame['boxes'],
    }));
    expect(analyze(f, area)).toMatchObject([{ kind: 'jank', key: 'nav:item:account' }]);
    // The same step on a frame on time is a flash.
    const onTime = f.map((x, i) => ({ ...x, t: i * 16 }));
    expect(analyze(onTime, area)).toMatchObject([{ kind: 'flash', key: 'nav:item:account' }]);
  });

  it('counts vsyncs at 60 Hz when every frame of the recording took two', () => {
    // A busy runner drawing every 33 ms: a fade losing 0.62 over one such frame went on as usual.
    const fade = [1, 1, 1, 0.38, 0.2, 0.05, 0];
    const f: Frame[] = fade.map((o, i) => ({ t: i * 33, boxes: { 'nav:surface': box(100, o) } }));
    expect(analyze(f, area)).toMatchObject([{ kind: 'jank', key: 'nav:surface' }]);
    // A pop over the same frames still is one.
    const pop = fade.map((_, i) => ({
      t: i * 33,
      boxes: { 'nav:surface': box(100, i < 3 ? 1 : 0.1) },
    }));
    expect(analyze(pop, area)).toMatchObject([{ kind: 'flash', key: 'nav:surface' }]);
  });

  it('finds a scroll stopping between device pixels, once per scroller', () => {
    const at = (...tops: number[]): Frame[] =>
      tops.map((top, i) => ({ t: i * 16, boxes: {}, scrolls: { list: [top, 0] } }));
    expect(analyze(at(0, 10.25, 20.75, 30), area, { dpr: 2 })).toMatchObject([
      { kind: 'fraction', key: 'scroll:list', frame: 1 },
    ]);
    // Half pixels are whole device pixels at ×2; standing still between them isn't a scroll.
    expect(analyze(at(0, 10.5, 21, 30.5), area, { dpr: 2 })).toEqual([]);
    expect(analyze(at(10.25, 10.25, 10.25), area, { dpr: 2 })).toEqual([]);
  });

  it('finds a jitter: under a pixel off for a frame, then back', () => {
    const f = frames(
      { 'row-title:A': box(100) },
      { 'row-title:A': box(100.6) },
      { 'row-title:A': box(100) },
      { 'row-title:A': box(100) },
    );
    expect(analyze(f, area)).toMatchObject([{ kind: 'jitter', key: 'row-title:A', frame: 1 }]);
    // A slow glide by fractions isn't one, nor a step that stays.
    const glide = frames(...[0, 1, 2, 3].map((i) => ({ 'row:A': box(100 + i * 0.5) })));
    expect(analyze(glide, area)).toEqual([]);
    const step = frames({ 'row:A': box(100) }, { 'row:A': box(100.5) }, { 'row:A': box(100.5) });
    expect(analyze(step, area)).toEqual([]);
  });
});

describe('spill', () => {
  it("finds an open card's title showing past its edge at rest", () => {
    const rest = (seen: number): Frame[] =>
      frames(
        { 'card:A': box(100, 1, 300) },
        { 'card:A': box(100, 1, 300), 'card-seen:A': box(110, 1, seen) },
      );
    expect(analyze(rest(500), area)).toMatchObject([
      { kind: 'spill', key: 'card-title:A', amount: 210 },
    ]);
    expect(analyze(rest(280), area)).toEqual([]);
  });
});

describe('titlePath', () => {
  /** A title's first line at `y` (a text box 16 px tall) */
  const line = (y: number, o = 1): Box => ({ x: 120, y, w: 300, h: 16, o });
  const card = (y: number, h: number): Box => ({ x: 100, y, w: 400, h, o: 1 });
  /** The row's title until `from`, then the card's (at the ys given, the card growing below it) */
  const opening = (ys: number[], from = 1) =>
    frames(
      ...ys.map((y, i): Record<string, Box> =>
        i < from
          ? { 'row-title:A': line(y) }
          : {
              'row-title:A': line(ys[0]!, 0),
              'card:A': card(y - 10, 40 + i * 40),
              'card-title:A': line(y),
            },
      ),
    );

  it('passes a smooth path from the row to the card', () => {
    expect(titlePath(opening([300, 300, 296, 280, 250, 215, 190, 176, 170, 170]))).toEqual([]);
  });

  it('finds the card taking over away from the row', () => {
    // The card's title starts two lines above the row's (seen on video).
    expect(titlePath(opening([300, 268, 266, 262, 255]))).toMatchObject([
      { kind: 'title', key: 'title:A', frame: 1 },
    ]);
  });

  it('finds a jump at the end of a smooth path, and a turn', () => {
    expect(titlePath(opening([300, 300, 298, 294, 290, 287, 285, 270, 270]))).toMatchObject([
      { kind: 'title', frame: 7 },
    ]);
    expect(titlePath(opening([300, 300, 296, 290, 284, 287, 290, 290]))).toMatchObject([
      { kind: 'title', detail: expect.stringContaining('turned back') },
    ]);
  });

  it("finds the card's edge cutting its title, and what's under it over the title", () => {
    const cut = frames(
      { 'row-title:A': line(300) },
      { 'card:A': card(305, 60), 'card-title:A': line(300) },
    );
    expect(titlePath(cut)).toMatchObject([{ kind: 'cut', amount: 5 }]);
    const over = frames(
      { 'row-title:A': line(300) },
      {
        'card:A': card(290, 200),
        'card-title:A': line(300),
        'card-lines:A': { x: 120, y: 296, w: 300, h: 60, o: 1 },
        'card-body:A': line(330, 0.4),
      },
    );
    expect(titlePath(over)).toMatchObject([{ kind: 'overlap' }]);
    // Faded out entirely, or below the lines: fine.
    const below = structuredClone(over);
    below[1]!.boxes['card-body:A'] = line(360);
    expect(titlePath(below)).toEqual([]);
  });

  it('lets it turn back where a second input comes, not elsewhere', () => {
    const f = opening([300, 300, 296, 290, 284, 287, 290, 290]);
    f[4]!.input = true;
    expect(titlePath(f)).toEqual([]);
  });

  it('calls a jump on a busy frame jank (the compositor played on meanwhile)', () => {
    const f = opening([300, 300, 298, 294, 290, 287, 285, 200, 200]);
    f[7]!.busy = 120;
    expect(titlePath(f).map((x) => x.kind)).toEqual(['jank']);
  });

  it('calls a jump on a long frame jank', () => {
    const f = opening([300, 300, 298, 294, 290, 287, 285, 200, 200]);
    f[7]!.t = f[6]!.t + 120;
    for (const later of f.slice(8)) later.t += 120;
    expect(titlePath(f).map((x) => x.kind)).toEqual(['jank']);
  });
});

describe('roundInPercent', () => {
  it('finds an inset() clip in percentages with round corners, which the compositor leaves', () => {
    expect(roundInPercent('inset(0px 0px 100% 0px round 8px)')).toBe(true);
    expect(roundInPercent('inset(0 0 50% 0 round 8px 8px 8px 8px)')).toBe(true);
  });
  it('leaves px with round corners, percentages without, and round 0', () => {
    expect(roundInPercent('inset(0px 0px 281px 0px round 8px)')).toBe(false);
    expect(roundInPercent('inset(0px 0px 100% 0px)')).toBe(false);
    expect(roundInPercent('inset(0 0 100% 0 round 0px)')).toBe(false);
  });
});

describe('navItemKey', () => {
  it('names a list or place by what it shows, the same on every load', () => {
    const el = { textContent: '  Groceries ' } as Element;
    expect(navItemKey('list:6d3105c8-a1be-439e-a8fe-41ac21845eaa', el)).toBe(
      'nav:item:list:Groceries',
    );
    expect(navItemKey('place:78760b3a-ffac-4258-a470-320a0068a358', el)).toBe(
      'nav:item:place:Groceries',
    );
  });
  it('keeps ids that are names already', () => {
    expect(navItemKey('place:today', { textContent: 'Today' } as Element)).toBe(
      'nav:item:place:today',
    );
  });
});

describe('anotherRun', () => {
  const jump = { kind: 'jump' as const, key: 'row:a' };
  const jank = { kind: 'jank' as const, key: 'row:a' };

  it('stops after a run without a failing finding: the next ones cannot fail the scenario', () => {
    expect(anotherRun([[[], []]])).toBe(false);
    expect(anotherRun([[[jank], []]])).toBe(false);
  });

  it('plays another while every run so far found the same failing finding in the same action', () => {
    expect(anotherRun([[[], [jump]]])).toBe(true);
    expect(
      anotherRun([
        [[], [jump]],
        [[], [jank, jump]],
      ]),
    ).toBe(true);
  });

  it('stops once a run lost it: only what every run finds fails', () => {
    expect(
      anotherRun([
        [[], [jump]],
        [[], []],
      ]),
    ).toBe(false);
    // The same finding in another action, or another key, isn't the same.
    expect(
      anotherRun([
        [[], [jump]],
        [[jump], []],
      ]),
    ).toBe(false);
    expect(anotherRun([[[jump]], [[{ ...jump, key: 'row:b' }]]])).toBe(false);
  });
});
