<script lang="ts">
  import { named } from '#lib/named.js';
  import { isLeaving, ticked } from '#lib/motion.svelte.js';
  import { tick, untrack } from 'svelte';
  import ProgressRing from './ProgressRing.svelte';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { readThenWrite } from '#lib/frame-batch.js';
  import { openTitle } from '#lib/task-title.js';
  import { tip } from '#lib/tip.js';
  import { TASK_CHECKBOX, WONTDO_TITLE } from '#lib/checkbox.js';
  import { m } from '#lib/i18n.js';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import X from '@lucide/svelte/icons/x';
  import CornerLeftUp from '@lucide/svelte/icons/corner-left-up';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import RichTitle from './RichTitle.svelte';
  import FieldMarks from './FieldMarks.svelte';
  import LinkMenu from './LinkMenu.svelte';
  import { openLink } from '#lib/open.js';
  import { app } from '#lib/app.svelte.js';
  import TagEditor from './TagEditor.svelte';
  import TaskActivity from './TaskActivity.svelte';
  import NoteMark from './NoteMark.svelte';
  import { cn } from '#lib/utils.js';
  import { formatDateTime } from '#lib/format.svelte.js';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import TaskDetailContent from './TaskDetailContent.svelte';
  import TaskDetailFooter from './TaskDetailFooter.svelte';
  import TaskDetailSheets from './TaskDetailSheets.svelte';
  import { detailProps, type TaskDetailProps } from '#lib/task-detail/props.js';
  import { detailState } from '#lib/task-detail/state.svelte.js';
  import { oneLine } from '#lib/one-line.js';
  import { createEditBuffer } from '#lib/task-detail/edit-buffer.svelte.js';
  import { detailTitle } from '#lib/task-detail/title.svelte.js';
  import { checklistMode } from '#lib/task-detail/checklist.svelte.js';
  import { taskKeyAction } from '#lib/task-menu-model.js';
  import type { TaskKey } from '#lib/task-keys.js';
  import { detailMenu } from '#lib/task-detail/menu-model.js';
  import { offsetHeight } from '#lib/observed-size.js';
  import { stickTitle } from '#lib/stick-title.js';

  let props: TaskDetailProps = $props();
  // The props object itself, read through (not a value taken once).
  // svelte-ignore state_referenced_locally
  const p = detailProps(props);
  // Its parts, in lib/task-detail: what it shows and which menus are open (state), the typed
  // title and description (edit-buffer), the title's field (title) and checklist mode
  // (checklist). Made in this order, so their effects run in the order they had here (only the
  // title's link menu now resets after the buffer's effects: they touch nothing of each other's);
  // the edit buffer reads checklist mode's `stale` only once a description comes in.
  const d = detailState(p);
  const edit = createEditBuffer(p, (text) => checklist.stale(text));
  const titleEdit = detailTitle(p, d, edit);
  const checklist = checklistMode(p, d, edit);
  /** What opened the tag popover: the footer's tag button, else the ⋯ button (the menu's gone) */
  const tagsAnchor = () => {
    const shown = (id: string) =>
      [...(d.root?.querySelectorAll(`[data-testid="${id}"]`) ?? [])].find(
        (e) => (e as HTMLElement).offsetParent,
      );
    return shown('quick-tags') ?? shown('detail-more') ?? d.root ?? null;
  };
  /** The task last seen here out of the trash */
  let seen = '';
  /**
   * It's in the trash (its link, or Forward, opened it again), and says so (wfgdxuBA). Not while
   * its details close as it's deleted here.
   */
  const inTrash = $derived.by(() => {
    const { id, deletedAt } = p.task;
    if (!deletedAt) seen = id;
    return !!deletedAt && !(seen === id && isLeaving(id));
  });
  /**
   * The title sticks at the top of what scrolls once it's scrolled (a card in place, phones and
   * desktop, the side panel, the phone's sheet), cut to its first line, the rest going under what
   * scrolls up (stick-title.ts). Not in a new task's phone sheet, whose title is all it has.
   */
  const titleSticks = $derived(!(p.touch && p.draft));
  const sticky = stickTitle();
  /** Phones: the bottom row's height, what scrolls running on under it (0 for a draft's) */
  let footHeight = $state(0);
  const underFoot = $derived(p.draft ? 0 : footHeight);
  /**
   * Where what scrolls fades out under the bottom row. Under a line of what's set on the task (it
   * stands over the band): gone a bit into that line, fading in over the length above it, nothing
   * of the text left where it's gone. Else at the band's top, a shorter fade, a quarter of the
   * text left over the band, so it reads as going on under it (fIfRS3I6).
   */
  const FOOT_FADE = {
    propsInto: 8,
    propsLen: 40,
    bandLen: 30,
    /** What's left of the text over the band, % */
    floor: 25,
  };
  /**
   * Phones: where what scrolls fades out under the bottom row, px up from the scroller's end: clear
   * below `clear`, fading over `fade` above it (FOOT_FADE); no band (a new task's): the buttons'
   * middle.
   */
  let footFade = $state<{ clear: number; fade: number; props?: boolean } | null>(null);
  /** …and hidden outright under the band, px up from the scroller's end: what's left of the text
   * (the floor) is above it only, the band never see-through */
  let footHide = $state(0);
  const footClear = $derived(footFade?.clear ?? underFoot / 2);
  const fadeFloor = $derived(footFade?.props ? undefined : `rgb(0 0 0 / ${FOOT_FADE.floor}%)`);
  const footFadeSize = $derived(footFade ? `${footFade.fade}px` : `${underFoot / 2}px + 1.25rem`);
  /** What's set on the task on its line over the bottom row (`foot`), and the band's top */
  function footLines(foot: Element, buttonsTop: number) {
    const above = [
      ...foot.querySelectorAll('[data-testid="detail-chips"] > *, [data-testid="detail-place"]'),
    ]
      .map((c) => c.getBoundingClientRect())
      .filter((r) => r.height && r.bottom <= buttonsTop + 4);
    const band = foot.querySelector('[data-place-band]');
    return {
      line: above.length ? Math.min(...above.map((r) => r.top)) : null,
      band: band ? band.getBoundingClientRect().top : null,
    };
  }
  /** The phone card's bottom row over what scrolls: where what scrolls fades and ends under it */
  function footOver(el: HTMLElement) {
    /** Reads where the row is, and returns what it writes from that */
    const look = () => {
      // (From where what scrolls ends, which is a gap above the row's own bottom.)
      const cut = el.parentElement?.querySelector('[data-scroll-cut]');
      const bottom = (cut ?? el).getBoundingClientRect().bottom;
      const buttons = el.querySelector('[data-quick-actions], [data-testid="detail-save"]');
      const top = buttons?.getBoundingClientRect().top ?? bottom;
      const { line, band } = footLines(el, top);
      const barEnd = scrollbarEnd(
        el.parentElement?.querySelector('[data-testid="inline-scroll"]'),
        [band ?? top, ...(line === null ? [] : [line])],
      );
      // (A local first: read back from its state, this would run itself again, on and on.)
      let hide = band === null ? 0 : Math.max(0, bottom - band);
      let fade: typeof footFade = null;
      if (line !== null) {
        // (That line is the bottom row's top: nothing of the text under it either, from a bit
        // into it on.)
        const clear = bottom - line - FOOT_FADE.propsInto;
        hide = Math.max(hide, clear);
        fade = { clear, fade: FOOT_FADE.propsLen, props: true };
      } else if (band !== null) fade = { clear: bottom - band, fade: FOOT_FADE.bandLen };
      return () => {
        barEnd?.();
        const was = untrack(() => footFade);
        if (fade?.clear !== was?.clear || fade?.fade !== was?.fade || fade?.props !== was?.props)
          footFade = fade;
        footHide = hide;
      };
    };
    // Read with the page's other measurers, then written (frame-batch.ts): each reading after
    // another had written restyled what that write changed, a few times over in the frame a card
    // opens in. (Not in the tap that builds it: its first callback, once it's laid out.)
    let job: (() => void) | null = null;
    const ro = new ResizeObserver(() => {
      job ??= readThenWrite(() => {
        job = null;
        return look();
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      job?.();
    };
  }
  /**
   * The scrollbar of what scrolls ends above the bottom row (its band, the line over it), which
   * what scrolls runs on under: `--scrollbar-end` on the scroller (layout.css for a mouse's bar,
   * TouchScrollbar for a phone's thumb). Reads, and returns what writes it.
   */
  function scrollbarEnd(scroller: Element | null | undefined, tops: number[]) {
    if (!(scroller instanceof HTMLElement)) return null;
    const end = `${Math.round(Math.max(0, scroller.getBoundingClientRect().bottom - Math.min(...tops)))}px`;
    return () => {
      if (scroller.style.getPropertyValue('--scrollbar-end') === end) return;
      scroller.style.setProperty('--scrollbar-end', end);
      // (Not for the scrollers in it: layout.css)
      scroller.toggleAttribute('data-scrollbar-end', true);
    };
  }
  /**
   * Where the bottom row is below what scrolls (desktop's card and side panel, the phone's sheet),
   * what scrolls reaches down to its line (what's set on the task, else the band's top) and fades
   * out there as the phone's card's does (FOOT_FADE): not a gap above the line.
   */
  function reachFoot(el: HTMLElement) {
    // (Phones: the card has its own, under its bottom row; a new task's sheet sticks its row)
    if (p.touch && (p.inline || p.draft)) return;
    const look = () => {
      const foot = el.nextElementSibling;
      if (!foot) return;
      const buttons = foot.querySelector('[data-quick-actions], [data-testid="detail-save"]');
      const top = buttons?.getBoundingClientRect().top ?? Infinity;
      const lines = footLines(foot, top);
      const barEnd = scrollbarEnd(el, [
        lines.band ?? foot.getBoundingClientRect().top,
        ...(lines.line === null ? [] : [lines.line]),
      ]);
      const props = lines.line !== null;
      const line = props ? lines.line! + FOOT_FADE.propsInto : lines.band;
      if (line === null) return barEnd?.();
      // (Its own bottom without what it was moved by: from the reach it had)
      const was = parseFloat(el.style.getPropertyValue('--foot-reach')) || 0;
      const own = el.getBoundingClientRect().bottom - was;
      const footStatic = getComputedStyle(foot).position === 'static';
      // (All read by now, then written: it runs as the card is built, and each read after a write
      // restyled what scrolls again, in the tap that opens it, aKZOf0oA.)
      barEnd?.();
      const reach = Math.max(0, line - own);
      el.style.setProperty('--foot-reach', `${reach}px`);
      el.style.marginBottom = `-${reach}px`;
      el.style.paddingBottom = `${reach}px`;
      // (A line above its own end: faded out there, from that line down, its box as it was.)
      if (line < own) el.style.setProperty('--fade-bottom-clear', `${own - line}px`);
      else el.style.removeProperty('--fade-bottom-clear');
      el.style.setProperty('--fade-size', `${props ? FOOT_FADE.propsLen : FOOT_FADE.bandLen}px`);
      el.style.setProperty(
        '--fade-bottom-floor',
        props ? 'transparent' : `rgb(0 0 0 / ${FOOT_FADE.floor}%)`,
      );
      // (Over what scrolls, so what reaches under it is under it, to see and to tap.)
      if (footStatic) {
        (foot as HTMLElement).style.position = 'relative';
        (foot as HTMLElement).style.zIndex = '1';
      }
      // (The phone's sheet: its row is solid, as it stays over what scrolls half open; only
      // from the line down, so the fade above it shows, not its own short one: islands.css.)
      if (p.touch && foot instanceof HTMLElement) {
        foot.style.removeProperty('background');
        const solid = getComputedStyle(foot).backgroundColor;
        const at = line - foot.getBoundingClientRect().top;
        foot.style.setProperty(
          'background',
          `linear-gradient(to bottom, transparent ${at}px, ${solid} ${at}px)`,
          'important',
        );
        foot.dataset.footReach = '';
      }
    };
    look();
    // (A frame on, once however many changes came; not after it's gone, which put back what the
    // cleanup below took off.)
    let frame = 0;
    const ro = new ResizeObserver(() => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        look();
      });
    });
    ro.observe(el);
    const foot = el.nextElementSibling;
    if (foot) ro.observe(foot);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      for (const k of ['--foot-reach', '--fade-bottom-clear', '--fade-size', '--fade-bottom-floor'])
        el.style.removeProperty(k);
      el.style.marginBottom = el.style.paddingBottom = '';
      if (foot instanceof HTMLElement) {
        for (const k of ['position', 'z-index', 'background']) foot.style.removeProperty(k);
        delete foot.dataset.footReach;
      }
    };
  }

  // A row menu's Add tile opened it, or its key was pressed (xwLID0Cr): that entry runs once
  // it's here, as its ⋯ menu's.
  $effect(() => {
    // (No workspace: a shared link's read-only page.)
    const start = p.warm || !d.ws ? null : d.ws.sel.startPart;
    if (!start || start.id !== p.task.id) return;
    untrack(() => {
      d.ws.sel.startPart = null;
      // Only what was asked just now (not a Delete pressed long ago, meeting these details
      // later), and not on a task only to read.
      if (!p.readonly && performance.now() - start.at < 2000) void startPart(start.part);
    });
  });
  async function startPart(part: TaskKey) {
    await tick();
    // Its comments and fields are made with it: once they're there.
    await new Promise((resolve) => setTimeout(resolve, 60));
    taskKeyAction(detailMenu(p, d, edit, checklist, p.touch), part)?.();
  }
