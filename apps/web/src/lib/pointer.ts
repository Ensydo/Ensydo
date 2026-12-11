import { createSubscriber } from 'svelte/reactivity';

/**
 * A touch screen with nothing else to point with, as `<html data-pointer>` says (set in
 * src/app.html; the `pointer-coarse`/`pointer-fine`/`hover` variants in routes/layout.css read
 * it too). Media queries can't tell: phones may report a fine pointer that isn't there (e.g. a
 * fingerprint sensor counts as an input device), and touchscreen laptops a coarse primary one. So
 * it starts from the primary pointer and switches to "mouse" for good once a mouse moves.
 * Reactive in components and effects.
 */
export const touchOnly = () => {
  subscribe();
  return typeof document !== 'undefined' && document.documentElement.dataset.pointer === 'touch';
};

const subscribe = createSubscriber((update) => {
  addEventListener('ensydo:pointer', update);
  return () => removeEventListener('ensydo:pointer', update);
});
