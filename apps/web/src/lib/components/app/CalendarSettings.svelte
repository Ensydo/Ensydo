<script lang="ts">
  import SyncNeededPanel from './settings/SyncNeededPanel.svelte';
  import { app } from '#lib/app.svelte.js';
  import Plus from '@lucide/svelte/icons/plus';
  import Bell from '@lucide/svelte/icons/bell';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Info from '@lucide/svelte/icons/info';
  import { createCalendar, eventNotifyOf, orderBetween } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import {
    calendarDot,
    calendarError,
    calendarNotifyLabel,
    normalizeCalendarUrl,
  } from '#lib/calendars.js';
  import { timeAgo } from '#lib/devices.js';
  import { m } from '#lib/i18n.js';
  import { PALETTE } from '#lib/lists.js';
  import { cn } from '#lib/utils.js';
  import { fetchesDirectly } from '#lib/calendar-direct.js';
  import { openSite, siteCalendarLinks } from '#lib/site-links.js';
  import { loadable, tryCalendar } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { Calendar } from '#lib/tasks.js';
  import BottomSheet from './BottomSheet.svelte';
  import CalendarConsent from './CalendarConsent.svelte';
  import CalendarSettingsDetail from './CalendarSettingsDetail.svelte';
  import PlanHoursSettings from './PlanHoursSettings.svelte';
  import SheetDone from './SheetDone.svelte';
  import ColorDropdown from './ColorDropdown.svelte';
  import SettingsBack from './settings/SettingsBack.svelte';
  import { SettingsAction, SettingsBanner, SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings › Calendars: the external calendars, a short list, and adding one by its link. A
   * calendar opens in place of the list on wider screens, in a sheet on phones.
   */
  const { data, calendars, shell } = getWorkspace();
  const { edit, engine } = data;
  const list = $derived(data.view.calendars);

  let openId = $state<string | null>(null);
  /** The opened calendar; gone (removed, here or elsewhere) closes it */
  const opened = $derived(openId ? list.find((c) => c.id === openId) : undefined);
  /** On phones: the last one opened, shown while its sheet slides away */
  let shown = $state<Calendar | undefined>();
  $effect.pre(() => {
    if (opened) shown = opened;
  });

  let adding = $state(false);
  let url = $state('');
  let name = $state('');
  let color = $state<string | null>(null);
  let checking = $state(false);
  let error = $state<string | null>(null);

  /** The next palette colour no calendar has yet */
  const freeColor = () =>
    PALETTE.find((c) => c.name !== 'gray' && !list.some((x) => x.color === c.name))?.name ?? 'blue';

  function startAdding() {
    adding = true;
    url = '';
    name = '';
    color = freeColor();
    error = null;
  }

  async function add(e: SubmitEvent) {
    e.preventDefault();
    const link = normalizeCalendarUrl(url);
    if (!link) {
      error = m.calendars_error_invalid_url();
      return;
    }
    checking = true;
    error = null;
    try {
      const res = await tryCalendar(link);
      if (!res.ok) {
        error = calendarError(res.error);
        return;
      }
      const order = orderBetween(list.at(-1)?.order ?? null, null);
      const id = await edit(() =>
        createCalendar(engine(), {
          name: name.trim() || res.name?.trim() || new URL(link).hostname,
          color: color ?? freeColor(),
          source: { kind: 'ics', url: link },
          // Added in a browser, after the warning: it loads through the server there. In an app
          // it's fetched directly, and a browser asks first (T4DvURTL).
          viaServer: !fetchesDirectly,
          order,
        }),
      );
      adding = false;
      const created = id ? data.view.calendars.find((c) => c.id === id) : undefined;
      if (created) void calendars.reload(created);
    } finally {
      checking = false;
    }
  }

  function status(c: Calendar): { text: string; error: boolean } {
    if (!loadable(c)) return { text: m.calendars_browser_off(), error: false };
    const s = calendars.states.get(c.id);
    if (s?.loading) return { text: m.calendars_loading(), error: false };
    if (s?.error) return { text: calendarError(s.error), error: true };
    if (s?.fetchedAt)
      return {
        text: m.calendars_updated({ when: timeAgo(new Date(s.fetchedAt).toISOString()) }),
        error: false,
      };
    return { text: m.calendars_never(), error: false };
  }
</script>

{#if app.local}
  <SyncNeededPanel kind="calendars" />
{:else if opened && !shell.phone}
  <SettingsBack
    label={m.settings_calendars()}
    onclick={() => (openId = null)}
    testid="calendar-back"
  />
  {#key opened.id}
    <CalendarSettingsDetail calendar={opened} onremoved={() => (openId = null)} />
  {/key}
{:else}
  {#if fetchesDirectly}
    <SettingsBanner
      icon={Info}
      tone="info"
      title={m.calendars_direct_title()}
      testid="calendars-direct"
    >
      {m.calendars_direct()}
    </SettingsBanner>
  {:else}
    <SettingsBanner
      icon={TriangleAlert}
      title={m.calendars_warning_title()}
      testid="calendars-warning"
    >
      {m.calendars_warning()}
    </SettingsBanner>
  {/if}

  {#if list.length}
    <SettingsGroup>
      <ul class="contents" data-testid="calendar-list">
        {#each list as c (c.id)}
          {@const s = status(c)}
          {@const notify = eventNotifyOf(c.notify)}
          <li class="row-rule" data-testid="calendar">
            <button
              type="button"
              class="hover:bg-accent/50 focus-ring-inset flex min-h-11 w-full items-center gap-2.5 px-4 py-2.5 text-start outline-none"
              onclick={() => (openId = c.id)}
            >
              <span
                class={cn('size-3 shrink-0 rounded-sm', calendarDot(c.color))}
                data-testid="calendar-dot"
              ></span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span
                  class={cn('truncate text-sm font-medium', c.hidden && 'text-muted-foreground')}
                  >{c.name}</span
                >
                <span
                  class={cn(
                    'flex min-w-0 items-center gap-1 text-xs',
                    s.error ? 'text-destructive' : 'text-muted-foreground',
                  )}
                  data-testid="calendar-status"
                  ><span class="truncate">{s.text}</span>{#if !s.error && notify !== 'off'}<span
                      class="shrink-0"
                      aria-hidden="true">·</span
                    ><Bell class="size-3 shrink-0" /><span class="truncate"
                      >{calendarNotifyLabel(notify)}</span
                    >{/if}</span
                >
              </span>
              <ChevronRight class="text-muted-foreground size-4 shrink-0" />
            </button>
            {#if !loadable(c)}<CalendarConsent calendar={c} class="px-4 pb-3" />{/if}
          </li>
        {/each}
      </ul>
    </SettingsGroup>
  {:else if !adding}
    <SettingsGroup>
      <SettingsRow><p class="text-muted-foreground text-sm">{m.calendars_none()}</p></SettingsRow>
      <SettingsAction onclick={startAdding}>{m.calendars_add()}</SettingsAction>
    </SettingsGroup>
  {/if}

  {#if adding}
    <SettingsGroup>
      <form class="flex flex-col gap-4 px-4 py-3" onsubmit={add}>
        <div class="flex flex-col gap-1.5">
          <Label for="calendar-url">{m.calendars_link()}</Label>
          <Input
            id="calendar-url"
            type="url"
            inputmode="url"
            autocomplete="off"
            placeholder="https://…/basic.ics"
            bind:value={url}
            required
          />
          <p class="text-muted-foreground text-xs leading-relaxed">
            {m.calendars_link_hint()}
            <Button
              variant="link"
              size="inline"
              data-testid="calendar-link-help"
              onclick={() => openSite(siteCalendarLinks())}>{m.calendars_link_help()} ↗</Button
            >
          </p>
        </div>
        <div class="flex flex-col gap-1.5">
          <Label for="calendar-name">{m.calendars_name()}</Label>
          <Input id="calendar-name" bind:value={name} maxlength={200} />
        </div>
        <ColorDropdown
          id="calendar-new-color"
          label={m.calendars_color()}
          value={color}
          onchange={(c) => (color = c)}
          testid="calendar-new-color"
        />
        {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
        <div class="flex justify-end gap-2">
          <Button variant="outline" type="button" onclick={() => (adding = false)}
            >{m.action_cancel()}</Button
          >
          <Button type="submit" disabled={checking || !url.trim()}
            >{checking ? m.calendars_checking() : m.calendars_add()}</Button
          >
        </div>
      </form>
    </SettingsGroup>
  {:else if list.length}
    <Button variant="outline" class="self-start max-sm:ms-4" onclick={startAdding}>
      <Plus class="size-4" />{m.calendars_add()}
    </Button>
  {/if}
{/if}

<!-- Plan mode's hours: on this device's data too, not only with external calendars -->
{#if app.local || !opened || shell.phone}
  <PlanHoursSettings />
{/if}

{#if shell.phone && !app.local}
  <BottomSheet
    bind:open={() => !!opened, (o) => !o && (openId = null)}
    label={shown?.name ?? m.settings_calendars()}
    testid="calendar-sheet"
  >
    {#if shown}
      {#key shown.id}
        <div class="flex shrink-0 items-center gap-2 ps-5 pe-3 pt-1 pb-2">
          <h2 class="min-w-0 flex-1 truncate text-base font-semibold">{shown.name}</h2>
          <SheetDone onclick={() => (openId = null)} />
        </div>
        <!-- (pt-1: room for the edge of the first card) -->
        <div
          class="-mt-1 min-h-0 overflow-y-auto overscroll-contain px-3 pt-1 pb-safe-5"
          data-sheet-scroll
        >
          <CalendarSettingsDetail calendar={shown} onremoved={() => (openId = null)} />
        </div>
      {/key}
    {/if}
  </BottomSheet>
{/if}
