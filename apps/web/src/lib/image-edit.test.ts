import { describe, expect, it } from 'vitest';
import {
  apply,
  blurSize,
  dragged,
  editable,
  grip,
  invert,
  isFull,
  multiply,
  newDoc,
  output,
  outputSize,
  rotated,
  scaleOf,
  tiny,
  withAspect,
  work,
  type Matrix,
} from './image-edit';

describe('image edit', () => {
  it('turns a quarter counter-clockwise: the top left corner goes to the bottom left', () => {
    const { R, W, H } = work(1, 400, 300);
    expect([W, H]).toEqual([300, 400]);
    expect(apply(R, [0, 0])).toEqual([0, 400]);
    expect(apply(R, [400, 0])).toEqual([0, 0]);
    expect(apply(R, [400, 300])).toEqual([300, 0]);
    // Four turns are none.
    const four = work(4, 400, 300);
    expect(four.R).toEqual([1, 0, 0, 1, 0, 0]);
    // Twice is upside down.
    expect(apply(work(2, 400, 300).R, [0, 0])).toEqual([400, 300]);
  });

  it('multiplies matrices in canvas order (the right one first)', () => {
    const scale: Matrix = [2, 0, 0, 2, 0, 0];
    const move: Matrix = [1, 0, 0, 1, 10, 0];
    expect(apply(multiply(scale, move), [1, 1])).toEqual([22, 2]);
    expect(apply(multiply(move, scale), [1, 1])).toEqual([12, 2]);
    // The inverse takes a point back, through a turn too.
    const m = multiply(multiply(scale, move), work(1, 400, 300).R);
    const [x, y] = apply(invert(m), apply(m, [33, 44]));
    expect([Math.round(x * 1e9) / 1e9, Math.round(y * 1e9) / 1e9]).toEqual([33, 44]);
    expect(scaleOf(m)).toBe(2);
  });

  it('turns the crop with the picture: the same pixels stay in it', () => {
    const doc = { ...newDoc(400, 300), crop: { x: 10, y: 20, w: 100, h: 50 } };
    const turned = rotated(doc, 400, 300);
    expect(turned.turns).toBe(1);
    expect(turned.crop).toEqual({ x: 20, y: 290, w: 50, h: 100 });
    // The crop's corner, through the turn, is the turned crop's.
    const { R } = work(1, 400, 300);
    expect(apply(R, [10 + 100, 20])).toEqual([20, 290]);
    // Four turns bring it back.
    let d = doc;
    for (let i = 0; i < 4; i++) d = rotated(d, 400, 300);
    expect(d).toEqual(doc);
  });

  it('fits an aspect into the crop, centred', () => {
    expect(withAspect({ x: 0, y: 0, w: 400, h: 300 }, 1)).toEqual({ x: 50, y: 0, w: 300, h: 300 });
    expect(withAspect({ x: 0, y: 0, w: 400, h: 300 }, 16 / 9)).toEqual({
      x: 0,
      y: 37.5,
      w: 400,
      h: 225,
    });
    expect(isFull({ x: 0, y: 0, w: 400, h: 300 }, 400, 300)).toBe(true);
    expect(isFull({ x: 50, y: 0, w: 300, h: 300 }, 400, 300)).toBe(false);
  });

  it('grabs corners, edges or the middle; a locked aspect only by corners', () => {
    const r = { x: 100, y: 100, w: 200, h: 200 };
    expect(grip(r, [102, 98], false)).toBe('tl');
    expect(grip(r, [298, 302], false)).toBe('br');
    expect(grip(r, [200, 101], false)).toBe('t');
    expect(grip(r, [200, 101], true)).toBe('move');
    expect(grip(r, [200, 200], false)).toBe('move');
    expect(grip(r, [10, 10], false)).toBe('');
  });

  it('drags the crop inside the picture, at least `min`, keeping a locked aspect', () => {
    const o = { x: 0, y: 0, w: 400, h: 300 };
    expect(dragged(o, 'move', [50, 50], 400, 300, 10, null)).toEqual(o);
    expect(dragged(o, 'l', [100, 0], 400, 300, 10, null)).toEqual({ x: 100, y: 0, w: 300, h: 300 });
    expect(dragged(o, 'l', [395, 0], 400, 300, 10, null).w).toBe(10);
    const small = { x: 100, y: 100, w: 100, h: 100 };
    expect(dragged(small, 'move', [500, -500], 400, 300, 10, null)).toEqual({
      x: 300,
      y: 0,
      w: 100,
      h: 100,
    });
    // Square: the bottom right corner pulled right grows both sides, stopped by the bottom.
    expect(dragged(small, 'br', [300, 0], 400, 300, 10, 1)).toEqual({
      x: 100,
      y: 100,
      w: 200,
      h: 200,
    });
    // From the top left, the bottom right corner stays.
    const tl = dragged(small, 'tl', [-50, -10], 400, 300, 10, 1);
    expect([tl.x + tl.w, tl.y + tl.h, tl.w]).toEqual([200, 200, 150]);
    expect(dragged(small, '', [5, 5], 400, 300, 10, null)).toBe(small);
  });

  it('drops taps with the arrow, box and blur, not a pen dot', () => {
    expect(
      tiny({
        tool: 'box',
        color: '',
        size: 5,
        pts: [
          [0, 0],
          [3, 3],
        ],
      }),
    ).toBe(true);
    expect(
      tiny({
        tool: 'box',
        color: '',
        size: 5,
        pts: [
          [0, 0],
          [30, 3],
        ],
      }),
    ).toBe(false);
    expect(tiny({ tool: 'pen', color: '', size: 5, pts: [[0, 0]] })).toBe(false);
  });

  it('keeps a blur smaller than its squares when it was drawn zoomed in, and drops a tap', () => {
    const blur = (length: number) => ({
      tool: 'blur' as const,
      color: '',
      size: 50,
      pts: [
        [0, 0],
        [length, 0],
      ] as [number, number][],
    });
    expect(tiny(blur(20), 4)).toBe(false);
    expect(tiny(blur(20), 0.25)).toBe(true);
    expect(tiny(blur(1), 4)).toBe(true);
  });

  it("sizes blur's squares by the picture, a long narrow one by its short side", () => {
    expect(blurSize(1170, 2532)).toBeCloseTo(50.64);
    expect(blurSize(2532, 1170)).toBeCloseTo(50.64);
    expect(blurSize(4000, 400)).toBe(20);
    expect(blurSize(100, 100)).toBe(8);
  });

  it('saves PNG and JPEG as they were, the rest as JPEG; at most 4096 px', () => {
    expect(editable('image/png')).toBe(true);
    expect(editable('image/heic')).toBe(false);
    expect(editable('image/gif')).toBe(false);
    expect(output('image/png', 'shot.png')).toEqual({ type: 'image/png', name: 'shot.png' });
    expect(output('image/jpeg', 'a.jpeg')).toEqual({ type: 'image/jpeg', name: 'a.jpeg' });
    expect(output('image/webp', 'pic.webp')).toEqual({ type: 'image/jpeg', name: 'pic.jpg' });
    expect(output('image/webp', '.webp')).toEqual({ type: 'image/jpeg', name: 'picture.jpg' });
    expect(outputSize({ x: 0, y: 0, w: 8000, h: 6000 })).toEqual({
      width: 4096,
      height: 3072,
      scale: 0.512,
    });
    expect(outputSize({ x: 3, y: 4, w: 100.4, h: 50.6 })).toEqual({
      width: 100,
      height: 51,
      scale: 1,
    });
  });
});
