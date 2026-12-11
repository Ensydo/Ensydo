<script lang="ts" generics="T extends string">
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
    <button
      type="button"
      role="tab"
      aria-selected={value === o.value}
      {disabled}
      class="segment disabled:pointer-events-none disabled:opacity-50"
      data-testid={o.testid}
      onclick={() => (value = o.value)}>{o.label}</button
    >
  {/each}
</div>
