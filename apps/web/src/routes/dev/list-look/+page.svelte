<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { DEMO_SCENARIO, FLAG_KEY, PRESETS, loadSaved } from '#lib/components/dev/list-look.js';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * The list look lab: turns the look panel on and opens the real app full screen under it
   * (ListLookTuner.svelte, mounted by the root layout), on one busy shared list by default (no
   * account, fresh with every load), or on this browser's own tasks.
   */

  let on = $state(false);
  let mine = $state(0);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    // Back from the demo (Turn off): out of the stage for good.
    if (window.name === STAGE_NAME) window.name = '';
    on = localStorage.getItem(FLAG_KEY) === '1';
    mine = loadSaved().length;
  });

  function demo() {
    const lab = { scenario: DEMO_SCENARIO, colorful: true, prefs: { [FLAG_KEY]: '1' } };
    // The stage boots in a window of this name (stage-env.ts); it keeps it as it navigates.
    window.name = STAGE_NAME;
    location.href = `${resolve('/[...path]', { path: '' })}?motion-stage&lab=${encodeURIComponent(JSON.stringify(lab))}`;
  }
  function start() {
    localStorage.setItem(FLAG_KEY, '1');
    location.href = resolve('/[...path]', { path: '' });
  }
  function stop() {
    localStorage.removeItem(FLAG_KEY);
    location.reload();
  }
</script>

<main class="mx-auto max-w-xl space-y-4 p-6">
  <h1 class="text-xl font-semibold">List look</h1>
  <p>
    A busy list (dates, deadlines, repeats, reminders, priorities, tags, people, subtasks,
    checklists, comments, files) in the real app, with a panel that changes how its rows look, live:
    the font, the checkbox's size, line and corners, the room around rows, which details show and
    whether they have icons, how tags and dates look, section headings and colours.
  </p>
  <ul class="list-disc space-y-1 pl-5 text-sm">
    <li>
      <b>Presets</b> are calmer looks to start from ({PRESETS.map((p) => p.name).join(', ')}). Tune
      from any of them.
    </li>
    <li>
      <b>My looks</b>: save the current look under a name; load, update or delete it later. They
      stay in this browser. <b>Copy all mine</b> gives them as text to keep or paste into a task.
    </li>
    <li><b>Show as it ships</b> flips back to the app as it is, to compare; ↺ resets one knob.</li>
    <li>
      Phones: the panel takes the lower part of the screen; <b>Hide</b> it to see the whole list (the
      “Look” tab on the right brings it back).
    </li>
  </ul>
  {#if mine}
    <p class="text-sm">You have {mine} saved look{mine === 1 ? '' : 's'} in this browser.</p>
  {/if}
  <div class="flex flex-wrap gap-2">
    <button
      class="bg-primary text-primary-foreground rounded-md px-4 py-2"
      onclick={demo}
      data-testid="list-look-start">Open the busy list</button
    >
    <button class="rounded-md border px-4 py-2" onclick={start} data-testid="list-look-own"
      >With this browser's own tasks</button
    >
    {#if on}
      <button class="rounded-md border px-4 py-2" onclick={stop}>Turn the panel off</button>
    {/if}
  </div>
</main>
