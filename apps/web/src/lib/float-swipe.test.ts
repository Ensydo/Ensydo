import { describe, expect, it } from 'vitest';
import { FLOAT_TUNE, type FloatTune } from './float-card';
import { decide, releaseSpeed, upClose, type FloatDecider, type FloatSwipe } from './float-swipe';

// A phone 844 px high, the card 400 px high resting at 408 (full screen 408 px above it).
const fromCard = (dy: number, v = 0, extra: Partial<FloatSwipe> = {}): FloatSwipe => ({
  from: 'card',
  dy,
  v,
  avg: Math.abs(v),
  morphing: dy < 0,
  at: { full: -408, card: 0, closed: 400 },
  peek: 400,
  low: 14,
  screen: 844,
  dpr: 2.625,
  ...extra,
});
const fromFull = (dy: number, v = 0, extra: Partial<FloatSwipe> = {}): FloatSwipe => ({
  from: 'full',
  dy,
  v,
  avg: Math.abs(v),
  morphing: false,
  at: { full: 0, card: 408, closed: 844 },
  peek: 400,
  low: 422,
  screen: 844,
  dpr: 2.625,
  ...extra,
});
const by = (decider: FloatDecider, tune: Partial<FloatTune> = {}) => ({
  ...FLOAT_TUNE,
  ...tune,
  decide: decider,
});
const to = (decider: FloatDecider, s: FloatSwipe, tune?: Partial<FloatTune>) =>
  decide(by(decider, tune), s).to;

describe('share of the way (the app’s swipe to close)', () => {
  it('closes a card past 40 % of its height, not before', () => {
    expect(to('share', fromCard(150, 0.1))).toBe('card');
    expect(to('share', fromCard(170, 0.1))).toBe('closed');
  });
  it('closes on a 1.2 px/ms flick once past 12 % of the way', () => {
    expect(to('share', fromCard(60, 1.3))).toBe('closed');
    expect(to('share', fromCard(40, 1.3))).toBe('card');
    expect(to('share', fromCard(60, 1.1))).toBe('card');
  });
  it('goes full screen past 40 % of the way up, or flicked up', () => {
    expect(to('share', fromCard(-150, -0.1))).toBe('card');
    expect(to('share', fromCard(-170, -0.1))).toBe('full');
    expect(to('share', fromCard(-60, -1.3))).toBe('full');
  });
  it('never closes a card that went up first', () => {
    expect(to('share', fromCard(300, 3, { morphing: true }))).toBe('card');
  });
  it('full screen: a card past 40 % of the way down, closed past 65 % of the screen', () => {
    expect(to('share', fromFull(150, 0.1))).toBe('full');
    expect(to('share', fromFull(170, 0.1))).toBe('card');
    expect(to('share', fromFull(560, 0.1))).toBe('closed');
  });
  it('full screen: a flick makes it a card, a hard one (2 px/ms) closes', () => {
    expect(to('share', fromFull(60, 1.3))).toBe('card');
    expect(to('share', fromFull(60, 2.1))).toBe('closed');
  });
  it('takes the tune’s shares', () => {
    expect(to('share', fromCard(100, 0.1), { down: 0.2 })).toBe('closed');
    expect(to('share', fromCard(100, 0.1), { down: 0.3 })).toBe('card');
  });
});

describe('momentum (where it would come to rest)', () => {
  it('goes to the state nearest where it would stop', () => {
    // 100 + 1.2 × 99 = 219: 181 px from closed (400), 219 from the card (0).
    expect(to('momentum', fromCard(100, 1.2))).toBe('closed');
    // 100 + 0.5 × 99 = 150: the card.
    expect(to('momentum', fromCard(100, 0.5))).toBe('card');
    expect(to('momentum', fromCard(-100, -1.2))).toBe('full');
  });
  it('a slower slowing down (0.998) carries a small flick much further', () => {
    expect(to('momentum', fromCard(20, 0.4), { rate: 0.99 })).toBe('card');
    expect(to('momentum', fromCard(20, 0.4), { rate: 0.998 })).toBe('closed');
  });
  it('can go from full screen straight to closed, never from a card that went up', () => {
    expect(to('momentum', fromFull(300, 5))).toBe('closed');
    expect(to('momentum', fromCard(100, 3, { morphing: true }))).toBe('card');
  });
  it('says where it would come to rest', () => {
    expect(decide(by('momentum'), fromCard(100, 1)).why).toBe('comes to rest at +199 px');
  });
});

