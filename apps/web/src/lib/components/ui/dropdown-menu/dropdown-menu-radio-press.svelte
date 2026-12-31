<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { keepFocus } from './keep-focus.js';

  /**
   * One choice of a switch in a menu (the account menu's Light / Dark / System), in a RadioGroup:
   * an item of the menu with its own look, as DropdownMenu.Press. The menu stays open. The choices
   * lie side by side, so Left and Right go through them too (the menu itself has Up and Down).
   */
  let {
    value,
    child,
  }: { value: string; child: Snippet<[{ props: Record<string, unknown> }]> } = $props();

  function sideways(e: KeyboardEvent & { currentTarget: HTMLElement }) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const group = step && e.currentTarget.closest('[role=group]');
    if (!group) return;
    const all = [...group.querySelectorAll<HTMLElement>('[role=menuitemradio]')];
    e.preventDefault();
    all[(all.indexOf(e.currentTarget) + step + all.length) % all.length]?.focus();
  }
</script>

<DropdownMenuPrimitive.RadioItem
  closeOnSelect={false}
  {value}
  onkeydown={sideways}
  onpointerleave={(e) => keepFocus(e.currentTarget)}
  {child}
/>
