<script lang="ts">
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import { Button } from '#lib/components/ui/button/index.js';

  /**
   * The back button of a settings sub-page ("‹ Import"): bigger and in the text colour so it
   * reads as a button, 7sIaQe50.
   */
  let {
    label,
    onclick,
    testid,
  }: {
    label: string;
    onclick: () => void;
    testid?: string;
  } = $props();
</script>

<Button
  variant="ghost"
  size="sm"
  class="-mb-2 gap-1.5 self-start ps-1.5 text-sm font-medium max-sm:ms-2"
  {onclick}
  data-testid={testid}
>
  <ChevronLeft class="size-4" />{label}
</Button>
