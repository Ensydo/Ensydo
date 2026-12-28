<script lang="ts">
  import { reloadPage } from '#lib/native/platform.js';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Smartphone from '@lucide/svelte/icons/smartphone';
  import { getStarted } from '#lib/get-started.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { afterClose } from '#lib/back.svelte.js';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import { shownSync } from '#lib/sync-status.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { openSyncFlow, syncFlow } from '#lib/sync-flow.svelte.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import * as Sidebar from '#lib/components/ui/sidebar/index.js';
  import AccountAvatar from './AccountAvatar.svelte';
  import AccountCard from './AccountCard.svelte';
  import SyncIcon from './SyncIcon.svelte';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { SITE, SITE_DOWNLOADS, openSite } from '#lib/site-links.js';
  import type { SettingsSection } from './settings/section-ids.js';
  import type { AccountRow } from '#lib/account-menu.js';
  import { liveAccountMenu } from '#lib/account-menu-live.svelte.js';
  import { cn } from '#lib/utils.js';

  /**
   * The account at the bottom of the phone's drawer: the sync state under the name. At the top of
   * the desktop's sidebar (`head`, SidebarHead): the picture, the name and a chevron, the
   * sync state as a badge only when something's wrong (offline, an error). Its menu is the account
   * card (AccountCard, Start syncing under it while local) with Settings beside Theme, Get started
   * (while steps are open), Send feedback, Help (Help & tips, Shortcuts, Get the apps, the website,
   * Reload page) and Log out (
   * Completed and History moved to the clock beside the bell, SidebarHead). On phones the same as
   * a sheet (AccountSheet).
   */
  let {
    head = false,
    onopen,
  }: {
    head?: boolean;
    /** Phones' Browse: the head opens this (the account sheet) instead of its dropdown */
    onopen?: () => void;
  } = $props();
  const sidebar = Sidebar.useSidebar();
  const { nav, data } = getWorkspace();
  /** Get started shown again and opened, atop the Inbox */
  function showSteps() {
    getStarted.unhide();
    if (data.view.inbox) nav.show(data.view.inbox.id);
  }

  const email = $derived(app.me?.email ?? '');
  const name = $derived(
    app.local ? m.local_this_device() : app.nameOf(app.me?.id, email) || m.account(),
  );
  const labels = {
    synced: m.sync_synced(),
    syncing: m.sync_syncing(),
    offline: m.sync_offline(),
    error: m.sync_error(),
  };
  const shown = shownSync();
  /** The desktop sidebar's head: the first name only (local mode: "This device" whole) */
  const first = $derived(app.local ? name : name.split(/\s+/)[0] || name);

  function openSettings(section?: SettingsSection) {
    ui.settingsSection = section ?? null;
    ui.settings = true;
  }

  const rows = $derived(
    liveAccountMenu(false, {
      openSettings,
      openAdmin: () => {
        ui.settingsAdmin = true;
        openSettings();
      },
      showSteps,
      sendFeedback: () => sendFeedback.open(),
      shortcuts: () => (ui.shortcuts = true),
      apps: () => openSite(SITE_DOWNLOADS),
      site: () => openSite(SITE),
      reload: () => void reloadPage(),
      logout: () => void app.logout(),
      offerTrial: () => (syncFlow.offer = 'menu'),
      startSyncing: () => openSyncFlow('menu'),
    }),
  );

  /** Phones: the account sheet, once the drawer has gone (its modal scroll lock swallowed every swipe in a sheet over it). */
  function openSheet() {
    sidebar.setOpenMobile(false);
    void afterClose(() => (ui.account = true));
  }
</script>

