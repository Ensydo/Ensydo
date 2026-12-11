import { describe, expect, it } from 'vitest';
import { clipFade } from './clip-fade.js';

/** An element as `play()` needs it, its size, and the animations made on it */
function element(width = 120, height = 40) {
  const made: { frames: Keyframe[]; currentTime: number; playState: string; cancel(): void }[] = [];
  const style: Record<string, string> = {};
  const el = {
    offsetWidth: width,
    offsetHeight: height,
    isConnected: true,
    style,
    animate(frames: Keyframe[]) {
      const a = {
        frames,
        currentTime: 0,
        playState: 'running',
        finished: new Promise(() => {}),
        cancel: () => (a.playState = 'idle'),
      };
      made.push(a);
      return a;
    },
    getAnimations: () => made.filter((a) => a.playState === 'running'),
  };
  return { el: el as unknown as Element, made, style };
}

const keysOf = (a: { frames: Keyframe[] }) => Object.keys(a.frames[0]!).join();

describe('clipFade', () => {
  it('uncovers from the edge it is given, by px of its size, as it fades in', () => {
    const { el, made } = element();
    clipFade(el, { out: false, from: 'top', duration: 200, faint: 0 });
    const clip = made.find((a) => keysOf(a) === 'clipPath')!;
    const fade = made.find((a) => keysOf(a) === 'opacity')!;
    // (Its bottom edge closes in on its top one: covered by its whole height.)
    expect(clip.frames[0]!.clipPath).toBe('inset(0px 0px 40px 0px)');
    expect(clip.frames.at(-1)!.clipPath).toBe('inset(0px)');
    expect(fade.frames[0]!.opacity).toBe('0');
  });

  it('keeps the clip and the fade in animations of their own (the clip stays on the compositor)', () => {
    const { el, made } = element();
    clipFade(el, { out: false, from: 'right', duration: 200, faint: 0.2 });
    expect(made.map(keysOf).sort()).toEqual(['clipPath', 'opacity']);
  });

  it('going, covers to its edge and fades to faint, its end written under the animation', () => {
    const { el, made, style } = element();
    clipFade(el, { out: true, from: 'right', duration: 200, faint: 0.2 });
    const clip = made.find((a) => keysOf(a) === 'clipPath')!;
    expect(clip.frames.at(-1)!.clipPath).toBe('inset(0px 0px 0px 120px)');
    expect(style.opacity).toBe('0.2');
  });

  it('taken over mid-way, it turns back from where it is drawn, not from an end', () => {
    const { el, made } = element();
    clipFade(el, { out: false, from: 'top', duration: 200, faint: 0 });
    for (const a of made) a.currentTime = 100;
    clipFade(el, { out: true, from: 'top', duration: 200, faint: 0 });
    const back = made.slice(2);
    const fade = back.find((a) => keysOf(a) === 'opacity')!;
    const start = Number(fade.frames[0]!.opacity);
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThan(1);
    const clip = back.find((a) => keysOf(a) === 'clipPath')!;
    const bottom = Number(/inset\(0px 0px ([\d.]+)px/.exec(String(clip.frames[0]!.clipPath))?.[1]);
    expect(bottom).toBeGreaterThan(0);
    expect(bottom).toBeLessThan(40);
  });
});
