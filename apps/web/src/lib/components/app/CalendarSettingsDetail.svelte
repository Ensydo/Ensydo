<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { ALL_DAY_AT, eventNotifyOf, updateCalendar } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import {
    calendarError,
    calendarNotifyChoices,
    calendarNotifyLabel,
    normalizeCalendarUrl,
    shortCalendarUrl,
  } from '#lib/calendars.js';
  import { timeLabel } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { undoable } from '#lib/undo.js';
  import { fetchesDirectly } from '#lib/calendar-direct.js';
  import { loadable, tryCalendar } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { Calendar } from '#lib/tasks.js';
  import CalendarConsent from './CalendarConsent.svelte';
  import ColorDropdown from './ColorDropdown.svelte';
  import { SettingsAction, SettingsGroup, SettingsRow, SettingsSelect } from './settings/index.js';

  /**
   * One calendar opened from Settings › Calendars: its name, colour, whether it shows, its
   * notifications, its link, refreshing and removing it. In place of the list on wider screens,
   * in a sheet on phones.
   */
  let { calendar: c, onremoved }: { calendar: Calendar; onremoved: () => void } = $props();

  const { data, calendars } = getWorkspace();
  const { edit, engine } = data;

  const change = (values: Parameters<typeof updateCalendar>[2]) => {
    const id = c.id;
    return edit(() => updateCalendar(engine(), id, values));
  };

  /** The name as typed; saved on blur or Enter, an empty one goes back to the saved name */
  const saved = $derived(c.name);
  // (From `saved`, not `c`: a sync that changes something else keeps what's typed.)
  let name = $derived(saved);
  function saveName() {
    const next = name.trim();
    if (!next) name = c.name;
    else if (next !== c.name) void change({ name: next });
  }

  const notify = $derived(eventNotifyOf(c.notify));

  /** Changing the link: the new one is checked before it's saved */
  let linking = $state(false);
  let url = $state('');
  let checking = $state(false);
  let error = $state<string | null>(null);
  function startLinking() {
    linking = true;
    url = c.source.url;
    error = null;
  }
  async function saveLink(e: SubmitEvent) {
    e.preventDefault();
    const link = normalizeCalendarUrl(url);
    if (!link) {
      error = m.calendars_error_invalid_url();
      return;
    }
    if (link === c.source.url) {
      linking = false;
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
      const id = c.id;
      // A new link in an app is fetched there, not agreed to for browsers (T4DvURTL); in a browser
      // only a calendar agreed to can be changed, so the new link is too.
      await change({
        source: { kind: 'ics', url: link },
        ...(fetchesDirectly ? { viaServer: false } : {}),
      });
      linking = false;
      const saved = data.view.calendars.find((x) => x.id === id);
      if (saved) void calendars.reload(saved);
    } finally {
      checking = false;
    }
  }

  function remove() {
    const id = c.id;
    const undo = () => void edit(() => updateCalendar(engine(), id, { deletedAt: null }));
    void change({ deletedAt: new Date().toISOString() });
    undoable(m.calendars_removed(), undo);
    onremoved();
  }
</script>

