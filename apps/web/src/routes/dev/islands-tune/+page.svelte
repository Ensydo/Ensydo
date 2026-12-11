<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { FLAG, changed, load } from '#lib/components/dev/islands-tune.js';

  /**
   * The islands tuner (fqSwRzrC): turns the tuning panel on and opens the real app full screen
   * under it (IslandsTuner.svelte, mounted by the root layout). Values stay on this device.
   */

  let on = $state(false);
  let tuned = $state<string[]>([]);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    on = localStorage.getItem(FLAG) === '1';
    tuned = changed(load());
  });

  function start() {
    localStorage.setItem(FLAG, '1');
    // A full load, so the root layout mounts the panel
    location.href = resolve('/[...path]', { path: '' });
  }
  function stop() {
    localStorage.removeItem(FLAG);
    location.reload();
  }
</script>

<main class="mx-auto max-w-xl space-y-4 p-6">
  <h1 class="text-xl font-semibold">Islands tuner</h1>
  <p>
    Use the whole app as it is, with a small panel on top that tunes the islands live: the grey
    (light and dark), its opacity and blur, every shadow layer, the inner rims, corners, the gap to
    the window's edges, the phone pills and the task sheet's shade. What you see is exactly what
    would ship: the panel drives the same CSS variables as the app's islands.css.
  </p>
  <ul class="list-disc space-y-1 pl-5 text-sm">
    <li>
      The panel edits the theme you're looking at; its Light/Dark buttons switch the app's theme.
    </li>
    <li>
      <b>Look</b> starts from a whole look (Hairline, Graphite, Graphite with a near-black dark,
      Flat on grey); <b>Accent</b> sets the accent (buttons, checkboxes, switches, links), the focus ring
      and how much of it tints the hover grey.
    </li>
    <li>
      <b>Sidebar colours</b>: its surface (the islands' grey, or its own step from the page, 0/0 =
      the page's colour), text, muted text, the selected/hovered row and its edge.
      <b>Sidebar spacing</b>: padding left/right, top and bottom, between groups and blocks, row
      height, row padding and the gap between rows (desktop).
    </li>
    <li>
      <b>Surfaces</b>: the list pane's own background, the room between sidebar and list, cards and
      menus as steps from the page.
    </li>
    <li>↺ resets one value, Reset all every one. Values are kept on this device.</li>
    <li>
      <b>Hide</b> folds the panel into a small "Tune" tab at the left edge; <b>Turn off</b> brings the
      app back as it ships (your values stay for next time).
    </li>
    <li><b>Copy values</b> copies the CSS block: paste it into a comment on the task.</li>
  </ul>
  {#if tuned.length}
    <p class="text-sm">Changed so far: {tuned.join(', ')}</p>
  {/if}
  <div class="flex gap-2">
    <button
      class="rounded-md bg-primary px-4 py-2 text-primary-foreground"
      onclick={start}
      data-testid="islands-tune-start">Open the app with the tuner</button
    >
    {#if on}
      <button class="rounded-md border px-4 py-2" onclick={stop}>Turn the tuner off</button>
    {/if}
  </div>
</main>
