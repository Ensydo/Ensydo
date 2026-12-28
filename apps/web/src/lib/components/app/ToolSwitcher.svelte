<script lang="ts">
  import { flushSync, untrack } from 'svelte';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { toolSegment, toolTrack } from '#lib/components/ui/tool-segment/look.js';
  import { toolIcons } from '#lib/tool-segments.js';
  import { inApp } from '#lib/link.js';
  import { tip } from '#lib/tip.js';
  import { MOTION, reducedMotion } from '#lib/motion/tokens.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { play } from '#lib/motion/runtime/play.js';
  import type { Tool } from '#lib/workspace/navigation.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * Tasks · Habits · Calendar: the desktop sidebar's head (SidebarHead) as a track, the current
   * one raised; the links are real ones (they open in a new tab too). (Phones: Browse's row,
   * BrowseRow.)
   */
  const { nav } = getWorkspace();

  /** A tool's link (a real one: it opens in a new tab too) */
  const linkTo = (t: Tool) => ({
    href: nav.href(nav.toolView(t)),
    draggable: false,
    onclick: inApp(() => nav.selectTool(t)),
  });

  const tools: { id: Tool; label: () => string; Icon: (typeof toolIcons)[Tool] }[] = [
    { id: 'tasks', label: m.tool_lists, Icon: toolIcons.tasks },
    { id: 'habits', label: m.view_habits, Icon: toolIcons.habits },
    { id: 'calendar', label: m.tool_calendar, Icon: toolIcons.calendar },
  ];

  /**
   * The desktop switcher (MrRTWvmA): only the current
   * tool shows its name, the others are icons, so a long German name fits. Today's track and chip
   * (in dark the sheet's colour: redesign.css), only the current icon in the brand's colour.
   */
  /**
   * Its columns: the current one two parts, each other one part (
   * the others were too small as plain icons), so where each icon sits depends only on which tool
   * is open, never on a name's length: the ones at the ends never move.
   */
  const column = (on: boolean) => (on ? 'minmax(0, 2fr)' : 'minmax(0, 1fr)');
  let pickEl = $state<HTMLElement>();
  /**
   * The tool the desktop switcher shows: the open one, a frame after the page has changed to it
   * when it glides there. The page a tool opens takes a while to build; measured in the same
   * task, the switcher laid all of it out before its first frame (TcoZlWCe). A frame later only
   * the switcher's change is laid out, and the glide starts from where it's still drawn.
   */
  let drawn = $state(untrack(() => nav.tool));
  let frame = 0;
  const at = (el: Element | null) => el?.getBoundingClientRect();
  /** Where every tool's link and icon is drawn now */
  const places = (track: HTMLElement) => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a snapshot, never rendered
    const was = new Map<string, { link: DOMRect; icon: DOMRect }>();
    for (const a of track.querySelectorAll<HTMLElement>('[data-tool-link]'))
      was.set(a.dataset.testid!, {
        link: at(a)!,
        icon: at(a.querySelector('[data-tool-icon]'))!,
      });
    return was;
  };
  $effect(() => {
    const next = nav.tool;
    cancelAnimationFrame(frame);
    const prev = untrack(() => drawn);
    if (prev === next) return;
    if (!pickEl || reducedMotion()) {
      drawn = next;
      return;
    }
    // (Two frames: the first one's callbacks still come before the new page is laid out)
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const track = pickEl;
        if (!track) return void (drawn = next);
        const was = places(track);
        drawn = next;
        flushSync();
        glideTools(track, was, `tool-${prev}`, `tool-${next}`);
      });
    });
  });
  $effect(() => () => cancelAnimationFrame(frame));

  function glideTools(
    track: HTMLElement,
    was: Map<string, { link: DOMRect; icon: DOMRect }>,
    prevId: string,
    nextId: string,
  ) {
    const link = (id: string) => track.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const next = link(nextId);
    const from = was.get(prevId)?.link;
    if (!next || !from) return;
    const to = next.getBoundingClientRect();
    const box = track.getBoundingClientRect();
    const opts = { duration: MOTION.move, delay: 0, curve: CURVES.out };

    // The chip: one box over both places, cut by a clip from the old one to the new one (a clip,
    // not a scale, so its corners stay round); the new choice's own fill hidden meanwhile
    const s = getComputedStyle(next);
    const r = parseFloat(s.borderTopLeftRadius) || 0;
    const pad = 2; // room for its shadow
    const left = Math.min(from.left, to.left) - box.left - track.clientLeft - pad;
    const right = Math.max(from.right, to.right) - box.left - track.clientLeft + pad;
    const top = to.top - box.top - track.clientTop - pad;
    const w = right - left;
    const h = to.height + 2 * pad;
    const inset = (b: DOMRect) => ({
      top: pad - 1,
      bottom: pad - 1,
      left: b.left - box.left - track.clientLeft - left - 1,
      right: right - (b.right - box.left - track.clientLeft) - 1,
      r: r + 1,
    });
    track.querySelector('[data-tool-thumb]')?.remove();
    const thumb = document.createElement('span');
    thumb.dataset.toolThumb = '';
    thumb.setAttribute('aria-hidden', 'true');
    Object.assign(thumb.style, {
      position: 'absolute',
      zIndex: '-1',
      pointerEvents: 'none',
      left: `${left}px`,
      top: `${top}px`,
      width: `${w}px`,
      height: `${h}px`,
      padding: `${pad}px`,
      boxSizing: 'border-box',
    });
    const fill = document.createElement('span');
    Object.assign(fill.style, {
      display: 'block',
      width: '100%',
      height: '100%',
      borderRadius: `${r}px`,
      background: s.backgroundColor,
      boxShadow: s.boxShadow,
    });
    thumb.append(fill);
    track.prepend(thumb);
    next.style.setProperty('background', 'transparent', 'important');
    next.style.setProperty('box-shadow', 'none', 'important');
    const chip = play(thumb, {
      key: 'tool-thumb',
      kind: 'pose',
      from: { ...REST, clip: inset(from) },
      to: { ...REST, clip: inset(to) },
      ...opts,
    });
    void chip.finished.then(() => {
      thumb.remove();
      next.style.removeProperty('background');
      next.style.removeProperty('box-shadow');
    });

    // The icons: from where they were to where they are now (the ones at the ends don't move);
    // the new name travels with its icon, fading in, so the icon never crosses it
    let shift = 0;
    for (const a of track.querySelectorAll<HTMLElement>('[data-tool-link]')) {
      const icon = a.querySelector<HTMLElement>('[data-tool-icon]');
      const old = was.get(a.dataset.testid!)?.icon;
      if (!icon || !old) continue;
      const dx = old.left - icon.getBoundingClientRect().left;
      if (a === next) shift = dx;
      if (Math.abs(dx) < 0.5) continue;
      play(icon, { key: 'tool-icon', kind: 'move', from: { ...REST, tx: dx }, to: REST, ...opts });
    }
    const label = next.querySelector<HTMLElement>('[data-tool-label]');
    if (label)
      play(label, {
        key: 'tool-label',
        kind: 'enter',
        from: { ...REST, tx: shift, opacity: 0 },
        to: REST,
        ...opts,
        fade: { curve: CURVES.out, duration: MOTION.move * 0.75, delay: MOTION.move * 0.25 },
      });
  }
</script>

<nav
  bind:this={pickEl}
  class={cn(toolTrack, 'relative isolate grid gap-0.5')}
  style:grid-template-columns={tools.map((t) => column(t.id === drawn)).join(' ')}
  data-tool-track
  aria-label={m.tools()}
  data-testid="tools"
>
  {#each tools as t (t.id)}
    {@const on = drawn === t.id}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by nav.href -->
    <a
      class={cn(toolSegment(on), 'h-[34px] gap-1.5 px-2 text-sm', on && 'text-foreground')}
      {...linkTo(t.id)}
      {...on ? {} : tip(t.label(), undefined, 'bottom')}
      aria-label={on ? undefined : t.label()}
      aria-current={on ? 'page' : undefined}
      data-tool-link
      data-testid="tool-{t.id}"
    >
      <t.Icon class={cn('size-4 shrink-0', on && 'text-primary-text')} data-tool-icon />
      {#if on}<span class="truncate" data-tool-label>{t.label()}</span>{/if}
    </a>
  {/each}
</nav>