<div class="flex flex-col gap-6" data-testid="calendar-open">
  {#if !loadable(c)}<CalendarConsent calendar={c} class="px-4" />{/if}
  <SettingsGroup>
    <SettingsRow label={m.calendars_name()} for="calendar-name-{c.id}">
      <Input
        id="calendar-name-{c.id}"
        class="w-auto max-w-[60%] flex-[0_1_14rem] text-end"
        maxlength={200}
        bind:value={name}
        onblur={saveName}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape' && name !== c.name) {
            e.stopPropagation();
            name = c.name;
          }
        }}
        data-testid="calendar-name"
      />
    </SettingsRow>
    <SettingsRow label={m.calendars_color()}>
      <ColorDropdown
        id="calendar-color-{c.id}"
        named
        label={m.calendars_color()}
        value={c.color}
        onchange={(col) => void change({ color: col ?? 'gray' })}
        testid="calendar-color"
      />
    </SettingsRow>
    <SettingsRow label={m.calendars_show()} for="calendar-show-{c.id}">
      <Switch
        id="calendar-show-{c.id}"
        checked={!c.hidden}
        onCheckedChange={(on) => void change({ hidden: !on })}
        data-testid="calendar-show"
      />
    </SettingsRow>
    <SettingsRow label={m.calendars_in_today()} for="calendar-in-today-{c.id}">
      <Switch
        id="calendar-in-today-{c.id}"
        checked={c.inToday}
        disabled={c.hidden}
        onCheckedChange={(on) => void change({ inToday: on })}
        data-testid="calendar-in-today"
      />
    </SettingsRow>
    <SettingsRow label={m.calendars_notify()} for="calendar-notify-{c.id}">
      <SettingsSelect
        id="calendar-notify-{c.id}"
        testid="calendar-notify"
        value={notify}
        options={calendarNotifyChoices().map((o) => ({
          ...o,
          testid: `calendar-notify-${o.value}`,
        }))}
        shown={calendarNotifyLabel(notify)}
        onchange={(v) => void change({ notify: v })}
      />
    </SettingsRow>
    {#if notify !== 'off'}
      <SettingsRow
        label={m.calendars_notify_all_day()}
        desc={notify === 'alarms'
          ? m.calendars_notify_alarms()
          : m.calendars_notify_all_day_at({ time: timeLabel(ALL_DAY_AT) })}
        for="calendar-notify-all-day-{c.id}"
      >
        <Switch
          id="calendar-notify-all-day-{c.id}"
          checked={c.notifyAllDay}
          onCheckedChange={(on) => void change({ notifyAllDay: on })}
          data-testid="calendar-notify-all-day"
        />
      </SettingsRow>
    {/if}
  </SettingsGroup>

  <SettingsGroup>
    {#if linking}
      <SettingsRow>
        <form class="flex flex-col gap-3" onsubmit={saveLink}>
          <div class="flex flex-col gap-1.5">
            <Label for="calendar-link-{c.id}">{m.calendars_link()}</Label>
            <Input
              id="calendar-link-{c.id}"
              type="url"
              inputmode="url"
              autocomplete="off"
              placeholder="https://…/basic.ics"
              bind:value={url}
              required
              data-testid="calendar-link-input"
            />
          </div>
          {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
          <div class="flex justify-end gap-2">
            <Button variant="outline" type="button" onclick={() => (linking = false)}
              >{m.action_cancel()}</Button
            >
            <Button
              type="submit"
              disabled={checking || !url.trim()}
              data-testid="calendar-link-save"
              >{checking ? m.calendars_checking() : m.action_save()}</Button
            >
          </div>
        </form>
      </SettingsRow>
    {:else}
      <SettingsRow label={m.calendars_link()} for="calendar-link-{c.id}">
        <button
          id="calendar-link-{c.id}"
          type="button"
          class="text-muted-foreground hover:text-foreground focus-ring -me-1.5 ms-auto flex min-h-9 disabled:pointer-events-none disabled:opacity-50 max-w-[60%] min-w-0 items-center gap-1 rounded-md ps-2 pe-1 text-sm after:absolute after:inset-0 after:content-['']"
          aria-label={`${m.calendars_link_change()}: ${c.source.url}`}
          data-row-target
          disabled={!loadable(c)}
          onclick={startLinking}
          data-testid="calendar-link"
        >
          <span class="min-w-0 truncate py-1.5">{shortCalendarUrl(c.source.url)}</span>
          <ChevronRight class="size-4 shrink-0" />
        </button>
      </SettingsRow>
    {/if}
    <SettingsAction
      icon={RefreshCw}
      disabled={c.hidden || !loadable(c) || !!calendars.states.get(c.id)?.loading}
      onclick={() => void calendars.reload(c)}
      testid="calendar-refresh">{m.calendars_refresh()}</SettingsAction
    >
    <SettingsAction icon={Trash2} destructive onclick={remove} testid="calendar-remove"
      >{m.calendars_remove()}</SettingsAction
    >
  </SettingsGroup>
</div>
