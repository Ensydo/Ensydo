<script lang="ts">
  import type { Snippet } from 'svelte';
  import { LINK } from './look.js';

  /** A quiet way on (Forgot password?, Privacy, Log out…): one style for all of them. */
  let {
    onclick,
    disabled = false,
    testid,
    class: className,
    children,
  }: {
    onclick: () => void;
    disabled?: boolean;
    testid?: string;
    class?: string;
    children: Snippet;
  } = $props();
</script>

<button type="button" class={[LINK, className]} {disabled} {onclick} data-testid={testid}
  >{@render children()}</button
>
