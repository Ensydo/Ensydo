<script lang="ts">
  import type { Component } from 'svelte';
  import EncryptionLink from './EncryptionLink.svelte';

  /**
   * What sync gives, as a few rows with an icon, a title and a line under it (the sync flow's step
   * 1, the trial's offer, "Your free trial has started"; T0GEFYhj).
   */
  let {
    perks,
    testid,
  }: {
    perks: {
      icon: Component<{ class?: string }>;
      title: string;
      desc?: string;
      /** It's about the encryption: Learn more after it */
      encryption?: boolean;
    }[];
    testid?: string;
  } = $props();
</script>

<ul class="flex flex-col gap-3.5" data-testid={testid}>
  {#each perks as perk (perk.title)}
    <li class="flex items-start gap-3">
      <span
        class="bg-primary/10 text-primary-text rounded-control grid size-9 shrink-0 place-items-center"
        ><perk.icon class="size-[1.125rem]" /></span
      >
      <span class="flex min-w-0 flex-col gap-0.5 pt-0.5">
        <span class="text-row font-medium">{perk.title}</span>
        {#if perk.desc || perk.encryption}<span class="text-muted-foreground text-sm"
            >{perk.desc ?? ''}{#if perk.encryption}<EncryptionLink class="ms-1" />{/if}</span
          >{/if}
      </span>
    </li>
  {/each}
</ul>
