<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { splitKey, type Box, type Recording } from './probe';
  import { matchesTitle } from './scenarios';

  /**
   * One recording of the motion lab's probe: its findings, a timeline of where things were
   * (top edge over time) and a wireframe of any single frame, to step through frame by frame.
   */
  let { recording, focus }: { recording: Recording; focus: string[] } = $props();

  /** One of the scenario's tasks (its task, the other row) */
  const focused = (task: string) => focus.some((f) => matchesTitle(task, f));

  const COLORS: Record<string, string> = {
    card: 'var(--color-blue-500)',
    'card-title': 'var(--color-violet-500)',
    row: 'var(--color-emerald-500)',
    'row-title': 'var(--color-amber-500)',
  };
  const KIND_COLORS: Record<string, string> = {
    jump: 'bg-red-500/15 text-red-700 dark:text-red-300',
    handoff: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
    pop: 'bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300',
    flash: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-200',
    jank: 'bg-muted text-muted-foreground',
  };

  const frames = $derived(recording.frames);
  const end = $derived(Math.max(1, frames.at(-1)?.t ?? 1));
  /** Keys that moved at all, the scenario's tasks first */
  const keys = $derived.by(() => {
    const all = [...new Set(frames.flatMap((f) => Object.keys(f.boxes)))];
    const movedAny = (k: string) => {
      const ys = frames.map((f) => f.boxes[k]).filter((b): b is Box => !!b);
      return (
        ys.length < frames.length ||
        ys.some((b) => Math.abs(b.y - ys[0]!.y) > 0.5 || Math.abs(b.h - ys[0]!.h) > 0.5)
      );
    };
    const isFocus = (k: string) => focused(splitKey(k).task);
    return all.filter((k) => isFocus(k) || movedAny(k)).sort((a, b) => +isFocus(b) - +isFocus(a));
  });
  const area = $derived(recording.area);
  const yMin = $derived(
    Math.min(area.y, ...frames.flatMap((f) => Object.values(f.boxes).map((b) => b.y))),
  );
  const yMax = $derived(
    Math.max(area.y + area.h, ...frames.flatMap((f) => Object.values(f.boxes).map((b) => b.y))),
  );

  const W = 600;
  const H = 220;
  const sx = (t: number) => (t / end) * W;
  const sy = (y: number) => ((y - yMin) / Math.max(1, yMax - yMin)) * H;

  /** Each key's line, broken where it isn't shown */
  function paths(key: string) {
    let d = '';
    let pen = false;
    for (const f of frames) {
      const b = f.boxes[key];
      if (!b || b.o < 0.05) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${sx(f.t).toFixed(1)},${sy(b.y).toFixed(1)}`;
      pen = true;
    }
    return d;
  }

  // A new recording: its first finding's frame, or the first frame.
  let at = $derived(recording.findings[0]?.frame ?? 0);
  const frame = $derived(frames[Math.min(at, frames.length - 1)]);
  const scale = $derived(Math.min(1, 300 / Math.max(1, area.h), 600 / Math.max(1, area.w)));
  const findingsHere = $derived(recording.findings.filter((f) => f.frame === at));

  function copy() {
    void navigator.clipboard.writeText(JSON.stringify(recording, null, 1));
  }
</script>

<div class="flex flex-col gap-3">
  {#if recording.findings.length}
    <ul class="flex flex-col gap-1 text-xs" data-testid="motion-findings">
      {#each recording.findings as f, i (i)}
        <li>
          <button
            class={[
              'hover:bg-accent flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left',
              f.frame === at && 'bg-accent',
            ]}
            onclick={() => (at = f.frame)}
          >
            <span class={['rounded px-1.5 py-0.5 font-medium', KIND_COLORS[f.kind]]}>{f.kind}</span>
            <span class="text-muted-foreground shrink-0 tabular-nums">{Math.round(f.t)} ms</span>
            <span class="font-medium" title={f.also?.join('\n')}>{f.key}</span>
            <span class="text-muted-foreground">{f.detail}</span>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="text-sm text-emerald-700 dark:text-emerald-400" data-testid="motion-clean">
      No jumps, handoffs, pops, flashes or long frames in {frames.length} frames.
    </p>
  {/if}

  <figure class="flex flex-col gap-1">
    <figcaption class="text-muted-foreground text-xs">
      Top edge over time ({Math.round(end)} ms at {recording.speed}×). Click to pick a frame.
    </figcaption>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <svg
      viewBox="-4 -4 {W + 8} {H + 8}"
      class="bg-muted/40 w-full cursor-crosshair rounded-md"
      onclick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const t = ((e.clientX - r.left) / r.width) * end;
        let best = 0;
        frames.forEach((f, i) => {
          if (Math.abs(f.t - t) < Math.abs(frames[best]!.t - t)) best = i;
        });
        at = best;
      }}
    >
      {#each keys as key (key)}
        {@const { role, task } = splitKey(key)}
        <path
          d={paths(key)}
          fill="none"
          stroke={focused(task) ? COLORS[role] : 'currentColor'}
          stroke-opacity={focused(task) ? 1 : 0.18}
          stroke-width={focused(task) ? 1.6 : 1}
          vector-effect="non-scaling-stroke"
        >
          <title>{key}</title>
        </path>
      {/each}
      {#if frame}
        <line
          x1={sx(frame.t)}
          x2={sx(frame.t)}
          y1="0"
          y2={H}
          stroke="currentColor"
          stroke-opacity="0.4"
          stroke-dasharray="3 3"
        />
      {/if}
      {#each recording.findings as f, i (i)}
        {@const b = frames[f.frame]?.boxes[f.key] ?? frames[f.frame - 1]?.boxes[f.key]}
        {#if b}
          <circle cx={sx(f.t)} cy={sy(b.y)} r="5" fill="var(--color-red-500)" fill-opacity="0.8">
            <title>{f.kind}: {f.key}, {f.detail}</title>
          </circle>
        {/if}
      {/each}
    </svg>
    <div class="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
      {#each Object.entries(COLORS) as [role, color] (role)}
        <span class="flex items-center gap-1">
          <span class="inline-block size-2 rounded-full" style:background={color}></span>{role}
        </span>
      {/each}
      <span>grey: other rows</span>
    </div>
  </figure>

  <figure class="flex flex-col gap-2">
    <figcaption class="flex flex-wrap items-center gap-2 text-xs">
      <span class="text-muted-foreground">Frame</span>
      <Button size="sm" variant="outline" onclick={() => (at = Math.max(0, at - 1))}>←</Button>
      <input
        type="range"
        min="0"
        max={frames.length - 1}
        bind:value={at}
        class="min-w-32 flex-1"
        aria-label="Frame"
      />
      <Button size="sm" variant="outline" onclick={() => (at = Math.min(frames.length - 1, at + 1))}
        >→</Button
      >
      <span class="tabular-nums">{at + 1}/{frames.length} · {Math.round(frame?.t ?? 0)} ms</span>
    </figcaption>
    {#if frame}
      <svg
        viewBox="{area.x} {area.y} {area.w} {area.h}"
        width={area.w * scale}
        height={area.h * scale}
        class="bg-muted/40 max-w-full self-start rounded-md"
        data-testid="motion-wireframe"
      >
        {#each Object.entries(frame.boxes) as [key, b] (key)}
          {@const { role, task } = splitKey(key)}
          <rect
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            fill={focused(task) ? COLORS[role] : 'currentColor'}
            fill-opacity={(focused(task) ? 0.18 : 0.04) * b.o}
            stroke={focused(task) ? COLORS[role] : 'currentColor'}
            stroke-opacity={(focused(task) ? 0.9 : 0.25) * b.o}
            vector-effect="non-scaling-stroke"
          >
            <title
              >{key} · {Math.round(b.x)},{Math.round(b.y)}
              {Math.round(b.w)}×{Math.round(b.h)} · opacity {b.o.toFixed(2)}</title
            >
          </rect>
        {/each}
        {#each findingsHere as f, i (i)}
          {@const b = frame.boxes[f.key] ?? frames[at - 1]?.boxes[f.key]}
          {#if b}
            <rect
              x={b.x - 2}
              y={b.y - 2}
              width={b.w + 4}
              height={b.h + 4}
              fill="none"
              stroke="var(--color-red-500)"
              stroke-width="2"
              vector-effect="non-scaling-stroke"
            />
          {/if}
        {/each}
      </svg>
    {/if}
  </figure>

  <div>
    <Button size="sm" variant="outline" onclick={copy}>Copy as JSON</Button>
  </div>
</div>
