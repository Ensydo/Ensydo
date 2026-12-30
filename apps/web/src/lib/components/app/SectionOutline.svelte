<script lang="ts">
  import { glideScroll } from '#lib/scroll-motion.svelte.js';
  import { colorHeading } from '#lib/lists.js';
  import { m } from '#lib/i18n.js';
  import { listChrome } from '#lib/list-chrome.svelte.js';
  import { OUTLINE, outlineForm, sectionInView, shortName } from '#lib/section-outline.js';
  import { viewInset } from '#lib/glass.js';
  import { THRESHOLD } from '#lib/islands.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * A list's sections as an outline in the margin at its left (desktop; B6UPcQs4): their names
   * while the margin has the room, short ticks while it has less (the names come on hover), nothing
   * while it has none (lib/section-outline.ts). It starts level with the sections and sticks at
   * the list's top as they scroll by, taking no room in the list. The section in view takes the
   * list's colour; a click glides the list there. The header names the section in view while the
   * outline doesn't (listChrome). Phones show no outline, only the header's.
   */
  let {
    sections,
    tint,
    scroller,
    phone = false,
  }: {
    sections: { id: string; name: string }[];
    /** The list's colour, as its headings have it */
    tint: string | null;
    /** The list's scroller */
    scroller: HTMLElement | undefined;
    /** On a phone: no outline, whatever the room (the header names the section) */
    phone?: boolean;
  } = $props();

  /** A section counts as in view once its heading is this far down the list (px) */
  const LINE = 24;
  /** Room left above a section's heading after a jump (px) */
  const ABOVE = 8;
  /**
   * Phones: the pill's row naming the section (islands.css --island-section-h, C3b): a section
   * counts once its heading is under that, and a jump leaves its heading below it.
   */
  const ROW = $derived(phone ? 40 : 0);
  const line = $derived(phone ? ROW + ABOVE + 2 : LINE);

  let anchor = $state<HTMLElement>();
  /** The margin beside the list: from the pane's edge to where the list's content starts (px) */
  let room = $state(0);
  /**
   * How far down from the list's sections the outline starts (px), so it lines up with the first
   * heading (RI8CBGaz): names on its baseline, ticks the first one at the middle of
   * its capitals
   */
  let lineUp = $state(0);
  let nav = $state<HTMLElement>();
  let current = $state<string | null>(null);
  let past = $state(false);
  /** Some section's heading is off screen (else the outline has nothing to add) */
  let offscreen = $state(true);
  /** Jumping there: marked at once, not every section scrolled past on the way. */
  let target: string | null = null;
  /** Our glide to a section is running */
  let gliding = false;

  const { data } = getWorkspace();

  // In the room the list leaves beside it (centred in the islands' layout too: back, SIUCvLNl,
  // after BOuZt1bm took it out); without that room the header names the section.
  const form = $derived(phone ? 'none' : outlineForm(room, sections.length));
  const size = $derived(form === 'ticks' ? OUTLINE.ticks : OUTLINE.names);
  const colour = $derived((tint && colorHeading(tint)) || 'text-foreground');
  const nameOf = (s: { name: string }) => s.name || m.untitled();
  // A section's part of the list (Completed: its heading, DoneSection).
  const groupOf = (id: string) =>
    scroller?.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(id)}"]`);

  $effect(() => {
    const el = scroller;
    const a = anchor;
    if (!el || !a) return;
    const measure = () => {
      room = Math.round(a.getBoundingClientRect().left - el.getBoundingClientRect().left);
    };
    measure();
    const ro = new ResizeObserver(measure);
    // Its outer box: narrower, its margins shrink while its content keeps the list's width.
    ro.observe(el, { box: 'border-box' });
    ro.observe(a);
    return () => ro.disconnect();
  });

  let canvas: HTMLCanvasElement | undefined;
  /** Where an element's (one line of) text sits on its baseline, from its font's metrics */
  function baseline(el: HTMLElement) {
    const cs = getComputedStyle(el);
    const ctx = (canvas ??= document.createElement('canvas')).getContext('2d');
    const r = el.getBoundingClientRect();
    if (!ctx) return r.bottom;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = ctx.measureText('Hg');
    const [up, down] = [m.fontBoundingBoxAscent, m.fontBoundingBoxDescent];
    return r.top + (r.height - up - down) / 2 + up;
  }

  $effect(() => {
    const id = sections[0]?.id;
    const pitch = size.pitch;
    const names = form === 'names';
    const group = id ? groupOf(id) : undefined;
    const outline = nav;
    if (!group || !outline) return;
    const measure = () => {
      const heading = group.querySelector<HTMLElement>('[data-testid=section-name]');
      if (!heading) return;
      const top = group.getBoundingClientRect().top;
      const line = baseline(heading) - top;
      const first = outline.querySelector<HTMLElement>('[data-outline-id] span');
      if (names && first) {
        // (Where the name's baseline is in the outline, wherever the outline is now.)
        const own = baseline(first) - outline.getBoundingClientRect().top;
        lineUp = Math.round(line - own);
      } else {
        // The middle of the capitals: about a third of the text's size above its baseline.
        const middle = line - 0.35 * parseFloat(getComputedStyle(heading).fontSize);
        lineUp = Math.round(middle - pitch / 2);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(group);
    ro.observe(outline);
    return () => ro.disconnect();
  });

  function look() {
    if (!scroller) return;
    const box = scroller.getBoundingClientRect();
    // (From where the view starts: below the glass header, lib/glass.ts.)
    const from = box.top + viewInset(scroller);
    const tops = sections.flatMap((s) => {
      const top = groupOf(s.id)?.getBoundingClientRect().top;
      return top === undefined ? [] : [{ id: s.id, top: top - from }];
    });
    const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    current = target ?? sectionInView(tops, line, { atEnd, half: box.height / 2 });
    // (On a phone, only once the pill is there: a list that starts with a section has its heading
    // under the pill's line at rest, where the header has no pill yet: lib/islands.ts.)
    past = phone
      ? scroller.scrollTop > THRESHOLD && (tops[0]?.top ?? 0) < line
      : (tops[0]?.top ?? 0) < 0;
    const to = box.bottom;
    offscreen = sections.some((s) => {
      const g = groupOf(s.id);
      const h = g?.querySelector<HTMLElement>('[data-section-heading]') ?? g;
      if (!h) return false;
      const r = h.getBoundingClientRect();
      return r.bottom <= from || r.top >= to;
    });
  }

  $effect(() => {
    const el = scroller;
    void sections;
    if (!el) return;
    let frame = 0;
    const update = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        look();
      });
    };
    const done = () => {
      // (Our scroll ends a scroll on every frame; its own end counts.)
      if (gliding) return;
      target = null;
      update();
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    el.addEventListener('scrollend', done);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    // (The list's content growing or shrinking moves headings too, with no scroll: rows still
    // being built, a section folded. Each part of the list: none of them holds the others.)
    for (const part of el.children) ro.observe(part);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', update);
      el.removeEventListener('scrollend', done);
      ro.disconnect();
    };
  });

  function jump(id: string) {
    const group = groupOf(id);
    if (!scroller || !group) return;
    const list = scroller;
    const top = () =>
      Math.max(
        0,
        group.getBoundingClientRect().top -
          list.getBoundingClientRect().top -
          viewInset(list) +
          list.scrollTop -
          ROW -
          ABOVE,
      );
    // Past the rows built so far (right after the list opened): all of them first (7wryKdl6).
    data.rowsTo(list, top());
    // Already there: no scroll, so no scrollend.
    if (Math.abs(top() - list.scrollTop) > 1) target = id;
    current = id;
    // Our glide, which says when it's there; measured again on every frame, as the rows on the
    // way grow from their placeholder's height (content-visibility, 8qlEJrtB).
    gliding = true;
    void glideScroll(list, () => ({ top: top() })).then(() => {
      gliding = false;
      target = null;
      current = id;
    });
  }

  // What the header shows while the outline doesn't name the section.
  $effect(() => {
    listChrome.sections = sections;
    listChrome.form = form;
    listChrome.current = current;
    listChrome.past = past;
  });
  $effect(() => {
    listChrome.jump = jump;
    return () => {
      listChrome.jump = null;
      listChrome.sections = [];
      listChrome.form = 'none';
      listChrome.current = null;
      listChrome.past = false;
    };
  });
