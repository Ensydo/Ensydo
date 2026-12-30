import { expect, it } from 'vitest';
import { askAgain } from './lost-styles.js';

/** The lines of Vite's helper that matter (vite's `preloadOnce` and `preload`) */
const HELPER = `
  }, (err) => {
    seen[href] = void 0;
    throw err;
  });
  if (e.type === "error") rej(new Error('Unable to preload CSS'));
  else res(e);
`;

it('forgets a stylesheet that failed, and its link', () => {
  const code = askAgain(HELPER);
  expect(code).toContain('delete seen[href];\n    throw err;');
  expect(code).toContain(`if (e.type === "error") link.remove(), rej(new Error(`);
});

it("stops the build when Vite's helper is no longer the one it knows", () => {
  expect(() => askAgain(HELPER.replace('void 0', 'null'))).toThrow('preload helper changed');
});
