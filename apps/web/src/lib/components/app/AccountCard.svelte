<script lang="ts">
  import { segmentGlide } from '#lib/segment-glide.js';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Moon from '@lucide/svelte/icons/moon';
  import Smartphone from '@lucide/svelte/icons/smartphone';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Sun from '@lucide/svelte/icons/sun';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import SunMoon from '@lucide/svelte/icons/sun-moon';
  import { app, type SyncState } from '#lib/app.svelte.js';
  import { timeAgo } from '#lib/devices.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { chooseTheme, themeChoice } from '#lib/theme-choice.svelte.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Segment } from '#lib/components/ui/segment/index.js';
  import AccountAvatar from './AccountAvatar.svelte';
  import SyncIcon from './SyncIcon.svelte';
  import type { Snippet } from 'svelte';

  /**
   * The top of the account menu (WGVEIh9K):
   * you, then what the sync is doing (one quiet line with a Sync now icon while all is well; a card
   * with Sync now when offline or broken: D2), a waiting new version, and Light /
   * Dark / System. In the desktop's dropdown and in the phone's account sheet; the rows below it
   * (Settings, Devices, Log out) are each container's own. `end`: something at the right of your
   * name (the phone bar's Log out). `surface` 'bar': the phone bar's Me card, its Theme row as tall
   * as the card's rows (smaller than everything else). 'popover' is a menu: its buttons and the
   * theme's choices are items of it there, so the arrow keys reach them.
   */
  let {
    sync,
    surface = 'popover',
    end,
    under,
  }: {
    sync: SyncState;
    surface?: 'popover' | 'sheet' | 'bar';
    end?: Snippet;
    /** A row under the card's top part, above Theme's hairline (the desktop menu's Start syncing) */
    under?: Snippet;
  } = $props();

  const email = $derived(app.me?.email ?? '');
  const name = $derived(
    app.local ? m.local_this_device() : app.nameOf(app.me?.id, email) || m.account(),
  );
  const bad = $derived(sync === 'offline' || sync === 'error');

  // "Last synced 2 minutes ago" moves on while it's open.
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(timer);
  });
  const head = $derived(
    {
      synced: m.account_synced_head(),
      syncing: m.sync_syncing(),
      offline: m.sync_offline(),
      error: m.account_error_head(),
    }[sync],
  );
  const detail = $derived(
    sync === 'synced'
      ? app.lastSynced
        ? m.account_last_synced({ when: timeAgo(new Date(app.lastSynced).toISOString(), now) })
        : m.account_synced_detail()
      : sync === 'syncing'
        ? m.account_syncing_detail()
        : sync === 'offline'
          ? m.account_offline_detail()
          : m.account_error_detail(),
  );
  const themes = [
    { value: 'light', label: m.theme_light(), icon: Sun },
    { value: 'dark', label: m.theme_dark(), icon: Moon },
    { value: 'system', label: m.theme_system(), icon: Monitor },
  ] as const;

  function syncNow() {
    if (sync !== 'syncing') void app.syncNow();
  }
  type Pressed = Snippet<[{ props: Record<string, unknown> }]>;
</script>

