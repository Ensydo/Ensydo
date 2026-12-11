<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * Hold + (FFDjCKKn): opens the real app full screen on a demo list (no account, fresh with every
   * load), so the hold's feel can be tried with a thumb.
   */

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    if (window.name === STAGE_NAME) window.name = '';
  });

  function open(dark: boolean) {
    const lab = {
      scenario: 'phone-list',
      colorful: true,
      prefs: dark ? { 'ensydo:theme': 'dark' } : {},
    };
    window.name = STAGE_NAME;
    location.href = `${resolve('/[...path]', { path: '' })}?motion-stage&lab=${encodeURIComponent(JSON.stringify(lab))}`;
  }
</script>

<main class="mx-auto max-w-xl space-y-4 p-6">
  <h1 class="text-xl font-semibold">Hold +</h1>
  <p>
    The real app on a demo list, with + held for Section, Ask, Routine, Note and Task. Best on a
    phone.
  </p>
  <ul class="list-disc space-y-1 pl-5 text-sm">
    <li>
      <b>Tap +</b>: a new task, as now. <b>Drag +</b> into the list: a task where you let go, as now.
    </li>
    <li>
      <b>Hold + still</b>: a card with Section, Ask, Routine, Note and Task grows out of it. Slide
      your thumb onto one (the grey oval follows it, and it buzzes where the phone can) and let go
      to pick it.
    </li>
    <li>
      Let go without sliding: they stay, tap one. Slide away to nothing and let go: they close.
    </li>
    <li><b>Ask</b> only says what it will be: it comes with Settings › Assist.</li>
    <li>
      Without a long press (keyboard: Arrow up on +; a screen reader's long press): the same picks
      as buttons.
    </li>
  </ul>
  <div class="flex flex-wrap gap-2">
    <button
      class="bg-primary text-primary-foreground rounded-md px-4 py-2"
      onclick={() => open(false)}
      data-testid="hold-plus-start">Open the demo list</button
    >
    <button class="rounded-md border px-4 py-2" onclick={() => open(true)}>In dark</button>
  </div>
</main>
