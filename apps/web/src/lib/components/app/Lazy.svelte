<script lang="ts" generics="T">
  import { tick, type Snippet } from 'svelte';
  import type { Part } from '#lib/lazy.svelte.js';
  import { holdKeys, pressKept, pressKey, type HoldKeys } from '#lib/held-keys.js';

  /**
   * Shows a part of the app that loads on its own (lib/lazy.svelte.ts) once it's there: asks for
   * it while `when` holds, and shows it whenever it's loaded (an idle prefetch counts), so a
   * dialog stays mounted closed afterwards, as one imported with the start would.
   *
   * With `keys`, a dialog opened from the keyboard: while it's asked for and still loading, the
   * keys pressed are its own (lib/held-keys.ts): Escape calls it off, typing goes into its
   * field, Enter is pressed again once it's there; none of them reach the page's shortcuts.
   * A view (`keys={{ replay: true }}`) gets the keys pressed while it loaded once it's there.
   */
  let {
    part,
    when = true,
    keys,
    children,
  }: { part: Part<T>; when?: boolean; keys?: HoldKeys; children: Snippet<[T]> } = $props();

  $effect(() => {
    // A dialog whose part didn't load (offline, its file gone) is called off, as Escape would:
    // asked for again next time. Left open, Settings kept the URL from following the view.
    if (when) part.load().catch(() => keys?.cancel?.());
  });

  let gone = false;
  $effect(() => () => void (gone = true));

  $effect(() => {
    if (!keys || !when || part.current) return;
    const held = holdKeys(window, keys);
    return () => {
      const { enter, keys: kept } = held.stop();
      if (!enter && !kept.length) return;
      // Once it's drawn and has put the focus in its field or its keys on the window (two
      // frames: its own tick, then the dialog's focus trap or the view's effects).
      void tick().then(() =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            // Called off or gone: nothing to press. (Looked at here, not above: in a teardown
            // Svelte reads state as it was before the change, so the part read as not there yet
            // and the keys were dropped; xDzlhfj8.)
            if (gone || !part.current || !when) return;
            pressKept(document, kept);
            if (enter) pressKey(document);
          }),
        ),
      );
    };
  });
</script>

{#if part.current}{@render children(part.current)}{/if}
