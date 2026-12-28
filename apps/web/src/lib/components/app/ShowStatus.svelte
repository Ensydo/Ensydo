<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { TextButton } from '#lib/components/ui/text-button/index.js';

  /**
   * Above rows of ShowRow while any is hidden: how many, and Show all, so a hidden row is never
   * forgotten (the calendar review's sidebar). With none hidden it keeps its room, unseen (`reserve`),
   * so hiding or showing a row never moves the rows under it.
   */
  let {
    count,
    onshowall,
    onhideall,
    phone = false,
    reserve = true,
  }: {
    count: number;
    onshowall: () => void;
    /**
     * Hide all too (Routines): the line always shows, with Show all while
     * anything is hidden and Hide all while anything shows
     */
    onhideall?: () => void;
    phone?: boolean;
    /** Keep its room while nothing is hidden (off where it stands last, Places' foot) */
    reserve?: boolean;
  } = $props();
</script>

{#if onhideall}
  <div
    class={cn(
      'text-muted-foreground flex items-center gap-1 whitespace-nowrap',
      phone ? 'min-h-9 px-2.5 text-sm' : 'min-h-7 px-2 text-xs',
    )}
    data-testid="show-status"
  >
    <!-- One line: the buttons whole, the count cut short where it has no room (short labels: the
         rows are switches, "Alle an / Alle aus") -->
    <span class="min-w-0 flex-1 truncate">{count ? m.show_row_hidden({ count }) : ''}</span>
    {#if count}
      <TextButton variant="side-accent" class="shrink-0" data-testid="show-all" onclick={onshowall}
        >{m.show_status_show_all()}</TextButton
      >
    {/if}
    <TextButton variant="side" class="shrink-0" data-testid="hide-all" onclick={onhideall}
      >{m.show_status_hide_all()}</TextButton
    >
  </div>
{:else if count || reserve}
  <div
    class={cn(
      'text-muted-foreground flex items-center justify-between gap-2',
      phone ? 'min-h-9 px-2.5 text-sm' : 'min-h-7 px-2 text-xs',
      !count && 'invisible',
    )}
    inert={!count}
    aria-hidden={count ? undefined : 'true'}
    data-testid={count ? 'show-status' : 'show-status-room'}
  >
    <span>{m.show_row_hidden({ count: Math.max(count, 1) })}</span>
    <TextButton variant="side-accent" onclick={onshowall}>{m.calendar_show_all()}</TextButton>
  </div>
{/if}
