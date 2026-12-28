<script lang="ts" generics="T extends string">
  import { Segment } from '#lib/components/ui/segment/index.js';

  /** Two ways on one screen (Log in | Create account): where both are as likely. */
  let {
    value = $bindable(),
    options,
    disabled = false,
  }: {
    value: T;
    options: { value: T; label: string; testid?: string }[];
    disabled?: boolean;
  } = $props();
</script>

<div class="segmented segmented-lg" role="tablist">
  {#each options as o (o.value)}
    <Segment
      role="tab"
      aria-selected={value === o.value}
      {disabled}
      data-testid={o.testid}
      onclick={() => (value = o.value)}>{o.label}</Segment
    >
  {/each}
</div>
