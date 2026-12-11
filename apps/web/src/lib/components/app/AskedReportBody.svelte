<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { reportRows, type AskedReport } from '#lib/asked-report.js';
  import { askedReports } from '#lib/asked-report.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { apiUrl } from '#lib/report.js';
  import { cn } from '#lib/utils.js';
  import { Button } from '#lib/components/ui/button/index.js';

  /**
   * What "Send a report?" says and its buttons (8hkzzCvi): where it goes and that no task details
   * do, What's in it (the report itself, `reportRows`, opened in place), then Send report, Not now
   * and Don't ask again (the synced `askReports`). `layout`: the phone's sheet (buttons the
   * sheet's width, stacked) or the desktop's dialog (a row at the end).
   */
  let { layout }: { layout: 'sheet' | 'dialog' } = $props();

  let details = $state(false);
  /** The report shown: kept while it closes, so its rows don't vanish mid-slide */
  let shown = $state.raw<AskedReport | null>(null);
  $effect(() => {
    if (askedReports.pending) shown = askedReports.pending;
  });

  const server = $derived.by(() => {
    try {
      return new URL(apiUrl('/'), location.href).host;
    } catch {
      return location.host;
    }
  });

  const label = (field: string) =>
    ({
      message: m.report_field_message(),
      where: m.report_field_where(),
      screen: m.report_field_screen(),
      version: m.report_field_version(),
      at: m.report_field_at(),
      uptime: m.report_field_uptime(),
      stack: m.report_field_stack(),
    })[field] ?? field;

  const close = () => askedReports.dismiss();
  function send() {
    if (askedReports.send()) feedback.note(navigator.onLine ? m.report_sent() : m.report_queued());
  }
  /** The synced setting; the app's state loaded only now (the root layout starts without it) */
  async function never() {
    askedReports.dismiss();
    const { app } = await import('#lib/app.svelte.js');
    app.synced.askReports.current = false;
  }

  const big = $derived(layout === 'sheet');
</script>

<div class="flex min-h-0 flex-col gap-4" data-testid="asked-report">
  <p class={cn('text-muted-foreground text-pretty', big ? 'text-row' : 'text-sm')}>
    {m.report_text({ server })}
  </p>
  <!-- What's in it: a quiet panel that opens in place, its corners concentric with what holds it -->
  <div class="bg-fill-quiet rounded-control overflow-hidden">
    <button
      type="button"
      class={cn(
        'focus-ring flex w-full items-center justify-between gap-2 px-3.5 font-medium',
        big ? 'text-row h-12' : 'h-10 text-sm',
      )}
      aria-expanded={details}
      data-testid="asked-report-see"
      onclick={() => (details = !details)}
      >{m.report_whats_in()}<ChevronDown
        class={cn('text-muted-foreground size-4.5 transition-transform', details && 'rotate-180')}
      /></button
    >
    {#if details && shown}
      <div class="flex flex-col gap-3 px-3.5 pb-3.5">
        <dl
          class="text-meta grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5"
          data-testid="asked-report-rows"
        >
          {#each reportRows(shown) as row (row.field)}
            <dt class="text-muted-foreground">{label(row.field)}</dt>
            <dd
              class={cn(
                'min-w-0 break-words',
                row.field === 'stack' &&
                  'max-h-32 overflow-y-auto font-mono text-xs break-all whitespace-pre-wrap',
              )}
            >
              {row.text}
            </dd>
          {/each}
        </dl>
        <p class="text-muted-foreground text-meta">
          {m.report_always_switch()}
        </p>
      </div>
    {/if}
  </div>

  {#if layout === 'sheet'}
    <div class="flex flex-col gap-2">
      <Button size="pill-lg" data-testid="asked-report-send" onclick={send}
        >{m.report_send()}</Button
      >
      <Button size="pill-lg" variant="secondary" onclick={close}>{m.report_not_now()}</Button>
      <Button
        variant="ghost"
        size="pill"
        class="text-muted-foreground self-center font-normal"
        data-testid="asked-report-never"
        onclick={() => void never()}>{m.report_never()}</Button
      >
    </div>
  {:else}
    <div class="flex items-center gap-2 pt-1">
      <Button
        variant="ghost"
        size="pill"
        class="text-muted-foreground me-auto font-normal"
        data-testid="asked-report-never"
        onclick={() => void never()}>{m.report_never()}</Button
      >
      <Button variant="secondary" size="pill" onclick={close}>{m.report_not_now()}</Button>
      <Button size="pill" data-testid="asked-report-send" onclick={send}>{m.report_send()}</Button>
    </div>
  {/if}
</div>
