<script lang="ts">
  import SlashIcon from '@lucide/svelte/icons/slash';
  import { cn } from '#lib/utils.js';
  import { holdTimer } from '#lib/hold-timer.js';

  /**
   * The checkbox of a task row: looks and acts like ui/checkbox (bits-ui) but is a plain button,
   * as a list renders hundreds of them at once and bits-ui's state costs half a row's render.
   * `cancelled`: closed as "Won't do", an empty box struck through. `onhold`: a long press (touch
   * or pen) asks how to close it instead of ticking it (TaskMenu's `close`). `mark`: only its
   * look, a span inside something else that acts (a search result's row, a checklist item).
   */
  let {
    checked,
    cancelled = false,
    mark = false,
    onchange,
    onhold,
    class: className,
    ...rest
  }: {
    checked: boolean;
    cancelled?: boolean;
    mark?: boolean;
    onchange?: (checked: boolean) => void;
    onhold?: (at: { x: number; y: number }) => void;
    class?: string;
    'aria-label'?: string;
    'data-priority'?: number;
    'data-testid'?: string;
  } = $props();

  const look =
    'border-input dark:bg-input/30 data-checked:bg-state data-checked:text-state-foreground dark:data-checked:bg-state data-checked:border-state focus-ring peer relative flex size-4 shrink-0 items-center justify-center rounded-check border transition-colors after:absolute after:-inset-x-3 after:-inset-y-2';
  const cancelledLook =
    'text-muted-foreground inset-ring-muted-foreground/35! dark:inset-ring-muted-foreground/40!';

  const HOLD_MS = 450;
  let timer: (() => void) | undefined;
  let start: { x: number; y: number } | null = null;
  /** The long press went off: the click that ends it doesn't tick */
  let held = false;
  const stop = () => {
    timer?.();
    start = null;
  };
</script>

{#snippet indicator()}
  <div
    data-slot="checkbox-indicator"
    class="grid place-content-center text-current transition-none [&>svg]:size-3.5"
  >
    {#if cancelled}<SlashIcon />{:else if checked}
      <!-- The standard check (lucide's, as every other checkbox), drawn left to right by layout.css
           while the row is being checked off ([data-checking]), else it's just there. -->
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path class="tick-draw" d="M4 12l5 5L20 6" pathLength="1" />
      </svg>
    {/if}
  </div>
{/snippet}

{#if mark}
  <span
    aria-hidden="true"
    data-state={checked && !cancelled ? 'checked' : 'unchecked'}
    data-checked={checked && !cancelled ? '' : undefined}
    data-cancelled={cancelled || undefined}
    data-slot="checkbox"
    class={cn(look, className, cancelled && cancelledLook)}
    {...rest}
  >
    {@render indicator()}
  </span>
{:else}
  <button
    type="button"
    role="checkbox"
    aria-checked={checked && !cancelled}
    data-state={checked && !cancelled ? 'checked' : 'unchecked'}
    data-checked={checked && !cancelled ? '' : undefined}
    data-cancelled={cancelled || undefined}
    data-slot="checkbox"
    class={cn(look, className, cancelled && cancelledLook)}
    onclick={(e) => {
      e.preventDefault();
      if (held) {
        held = false;
        return;
      }
      onchange?.(!checked);
    }}
    onkeydown={(e) => {
      // A checkbox toggles with Space only (the click), not Enter.
      if (e.key === 'Enter') e.preventDefault();
    }}
    onpointerdown={(e) => {
      held = false;
      if (!onhold || checked || e.pointerType === 'mouse' || e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY };
      const at = start;
      timer = holdTimer(() => {
        held = true;
        start = null;
        onhold(at);
      }, HOLD_MS);
    }}
    onpointermove={(e) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) stop();
    }}
    onpointerup={stop}
    onpointercancel={stop}
    oncontextmenu={(e) => {
      // The browser's own long press: the row's would select it.
      if (!onhold || checked) return;
      e.preventDefault();
      e.stopPropagation();
    }}
    {...rest}
  >
    {@render indicator()}
  </button>
{/if}
