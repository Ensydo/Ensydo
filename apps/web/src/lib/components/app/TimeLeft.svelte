<script lang="ts">
  import { cn } from '#lib/utils.js';

  /**
   * How long something that goes by itself has left (an Undo, a note, an activity card): a ring
   * around its button, or a thin bar along its edge, running down from `elapsed` (0–1, where its
   * time stands when this shows) over `duration`, paused while `held`. Key it by what it shows: a
   * new one starts over. A CSS animation, so the debug speed slows it along with the timers
   * (`slowed()`). Reduced motion: it doesn't glide, it steps down once a second.
   */
  let {
    duration,
    elapsed,
    held,
    shape,
    size = 0,
    radius = Infinity,
    class: className = '',
  }: {
    duration: number;
    elapsed: number;
    held: boolean;
    shape: 'ring' | 'bar';
    /** The ring's box (px) */
    size?: number;
    /** The button's corners (px): the ring follows them; round by default */
    radius?: number;
    class?: string;
  } = $props();

  /**
   * The ring 2 px in from the button's edge, from its top middle clockwise: a circle, or the
   * rounded square of a button with smaller corners.
   */
  const ring = $derived.by(() => {
    const a = 2;
    const b = size - 2;
    const r = Math.max(0, Math.min(radius - 2, size / 2 - 2));
    const arc = (x: number, y: number) => `A${r} ${r} 0 0 1 ${x} ${y}`;
    return (
      `M${size / 2} ${a}H${b - r}${arc(b, a + r)}V${b - r}${arc(b - r, b)}` +
      `H${a + r}${arc(a, b - r)}V${a + r}${arc(a + r, a)}Z`
    );
  });
  const timing = $derived(
    `animation-duration:${duration}ms;animation-delay:-${Math.round(elapsed * duration)}ms;` +
      `--time-steps:${Math.max(1, Math.round(duration / 1000))};` +
      `animation-play-state:${held ? 'paused' : 'running'}`,
  );
</script>

{#if shape === 'ring'}
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 {size} {size}"
    class={cn('pointer-events-none absolute inset-0', className)}
  >
    <path d={ring} fill="none" stroke="currentColor" stroke-opacity="0.18" stroke-width="2" />
    <path
      class="time-ring"
      d={ring}
      pathLength="100"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-dasharray="100"
      style={timing}
      data-testid="time-left"
      data-not-motion
    />
  </svg>
{:else}
  <span
    aria-hidden="true"
    class={cn('pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden', className)}
  >
    <span class="absolute inset-0 bg-current opacity-15"></span>
    <span
      class="time-bar absolute inset-0 bg-current opacity-60"
      style={timing}
      data-testid="time-left"
      data-not-motion
    ></span>
  </span>
{/if}

<style>
  .time-ring,
  .time-bar {
    animation-timing-function: linear;
    animation-fill-mode: both;
  }
  .time-ring {
    stroke-dashoffset: 0;
    animation-name: time-ring;
  }
  .time-bar {
    transform-origin: left;
    animation-name: time-bar;
  }
  @keyframes time-ring {
    to {
      stroke-dashoffset: 100;
    }
  }
  @keyframes time-bar {
    to {
      transform: scaleX(0);
    }
  }
  :global(:where(html[data-motion='reduced'])) .time-ring,
  :global(:where(html[data-motion='reduced'])) .time-bar {
    animation-timing-function: steps(var(--time-steps), end);
  }
</style>