{#snippet press(run: () => void, button: Pressed)}
  {#if surface === 'popover'}
    <DropdownMenu.Press onSelect={run} child={button} />
  {:else}
    {@render button({ props: { onclick: run } })}
  {/if}
{/snippet}

{#snippet syncIcon({ props }: { props: Record<string, unknown> })}
  <!-- Not `disabled` while it syncs: that drops the focus to the page, and the account menu
       opened by keyboard has it here, so its keys went nowhere (eFQ3y4eN). -->
  <Button
    variant="muted"
    size="icon-sm"
    class="shrink-0 aria-disabled:pointer-events-none aria-disabled:opacity-50"
    aria-label={m.sync_now()}
    {...tip(m.sync_now())}
    data-testid="sync-now"
    {...props}
    aria-disabled={sync === 'syncing' || undefined}><RefreshCw class="size-3.5" /></Button
  >
{/snippet}

{#snippet syncButton({ props }: { props: Record<string, unknown> })}
  <Button variant="outline" size="xs" class="mt-2" data-testid="sync-now" {...props}
    >{m.sync_now()}</Button
  >
{/snippet}

{#snippet choice(t: (typeof themes)[number], props: Record<string, unknown>)}
  <Segment
    tall={surface === 'bar'}
    aria-label={t.label}
    {...tip(t.label)}
    class={cn('flex-none', surface === 'sheet' ? 'w-12' : surface === 'bar' ? 'w-11' : 'px-2')}
    {...props}
  >
    <t.icon class={surface === 'sheet' ? 'size-5' : surface === 'bar' ? 'size-4.5' : 'size-4'} />
  </Segment>
{/snippet}

<div class="flex flex-col gap-1.5" data-testid="account-card">
  <div class="flex items-center gap-3 px-1.5 pt-1.5 pb-1">
    <AccountAvatar {sync} size="lg" surface="popover" badge={false} />
    <div class="grid min-w-0 flex-1 text-left leading-tight">
      <span class="truncate text-sm font-medium">{name}</span>
      <span class="text-muted-foreground flex min-w-0 items-center gap-1 truncate text-xs">
        {#if app.local}<Smartphone class="size-3.5 shrink-0" />{/if}
        <span class="truncate">{app.local ? m.local_only_here() : email}</span>
      </span>
    </div>
    {@render end?.()}
  </div>

  {#if !app.local && !bad}
    <!-- All well (synced or syncing): one quiet line with Sync now as an icon; the card below
         only when there's something to read or do. -->
    <div
      class={cn(
        'text-muted-foreground flex items-center gap-2 text-xs',
        surface === 'popover' ? 'ps-2 pe-0.5' : 'ps-2.5 pe-1',
      )}
      data-testid="sync-card"
      data-state={sync}
    >
      <SyncIcon state={sync} class="size-3.5 shrink-0" />
      <span class="min-w-0 flex-1 truncate">{sync === 'synced' ? detail : head}</span>
      {@render press(syncNow, syncIcon)}
    </div>
  {:else if !app.local}
    <div
      class="bg-destructive-soft flex items-start gap-2.5 rounded-control p-2.5"
      data-testid="sync-card"
      data-state={sync}
    >
      <SyncIcon state={sync} class="mt-px size-4.5 shrink-0" />
      <div class="min-w-0 flex-1">
        <p class="text-meta font-semibold">{head}</p>
        <p class="text-muted-foreground text-xs leading-snug">{detail}</p>
        {@render press(syncNow, syncButton)}
      </div>
    </div>
  {/if}

  {#if feedback.update}
    {@const offer = feedback.update}
    <div
      class="bg-primary/10 text-primary-text flex items-center gap-2 rounded-control py-2 ps-2.5 pe-2 text-meta font-semibold"
      data-testid="update-row"
    >
      <Sparkles class="size-4 shrink-0" />
      <span class="min-w-0 flex-1 truncate">{m.update_ready()}</span>
      {#snippet update({ props }: { props: Record<string, unknown> })}
        <Button variant="outline-accent" size="xs" data-testid="update-run" {...props}
          >{offer.short}</Button
        >
      {/snippet}
      {@render press(() => void offer.run(), update)}
    </div>
  {/if}

  {@render under?.()}
  <!-- (The flex gap above and below is the menu's 6 px: no margin on top of it.) -->
  <Separator class={cn('data-horizontal:w-auto', surface === 'sheet' ? 'mx-0' : 'mx-1')} />
  <!-- Lined up with the rows below it (SheetMenuItem / DropdownMenu.Item): same icon column,
       padding and text size; on phones the switch is as tall as a thumb row (uoFJ9Acp). -->
  <div
    class={cn(
      'flex items-center',
      surface === 'sheet'
        ? 'min-h-12 gap-3 px-3 text-row'
        : surface === 'bar'
          ? 'h-11 gap-2.5 px-1.5 text-row'
          : 'min-h-control gap-2 px-2 text-sm pointer-coarse:text-row',
    )}
  >
    <SunMoon
      class={cn(
        'shrink-0',
        surface === 'sheet'
          ? 'text-muted-foreground size-5'
          : surface === 'bar'
            ? 'size-5'
            : 'size-4',
      )}
    />
    <span class="min-w-0 flex-1 truncate" id="account-theme-label">{m.settings_theme()}</span>
    {#if surface === 'popover'}
      <!-- (bits-ui sets `aria-labelledby` itself, to a heading of its own) -->
      <DropdownMenu.RadioGroup
        class="segmented"
        value={themeChoice.current}
        onValueChange={(v) => chooseTheme(v as (typeof themes)[number]['value'])}
        {@attach segmentGlide}
        aria-label={m.settings_theme()}
        data-testid="account-theme"
      >
        {#each themes as t (t.value)}
          <DropdownMenu.RadioPress value={t.value}>
            {#snippet child({ props })}{@render choice(t, props)}{/snippet}
          </DropdownMenu.RadioPress>
        {/each}
      </DropdownMenu.RadioGroup>
    {:else}
      <div
        class={cn('segmented', surface === 'sheet' && 'segmented-lg')}
        role="radiogroup"
        {@attach segmentGlide}
        aria-labelledby="account-theme-label"
        data-testid="account-theme"
      >
        {#each themes as t (t.value)}
          {@render choice(t, {
            role: 'radio',
            'aria-checked': themeChoice.current === t.value,
            onclick: () => chooseTheme(t.value),
          })}
        {/each}
      </div>
    {/if}
  </div>
</div>
