<script lang="ts">
  import Clock from '@lucide/svelte/icons/clock';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import { openPlanHours } from '#lib/calendar-page/plan-hours.js';
  import { setShowsDone, showsDone } from '#lib/calendar-layers.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { m } from '#lib/i18n.js';
  import { ViewSwitch } from '#lib/components/ui/view-switch/index.js';
  import { tip } from '#lib/tip.js';
  import type { CalendarPage, DeskRange } from '#lib/calendar-page/view.svelte.js';

  /**
   * The desktop calendar's ranges and View options: the ranges as a switcher inline where the
   * toolbar has room for it (as the Routines page's), then View (the views' settings icon, as a
   * list's): the ranges with their keys, Show completed and Show declined.
   */
  let { cal }: { cal: CalendarPage } = $props();
  const pick = (v: DeskRange) => (cal.rangePref.current = v);
</script>

<!-- Only where the toolbar has room (its container query, CalendarToolbar): the title keeps it -->
<ViewSwitch
  class="me-1 hidden @min-[60rem]:flex"
  value={cal.range as DeskRange}
  choices={cal.ranges.map((r) => ({
    value: r.value,
    label: r.label(),
    attrs: { 'data-range': r.value, ...tip(r.label(), r.keys[0]) },
  }))}
  label={m.calendar_range()}
  testid="calendar-range-switch"
  onpick={pick}
/>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        size="icon-sm"
        aria-label={m.view_options()}
        {...tip(m.view_options())}
        data-testid="calendar-view-button"
        data-range={cal.range}><Settings2 /></Button
      >
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-56" data-testid="calendar-view-menu">
    <DropdownMenu.RadioGroup value={cal.range} onValueChange={(v) => pick(v as DeskRange)}>
      {#each cal.ranges as r (r.value)}
        <DropdownMenu.RadioItem value={r.value} data-range={r.value} closeOnSelect>
          {r.label()}
          <DropdownMenu.Shortcut>{r.keys.join(' ')}</DropdownMenu.Shortcut>
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
    <DropdownMenu.Separator />
    <DropdownMenu.CheckboxItem
      checked={showsDone('completed')}
      onCheckedChange={(v) => setShowsDone('completed', v)}
      closeOnSelect={false}
      data-testid="calendar-show-completed">{m.calendar_show_completed()}</DropdownMenu.CheckboxItem
    >
    <DropdownMenu.CheckboxItem
      checked={showsDone('declined')}
      onCheckedChange={(v) => setShowsDone('declined', v)}
      closeOnSelect={false}
      data-testid="calendar-show-declined">{m.calendar_show_declined()}</DropdownMenu.CheckboxItem
    >
    <DropdownMenu.Separator />
    <!-- Plan mode's hours are a setting (per weekday): a way there -->
    <DropdownMenu.Item onSelect={() => void openPlanHours()} data-testid="calendar-plan-hours">
      <Clock />{m.calendar_plan_hours_link()}
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
