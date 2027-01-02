import { CollisionPriority, CollisionType, type CollisionDetector } from '@dnd-kit/abstract';

/**
 * An area's heading in the sidebar (AreaDrop): the pointer on it. Wins over sorting among the
 * lists below, so a list dropped on a heading goes to the end of that area. Also a day's events on a
 * board (DayEventsDrop), above sorting among the cards.
 */
export const headingCollision: CollisionDetector = ({ dragOperation, droppable }) => {
  const p = dragOperation.position.current;
  if (!p || !droppable.shape?.containsPoint(p)) return null;
  return {
    id: droppable.id,
    value: 1,
    type: CollisionType.PointerIntersection,
    priority: CollisionPriority.Highest,
  };
};
