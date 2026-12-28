import { flushSync } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('./report', () => ({ reportError: () => {} }));
vi.mock('./asked-report-hook', () => ({ offerReport: () => {} }));

import { crash, resetCrashes, toastUncaught } from './crash.svelte';

afterEach(() => {
  resetCrashes();
  vi.unstubAllGlobals();
});

it('an error thrown in the middle of an update still shows the toast (wfgdxuBA)', () => {
  // Called by hand, so what the handler throws isn't swallowed by the event's dispatch.
  const listeners: ((e: ErrorEvent) => void)[] = [];
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (e: ErrorEvent) => void) => {
      if (type === 'error') listeners.push(listener);
    },
    removeEventListener: () => {},
  });
  const stop = toastUncaught();
  const refused: unknown[] = [];
  let n = $state(0);
  // A handler that runs while Svelte works something out (a field leaving the page is left).
  const out = $derived.by(() => {
    if (n)
      try {
        for (const l of listeners) l({ error: new Error('ours') } as ErrorEvent);
      } catch (err) {
        refused.push(err);
      }
    return n;
  });
  const end = $effect.root(() => {
    $effect(() => void out);
  });
  flushSync();
  n = 1;
  flushSync();
  expect(refused).toEqual([]);
  expect(crash.toast?.reload).toBe(false);
  end();
  stop();
});
