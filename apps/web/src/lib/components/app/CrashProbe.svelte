<script lang="ts">
  import { crashTest } from '#lib/crash-test.js';

  /**
   * e2e's way to make a guarded part fail (e2e/crash.spec.ts): a `ensydo:crash-test` event on window
   * with `{ where, in: 'effect' | 'render', sticky? }`. Renders nothing; without the event it never
   * throws.
   */
  let { where }: { where: string } = $props();
  let boom = $state<'effect' | 'render' | null>(null);

  $effect(() => {
    // Built again after a failure e2e made sticky: fails again.
    const sticky = crashTest.sticky.get(where);
    if (sticky) boom = sticky;
    const on = (event: Event) => {
      const d = (
        event as CustomEvent<{ where: string; in?: 'effect' | 'render'; sticky?: boolean }>
      ).detail;
      if (d?.where !== where) return;
      if (d.sticky) crashTest.sticky.set(where, d.in ?? 'effect');
      boom = d.in ?? 'effect';
    };
    window.addEventListener('ensydo:crash-test', on);
    return () => window.removeEventListener('ensydo:crash-test', on);
  });

  $effect(() => {
    if (boom === 'effect') throw new Error(`crash test (${where}, effect)`);
  });

  function explode(): string {
    throw new Error(`crash test (${where}, render)`);
  }
</script>

{#if boom === 'render'}{explode()}{/if}
