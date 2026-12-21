<script lang="ts">
  import { updateCalendar } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { Calendar } from '#lib/tasks.js';

  /**
   * A calendar the browser doesn't load yet (T4DvURTL): it was added in one of the apps, which
   * fetch calendars themselves, and in a browser it would pass through the server. What that
   * means, and Show in browser, which says yes for this calendar (synced: asked once, not once per
   * browser). In the calendar's sidebar and in Settings › Calendars.
   */
  let { calendar, class: className }: { calendar: Calendar; class?: string } = $props();

  const { data, calendars } = getWorkspace();

  async function agree() {
    const id = calendar.id;
    await data.edit(() => updateCalendar(data.engine(), id, { viaServer: true }));
    const now = data.view.calendars.find((c) => c.id === id);
    if (now) void calendars.reload(now);
  }
</script>

<div
  class={cn(
    'text-muted-foreground flex flex-col items-start gap-2 text-xs leading-relaxed',
    className,
  )}
  data-testid="calendar-consent"
>
  <p>{m.calendars_browser_note()}</p>
  <Button variant="outline" size="sm" onclick={agree} data-testid="calendar-consent-show"
    >{m.calendars_browser_show()}</Button
  >
</div>
