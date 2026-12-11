<script lang="ts">
  import { cn } from '#lib/utils.js';

  /**
   * Today as an icon (vIohy5ee): Lucide's calendar, as drawn there (its rings, frame and band),
   * with today's date in the room under the band, so it sits among the other Lucide icons.
   */
  let { day, class: className }: { day: string; class?: string } = $props();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  class={cn('lucide-icon size-5', className)}
  aria-hidden="true"
>
  <path d="M8 2v3" />
  <path d="M16 2v3" />
  <rect x="3" y="3" width="18" height="18" rx="2" />
  <path d="M3 9h18" />
  <text
    x="12"
    y="18.6"
    text-anchor="middle"
    font-size="9.5"
    font-weight="700"
    letter-spacing="-0.3"
    fill="currentColor"
    stroke="none"
    class="font-sans tabular-nums"
    data-testid="today-icon-day">{Number(day.slice(8))}</text
  >
</svg>
