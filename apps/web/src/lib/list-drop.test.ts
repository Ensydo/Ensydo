import { describe, expect, it } from 'vitest';
import { CollisionPriority } from '@dnd-kit/abstract';
import { headingCollision } from './list-drop';

describe('headingCollision', () => {
  /** An area heading 32 px high at y 100 */
  const heading = {
    id: 'area',
    shape: {
      boundingRectangle: { top: 100, left: 0, width: 200, height: 32 },
      containsPoint: (p: { x: number; y: number }) =>
        p.x >= 0 && p.x <= 200 && p.y >= 100 && p.y <= 132,
    },
  };
  const at = (y: number | null) =>
    headingCollision({
      droppable: heading,
      dragOperation: { position: { current: y === null ? null : { x: 50, y } } },
    } as never);

  it('takes a list dragged anywhere over the heading, above sorting', () => {
    expect(at(101)).toMatchObject({ id: 'area', priority: CollisionPriority.Highest });
    expect(at(116)).toMatchObject({ id: 'area' });
    expect(at(131)).toMatchObject({ id: 'area' });
  });

  it('ignores a pointer off the heading', () => {
    expect(at(90)).toBeNull();
    expect(at(140)).toBeNull();
    expect(at(null)).toBeNull();
  });
});