{#snippet dot()}
  <span
    class="bg-primary ms-auto size-2 shrink-0 rounded-full"
    aria-label={m.feedback_filter_new()}
    data-testid="menu-dot"
  ></span>
{/snippet}

{#snippet row(r: AccountRow)}
  {#if r.sub}
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger data-testid={r.testid}>
        <r.icon />
        <span class="flex-1">{r.label}</span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.SubContent class="rounded-surface p-1.5">
        {#each r.sub as s, i (s.testid)}
          <!-- Help & tips and Shortcuts, then what leaves the app -->
          {#if i > 0 && s.testid === 'menu-apps'}<DropdownMenu.Separator />{/if}
          {@render row(s)}
        {/each}
      </DropdownMenu.SubContent>
    </DropdownMenu.Sub>
  {:else}
    <DropdownMenu.Item
      class={cn(
        r.accent && 'text-primary-text focus:text-primary-text [&_svg]:text-primary-text',
        r.muted && 'text-muted-foreground',
      )}
      data-testid={r.testid}
      onSelect={r.run}
    >
      <r.icon />
      {#if r.hint}
        <span class="grid min-w-0 flex-1 leading-tight">
          <span>{r.label}</span>
          <span class="text-muted-foreground text-xs">{r.hint}</span>
          {#if r.progress !== undefined}<span
              class="bg-border mt-1.5 block h-bar-thin overflow-hidden rounded-full"
              data-testid="{r.testid}-progress"
              ><span class="bg-primary block h-full" style:width="{Math.round(r.progress * 100)}%"
              ></span></span
            >{/if}
        </span>
      {:else}
        {r.label}
      {/if}
      {#if r.dot}{@render dot()}{/if}
      {#if r.trail}<DropdownMenu.Shortcut class="tabular-nums">{r.trail}</DropdownMenu.Shortcut
        >{/if}
    </DropdownMenu.Item>
  {/if}
{/snippet}

{#snippet menu()}
  <DropdownMenu.Content
    class="w-72 rounded-surface p-1.5"
    side={head ? 'bottom' : 'right'}
    align={head ? 'start' : 'end'}
    sideOffset={4}
  >
    <!-- The rows: lib/account-menu.ts, the same as the phone's sheet (AccountSheet) -->
    <AccountCard sync={shown.current}>
      {#snippet under()}
        {#if rows.start}{@render row(rows.start)}{/if}
      {/snippet}
    </AccountCard>
    {@render row(rows.settings)}
    {#if rows.admin}{@render row(rows.admin)}{/if}
    <DropdownMenu.Separator />
    {#each rows.main as r (r.testid)}{@render row(r)}{/each}
    <DropdownMenu.Separator />
    {@render row(rows.end)}
  </DropdownMenu.Content>
{/snippet}

{#snippet headButton(props: Record<string, unknown>)}
  <button
    type="button"
    class="hover:bg-sidebar-hover focus-ring data-[state=open]:bg-sidebar-accent flex h-[36px] min-w-0 items-center gap-2 rounded-lg ps-1 pe-1.5"
    aria-label={m.account()}
    {...tip(app.local ? name : `${name} · ${labels[shown.current]}`, undefined, 'bottom')}
    data-testid="sidebar-account"
    {...props}
  >
    <!-- (The sync badge only when something's wrong or a sync runs long (over a second, EArr3Juj): the name is beside it, a badge at rest read as a notice. The state is on the picture's box all the same; none in local mode.) -->
    <span
      class="flex shrink-0"
      data-testid={app.local ? undefined : 'sync-status'}
      data-state={shown.current}
    >
      <AccountAvatar
        sync={shown.current}
        size="sm"
        badge={shown.current === 'offline' || shown.current === 'error' || shown.slow}
      />
    </span>
    <!-- The name takes the room left of the bell and is cut with an ellipsis only if it still
         doesn't fit (the tooltip has it whole); local mode says "This device". -->
    <span class="min-w-0 truncate text-sm font-semibold" data-testid="sidebar-account-name"
      >{onopen ? first : name}</span
    >
    <ChevronDown class="text-muted-foreground size-3.5 shrink-0" />
  </button>
{/snippet}

{#if head && onopen}
  {@render headButton({ 'aria-haspopup': 'dialog', onclick: onopen })}
{:else if head}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        {@render headButton(props)}
      {/snippet}
    </DropdownMenu.Trigger>
    {@render menu()}
  </DropdownMenu.Root>
{:else}
  <Sidebar.Menu>
    <Sidebar.MenuItem>
      <Sidebar.MenuButton
        size="lg"
        aria-label={m.account()}
        aria-haspopup="dialog"
        data-testid="drawer-account"
        onclick={openSheet}
      >
        <AccountAvatar sync={shown.current} badge={false} />
        <div class="grid flex-1 text-left text-sm leading-tight">
          <span class="truncate font-medium">{name}</span>
          {#if app.local}
            <span class="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
              <Smartphone class="size-3.5 shrink-0" />
              <span class="truncate">{m.local_only_here()}</span>
            </span>
          {:else}
            <span
              class={[
                'flex min-w-0 items-center gap-1 text-xs',
                shown.current === 'error' ? 'text-destructive' : 'text-muted-foreground',
              ]}
              data-testid="sync-status"
              data-state={shown.current}
            >
              <SyncIcon state={shown.current} class="size-3.5" />
              <span class="truncate">{labels[shown.current]}</span>
            </span>
          {/if}
        </div>
        <!-- Like the other ⋯ menus: it opens one. -->
        <Ellipsis class="text-muted-foreground ml-auto size-4" data-testid="account-more" />
      </Sidebar.MenuButton>
    </Sidebar.MenuItem>
  </Sidebar.Menu>
{/if}
