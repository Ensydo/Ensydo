<script lang="ts">
  import AssistantBody from './AssistantBody.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { assistant } from './state.svelte.js';

  /**
   * The Assistant (RDDu4kBq, behind its flag): Ctrl/⌘+J, and the Assistant over the page where the task
   * panel has no room: a full-screen sheet on phones, a panel at the window's right on narrow
   * desktops.
   */
  const phone = new MediaQuery('(max-width: 767px)', false);
  const { sel, shell, habits } = getWorkspace();
  /** Wide windows: the task panel's place holds it (DetailCard); here only where it doesn't fit */
  const overlay = $derived(!shell.assistantPane);

  /** A dialog or menu shown over it (not the card holding the Assistant itself) */
  const covered = () =>
    [...document.querySelectorAll('[role=dialog], [role=alertdialog], [role=menu]')].some(
      (el) => el.checkVisibility() && !el.querySelector('[data-testid=assistant-body]'),
    );

  function onkeydown(e: KeyboardEvent) {
    // (Escape closes a task, habit or new task first: the Assistant comes back under it; and a
    // dialog or menu, search's too)
    if (
      e.key === 'Escape' &&
      assistant.open &&
      !sel.selected &&
      !habits.open &&
      !shell.draftPanel &&
      !covered()
    )
      assistant.open = false;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
      e.preventDefault();
      assistant.open = !assistant.open;
    }
  }
</script>

<!-- (Capture: before the app's Escape closes a task, so it isn't seen as nothing open) -->
<svelte:window onkeydowncapture={onkeydown} />

{#if assistant.open && overlay}
  <aside
    class={phone.current
      ? 'bg-background fixed inset-0 z-(--z-overlay) flex flex-col'
      : 'bg-background border-border fixed inset-y-0 right-0 z-(--z-dock) flex w-[380px] flex-col border-s shadow-lg'}
    in:motionIn={{ preset: preset('sheet', { side: phone.current ? 'bottom' : 'right' }) }}
    out:motionOut={{ preset: preset('sheet', { side: phone.current ? 'bottom' : 'right' }) }}
    aria-label={m.assistant_title()}
    data-testid="assistant-panel"
  >
    <AssistantBody />
  </aside>
{/if}
