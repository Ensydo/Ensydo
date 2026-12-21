<script lang="ts">
  import CircleHelp from '@lucide/svelte/icons/circle-help';
  import Flame from '@lucide/svelte/icons/flame';
  import type { RoutineDayState } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { colorText } from '#lib/colors.js';
  import { m } from '#lib/i18n.js';
  import { ROUTINE_KIND_LOOK } from '#lib/routine-kinds.js';
  import { routineFill } from '#lib/routine-view.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import SheetMenu from './SheetMenu.svelte';
  import SkipMark from './SkipMark.svelte';

  /**
   * What the Routines page's marks mean: a ? in its header opens a legend
   * of the days' fills, Avoid's days, the kinds and the other marks. The days are drawn with the
   * calendar's own fills (routineFill), so the legend can't drift from what it explains. A
   * popover on desktop, a sheet on phones.
   */
  let { phone = false }: { phone?: boolean } = $props();
  let open = $state(false);

  /** A sample routine colour, so fills and pies show */
  const INK = colorText('blue');
  const day = 'relative block size-6 shrink-0 rounded-full';
  const label = $derived(m.routines_legend());
</script>

{#snippet row(text: string)}
  <span class="text-foreground text-sm">{text}</span>
{/snippet}

{#snippet days(list: [RoutineDayState | 'today' | 'pie', string][])}
  <ul class="flex flex-col gap-2">
    {#each list as [s, text] (s)}
      <li class="flex items-center gap-3">
        {#if s === 'pie'}
          <span
            class={cn(day, routineFill('partial'), 'bg-muted-foreground/20')}
            style="background-image: conic-gradient(currentColor 240deg, transparent 0)"
          ></span>
        {:else if s === 'today'}
          <span class={cn(day, routineFill('open'), 'ring-foreground/60 ring-1')}></span>
        {:else}
          <span class={cn(day, routineFill(s))}
            >{#if s === 'skipped'}<SkipMark class="inset-0 m-auto size-[55%]" />{/if}</span
          >
        {/if}
        {@render row(text)}
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet legend()}
  <div class={cn('flex flex-col gap-4', INK)} data-testid="routines-legend">
    <section class="flex flex-col gap-2">
      <h3 class="text-muted-foreground text-xs font-medium">{m.routines_legend_days()}</h3>
      {@render days([
        ['done', m.routines_legend_done()],
        ['pie', m.routines_legend_partial()],
        ['missed', m.routines_legend_missed()],
        ['skipped', m.routines_legend_skipped()],
        ['off', m.routines_legend_off()],
        ['today', m.routines_legend_today()],
      ])}
      <p class="text-muted-foreground text-xs">{m.routines_legend_tap()}</p>
    </section>
    <section class="flex flex-col gap-2">
      <h3 class="text-muted-foreground text-xs font-medium">{m.routines_legend_avoid()}</h3>
      {@render days([
        ['kept', m.routines_legend_kept()],
        ['slip', m.routines_legend_slip()],
        ['over', m.routines_legend_over()],
      ])}
    </section>
    <section class="flex flex-col gap-2">
      <h3 class="text-muted-foreground text-xs font-medium">{m.routines_legend_kinds()}</h3>
      <ul class="flex flex-col gap-2">
        {#each [['build', m.routines_legend_build()], ['avoid', m.routines_legend_avoid_kind()], ['chore', m.routines_legend_chore()]] as const as [kind, text] (kind)}
          {@const look = ROUTINE_KIND_LOOK[kind]}
          <li class="flex items-center gap-3">
            <span
              class={cn('flex size-6 shrink-0 items-center justify-center', colorText(look.color))}
              ><look.Icon class="size-4" /></span
            >
            <span class="text-sm">
              <span class={cn('font-medium', colorText(look.color))}>{look.label()}</span>
              <span class="text-foreground">· {text}</span>
            </span>
          </li>
        {/each}
      </ul>
    </section>
    <section class="flex flex-col gap-2">
      <h3 class="text-muted-foreground text-xs font-medium">{m.routines_legend_more()}</h3>
      <ul class="flex flex-col gap-2">
        <li class="flex items-center gap-3">
          <span class="flex size-6 shrink-0 items-center justify-center"
            ><Flame class="text-warning size-4" /></span
          >
          {@render row(m.routines_legend_streak())}
        </li>
        <li class="flex items-center gap-3">
          <span class="block size-6 shrink-0 rounded-full border-2 border-current"></span>
          {@render row(m.routines_legend_check())}
        </li>
      </ul>
    </section>
  </div>
{/snippet}

{#if phone}
  <Button
    variant="ghost"
    size="icon-bar"
    class="[&_svg:not([class*='size-'])]:size-5"
    aria-label={label}
    data-testid="routines-legend-open"
    onclick={() => (open = true)}
  >
    <CircleHelp />
  </Button>
  <SheetMenu bind:open title={label} testid="routines-legend-sheet" sheet>
    <div class="px-4 pb-3">{@render legend()}</div>
  </SheetMenu>
{:else}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          {...tip(label)}
          data-testid="routines-legend-open"
        >
          <CircleHelp />
        </Button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content
      class="max-h-(--bits-floating-available-height) w-80 overflow-y-auto p-4"
      align="end"
      collisionPadding={8}
    >
      {@render legend()}
    </Popover.Content>
  </Popover.Root>
{/if}
