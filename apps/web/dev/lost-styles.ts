import type { Plugin } from 'vite';

/**
 * A stylesheet whose file didn't come is asked for again by the next `import()` that needs it.
 * Vite's helper takes one it has asked for once as loaded, whether or not it came: every part that
 * needs it opened unstyled from then on, until the page reloaded (xDzlhfj8). Here it forgets a
 * stylesheet that failed and takes its `<link>` out of the page (it doesn't ask for one that has a
 * link either). Tested by e2e/lazy-keys.spec.ts. Drop it once Vite's own helper does that.
 */
export const lostStyles = (): Plugin => ({
  name: 'lost-styles',
  apply: 'build',
  transform: {
    filter: { id: /^\0vite\/preload-helper\.js$/ },
    handler: (code) => ({ code: askAgain(code), map: null }),
  },
});

export function askAgain(helper: string): string {
  const change = (code: string, from: RegExp, to: string) => {
    if (code.match(new RegExp(from, 'g'))?.length !== 1)
      throw new Error(`Vite's preload helper changed (dev/lost-styles.ts): no single ${from}`);
    return code.replace(from, to);
  };
  const forgotten = change(helper, /seen\[href\] = void 0;(\s*throw err;)/, 'delete seen[href];$1');
  return change(forgotten, /(if \(e\.type === "error"\)) rej\(/, '$1 link.remove(), rej(');
}