</script>

<!-- The title; with links in it, edited as it's shown (a link stays its text, changed in its menu). -->
{#snippet banner(
  testid: string,
  Icon: typeof Trash2,
  text: string,
  action: { icon: typeof Trash2; label: string; do?: () => void },
)}
  <div
    class="bg-fill-quiet text-muted-foreground flex items-center gap-2 rounded-control ps-3 pe-1 text-sm"
    data-testid={testid}
  >
    <Icon class="size-4 shrink-0" />
    <span class="min-w-0 flex-1 py-1.5">{text}</span>
    {#if !p.readonly && action.do}
      <Button variant="ghost" size="sm" ink onclick={action.do}>
        <action.icon />
        {action.label}
      </Button>
    {/if}
  </div>
{/snippet}

{#snippet titleField(size: string)}
  {#if p.readonly}
    <!-- Only to read (a read-only link): the title as text, as it's shown elsewhere. -->
    <h2
      class="shrink-0 wrap-anywhere whitespace-pre-wrap {size}"
      data-testid="detail-title"
      data-detail-title
    >
      {p.task.title || m.untitled()}
    </h2>
  {:else if titleEdit.richTitle}
    <RichTitle
      bind:value={edit.title}
      bind:el={titleEdit.titleRich}
      class="shrink-0 cursor-text break-words {size}"
      aria-label={m.title()}
      enterkeyhint={p.draft ? 'send' : undefined}
      data-testid="detail-title"
      data-detail-title
      onlink={(part, at, hover) => (titleEdit.titleLinkAt = { part, at, hover })}
      onopen={() => (titleEdit.titleLinkAt = null)}
      oninput={() => edit.queue({ title: edit.title })}
      onfocus={titleEdit.titleFocused}
      onblur={titleEdit.titleLeft}
      onkeydown={titleEdit.titleKeys}
    />
    {#if titleEdit.titleLinkAt}
      {#key titleEdit.titleLinkAt}
        <LinkMenu
          href={titleEdit.titleLinkAt.part.href}
          text={titleEdit.titleLinkAt.part.text}
          at={titleEdit.titleLinkAt.at}
          hover={titleEdit.titleLinkAt.hover}
          onopen={() => {
            const { href } = titleEdit.titleLinkAt!.part;
            titleEdit.titleLinkAt = null;
            void openLink(href);
          }}
          onsave={(text, href) => titleEdit.setTitleLink(text, href)}
          onremove={() => titleEdit.setTitleLink(titleEdit.titleLinkAt!.part.text)}
          onclose={() => (titleEdit.titleLinkAt = null)}
        />
      {/key}
    {/if}
  {:else}
    <!-- Wraps like the title shown elsewhere; still one line (Enter finishes, breaks become spaces).
         shrink-0: in the sheet's scrolling column a long description squeezed it to nothing (a
         textarea scrolls, so it has no minimum height as a flex item). -->
    {#if p.marks}
      <!-- Quick add: the words that set the date marked behind the text. Always wrapped, so the
           field stays the same element when marks appear: swapping it dropped the keyboard's
           word being typed (the "y" of "today"). -->
      <div class="relative grid shrink-0 {size}">
        <FieldMarks
          value={edit.title}
          spans={titleEdit.titleMarks}
          onpick={p.onunmark ? titleEdit.unmark : undefined}
          pickLabel={m.quickadd_keep_text()}
          pickKeys={titleEdit.altEnter}
          class="absolute inset-0 wrap-anywhere whitespace-pre-wrap {p.onunmark ? 'z-10' : ''}"
        />
        {@render titleArea('relative')}
      </div>
      {#if p.onunmark}
        <span id="title-marks-{p.task.id}" class="sr-only"
          >{titleEdit.titleMarks.length
            ? m.quickadd_marked({
                words: titleEdit.titleMarks.map(([s, e]) => edit.title.slice(s, e)).join(', '),
                key: titleEdit.altEnter.join('+'),
              })
            : ''}</span
        >
        <span class="sr-only" aria-live="polite">{titleEdit.unmarked}</span>
      {/if}
    {:else}
      {@render titleArea(size)}
    {/if}
  {/if}
{/snippet}

<!-- The title that sticks at the top of what scrolls, with its backdrop (the card's colour behind
     what shows of it, cut where what scrolls comes under it: moved up, not resized, so nothing's
     laid out as it scrolls) and, stuck, a tap on it writing in it where it is (stick-title.ts
     `focus`). In what sticks. -->
{#snippet stuckTitle(size: string)}
  <div class="stick-back" aria-hidden="true" data-ride-stay></div>
  {@render titleRow(size)}
  <!-- (A tap's only: the title's field is what's focused, by keyboard too.) -->
  <div
    class="stick-tap"
    aria-hidden="true"
    data-testid="card-stuck-title"
    onclick={sticky.focus}
  ></div>
{/snippet}

{#snippet titleArea(cls: string)}
  <textarea
    bind:this={titleEdit.titleInput}
    rows="1"
    class="placeholder:text-muted-foreground data-flash:placeholder:text-destructive placeholder:transition-colors placeholder:duration-(--motion-fade) field-sizing-content shrink-0 resize-none bg-transparent wrap-anywhere outline-none {cls}"
    placeholder={m.title()}
    aria-label={m.title()}
    enterkeyhint={p.draft ? 'send' : undefined}
    aria-describedby={p.onunmark && titleEdit.titleMarks.length
      ? `title-marks-${p.task.id}`
      : undefined}
    data-detail-title
    bind:value={edit.title}
    oninput={() => {
      if (edit.title.includes('\n')) edit.title = oneLine(edit.title);
      edit.queue({ title: edit.title });
    }}
    onfocus={titleEdit.titleFocused}
    onblur={titleEdit.titleLeft}
    onkeydown={titleEdit.titleKeys}></textarea>
{/snippet}

{#snippet checkbox(touch: boolean)}
  {#if p.readonly && !d.note}
    <TaskCheckbox
      mark
      checked={!!p.task.completedAt}
      cancelled={p.task.cancelled}
      data-priority={p.task.priority || undefined}
      class={cn(
        TASK_CHECKBOX,
        touch && 'size-5',
        p.task.priority &&
          !p.task.completedAt &&
          `${d.currentPriority.border} ${d.currentPriority.fill}`,
      )}
    />
  {:else if d.note}
    <NoteMark
      priority={p.task.priority}
      class={touch ? 'size-5' : undefined}
      aria-label={m.note()}
      data-note-icon
    />
  {:else if p.task.cancelled}
    <TaskCheckbox
      checked
      cancelled
      onchange={() => p.ontoggle(false)}
      aria-label={named(m.wontdo_reopen(), p.task.title)}
      class={cn(TASK_CHECKBOX, touch && 'size-5')}
    />
  {:else}
    <!-- Controlled: a repeating task stays open when done (it moves on), so the box must not
         keep its own checked state. -->
    <Checkbox
      bind:checked={() => ticked(p.task), (v) => p.ontoggle(v === true)}
      data-priority={p.task.priority || undefined}
      aria-label={named(p.task.completedAt ? m.mark_not_done() : m.mark_done(), p.task.title)}
      class={cn(
        TASK_CHECKBOX,
        touch && 'size-5',
        p.task.priority &&
          !p.task.completedAt &&
          `${d.currentPriority.border} ${d.currentPriority.fill}`,
      )}
    />
  {/if}
{/snippet}

<!-- ⤢: beside the title at the top right (desktops; a swipe up makes a phone's card full
     screen). -->
{#snippet expandButton(cls: string)}
  {@const expandLabel = p.expanded
    ? m.details_card()
    : p.touch
      ? m.details_expand_sheet()
      : m.details_expand()}
  {#if p.onexpand}
    <Button
      variant="quiet"
      size="icon-sm"
      class={cls}
      aria-label={expandLabel}
      {...tip(expandLabel)}
      data-testid="detail-expand"
      onclick={() => {
        edit.flush();
        p.onexpand!();
      }}
    >
      <!-- A size under ×'s: reaching into its corners, it looked bigger -->
      {#if p.expanded}<Minimize2 class="size-3.5" />{:else}<Maximize2 class="size-3.5" />{/if}
    </Button>
  {/if}
{/snippet}

<!-- ×: closes it (edits are saved as they're made; what's still being typed is saved first) -->
{#snippet closeButton(cls: string)}
  <Button
    variant="quiet"
    size="icon-sm"
    class={cls}
    aria-label={m.close_details()}
    {...tip(m.close_details())}
    data-testid="detail-close"
    onclick={() => {
      edit.flush();
      p.onclose!();
    }}
  >
    <X />
  </Button>
{/snippet}

<!-- Minimize: back into the card in place (the side panel's) -->
{#snippet inlineButton()}
  {#if p.oninline}
    <Button
      variant="quiet"
      size="icon-sm"
      aria-label={p.backToCard ? m.details_card() : m.details_inline()}
      {...tip(p.backToCard ? m.details_card() : m.details_inline())}
      data-testid="detail-inline"
      onclick={() => {
        edit.flush();
        p.oninline!();
      }}
    >
      <Minimize2 class="size-3.5" />
    </Button>
  {/if}
{/snippet}

<!-- The top row, the same everywhere: done or not, the title, and where else it can open. -->
{#snippet titleRow(size: string)}
  {@const cardExpand = !!p.onexpand && !!p.rowTitle && !p.touch}
  <!-- Above the title's first line: the box and the ring sit on it too -->
  {@const titlePad =
    p.rowTitle || !(p.touch || p.inline) ? (p.touch ? 'pt-[5px]' : 'pt-1') : 'pt-0.5'}
  {#if p.parentTask}
    <button
      type="button"
      class="text-muted-foreground hover:text-foreground flex min-w-0 items-center gap-1 self-start text-xs {p.touch
        ? 'ps-8'
        : 'ps-7'}"
      aria-label={m.open_parent()}
      data-testid="parent-task"
      onclick={() => p.onopen?.(p.parentTask!.id)}
    >
      <CornerLeftUp class="size-3.5 shrink-0" />
      <span class="truncate">{p.parentTask.title || m.untitled()}</span>
    </button>
  {/if}
  {#if inTrash}
    {@render banner('trash-banner', Trash2, d.note ? m.note_in_trash() : m.task_in_trash(), {
      icon: Undo2,
      label: m.restore(),
      do: p.onrestore,
    })}
  {/if}
  {#if p.task.cancelled && p.task.completedAt && !p.draft}
    {@render banner(
      'wontdo-banner',
      CircleSlash,
      m.wontdo_at({ when: formatDateTime(new Date(p.task.completedAt)) }),
      { icon: RotateCcw, label: m.wontdo_reopen(), do: () => p.ontoggle(false) },
    )}
  {/if}
  <!-- Box to title as in a row (TaskRow's gap-2.5), so the title opens and closes in place. -->
  <div class="flex items-start gap-2.5">
    <!-- A new task too: one already done can be written down (it goes to Completed once added). -->
    <!-- On the title's first line, whatever its size: a line as high as the title's, as far down
         (a bigger title sat off its box's middle). With its row's title centred on
         the capitals as in the row (ROW_CHECK_LINE), not on the box: that sat a pixel or two low
         (hILmi7XO). At least as high as before, so nothing under it moves. -->
    <div class="flex shrink-0 items-start {titlePad} {p.touch ? 'min-h-8' : 'min-h-7'}">
      <span
        class="flex h-lh items-center {size} {p.rowTitle
          ? p.touch
            ? '-translate-y-[0.5px]'
            : '-translate-y-px'
          : ''}"
        data-detail-title-line
      >
        {@render checkbox(p.touch)}
      </span>
    </div>
    <!-- As its row's (rowTitle): exactly as wide as a row's title in its list (PlaceCard), so it
         wraps the same however wide the card is; less the checklist ring's room when it has one
         (only a title reaching the row's very end wraps differently then). Its first line's middle is the checkbox's (the
         box is 28 px high, 32 on phones; a row's title line 21 px, on phones too; the bigger
         title's 25 and 26 (in place: its row's line, as much bigger as its letters, task-title.ts),
         the desktop panel's 20 like a row's). -->
    <div
      class={cn(
        titlePad,
        p.rowTitle
          ? 'flex-[0_1_calc(var(--row-title-w,100%)-var(--ring-room,0px))] [min-width:calc(var(--row-title-w,0px)-var(--ring-room,0px))]'
          : 'min-w-0 flex-1',
      )}
      style:--ring-room={p.rowTitle && (d.ringed || cardExpand)
        ? `calc(${d.ringed ? (p.touch ? '1.125rem + 0.625rem' : '1rem + 0.625rem') : '0rem'}${cardExpand ? ' + 1.75rem + 0.375rem' : ''})`
        : undefined}
    >
      <!-- Done: muted as in its row, so the two hand over unchanged (JsGUQ2Tr). -->
      {@render titleField(
        `w-full ${size}${p.task.completedAt ? ' text-muted-foreground' : ''}${p.task.cancelled ? ` ${WONTDO_TITLE}` : ''}`,
      )}
    </div>
    {#if d.ringed}
      <!-- How far the checklist is: a small grey ring at the end of the title row (style H,
           TjCIRQjx). On the title's first line. -->
      {@const ticked = p.task.checklist.filter((i) => i.done).length}
      <!-- Placed as the checkbox at the start of the row, so both sit on the title's line. -->
      <span
        class="text-muted-foreground ms-auto flex shrink-0 items-start {titlePad} {p.touch
          ? 'min-h-8'
          : 'min-h-7'}"
        role="progressbar"
        aria-label={m.checklist_progress({ done: ticked, total: p.task.checklist.length })}
        aria-valuemin={0}
        aria-valuemax={p.task.checklist.length}
        aria-valuenow={ticked}
        data-testid="checklist-progress"
      >
        <span
          class="flex h-lh items-center {size} {p.rowTitle
            ? p.touch
              ? '-translate-y-[0.5px]'
              : '-translate-y-px'
            : ''}"
          data-detail-title-line
        >
          {@render ring()}
        </span>
        {#snippet ring()}
          <ProgressRing
            done={ticked}
            total={p.task.checklist.length}
            class={p.touch ? 'size-4.5' : 'size-4'}
          />
        {/snippet}
      </span>
    {/if}
    <!-- (A desktop card in place: its title gives up the button's room, as it does the ring's) -->
    {#if p.onexpand && (!p.rowTitle || cardExpand)}{@render expandButton('-mt-0.5 -me-1')}{/if}
    {@render inlineButton()}
    {#if p.onclose && !p.touch && (!p.inline || p.closeButton)}
      {@render closeButton('-mt-0.5 -me-1')}
    {/if}
  </div>
{/snippet}

<!-- One layout for every place a task opens: in place in the list, the side panel, a board's
     floating card, the phone's sheet and the phone's new-task sheet. Only sizes and the way out
     differ. Files dropped or pasted anywhere on it are attached. Built ahead, unseen (`warm`), it
     has a test id of its own: under load it stays seconds, and tests found two details. -->
<div
  bind:this={d.root}
  class={cn(
    'relative flex flex-col',
    p.inline ? 'max-h-full min-h-0 gap-1' : 'h-full min-h-0',
    // (A new task in the desktop's side panel fills it, as an open one does.)
    p.draft && (p.inline || p.touch) && 'h-auto',
  )}
  data-testid={p.warm ? 'warm-detail' : 'task-detail'}
  data-task-detail={p.warm ? undefined : ''}
  data-variant={p.draft ? 'new' : p.touch ? 'sheet' : p.inline ? 'inline' : 'panel'}
  role="group"
  aria-label={named(m.task_details(), p.task.title)}
  ondragover={(e) => {
    if (p.readonly || !app.me?.files || !d.hasFiles(e)) return;
    e.preventDefault();
    d.dropping = d.comments?.takesFiles() ? 'comment' : 'task';
  }}
  ondragleave={(e) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) d.dropping = null;
  }}
  ondrop={(e) => {
    if (p.readonly || !app.me?.files || !d.hasFiles(e)) return;
    e.preventDefault();
    d.dropping = null;
    const files = [...(e.dataTransfer?.files ?? [])];
    // A comment being written takes them (as dropped on its field), else the task.
    if (d.comments?.takesFiles()) d.comments.dropFiles(files);
    else d.attach(files);
  }}
  onpastecapture={(e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (p.readonly || !app.me?.files || !files.length) return;
    // Into the comment field: they go with the comment.
    if ((e.target as Element | null)?.closest?.('[data-comment-composer]')) return;
    e.preventDefault();
    e.stopPropagation();
    d.attach(files);
  }}
>
  {#if d.dropping}
    <div
      class="border-state bg-background/85 text-foreground pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-control border-2 border-dashed text-sm font-medium"
    >
      {d.dropping === 'comment' ? m.attachment_drop_comment() : m.attachment_drop()}
    </div>
  {/if}
  {#if p.inline && p.touch}
    <!-- Phones (qqQIPupP): the card takes the screen (PlaceCard), and its title scrolls with what
         it holds, sticking at the top cut to its first line (stuckTitle). Room on its left too
         (-ms-2 ps-2): the checkbox rides in from its row's, a little further left, and the
         scroller cut its left edge as the card opened and closed (NpyqZe4r), the title's focus
         ring with it. -->
    <!-- Cut at its top (only there: the scroller reaches past its sides): what scrolls never
         shows over the padding or the rows above (hBvJP1vi). -->
    <div class="relative flex min-h-0 flex-col overflow-y-clip" data-inline-scroll-wrap>
      <!-- Cut at the bottom row's bottom edge: moved with the row as the card grows to full screen
           or shrinks, or glides to a new height, the scroller in it moved back (FloatTaskCard,
           morph.ts `scrollCut`), so what scrolls never shows below the row. Fills the wrapper (its
           bottom the row's at rest) and reaches far up past the wrapper's top (which cuts there):
           moved down, it doesn't cut the scroller's top.
           As wide as the scroller reaches past its sides (-mx-2, its room for the checkbox's ring):
           its mask cuts everything outside its own box, so as wide as the column it cut off the
           checkbox's left edge as the close moved it onto its row's, a little left. -->
      <div
        class="-mx-2 -mt-[100svh] flex min-h-0 flex-auto flex-col overflow-y-clip px-2 pt-[100svh]"
        style:--under-foot="{underFoot}px"
        style:--foot-clear="{footClear}px"
        style:--foot-fade={footFadeSize}
        style:--fade-bottom-floor={fadeFloor}
        style:--foot-hide="{footHide}px"
        data-scroll-cut
      >
        <!-- No overscroll stretch (overscroll-none, not -contain): Android stretched what it holds
           past its ends, the comment field stuck to its bottom with it, over the bottom row and
           out of its fade (a fling up to the title in a recording, hBvJP1vi). A pull past
           its ends moves the card instead (FloatTaskCard). -->
        <div
          class="-ms-2 -me-2 flex min-h-0 flex-col overflow-x-hidden overflow-y-auto overscroll-none ps-2 pe-2 pb-(--under-foot) scroll-pb-(--under-foot) [--fade-bottom-clear:var(--foot-clear)] [--fade-size:calc(var(--foot-fade))]"
          data-testid="inline-scroll"
          data-gutter
          style:--under-foot="{underFoot}px"
          style:--foot-clear="{footClear}px"
          style:--foot-fade={footFadeSize}
          style:--fade-bottom-floor={fadeFloor}
          {@attach scrollFade}
          {@attach sticky.scroller}
        >
          <!-- Padding for the checkbox's focus ring, which the scroller cuts. It sticks where it
               rests (its top 4 px up, in that padding: no move as it starts), over what scrolls
               (stick-title.ts). -->
          <div
            class="sticky -top-1 z-10 -mx-1 -my-1 shrink-0 px-1 py-1"
            data-testid="inline-title"
            data-stick
            {@attach sticky.title}
          >
            {@render stuckTitle(p.rowTitle ? openTitle(p.touch, true) : d.bigTitle)}
          </div>
          <!-- On phones the full width: 2 px in from the checkbox's edge, not under the title
             (hILmi7XO, Tv8GwbVg; fIfRS3I6). Goes with the title as the card opens and closes
             (motion's openLayers). -->
          <div class="mt-1 flex flex-col ps-[2px]" data-follows-title data-inline-body>
            <TaskDetailContent {p} {d} {edit} {checklist} />
          </div>
        </div>
      </div>
    </div>
    <!-- Over the scroller's end (not a draft's: it sticks): what scrolls runs on under it, its
         fade ending at its buttons' middle (the scroller's padding as tall lets its end come out
         above it). Growing or shrinking, the card draws that fade itself (FloatTaskCard
         `data-foot-over`). -->
    <div
      class={cn(
        'flex shrink-0 flex-col gap-1',
        p.draft && 'bg-background dark:bg-card sticky bottom-(--stick-bottom,0px) z-10',
      )}
      style:margin-top={p.draft ? undefined : `-${underFoot}px`}
      data-detail-foot
      data-foot-over={p.draft ? undefined : ''}
      {@attach offsetHeight((h) => (footHeight = h))}
      {@attach footOver}
    >
      <!-- (An open task's chips line up with the card's edge, a new task's 4 px in, fIfRS3I6) -->
      <div class={cn('shrink-0', p.draft && 'ps-1')}>
        <TaskDetailFooter {p} {d} {edit} {checklist} />
      </div>
    </div>
  {:else if p.inline}
    <!-- The title in what scrolls, sticking at its top (as on phones), not above it: cut as what
         scrolls comes under it, its layout as it is. What follows the title as the card opens and
         closes is what's under it, not the scroller. Lined up with the title, past the checkbox (a
         new task has one too); on phones 4 px in from the checkbox's edge: they have no room to
         spare, but flush looked tight (hILmi7XO). A note's text starts where its mark does
         (IBFfyGAR). -->
    <div
      class="-me-2 flex min-h-0 flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-contain pe-2 [--fade-size:1.25rem]"
      data-testid="inline-scroll"
      data-gutter
      {@attach scrollFade}
      {@attach sticky.scroller}
      {@attach reachFoot}
    >
      <div
        class="sticky -top-1 z-10 -mx-1 -my-1 shrink-0 px-1 py-1"
        data-testid="inline-title"
        data-stick
        data-stick-buttons
        {@attach sticky.title}
      >
        {@render stuckTitle(p.rowTitle ? openTitle(p.touch, true) : d.bigTitle)}
      </div>
      <div class={cn('flex flex-col', !d.note && (p.touch ? 'ps-1' : 'ps-7'))} data-follows-title>
        <TaskDetailContent {p} {d} {edit} {checklist} />
      </div>
    </div>
    <!-- A new task's card grows with what's written (PlaceCard `grow`): its bottom row sticks to
         the list's bottom while the card is taller than the list. -->
    <div
      class={cn(
        'flex shrink-0 flex-col gap-1',
        p.draft && 'bg-background dark:bg-card sticky bottom-(--stick-bottom,0px) z-10',
      )}
      data-detail-foot
    >
      <!-- Its chips' text lined up with the title (their padding makes up the rest); on phones
           the chips start where what's above them does (hILmi7XO). -->
      <div class="shrink-0 {p.touch ? 'ps-1' : 'ps-5'}">
        <TaskDetailFooter {p} {d} {edit} {checklist} />
      </div>
    </div>
  {:else}
    <!-- What it holds scrolls; the footer stays at the very bottom. The room at the end is a
         spacer, not padding: the newest comment stuck to the bottom (TaskComments) then covers
         what scrolls under it right to the edge. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={cn(
        // The details' fade is short: their text is what's read, up to the edge.
        'flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-contain [--fade-size:1.25rem]',
        p.touch
          ? cn('-mx-4 px-4', !p.draft && "after:block after:h-4 after:shrink-0 after:content-['']")
          : // (Its scrollbar out at the panel's edge, not a padding's width in from it. Stuck, the
            // title's row has room above it: its buttons' hover reaches past its top.)
            cn(
              'pointer-fine:-ml-5 pointer-fine:pl-5 pointer-fine:-mr-4 pointer-fine:pr-4',
              titleSticks && '-mt-1 pt-1',
            ),
        p.draft && p.touch && 'max-h-[45dvh] flex-none',
      )}
      data-sheet-scroll={p.touch || undefined}
      {@attach scrollFade}
      {@attach titleSticks ? sticky.scroller : undefined}
      {@attach reachFoot}
      onmousedown={(e) => {
        // In the sheet its content is only as high as it needs (below), so the empty room under
        // it is this scroller's own: a tap there writes on too. Only on itself or the bare
        // content box, so the controls and comments in it keep their taps.
        if (p.touch && (e.target === e.currentTarget || e.target === d.sheetContent)) d.writeOn(e);
      }}
    >
      <!-- The title row stays at the top while the details scroll under it: cut as what scrolls
           comes under it, its own backdrop in place of a background, the fade under what shows
           of it (stick-title.ts). A new task's phone sheet: all of it, on the sheet's colour
           (`data-sticky-top`). -->
      <div
        class={cn(
          'sticky top-0 z-10 flex flex-col gap-1',
          p.touch
            ? cn(!titleSticks && 'bg-popover', '-mx-4 px-4')
            : cn(
                !titleSticks && 'bg-background',
                'pointer-fine:-ml-5 pointer-fine:pl-5 pointer-fine:-mr-4 pointer-fine:pr-4',
              ),
        )}
        style:--stick-room={titleSticks && !p.touch ? '0.25rem' : undefined}
        data-sticky-top={titleSticks ? undefined : ''}
        data-stick={titleSticks ? '' : undefined}
        data-stick-buttons={(titleSticks && !p.touch) || undefined}
        data-testid="detail-title-row"
        {@attach titleSticks ? sticky.title : undefined}
      >
        {#if titleSticks}{@render stuckTitle(d.bigTitle)}{:else}{@render titleRow(d.bigTitle)}{/if}
      </div>
      <!-- In the sheet only as high as it needs: the sheet rests that high (BottomSheet). Lined
           up with the title; on phones 4 px in from the checkbox (hILmi7XO, Tv8GwbVg). A note's
           text starts where its mark does (IBFfyGAR). -->
      <div
        class={cn('flex flex-col', !p.touch && 'flex-1', !d.note && (p.touch ? 'ps-1' : 'ps-7'))}
        bind:this={d.sheetContent}
      >
        <TaskDetailContent {p} {d} {edit} {checklist} />
      </div>
    </div>
    <div
      class={cn(
        'flex shrink-0 flex-col gap-1',
        p.touch
          ? // Its chips where what's above them starts (hILmi7XO).
            cn('bg-popover -mx-4 ps-5 pe-4 pt-2 pb-safe-or-3')
          : 'pt-2',
      )}
      data-sheet-footer={(p.touch && !p.draft) || undefined}
      data-sheet-grip={(p.touch && !p.draft) || undefined}
      data-testid={p.draft ? 'draft-bar' : undefined}
    >
      <TaskDetailFooter {p} {d} {edit} {checklist} />
    </div>
  {/if}
  {#if p.touch && !p.readonly}<TaskDetailSheets {p} {d} {edit} {checklist} />{/if}
  {#if !p.touch && !p.readonly}
    <TagEditor
      part="dialog"
      bind:open={d.tagsOpen}
      at={d.tagsOpen ? tagsAnchor() : null}
      tags={p.task.tags}
      suggestions={p.tags}
      onchange={(t) => {
        edit.flush();
        p.onchange(p.task.id, { tags: t });
      }}
    />
  {/if}
  {#if app.me && !p.draft}
    <TaskActivity
      bind:open={d.activityOpen}
      events={d.events}
      title={p.task.title}
      touch={p.touch}
    />
  {/if}
</div>

<style>
  /* The phone sheet's row with what scrolls reaching under it (reachFoot): that fade above it, not
     its own short one */
  :global([data-testid='task-sheet'] [data-sheet-footer][data-foot-reach]::before) {
    display: none !important;
  }
  /* The title stuck at the card's top (stick-title.ts sets the --stick-* values, `data-scrolled`,
     and `data-stuck` while it's not written in, as it scrolls). Shown down to --stick-vis from its
     box's top, its backdrop ending there; its field cut at --stick-at (its own lines, a line's
     end). Moved or masked only: its layout never changes while scrolling. (Global: Svelte left these classes unscoped next to a snippet, and the field is
     RichTitle's at times.) */
  :global(.stick-back) {
    position: absolute;
    inset-inline: -0.25rem;
    top: calc(-1 * var(--stick-room, 0px));
    /* (2 px past its cut, where the scroller's mask already hides what scrolls: no seam of the
       text between the two at a fraction of a pixel) */
    height: calc(100% + var(--stick-room, 0px) + 2px);
    z-index: -1;
    /* (The card's own, or the side panel's: its islands colour, else the page's) */
    background: var(--card-solid, var(--island-solid, var(--background)));
    transform: translateY(calc(-1 * var(--stick-cut, 0px)));
    visibility: hidden;
    pointer-events: none;
  }
  /* The phone's sheet: its own colour (bg-popover, or its islands colour). */
  :global([data-testid='task-sheet'] .stick-back) {
    background: var(--popover);
  }
  :global(html[data-islands] [data-testid='task-sheet'] .stick-back) {
    background: var(--island-solid);
  }
  /* (Under what's in the title, which lets a tap through to it: desktop's buttons on its row
     keep theirs, below.) */
  :global(.stick-tap) {
    position: absolute;
    inset: 0;
    z-index: -1;
    transform: translateY(calc(-1 * var(--stick-cut, 0px)));
    visibility: hidden;
    -webkit-tap-highlight-color: transparent;
  }
  /* Stuck: only what shows of it takes a tap (that part, the scroller cutting what's moved above
     its top); below it, what scrolls under it does. */
  :global([data-stick][data-stuck]) {
    pointer-events: none;
  }
  :global([data-scrolled] > .stick-back) {
    visibility: visible;
  }
  :global([data-stuck] > .stick-tap) {
    visibility: visible;
    pointer-events: auto;
  }
  /* Desktop: its buttons (✓, open in the panel, close) still work stuck, on its first line. */
  :global([data-stick-buttons][data-stuck] :is(button, [role='checkbox'])) {
    pointer-events: auto;
  }
  /* Its lines above the last one shown whole; that one's end fading out while there's more (an
     ellipsis's hint); nothing below. */
  /* Its field takes taps where it shows (the cursor where it's tapped), not below: the clip's for
     taps, the mask above draws it. */
  :global([data-stick][data-stuck] [data-detail-title]) {
    pointer-events: auto;
    clip-path: inset(0 0 calc(100% - var(--stick-at, 100%)) 0);
  }
  :global([data-stick][data-stuck] [data-detail-title]) {
    mask-image:
      linear-gradient(black, black),
      linear-gradient(to right, black calc(100% - var(--stick-end)), transparent);
    mask-size:
      100% var(--stick-above),
      100% var(--stick-line);
    mask-position:
      0 0,
      0 var(--stick-above);
    mask-repeat: no-repeat;
  }
</style>
