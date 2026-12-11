/**
 * For tests: how often a component got new props, counted by name into `window.__renderCounts`
 * while a page set that object before it loaded (e2e `addInitScript`). Off otherwise: no effect is
 * made (`counting` is read once, as a component starts).
 */
const counts = () =>
  (globalThis as { __renderCounts?: Record<string, number> }).__renderCounts ?? null;

/** Counting on this page */
export const counting = () => counts() !== null;

export function countRender(name: string) {
  const c = counts();
  if (c) c[name] = (c[name] ?? 0) + 1;
}
