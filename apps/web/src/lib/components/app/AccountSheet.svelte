<script lang="ts">
  import { reloadPage } from '#lib/native/platform.js';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { openSite, SITE, SITE_DOWNLOADS } from '#lib/site-links.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import type { AccountRow } from '#lib/account-menu.js';
  import { liveAccountMenu } from '#lib/account-menu-live.svelte.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { afterClose } from '#lib/back.svelte.js';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import { m } from '#lib/i18n.js';
  import { shownSync } from '#lib/sync-status.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { openSyncFlow, syncFlow } from '#lib/sync-flow.svelte.js';
  import AccountCard from './AccountCard.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import SheetMenuItem from './SheetMenuItem.svelte';
  import type { SettingsSection } from './settings/section-ids.js';

  /**
   * Phones: the account menu as a sheet, from the slot bar Browse's head or the drawer's account
   * (WGVEIh9K, phone option A). The same card and rows as the desktop's menu
   * (lib/account-menu.ts); Help's rows in a sheet of their own, without Keyboard
   * shortcuts (no keyboard).
   */
  const shown = shownSync();
  const { nav, data } = getWorkspace();
  /** Get started shown again and opened, atop the Inbox */
  function showSteps() {
    getStarted.unhide();
    if (data.view.inbox) nav.show(data.view.inbox.id);
  }

  function then(run: () => void) {
    ui.account = false;
    void afterClose(run);
  }
  /** Settings, from a row's run: the sheet is already closing (`then`) */
  function openSettings(section?: SettingsSection) {
    ui.settingsSection = section ?? null;
    ui.settings = true;
  }
  let helpOpen = $state(false);
  const rows = $derived(
    liveAccountMenu(true, {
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
  const helpRows = $derived(rows.main.find((r) => r.sub)?.sub ?? []);
</script>

{#snippet dot()}
  <span
    class="bg-primary ms-2 inline-block size-2 shrink-0 rounded-full align-middle"
    aria-label={m.feedback_filter_new()}
    data-testid="menu-dot"
  ></span>
{/snippet}

{#snippet row(r: AccountRow)}
  <SheetMenuItem
    class={cn(r.accent && 'text-primary-text', r.muted && 'text-muted-foreground')}
    testid={r.testid}
    trail={r.sub ? undefined : r.trail}
    onclick={() => (r.sub ? then(() => (helpOpen = true)) : then(r.run))}
  >
    {#snippet icon()}<r.icon class={r.accent ? 'text-primary-text' : undefined} />{/snippet}
    {#if r.hint}
      <span class="grid min-w-0 flex-1 leading-tight">
        <span>{r.label}</span>
        <span class="text-muted-foreground text-sm">{r.hint}</span>
        {#if r.progress !== undefined}<span
            class="bg-border mt-1.5 block h-[3px] overflow-hidden rounded-full"
            data-testid="{r.testid}-progress"
            ><span class="bg-primary block h-full" style:width="{Math.round(r.progress * 100)}%"
            ></span></span
          >{/if}
      </span>
    {:else}
      {r.label}{#if r.dot}{@render dot()}{/if}
    {/if}
  </SheetMenuItem>
{/snippet}

<!-- The rows: lib/account-menu.ts, the same as the desktop's menu (NavUser) -->
<BottomSheet bind:open={ui.account} label={m.account()} testid="account-sheet">
  <div
    class="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    data-sheet-scroll
  >
    <AccountCard sync={shown.current} surface="sheet">
      {#snippet under()}
        {#if rows.start}{@render row(rows.start)}{/if}
      {/snippet}
    </AccountCard>
    {@render row(rows.settings)}
    {#if rows.admin}{@render row(rows.admin)}{/if}
    <Separator
      class="data-horizontal:w-auto mx-0 my-1.5 shrink-0 first:hidden last:hidden [[role=separator]+&]:hidden"
    />
    {#each rows.main as r (r.testid)}{@render row(r)}{/each}
    <Separator
      class="data-horizontal:w-auto mx-0 my-1.5 shrink-0 first:hidden last:hidden [[role=separator]+&]:hidden"
    />
    {@render row(rows.end)}
  </div>
</BottomSheet>

<!-- Help's rows (the desktop's Help submenu) -->
<BottomSheet bind:open={helpOpen} label={m.menu_help_short()} testid="account-help-sheet">
  <div
    class="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    data-sheet-scroll
  >
    {#each helpRows as r, i (r.testid)}
      {#if i > 0 && r.testid === 'menu-apps'}<Separator
          class="data-horizontal:w-auto mx-0 my-1.5 shrink-0 first:hidden last:hidden [[role=separator]+&]:hidden"
        />{/if}
      <SheetMenuItem
        testid={r.testid}
        onclick={() => {
          helpOpen = false;
          void afterClose(r.run);
        }}
      >
        {#snippet icon()}<r.icon />{/snippet}
        {r.label}
      </SheetMenuItem>
    {/each}
  </div>
</BottomSheet>
