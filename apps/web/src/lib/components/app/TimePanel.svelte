<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { untrack } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { parseTime, timeLabel } from '#lib/dates.js';
  import { lastTime, rememberTime, type TimeKind } from '#lib/last-time.js';
  import { cn } from '#lib/utils.js';
  import TimeWheel from './TimeWheel.svelte';

  /**
   * Picking a time, everywhere one is asked for (due time, reminders, habits): common times in
   * one tap, wheels for the rest (5-minute steps, every minute with Exact), then Set. On desktop
   * a time can be typed too ("9", "930", "21:15", "9pm"); the wheels follow it. Without a time
   * yet, it starts at the time of its kind last set on this device (okRsmOtR), else 9:00.
   */
  let {
    value,
    onpick,
    onlive,
    kind,
    large = false,
    bare = false,
  }: {
    /** Given: the wheel saves as it turns (no Set), a suggested time saves and picks (2vuEaFFg) */
    onlive?: (time: string) => void;
    /** "HH:MM" or null */
    value: string | null;
    onpick: (time: string | null) => void;
    /** What the time is for: where it starts without one is the last of its kind */
    kind: TimeKind;
    /** The phone's sheet: bigger rows, no typing */
    large?: boolean;
    /**
     * The phone's time pages in the When sheet (2vuEaFFg): the common times as a row of equal
     * tiles, and no Exact switch nor No time (the page's own All day does that; an exact minute is
     * typed in Wann's field, and the wheels show one already set)
     */
    bare?: boolean;
  } = $props();

  const SUGGESTED = ['09:00', '12:00', '15:00', '18:00', '20:00'];

  const first = untrack(() => value ?? lastTime(kind)) ?? '09:00';
  let draft = $state(first);
  let exact = $state(Number(first.slice(3)) % 5 !== 0);
  let text = $state('');
  const parsed = $derived(parseTime(text));

  function pick(time: string) {
    rememberTime(kind, time);
    onpick(time);
  }

  function take(time: string) {
    draft = time;
    if (Number(time.slice(3)) % 5 !== 0) exact = true;
  }
</script>

<div class={cn('flex flex-col gap-3 px-3 pt-3 pb-3', large && 'gap-4 px-4')}>
  {#if !large}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        if (parsed) pick(parsed);
      }}
    >
      <Input
        bind:value={text}
        placeholder={m.time_placeholder()}
        aria-label={m.type_time()}
        aria-invalid={text.trim() !== '' && !parsed}
        oninput={() => {
          const t = parseTime(text);
          if (t) take(t);
        }}
      />
    </form>
  {/if}
  <div
    class={cn(
      '-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]',
      bare && 'mx-0 grid grid-cols-5 gap-2 overflow-visible px-0',
    )}
    data-sheet-no-drag
  >
    {#each SUGGESTED as t (t)}
      <button
        type="button"
        class={cn(
          'shrink-0 rounded-pill border px-3 py-1 text-meta tabular-nums',
          large && 'px-3.5 py-1.5 text-sm',
          bare && 'focus-ring h-10 rounded-control px-0 py-0',
          bare && !large && 'h-7',
          draft === t
            ? 'bg-state text-state-foreground border-state'
            : large || bare
              ? 'bg-fill-quiet hover:bg-accent border-transparent'
              : 'bg-background hover:bg-accent',
        )}
        aria-pressed={draft === t}
        onclick={() => {
          take(t);
          if (onlive) pick(t);
        }}
      >
        {timeLabel(t)}
      </button>
    {/each}
  </div>
  <TimeWheel
    value={draft}
    {exact}
    {large}
    onchange={(t) => {
      draft = t;
      if (onlive) {
        rememberTime(kind, t);
        onlive(t);
      }
    }}
  />
  <div class={cn('flex items-center gap-2', bare && 'hidden')}>
    <Switch
      id="time-exact"
      bind:checked={exact}
      onCheckedChange={(on) => {
        // Back to 5-minute steps: to the nearest one.
        if (on) return;
        const [h, min] = draft.split(':').map(Number) as [number, number];
        const t = (Math.round((h * 60 + min) / 5) * 5) % (24 * 60);
        draft = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
        // (Saving as it turns: the rounded time is the one kept, as the wheel shows)
        if (onlive && value) onlive(draft);
      }}
    />
    <Label for="time-exact" class="text-muted-foreground font-normal">{m.time_exact()}</Label>
    <span class="flex-1"></span>
    {#if value}
      <Button
        variant="ghost"
        size={large ? 'default' : 'sm'}
        class="text-muted-foreground"
        onclick={() => onpick(null)}
      >
        {m.no_time()}
      </Button>
    {/if}
    {#if !onlive}
      <Button size={large ? 'default' : 'sm'} data-testid="time-set" onclick={() => pick(draft)}>
        {m.time_set({ time: timeLabel(draft) })}
      </Button>
    {/if}
  </div>
</div>
