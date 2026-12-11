<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * The area board lab (owXoeCwF, xzcBUHPB): the real app on demo data, an area "Work" with four
   * lists shown as a board. Fresh with every load, no account.
   */
  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    if (window.name === STAGE_NAME) window.name = '';
  });

  function open(phone: boolean) {
    const lab = { scenario: phone ? 'phone-area-board' : 'area-board', colorful: true };
    window.name = STAGE_NAME;
    location.href = `${resolve('/[...path]', { path: '' })}?motion-stage&lab=${encodeURIComponent(JSON.stringify(lab))}`;
  }
</script>

<main class="mx-auto max-w-xl space-y-4 p-6">
  <h1 class="text-xl font-semibold">Area board</h1>
  <p>
    An area, “Work”, with four lists, shown as a board: one column per list, with that list’s
    sections inside the column. The column’s heading opens the list.
  </p>
  <ul class="list-disc space-y-1 pl-5 text-sm">
    <li>
      <b>Column width</b> (desktop): View options (the sliders icon in the header) has a slider for this
      board’s column width, shown only on boards. The handle between columns is gone, on lists’ boards
      too.
    </li>
    <li>
      Cards open as on any board. They can’t be dragged to another column yet (that would move the
      task to another list).
    </li>
    <li>Phones: swipe through the columns, as on a list’s board.</li>
  </ul>
  <div class="flex flex-wrap gap-2">
    <button
      class="bg-primary text-primary-foreground rounded-md px-4 py-2"
      onclick={() => open(matchMedia('(max-width: 639px)').matches)}
      data-testid="area-board-start">Open the area board</button
    >
  </div>
</main>
