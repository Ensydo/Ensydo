import { flushSync } from 'svelte';
import { expect, it } from 'vitest';

// Our patches to Svelte that no app module shows (docs/development.md, "Patched dependencies").

/* eslint-disable svelte/no-svelte-internal -- the test of our patch to it: what a component
   compiles to, called without a DOM */
// @ts-expect-error Svelte has no types for it
const { await: awaitBlock, boundary } = await import('svelte/internal/client');
/* eslint-enable svelte/no-svelte-internal */

/** Everything that waits for `promise` (settled already) has run */
async function shown(promise: Promise<unknown>) {
  flushSync();
  await promise;
  await Promise.resolve();
}

it("an {#await} keeps its content when an effect writes something its promise doesn't change with (AGvzrtMO)", async () => {
  let view = $state('list');
  let next = $state('list');
  const code = Promise.resolve('menu');
  const otherCode = Promise.resolve('other');
  let made = 0;
  const now = () => view;
  const stop = $effect.root(() => {
    // As in the phone's bar: {#await tool === 'tasks' ? import(…) : … then …}, with the tool
    // worked out from the view
    const tool = $derived(view === 'habits' ? 'habits' : 'tasks');
    const promise = $derived(tool === 'tasks' ? code : otherCode);
    $effect(() => {
      view = next;
    });
    awaitBlock(
      {},
      () => promise,
      null,
      () => made++,
    );
  });
  await shown(code);
  expect(made).toBe(1);

  next = 'today';
  await shown(code);
  expect(now()).toBe('today');
  expect(made).toBe(1);

  // Another promise: made anew
  next = 'habits';
  await shown(otherCode);
  expect(made).toBe(2);
  stop();
});

it('a derived that throws after an effect wrote what it reads is caught by the <svelte:boundary> around its reader (AGvzrtMO)', async () => {
  let broken = $state(false);
  let next = $state(false);
  const code = Promise.resolve('menu');
  const caught: unknown[] = [];
  const stop = $effect.root(() => {
    // (Outside the boundary, as a page's own deriveds are)
    const promise = $derived.by(() => {
      if (broken) throw new Error('broken');
      return code;
    });
    $effect(() => {
      broken = next;
    });
    boundary({}, { onerror: (err: unknown) => caught.push(err) }, () => {
      awaitBlock(
        {},
        () => promise,
        null,
        () => {},
      );
    });
  });
  await shown(code);
  expect(caught).toEqual([]);

  next = true;
  await shown(code);
  // (Svelte's dev build adds where to the message)
  expect(caught.map(String)).toEqual([expect.stringContaining('broken')]);
  stop();
});
