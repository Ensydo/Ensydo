<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { DEMO_SCENARIO, FLAG, changed, load } from '#lib/components/dev/type-tune.js';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * The text tuner: turns the tuning panel on and opens the real app full screen under it
   * (TypeTuner.svelte, mounted by the root layout). Values stay on this device. By default on
   * demo lists (the motion lab's stage, fresh with every load, no account), or on this browser's
   * own tasks.
   */

  let on = $state(false);
  let tuned = $state<string[]>([]);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    // Back from the demo (Turn off): out of the stage for good.
    if (window.name === STAGE_NAME) window.name = '';
    on = localStorage.getItem(FLAG) === '1';
    tuned = changed(load());
  });

  /** The demo: the stage as a page of its own (like /dev/open's), the tuner on */
  function demo() {
    const lab = { scenario: DEMO_SCENARIO, colorful: true, prefs: { [FLAG]: '1' } };
    // The stage boots in a window of this name (stage-env.ts); it keeps it as it navigates.
    window.name = STAGE_NAME;
    location.href = `${resolve('/[...path]', { path: '' })}?motion-stage&lab=${encodeURIComponent(JSON.stringify(lab))}`;
  }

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
  <h1 class="text-xl font-semibold">Text tuner</h1>
  <p>
    Use the whole app as it is, with a small panel on top that tunes its text live: the list title,
    section headings, task rows (size, line height, the room around each row), their dates and tags,
    the task panel's title and description, the checklist, the sidebar, the section outline, and the
    font itself (Inter or the system's, like TickTick).
  </p>
  <ul class="list-disc space-y-1 pl-5 text-sm">
    <li>
      Desktop and phone have their own values, as in the app: the panel edits the ones for the
      window's width (768 px and wider is desktop).
    </li>
    <li>
      <b>Starting points</b>: A (bigger rows), B (calmer headings), C (both, fewer sizes),
      TickTick-like. Tune from there.
    </li>
    <li>
      <b>Checklist</b>: its text, its box (the row's square, or round) and its lines' height. Open
      <i>Pack the bag</i> (Packing) to see them.
    </li>
    <li><b>Show as it ships</b> flips back to the app as it is, to compare; your values stay.</li>
    <li>↺ resets one value. Values are kept on this device.</li>
    <li>
      <b>Copy values</b> copies what you changed (old → new) and the CSS: paste it into a comment on the
      task.
    </li>
  </ul>
  <p class="text-sm">
    The app opens on demo lists (a trip with sections, dates and tags, a board, more lists), fresh
    with every load and kept nowhere, no account needed. <b>With this browser's own tasks</b> opens the
    app as you use it here instead.
  </p>
  {#if tuned.length}
    <p class="text-sm">Changed so far: {tuned.join(', ')}</p>
  {/if}
  <div class="flex flex-wrap gap-2">
    <button
      class="rounded-md bg-primary px-4 py-2 text-primary-foreground"
      onclick={demo}
      data-testid="type-tune-start">Open the app with the tuner</button
    >
    <button class="rounded-md border px-4 py-2" onclick={start} data-testid="type-tune-own"
      >With this browser's own tasks</button
    >
    {#if on}
      <button class="rounded-md border px-4 py-2" onclick={stop}>Turn the tuner off</button>
    {/if}
  </div>
</main>
