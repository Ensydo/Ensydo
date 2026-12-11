import type { Side } from '#lib/motion/runtime/transitions.js';

/** Where bits-ui placed floating content from its trigger (`data-side` of its props) */
export const sideOf = (props: Record<string, unknown>): Side | undefined => {
  const side = props['data-side'];
  return side === 'top' || side === 'bottom' || side === 'left' || side === 'right'
    ? side
    : undefined;
};
