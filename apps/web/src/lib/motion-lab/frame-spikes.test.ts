import { describe, expect, it } from 'vitest';
import { spikes, underWay } from './frame-spikes';

/** `ms:brightness` pairs as card-frames.spec.ts logs them */
const frames = (s: string) =>
  s
    .trim()
    .split(/\s+/)
    .map((p) => {
      const [t, l] = p.split(':').map(Number);
      return { t: t!, l: l! };
    });

describe('spikes', () => {
  it('finds one frame flashing in a steady stretch', () => {
    // Seen on video (wIUz2uPa): the card's area 218 → 165 → 217 for one frame.
    const found = spikes(frames('0:218 17:218 33:218 50:165 67:217 83:217 100:217'));
    expect(found.map((s) => s.t)).toEqual([50]);
  });

  it('finds a flash at the end of a slow change', () => {
    const found = spikes(frames('0:230 17:232 33:234 50:200 67:235 83:235 100:235'));
    expect(found.map((s) => s.t)).toEqual([50]);
  });

  it("doesn't take a dip easing out unevenly, caught on few frames, for a flash", () => {
    // phone-upcoming-up's Back on a busy runner, release 0.622.0 (w7KCMvKf): steady on the
    // left, but the right's slope runs on to the frame between.
    const lumas = frames(
      '1157:246.3 1173:227.2 1257:225 1290:212.5 1357:225.1 1423:236.5 1490:242.5',
    );
    expect(spikes(lumas)).toEqual([]);
  });

  it('nothing on a steady card', () => {
    expect(spikes(frames('0:200 17:200.5 33:199.8 50:200 67:200.2'))).toEqual([]);
  });
});

describe('underWay', () => {
  it('two different pictures as bright: the motion between them, no flash', () => {
    // phone-new-floating's + growing into the card, phone-menus' slot held (27 Dec, xDzlhfj8)
    expect(underWay([37.5, 25.1], 24.8)).toBe(true);
    expect(underWay([15.8, 18.1], 12.9)).toBe(true);
  });

  it('back to what it was: a flash, on a card at rest or still moving a little', () => {
    expect(underWay([53, 52], 0.3)).toBe(false);
    expect(underWay([40, 38], 12)).toBe(false);
  });
});
