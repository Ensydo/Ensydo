<script lang="ts">
  import type { Snippet } from 'svelte';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * A group of settings: a rounded card with rows split by hairlines (SettingsRow), its name
   * above it and a quiet note below, like the phone's list of sections (task pPydryye, look A).
   */
  let {
    title,
    desc,
    note,
    scope,
    id,
    testid,
    class: className,
    children,
  }: {
    title?: string;
    desc?: string;
    note?: string;
    /** Where the group's settings apply: a quiet chip beside the title (was a note under it) */
    scope?: 'device' | 'all';
    /** The title's id, for aria-labelledby */
    id?: string;
    testid?: string;
    class?: string;
    children: Snippet;
  } = $props();
</script>

<section class="flex flex-col" aria-labelledby={title ? id : undefined} data-testid={testid}>
  {#if title}
    <h4 {id} class="settings-title flex items-center gap-2 px-4 pb-1.5">
      {title}
      {#if scope}<span
          class="bg-fill-quiet text-muted-foreground rounded-full px-2 py-px text-[0.6875rem] font-normal normal-case"
          data-testid="settings-scope"
          >{scope === 'device' ? m.settings_scope_device() : m.settings_scope_all()}</span
        >{/if}
    </h4>
  {/if}
  {#if desc}<p class="text-muted-foreground px-4 pb-2 text-xs">{desc}</p>{/if}
  <div
    class={cn(
      'bg-card ring-outline flex flex-col overflow-hidden rounded-page py-1 ring-1',
      className,
    )}
  >
    {@render children()}
  </div>
  {#if note}<p class="text-muted-foreground px-4 pt-1.5 text-xs">{note}</p>{/if}
</section>
