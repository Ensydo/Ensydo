<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * The Assistant (RDDu4kBq): the real app on a demo list with the Assistant's flag on, its
   * conversation a demo until a model is wired up.
   */

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    if (window.name === STAGE_NAME) window.name = '';
  });

  let dark = $state(false);
  let details = $state('panel');

  function open(phone: boolean) {
    const lab = {
      scenario: phone ? 'phone-list' : 'list',
      colorful: true,
      prefs: {
        'ensydo:assistant': 'true',
        'ensydo:task-details': JSON.stringify(details),
        ...(dark ? { 'ensydo:theme': 'dark' } : {}),
      },
    };
    window.name = STAGE_NAME;
    location.href = `${resolve('/[...path]', { path: '' })}?motion-stage&lab=${encodeURIComponent(JSON.stringify(lab))}`;
  }
</script>

{#snippet choice(
  label: string,
  options: [string, string][],
  value: string,
  set: (v: string) => void,
)}
  <div class="flex flex-wrap items-center gap-2">
    <span class="w-24 text-sm font-medium">{label}</span>
    {#each options as [id, name] (id)}
      <button
        class="aria-pressed:border-primary aria-pressed:bg-primary/10 rounded-md border px-3 py-1.5 text-sm"
        aria-pressed={value === id}
        onclick={() => set(id)}>{name}</button
      >
    {/each}
  </div>
{/snippet}

<main class="mx-auto max-w-xl space-y-4 p-6">
  <h1 class="text-xl font-semibold">Assistant</h1>
  <p>The real app on a demo list with the Assistant on (its developer flag).</p>
  <ul class="list-disc space-y-1 pl-5 text-sm">
    <li>
      <b>Desktop</b>: the bot at the end of the sidebar's search field (or Ctrl J) opens it in the
      task panel's place, the list moved aside. A task opened in the panel shows over it; close the
      task (Escape) and the Assistant is back. Opened in place, the Assistant stays. Narrower
      windows: it lies over the page.
    </li>
    <li><b>Phone</b>: open Browse; the Assistant is the row at its top (a full-screen sheet).</li>
    <li>Its conversation is a demo: no model is wired up yet.</li>
  </ul>
  {@render choice(
    'Tasks open',
    [
      ['panel', 'In the panel'],
      ['inline', 'In place'],
    ],
    details,
    (v) => (details = v),
  )}
  {@render choice(
    'Theme',
    [
      ['light', 'Light'],
      ['dark', 'Dark'],
    ],
    dark ? 'dark' : 'light',
    (v) => (dark = v === 'dark'),
  )}
  <div class="flex flex-wrap gap-2 pt-2">
    <button
      class="bg-primary text-primary-foreground rounded-md px-4 py-2"
      onclick={() => open(false)}
      data-testid="assistant-lab-desktop">Open on desktop</button
    >
    <button
      class="bg-primary text-primary-foreground rounded-md px-4 py-2"
      onclick={() => open(true)}>Open on phone</button
    >
  </div>
</main>
