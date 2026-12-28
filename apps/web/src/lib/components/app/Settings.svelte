<script lang="ts">
  import { scrollFade } from '#lib/scroll-fade.js';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import X from '@lucide/svelte/icons/x';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import Search from '@lucide/svelte/icons/search';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';
  import { ui } from '#lib/ui.svelte.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { afterClose, closeOnBack, closingUp } from '#lib/back.svelte.js';
  import BottomSheet from './BottomSheet.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import { notificationState, type NotificationState } from '#lib/notifications.js';
  import { cn } from '#lib/utils.js';
  import { app } from '#lib/app.svelte.js';
  import { untrack } from 'svelte';
  import { on } from 'svelte/events';
  import VersionLabel from './settings/VersionLabel.svelte';
  import { loadAppVersion } from './settings/version.svelte.js';
  import { isAdminSection } from './settings/section-ids.js';
  import {
    SETTINGS_GROUPS,
    SETTINGS_SECTIONS,
    settingsSection,
    type SettingsHost,
    type SettingsSection,
    type SettingsSectionDef,
  } from './settings/sections.js';
  import { SETTINGS_PAGES } from './settings/pages.js';
  import { flashRow, searchSettings, type SettingsHit } from './settings/search.js';
  import { m } from '#lib/i18n.js';

  /**
   * Opened from the account menu (NavUser). The sections are `settings/sections.ts`, each page a
   * component of its own in `settings/`; this is their shell: the list and tabs, the sheet or
   * dialog around them and what moves between them.
   */
  let { open = $bindable(false) }: { open?: boolean } = $props();

  let notifications = $state<NotificationState | null>(null);
  /** A level below the page (host.sub): a thread in Help, an item in Feedback */
  let sub = $state<SettingsHost['sub']>(null);
  $effect(() => {
    if (open) void notificationState().then((s) => (notifications = s));
  });

  // Right from the first frame: it mounts on its first opening (lib/lazy.svelte.ts).
  let phone = $state(matchMedia('(max-width: 639px)').matches);
  /** What the pages get of the shell (`SettingsHost`) */
  const host: SettingsHost = {
    get open() {
      return open;
    },
    get phone() {
      return phone;
    },
    get notifications() {
      return notifications;
    },
    set notifications(v) {
      notifications = v;
    },
    close: () => (open = false),
    show: (id) => show(id),
    get sub() {
      return sub;
    },
    set sub(v) {
      sub = v;
    },
  };

  /**
   * Settings, or the Admin menu (the account menu's Admin row, for server admins): the same shell,
   * with the admin sections only, and no profile card (Settings holds only
   * actual user settings). It opens in the scope of the section asked for.
   */
  let admin = $state(false);
  /** The sections: tabs on the left; on phones a grouped list that slides away to the chosen one. */
  const listed = $derived(
    SETTINGS_SECTIONS.filter((s) => s.visible() && isAdminSection(s.id) === admin),
  );
  const groups = $derived(
    SETTINGS_GROUPS.map((g) => ({
      label: g.label(),
      sections: listed.filter((s) => s.group === g.id),
    })),
  );
  let active = $state<SettingsSection>('profile');
  /** Search: what's typed above the list; its hits take the list's place while there are any */
  let query = $state('');
  const hits = $derived(searchSettings(query, listed));
  let searchEl = $state<HTMLInputElement | null>(null);
  /** A hit picked: its page, then its row scrolled to and flashed */
  function pick(hit: SettingsHit) {
    query = '';
    // Phones: the keyboard goes before the page slides in (the sheet follows its height)
    if (phone) searchEl?.blur();
    show(hit.section);
    if (hit.label) {
      const label = hit.label;
      flashRow(() => document.getElementById(`settings-${hit.section}`), label);
    }
  }
  /** Results in place of the list: Settings only (the Admin menu has no search) */
  const searching = $derived(!admin && !!query.trim());
  function searchKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Enter' && hits[0]) {
      e.preventDefault();
      pick(hits[0]);
    } else if (e.key === 'Escape' && query) {
      // Clears the search first; the next Escape closes Settings
      e.preventDefault();
      e.stopPropagation();
      query = '';
    }
  }

  const title = $derived(admin ? m.admin_title() : m.settings_title());
  const def = $derived(settingsSection(active));
  /** On phones: a section is shown (the list has slid away to the left). */
  let drilled = $state(false);
  /**
   * On phones: the section beside the list (out of sight until one is picked) is built once the
   * sheet is in, not in the frame it opens with (~20 ms of a phone's 110; 6y9rDvxB).
   */
  let sectionDue = $state(false);
  $effect(() => {
    if (!open) sectionDue = false;
  });
  /** Closing from inside a section: its history entry goes first, then the sheet's own. */
  let closing = $state(false);
  $effect(() => {
    const mq = matchMedia('(max-width: 639px)');
    phone = mq.matches;
    const on = () => (phone = mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  });
  // Opens on the list (phones) or the section shown last.
  $effect(() => {
    if (open) {
      // The section asked for decides which of the two it is (Settings when none: closing reset it).
      const wanted = ui.settingsSection;
      if (wanted) {
        admin = isAdminSection(wanted);
        show(wanted);
      } else if (ui.settingsAdmin) {
        // The Admin menu itself: its list on phones, its first section beside the list on desktops.
        admin = true;
        active = untrack(() => listed[0]?.id ?? 'invitations');
      }
      ui.settingsSection = null;
      ui.settingsAdmin = false;
      return;
    }
    admin = false;
    query = '';
    if (isAdminSection(active)) active = 'profile';
    drilled = false;
    sub = null;
    // Desktop opens where it was last; phones start from the list anyway.
    if (phone) active = 'profile';
  });
  // For the URL (/settings/<section>, lib/routes.ts).
  $effect(() => {
    ui.settingsAt = open ? (phone && !drilled ? '' : active) : null;
  });
  const activeLabel = $derived(listed.find((sec) => sec.id === active)?.label() ?? '');
  function show(id: SettingsSection) {
    if (settingsSection(id)?.run?.()) {
      close();
      return;
    }
    // A link straight to it shows it from then on, like the version's taps.
    if (id === 'dev') prefs.devSettings.current = true;
    sub = null;
    active = id;
    drilled = true;
  }

  // Phones: Back in a section goes back to the list first (the section has a history entry of
  // its own, on top of the settings' own).
  closeOnBack(
    () => open && phone && drilled && !closing,
    () => (drilled = false),
  );
  // A level below the page goes first (its entry came after the section's).
  closeOnBack(
    () => open && !!sub && !closing,
    () => sub?.back(),
  );
  /** The header's Back: the level below the page first, then the list */
  function back() {
    if (sub) sub.back();
    else drilled = false;
  }
  /**
   * Phones: a touch while the list and a section slide finishes the slide at once. Otherwise the
   * finger lands on the half that's going (inert), and the swipe that follows a quick tap scrolled
   * nothing (task 7bnCAEqC).
   */
  function finishOnTouch(el: HTMLElement) {
    return on(
      el,
      'touchstart',
      () => {
        for (const a of el.getAnimations()) a.finish();
      },
      { capture: true, passive: true },
    );
  }
  /** Phones: ×, a drag down or a tap beside the sheet, from the list or a section alike. */
  function close() {
    if (!drilled) {
      open = false;
      return;
    }
    // The section stays in view while it goes.
    closing = true;
    closingUp(
      afterClose(() => {
        open = false;
        closing = false;
      }),
    );
  }
  /** Developer was hidden (five taps on the version) while it was shown. */
  function devHidden() {
    if (active === 'dev') drilled = false;
  }

  /** Under "Profile" on its card (the card keeps its name; who you are goes below). */
  const myName = $derived(app.nameOf(app.me?.id, app.me?.email ?? '') || app.me?.email || '');
  // Read once, as Settings is built (the pages and the label under the list show it).
  loadAppVersion();
</script>

{#snippet panels()}
  <div
    id="settings-{active}"
    role="tabpanel"
    aria-labelledby={searching ? undefined : `settings-tab-${active}`}
    aria-label={searching ? settingsSection(active)?.label() : undefined}
    class="flex flex-col gap-6"
    data-settings
  >
    <!-- The section's title and what it's for. Phones: the sheet's header has the title. -->
    <header class="flex flex-col gap-1 max-sm:contents">
      <!-- With its tab's icon. -->
      <h3 class="flex items-center gap-2.5 text-xl font-semibold title-lg max-sm:sr-only">
        {#if sub}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={m.settings_back()}
            data-testid="settings-sub-back"
            onclick={() => sub?.back()}><ChevronLeft /></Button
          >{sub.title}
        {:else}
          {activeLabel}
        {/if}
      </h3>
      {#if def?.desc() && !sub}
        <p
          class={cn(
            'text-muted-foreground text-sm max-sm:px-4 max-sm:text-meta',
            active === 'general' && 'max-sm:hidden',
          )}
        >
          {def.desc()}
        </p>
      {/if}
    </header>
    {#if def && (!def.whileOpen || open)}
      {@const shown = SETTINGS_PAGES[active]}
      {#if 'page' in shown}
        {@const Page = shown.page}
        <Page {host} />
      {:else}
        {#await shown.load() then { default: Page }}
          <Page {host} />
        {/await}
      {/if}
    {/if}
  </div>
{/snippet}

{#snippet sectionRow(sec: SettingsSectionDef, grouped: boolean)}
  {@const value = sec.value?.(host)}
  {@const dot = sec.dot?.()}
  <button
    type="button"
    role="tab"
    id="settings-tab-{sec.id}"
    aria-controls="settings-{sec.id}"
    aria-selected={active === sec.id}
    class={cn(
      'flex items-center gap-2.5 text-left',
      grouped
        ? 'active:bg-accent min-h-12 gap-3 px-3 text-row row-rule [--rule-inset:calc(var(--spacing)*3)]'
        : [
            'rounded-md px-2.5 py-1.5 text-sm',
            // A tint, not bg-background: the glass makes that see-through inside dialogs.
            active === sec.id
              ? 'current-page font-medium'
              : 'text-foreground/85 hover:bg-foreground/5 hover:text-foreground',
          ],
    )}
    onclick={() => show(sec.id)}
    ><sec.icon
      class={cn(
        'text-muted-foreground size-4 shrink-0',
        grouped && 'size-5',
        !grouped && active === sec.id && 'text-current',
      )}
    /><span class="min-w-0 flex-1 truncate">{sec.label()}</span>{#if dot}<span
        class="bg-primary size-2 shrink-0 rounded-full"
        aria-label={m.feedback_filter_new()}
        data-testid="settings-dot"
      ></span>{/if}{#if value}<span
        class={cn(
          'text-muted-foreground shrink-0',
          grouped ? 'text-sm' : 'max-w-24 truncate text-xs',
        )}>{value}</span
      >{/if}{#if grouped}<ChevronRight class="text-muted-foreground size-4 shrink-0" />{/if}</button
  >
{/snippet}

{#snippet search(big: boolean)}
  <!-- Settings and pages alike; Enter takes the first hit, Escape clears it -->
  <InputGroup.Root class={cn('shrink-0', big && 'h-control-lg')}>
    <InputGroup.Addon><Search /></InputGroup.Addon>
    <InputGroup.Input
      bind:ref={searchEl}
      bind:value={query}
      type="search"
      enterkeyhint="go"
      autocomplete="off"
      placeholder={m.settings_search()}
      aria-label={m.settings_search()}
      onkeydown={searchKey}
      data-testid="settings-search"
    />
  </InputGroup.Root>
{/snippet}

{#snippet results(grouped: boolean)}
  <div
    class={cn('flex flex-col gap-0.5', grouped ? 'bg-card mt-3 rounded-page p-1' : 'pt-2')}
    data-testid="settings-hits"
  >
    {#each hits as h, n (n)}
      <Button
        variant="ghost"
        class="h-auto w-full flex-col items-start gap-0 py-1.5"
        onclick={() => pick(h)}
      >
        <span class="w-full truncate text-start">{h.title}</span>
        <span class="text-muted-foreground w-full truncate text-start text-xs font-normal"
          >{h.label
            ? listed.find((s) => s.id === h.section)?.label()
            : settingsSection(h.section)?.desc()}</span
        >
      </Button>
    {:else}
      <p role="status" class="text-muted-foreground px-2.5 py-2 text-sm">
        {m.settings_search_none({ q: query.trim() })}
      </p>
    {/each}
  </div>
{/snippet}

{#snippet groupLabel(label: string, grouped: boolean)}
  <!-- The group's name, visible (it used to be for screen readers only) -->
  <p
    class={cn(
      'text-muted-foreground font-medium',
      grouped ? 'mt-5 px-3 pb-1.5 text-xs' : 'px-2.5 pt-3 pb-0.5 text-xs',
    )}
    aria-hidden="true"
  >
    {label}
  </p>
{/snippet}

{#if phone}
  <!-- Phones: a sheet like every other, the list grouped; a section slides in over it. Closed by
       ×, a drag down, a tap above it or Back (a section back to the list first). -->
  <BottomSheet
    bind:open={() => open, (v) => (v ? (open = true) : close())}
    label={title}
    edge
    testid="settings-sheet"
    onopened={() => (sectionDue = true)}
    class="bg-muted dark:bg-background h-[calc(100dvh-env(safe-area-inset-top)-2rem-var(--sheet-kb))] pb-[env(safe-area-inset-bottom)]"
  >
    <div
      class="grid shrink-0 grid-cols-[3rem_minmax(0,1fr)_3rem] items-center px-1 pb-1"
      data-sheet-grip
    >
      <Button
        variant="ghost"
        size="icon"
        class={cn(!drilled && 'invisible')}
        aria-label={m.settings_back()}
        data-testid="settings-back"
        inert={!drilled}
        onclick={back}
      >
        <ChevronLeft class="size-5" />
      </Button>
      <h2 class="truncate text-center text-base font-semibold" data-testid="settings-title">
        {drilled ? (sub?.title ?? activeLabel) : title}
      </h2>
      <Button
        variant="ghost"
        size="icon"
        class="justify-self-center rounded-full bg-fill-quiet"
        aria-label={m.settings_close()}
        data-testid="settings-close"
        onclick={close}
      >
        <X class="size-4" />
      </Button>
    </div>
    <!-- Clip, not hidden: a focused field (Add an agent) scrolled a hidden box sideways. -->
    <div class="flex min-h-0 flex-1 overflow-clip">
      <!-- The list and the section side by side, twice as wide as the sheet: picking a section
           slides the list away to the left. Both scrollers are opaque (the sheet's colour), so
           nothing behind the sheet can show between the groups while it's dragged. -->
      <div
        class={cn(
          'flex min-h-0 w-[200%] flex-none transition-transform duration-(--motion-sheet) ease-sheet',
          drilled && '-translate-x-1/2',
        )}
        {@attach finishOnTouch}
      >
        <nav
          class="flex w-1/2 flex-col gap-1 overflow-y-auto bg-muted px-4 dark:bg-background pb-6 *:shrink-0"
          aria-label={title}
          inert={drilled}
          data-sheet-scroll
        >
          {#if !admin}<div class="mt-1">{@render search(true)}</div>{/if}
          {#if searching}
            {@render results(true)}
          {:else}
            {#if app.recoveryUnsaved && !admin}
              <!-- The sync flow's "Later" on the recovery key (T0GEFYhj): on top until saved. -->
              <button
                type="button"
                class="bg-card active:bg-accent mt-3 flex shrink-0 items-center gap-3 rounded-page p-3 text-left"
                data-testid="settings-recovery-unsaved"
                onclick={() => show('privacy')}
              >
                <KeyRound class="text-warning size-5 shrink-0" />
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="font-medium">{m.rk_title()}</span>
                  <span class="text-muted-foreground text-xs">{m.recovery_unsaved_desc()}</span>
                </span>
                <ChevronRight class="text-muted-foreground size-4 shrink-0" />
              </button>
            {/if}
            {#if !admin}
              <!-- A tab like the sections below, so in a tablist of its own (axe: aria-required-parent). -->
              <div class="relative mt-3 flex flex-col">
                <div role="tablist" aria-label={m.settings_profile()} class="contents">
                  <button
                    type="button"
                    role="tab"
                    id="settings-tab-profile"
                    aria-controls="settings-profile"
                    aria-selected={active === 'profile'}
                    aria-label={m.settings_profile()}
                    class={cn(
                      'bg-card active:bg-accent flex shrink-0 items-center gap-3 rounded-page p-3 text-left',
                    )}
                    data-testid="settings-profile-card"
                    onclick={() => show('profile')}
                  >
                    <MemberAvatar
                      userId={app.me?.id}
                      email={app.me?.email ?? ''}
                      class="size-11"
                      fallbackClass="text-base font-medium"
                    />
                    <!-- (Leaves the Sync button its room; the chevron stays at the end) -->
                    <span class={cn('flex min-w-0 flex-1 flex-col', app.local && 'pe-16')}>
                      <span class="truncate font-medium">{m.settings_profile()}</span>
                      {#if app.local}
                        <span class="text-muted-foreground truncate text-xs"
                          >{m.local_only_here()}</span
                        >
                      {:else if myName}
                        <span class="text-muted-foreground truncate text-xs">{myName}</span>
                      {/if}
                    </span>
                    <ChevronRight class="text-muted-foreground size-4 shrink-0" />
                  </button>
                </div>
                {#if app.local}
                  <!-- Local mode: where your tasks are (the line above) and the way to sync them, on the card -->
                  <Button
                    size="xs"
                    class="absolute top-1/2 right-9 -translate-y-1/2"
                    data-testid="settings-start-sync"
                    aria-label={m.settings_sync()}
                    onclick={() => show('sync')}>{m.settings_sync_short()}</Button
                  >
                {/if}
              </div>
            {/if}
            {#each groups as group (group.label)}
              {#if group.sections.length}
                {#if !admin}{@render groupLabel(group.label, true)}{/if}
                <div
                  class={cn('bg-card flex flex-col overflow-hidden rounded-page', admin && 'mt-5')}
                  role="tablist"
                  aria-orientation="vertical"
                  aria-label={group.label}
                >
                  {#each group.sections as sec (sec.id)}
                    {@render sectionRow(sec, true)}
                  {/each}
                </div>
              {/if}
            {/each}
            {#if !admin}<VersionLabel class="mt-3 px-1.5" onhidden={devHidden} />{/if}
          {/if}
        </nav>
        <div
          class="w-1/2 overflow-y-auto bg-muted px-4 dark:bg-background pt-2 pb-8"
          {@attach scrollFade}
          inert={!drilled}
          data-sheet-scroll
        >
          {#if sectionDue || drilled}{@render panels()}{/if}
        </div>
      </div>
    </div>
  </BottomSheet>
{:else}
  <!-- Desktop: a large dialog, the sections on the left under the title, the chosen one
       centred on the right (task pPydryye). -->
  <Dialog.Root bind:open>
    <Dialog.Content
      class="flex h-[min(48rem,92dvh)] max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[66rem]"
      onOpenAutoFocus={(e) => {
        // On the chosen tab, not the first (the profile's ring read as the chosen one). Set by
        // the app, not the keyboard: no ring (Ctrl+, and the reload after picking a language
        // showed one on a tab nobody had tabbed to, A34).
        // Settings: in the search, so Ctrl+, and typing finds a setting. The Admin menu: on the
        // chosen tab.
        e.preventDefault();
        requestAnimationFrame(() =>
          (admin ? document.getElementById(`settings-tab-${active}`) : searchEl)?.focus({
            preventScroll: true,
            focusVisible: false,
          }),
        );
      }}
    >
      <div class="flex min-h-0 flex-1 overflow-hidden">
        <nav
          class="bg-muted/40 flex w-68 shrink-0 flex-col border-r px-3 pt-4 pb-3"
          aria-label={title}
        >
          <Dialog.Title class="px-2 pb-3 text-lg font-semibold title-lg">{title}</Dialog.Title>
          {#if !admin}<div class="pb-1">{@render search(false)}</div>{/if}
          <!-- The same groups as on phones, the profile on top, set apart by space alone (their names
               only for screen readers). (Room for the rings at its edges.) -->
          <div class="-m-1 flex min-h-0 flex-col gap-0.5 overflow-y-auto p-1 *:shrink-0">
            {#if searching}
              {@render results(false)}
            {:else}
              {#if app.recoveryUnsaved && !admin}
                <!-- The sync flow's "Later" on the recovery key (T0GEFYhj): on top until saved. -->
                <button
                  type="button"
                  class="hover:bg-foreground/5 mb-1 flex items-start gap-2.5 rounded-md px-2 py-1.5 text-left text-sm"
                  data-testid="settings-recovery-unsaved"
                  onclick={() => show('privacy')}
                >
                  <KeyRound class="text-warning mt-0.5 size-4 shrink-0" />
                  <span class="flex min-w-0 flex-1 flex-col leading-tight">
                    <span class="font-medium">{m.rk_title()}</span>
                    <span class="text-muted-foreground text-xs">{m.recovery_unsaved_desc()}</span>
                  </span>
                </button>
              {/if}
              {#if !admin}
                <!-- A tab like the sections below, so in a tablist of its own (axe: aria-required-parent). -->
                <div class="relative mb-1 flex flex-col">
                  <div role="tablist" aria-label={m.settings_profile()} class="contents">
                    <button
                      type="button"
                      role="tab"
                      id="settings-tab-profile"
                      aria-controls="settings-profile"
                      aria-selected={active === 'profile'}
                      aria-label={m.settings_profile()}
                      class={cn(
                        'flex shrink-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm',
                        active === 'profile' ? 'current-page' : 'hover:bg-foreground/5',
                      )}
                      data-testid="settings-profile-card"
                      onclick={() => show('profile')}
                    >
                      <MemberAvatar
                        userId={app.me?.id}
                        email={app.me?.email ?? ''}
                        class="size-8"
                        fallbackClass="text-xs font-medium"
                      />
                      <span
                        class={cn(
                          'flex min-w-0 flex-1 flex-col leading-tight',
                          app.local && 'pe-14',
                        )}
                      >
                        <span class="truncate font-medium">{m.settings_profile()}</span>
                        {#if app.local}
                          <span class="text-muted-foreground truncate text-xs"
                            >{m.local_only_here()}</span
                          >
                        {:else if myName}
                          <span class="text-muted-foreground truncate text-xs">{myName}</span>
                        {/if}
                      </span>
                    </button>
                  </div>
                  {#if app.local}
                    <!-- Local mode: where your tasks are (the line above) and the way to sync them, on the card -->
                    <Button
                      size="xs"
                      class="absolute top-1/2 right-2 -translate-y-1/2"
                      data-testid="settings-start-sync"
                      aria-label={m.settings_sync()}
                      onclick={() => show('sync')}>{m.settings_sync_short()}</Button
                    >
                  {/if}
                </div>
              {/if}
              {#each groups as group (group.label)}
                {#if group.sections.length}
                  {#if !admin}{@render groupLabel(group.label, false)}{/if}
                  <div
                    class={cn('flex flex-col gap-0.5', admin && 'pt-4')}
                    role="tablist"
                    aria-orientation="vertical"
                    aria-label={group.label}
                  >
                    {#each group.sections as sec (sec.id)}
                      {@render sectionRow(sec, false)}
                    {/each}
                  </div>
                {/if}
              {/each}
              <!-- In the list's scroll, under its last group: the rail fits without it below -->
              {#if !admin}<VersionLabel class="px-2.5 pt-4 pb-1" onhidden={devHidden} />{/if}
            {/if}
          </div>
        </nav>
        <div
          class="bg-muted/40 dark:bg-background min-w-0 flex-1 overflow-y-auto px-6 pt-8 pb-10 lg:px-10"
          {@attach scrollFade}
        >
          <div class="mx-auto max-w-xl">
            {@render panels()}
          </div>
        </div>
      </div>
    </Dialog.Content>
  </Dialog.Root>
{/if}

<style>
  /* A setting found by the search: its row lights up once where the page shows it */
  :global(.settings-flash) {
    animation: settings-flash 1.6s var(--ease-out, ease-out);
  }
  @keyframes -global-settings-flash {
    0%,
    35% {
      background-color: color-mix(in oklab, var(--primary) 16%, transparent);
    }
    100% {
      background-color: transparent;
    }
  }
  /* Animations off (Settings › Appearance, or the system's reduced motion): a plain highlight */
  :global(html[data-motion='reduced'] .settings-flash) {
    animation-duration: 2.4s;
    animation-timing-function: steps(1, end);
  }
</style>