</script>

<!-- No room of its own: it sticks at the list's top as the sections scroll by, with the outline out
     in the margin left of it. (Stuck, still 0.75rem down:
     its own lineUp taken off.) -->
<!-- Over the sections (5), under the glass header (glass.css) -->
<!-- eslint-disable ensydo-style/tokens -->
<div
  bind:this={anchor}
  class="pointer-events-none sticky z-[7] h-0"
  style:top="calc(0.75rem - {lineUp}px)"
  data-testid="section-outline-anchor"
>
  <!-- eslint-enable ensydo-style/tokens -->
  {#if form !== 'none' && offscreen}
    <nav
      bind:this={nav}
      class="group/outline pointer-events-auto absolute"
      style:top="{lineUp}px"
      style:right="calc(100% + {size.gap}px)"
      aria-label={m.sections_nav()}
      data-testid="section-outline"
      data-form={form}
    >
      <div class="flex flex-col items-stretch" style:width="{size.width}px">
        {#each sections as s (s.id)}
          {@const name = nameOf(s)}
          {@const short = shortName(name)}
          <button
            type="button"
            class={[
              'focus-ring flex items-center justify-end rounded-sm transition-colors',
              current === s.id
                ? colour
                : form === 'ticks'
                  ? 'text-subtle-foreground hover:text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
            ]}
            style:height="{size.pitch}px"
            aria-current={current === s.id ? 'location' : undefined}
            aria-label={form === 'ticks' ? name : undefined}
            title={form === 'names' && short !== name ? name : undefined}
            data-outline-id={s.id}
            onclick={() => jump(s.id)}
          >
            {#if form === 'names'}
              <span
                class={[
                  'truncate text-end text-meta leading-[1.0625rem]',
                  current === s.id && 'font-medium',
                ]}>{short}</span
              >
            {:else}
              <span
                class={['h-0.5 rounded-full bg-current', current === s.id ? 'w-5' : 'w-3']}
                aria-hidden="true"
              ></span>
            {/if}
          </button>
        {/each}
      </div>
      {#if form === 'ticks'}
        <!-- Ticks: their names beside them on hover, over the list (its room between them keeps
             the hover), the first on the first tick (-top-1.5: the box's padding). -->
        <div
          class="absolute start-full -top-1.5 hidden ps-2.5 group-focus-within/outline:block group-hover/outline:block"
          data-testid="section-outline-names"
        >
          <div
            class="surface-float flex flex-col px-3 py-1.5"
            style:width="{OUTLINE.names.width + 24}px"
          >
            {#each sections as s (s.id)}
              {@const name = nameOf(s)}
              <button
                type="button"
                tabindex={-1}
                class={[
                  'truncate text-start text-meta leading-[1.0625rem] outline-none transition-colors',
                  current === s.id
                    ? [colour, 'font-medium']
                    : 'text-muted-foreground hover:text-foreground',
                ]}
                style:height="{OUTLINE.names.pitch}px"
                title={shortName(name) !== name ? name : undefined}
                onclick={() => jump(s.id)}>{shortName(name)}</button
              >
            {/each}
          </div>
        </div>
      {/if}
    </nav>
  {/if}
</div>