describe('Android (Material bottom sheet)', () => {
  it('any fling up expands, however short', () => {
    expect(to('material', fromCard(-10, -0.1))).toBe('full');
  });
  it('slower than a fling settles to the nearest of full screen and the card', () => {
    expect(to('material', fromCard(150, 0.02))).toBe('card');
    expect(to('material', fromFull(150, 0.02))).toBe('full');
    expect(to('material', fromFull(250, 0.02))).toBe('card');
  });
  it('hides past half its height 0.1 s ahead, flung or let go below the middle', () => {
    // 250 px down, below the middle (14 px down): hides even held still.
    expect(to('material', fromCard(250, 0))).toBe('closed');
    // 50 px + 0.1 s × 2 px/ms = 250 px ahead: flung, hides.
    expect(to('material', fromCard(50, 2))).toBe('closed');
    // 50 px + 30 px ahead: not far enough, a fling down collapses (stays a card).
    expect(to('material', fromCard(50, 0.3))).toBe('card');
  });
  it('full screen flung down becomes the card, not closed', () => {
    expect(to('material', fromFull(100, 3))).toBe('card');
  });
});

describe('vaul (web drawer)', () => {
  it('a hard flick (its average over 2 px/ms) goes all the way', () => {
    expect(to('vaul', fromFull(100, 2.5))).toBe('closed');
    expect(to('vaul', fromCard(-100, -2.5))).toBe('full');
  });
  it('down from the card: closed above 0.4 px/ms or past 25 % of its height', () => {
    expect(to('vaul', fromCard(30, 0.5))).toBe('closed');
    expect(to('vaul', fromCard(90, 0.2))).toBe('card');
    expect(to('vaul', fromCard(110, 0.2))).toBe('closed');
  });
  it('full screen: one state on above 0.4 px/ms, else the nearest', () => {
    expect(to('vaul', fromFull(200, 0.5))).toBe('card');
    expect(to('vaul', fromFull(150, 0.2))).toBe('full');
    expect(to('vaul', fromFull(300, 0.2))).toBe('card');
  });
  it('a card that went up first doesn’t close on a hard flick down', () => {
    expect(to('vaul', fromCard(100, 3, { morphing: true }))).toBe('card');
  });
});

describe('releaseSpeed', () => {
  it('measures the last ~100 ms, the way that closes from the edge', () => {
    // Slow at first, then 1.5 px/ms down over the last 80 ms.
    const trail: [number, number][] = [
      [0, 100],
      [200, 110],
      [220, 140],
      [260, 200],
      [300, 260],
    ];
    expect(releaseSpeed(trail, 300, 'top')).toBeCloseTo(1.5);
    // From the bottom, closing is upwards: a pull down is away from closing.
    expect(releaseSpeed(trail, 300, 'bottom')).toBeCloseTo(-1.5);
  });
  it('has no speed when the finger rested before letting go', () => {
    const trail: [number, number][] = [
      [0, 100],
      [10, 120],
    ];
    expect(releaseSpeed(trail, 500, 'top')).toBe(0);
    expect(releaseSpeed(trail, 90, 'top')).toBe(0);
  });
  it('measures a last move alone in the window from the one before it', () => {
    // Moves 50 ms apart (a slow or janky stream), let go 50 ms after the last.
    const trail: [number, number][] = [
      [0, 100],
      [50, 110],
      [100, 120],
    ];
    expect(releaseSpeed(trail, 150, 'top')).toBeCloseTo(0.2);
  });
  it('is 0 without two moves apart in time', () => {
    expect(releaseSpeed([[5, 100]], 10, 'top')).toBe(0);
    expect(
      releaseSpeed(
        [
          [5, 100],
          [5, 140],
        ],
        10,
        'top',
      ),
    ).toBe(0);
  });
});

describe('upClose (full screen, pulled up past the end: VBFnoNnj)', () => {
  const screen = 800;
  it('closes when flicked up, even a short way', () => {
    expect(upClose({ dy: -40, v: -1, screen }).to).toBe('closed');
  });
  it('closes when let go slowly past 30 % of the screen', () => {
    expect(upClose({ dy: -250, v: 0, screen }).to).toBe('closed');
  });
  it('stays full screen when let go slowly short of that', () => {
    expect(upClose({ dy: -200, v: -0.1, screen }).to).toBe('full');
  });
  it('stays when pulled far but flung back down', () => {
    expect(upClose({ dy: -300, v: 1, screen }).to).toBe('full');
  });
});
