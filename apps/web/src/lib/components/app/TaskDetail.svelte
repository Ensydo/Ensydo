<script lang="ts">
  import { ticked } from '#lib/motion.svelte.js';
  import { tick, untrack } from 'svelte';
  import ProgressRing from './ProgressRing.svelte';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { openTitle } from '#lib/task-title.js';
  import { tip } from '#lib/tip.js';
  import { ROW_CHECKBOX, ROW_NOTE_MARK, TASK_CHECKBOX, WONTDO_TITLE } from '#lib/checkbox.js';
  import { m } from '#lib/i18n.js';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import X from '@lucide/svelte/icons/x';
  import CornerLeftUp from '@lucide/svelte/icons/corner-left-up';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import ListIcon from './ListIcon.svelte';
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
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import TaskDetailContent from './TaskDetailContent.svelte';
  import TaskDetailFooter from './TaskDetailFooter.svelte';
  import TaskDetailSheets from './TaskDetailSheets.svelte';
  import { detailProps, type TaskDetailProps } from '#lib/task-detail/props.js';
  import { detailState } from '#lib/task-detail/state.svelte.js';
  import { createEditBuffer, oneLine } from '#lib/task-detail/edit-buffer.svelte.js';
  import { detailTitle } from '#lib/task-detail/title.svelte.js';
  import { checklistMode } from '#lib/task-detail/checklist.svelte.js';
  import { taskKeyAction } from '#lib/task-menu-model.js';
  import type { TaskKey } from '#lib/task-keys.js';
  import { detailMenu } from '#lib/task-detail/menu-model.js';
  import { offsetHeight } from '#lib/observed-size.js';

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
  /** The folded title line's height (phones, in place): what scrolls is hidden under it */
  let foldedHeight = $state(0);
  /** Phones: the bottom row's height, what scrolls running on under it (0 for a draft's) */
  let footHeight = $state(0);
  const underFoot = $derived(p.draft ? 0 : footHeight);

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
      aria-label={m.wontdo_reopen()}
      class={cn(TASK_CHECKBOX, touch && 'size-5')}
    />
  {:else}
    <!-- Controlled: a repeating task stays open when done (it moves on), so the box must not
         keep its own checked state. -->
    <Checkbox
      bind:checked={() => ticked(p.task), (v) => p.ontoggle(v === true)}
      data-priority={p.task.priority || undefined}
      aria-label={p.task.completedAt ? m.mark_not_done() : m.mark_done()}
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

<!-- ⤢: beside the title at the top right (a desktop card in place; none on phones, a swipe up
     makes it full screen). -->
{#snippet expandButton(cls: string)}
  {@const expandLabel = p.expanded
    ? m.details_card()
    : p.touch
      ? m.details_expand_sheet()
      : m.details_expand()}
  {#if p.onexpand}
    <Button
      variant="ghost"
      size="icon-sm"
      class={cn('text-muted-foreground', cls)}
      aria-label={expandLabel}
      {...tip(expandLabel)}
      data-testid="detail-expand"
      onclick={() => {
        edit.flush();
        p.onexpand!();
      }}
    >
      {#if p.expanded}<Minimize2 />{:else}<Maximize2 />{/if}
    </Button>
  {/if}
{/snippet}

<!-- The top row, the same everywhere: done or not, the title, and where else it can open. -->
{#snippet titleRow(size: string)}
  {@const cardExpand = !!p.onexpand && !!p.rowTitle && !p.touch}
  <!-- Above the title's first line: the box and the ring sit on it too -->
  {@const titlePad =
    p.rowTitle || !(p.touch || p.inline) ? (p.touch ? 'pt-[5px]' : 'pt-1') : 'pt-0.5'}
  {#if p.onlocate}
    {@const name = d.taskList?.inbox ? m.list_inbox() : d.taskList?.name || m.untitled()}
    <button
      type="button"
      class="text-muted-foreground hover:text-foreground focus-ring group/locate flex min-w-0 items-center gap-1.5 self-start rounded-sm text-xs {p.touch
        ? 'ps-8'
        : 'ps-7'}"
      data-testid="detail-locate"
      onclick={() => {
        edit.flush();
        p.onlocate!();
      }}
    >
      {#if d.taskList}<ListIcon list={d.taskList} class="size-3.5 shrink-0" />{/if}
      <span class="truncate">{m.details_show_in({ list: name })}</span>
      <ArrowRight
        class="size-3.5 shrink-0 transition-transform group-hover/locate:translate-x-0.5"
      />
    </button>
  {/if}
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
  {#if p.task.cancelled && p.task.completedAt && !p.draft}
    <div
      class="bg-fill-quiet text-muted-foreground flex items-center gap-2 rounded-control ps-3 pe-1 text-sm"
      data-testid="wontdo-banner"
    >
      <CircleSlash class="size-4 shrink-0" />
      <span class="min-w-0 flex-1 py-1.5">
        {m.wontdo_at({ when: formatDateTime(new Date(p.task.completedAt)) })}
      </span>
      {#if !p.readonly}
        <Button variant="ghost" size="sm" class="text-foreground" onclick={() => p.ontoggle(false)}>
          <RotateCcw />
          {m.wontdo_reopen()}
        </Button>
      {/if}
    </div>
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
    {#if p.oninline}
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground -mt-0.5 -me-1"
        aria-label={p.backToCard ? m.details_card() : m.details_inline()}
        {...tip(p.backToCard ? m.details_card() : m.details_inline())}
        data-testid="detail-inline"
        onclick={() => {
          edit.flush();
          p.oninline!();
        }}
      >
        <Minimize2 />
      </Button>
    {/if}
    {#if p.onclose && !p.touch && (!p.inline || p.closeButton)}
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground -mt-0.5 -me-1"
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
         it holds: once it's out of sight, a line of it stays at the top (`folded`; tap it: back up
         to the title). Never while the title is being written in. Where it is (list › section) above
         the title. Room on its left too (-ms-2 ps-2): the checkbox rides in from its row's, a
         little further left, and the scroller cut its left edge as the card opened and closed
         (NpyqZe4r), the title's focus ring with it. -->
    <!-- The scroller with the title's folded line over its top, not in the scroller (its fade's
         mask would cut it), on the card's colour (islands.css; no glass since 03e19554). What scrolls fades out before it reaches the line
         (`--fade-top-clear`, layout.css [data-fade]). A drag on the line moves the card, as on
         its top edge (it's not in the scroller). -->
    <!-- Cut at its top (only there: the scroller reaches past its sides): the line comes in
         from under the card's top edge, never over the padding or the rows above (hBvJP1vi). -->
    <div class="relative flex min-h-0 flex-col overflow-y-clip" data-inline-scroll-wrap>
      <!-- No overscroll stretch (overscroll-none, not -contain): Android stretched what it holds
           past its ends, the comment field stuck to its bottom with it, over the bottom row and
           out of its fade (a fling up to the title, the user's recording, hBvJP1vi). A pull past
           its ends moves the card instead (FloatTaskCard). -->
      <div
        class="-ms-2 -me-2 flex min-h-0 flex-col overflow-x-hidden overflow-y-auto overscroll-none ps-2 pe-2 pb-(--under-foot) scroll-pb-(--under-foot) [--fade-bottom-clear:calc(var(--under-foot)/2)] [--fade-size:calc(var(--under-foot)/2+1.25rem)]"
        data-testid="inline-scroll"
        data-gutter
        style:--under-foot="{underFoot}px"
        style:--fade-top-clear={d.folded.shown ? `${d.folded.progress * foldedHeight}px` : '0px'}
        {@attach scrollFade}
        {@attach d.folded.scroller}
      >
        {#if d.placeLine}
          <div
            class="text-muted-foreground flex min-w-0 items-center gap-1 ps-1 pb-1 text-xs"
            data-testid="card-place"
          >
            {#if d.taskList}<ListIcon list={d.taskList} class="size-3.5 shrink-0" />{/if}
            <span class="truncate"
              >{d.taskList?.inbox
                ? m.list_inbox()
                : d.taskList?.name || m.untitled()}{#if d.taskSection}&nbsp;› {d.taskSection
                  .name}{/if}</span
            >
          </div>
        {/if}
        <!-- Padding for the checkbox's focus ring, which the scroller cuts. -->
        <div
          class="-mx-1 -my-1 shrink-0 px-1 py-1"
          data-testid="inline-title"
          {@attach d.folded.title}
        >
          {@render titleRow(p.rowTitle ? openTitle(p.touch, true) : d.bigTitle)}
        </div>
        <!-- On phones the full width: 4 px in from the checkbox's edge, not under the title
             (hILmi7XO, Tv8GwbVg). Goes with the title as the card opens and closes (motion's
             openLayers). -->
        <div class="mt-1 flex flex-col ps-1" data-follows-title data-inline-body>
          <TaskDetailContent {p} {d} {edit} {checklist} />
        </div>
      </div>
      <!-- After the scroller (over its top): the card's first checkbox stays the title's. -->
      <button
        type="button"
        class={cn(
          // A whole-pixel line (22 px): its box then rests on whole pixels, as the row's does
          // (folded-title-box.spec). The row's sizes (16 px, its box and gap; phones only).
          // In with the scroll (fold-title.svelte.ts `progress`: its place by `transform`, the
          // card's morph moves it by `translate`). On the card's own colour (islands.css,
          // --island-solid), and so is all above it up
          // to its wrapper's top (before:, cut there): growing or shrinking from its text's end,
          // the morph moves the text up and the line back down (FloatTaskCard `scrolled`), and
          // the text showed between the line and the card's top (hBvJP1vi). 2 px into its top
          // padding: meeting on a fractional pixel, each edge smoothed on its own, a dim row of
          // the text showed through the seam.
          'absolute inset-x-0 top-0 z-10 flex items-center gap-[0.6875rem] border-b py-2 ps-1.5 text-start text-base leading-[1.375rem] font-medium',
          'before:pointer-events-none before:absolute before:inset-x-0 before:bottom-[calc(100%-2px)] before:h-screen before:bg-inherit',
          !d.folded.shown && 'invisible -translate-y-full opacity-0',
        )}
        style:opacity={d.folded.shown ? d.folded.progress : undefined}
        style:transform={d.folded.shown
          ? `translateY(${((d.folded.progress - 1) * 100).toFixed(2)}%)`
          : undefined}
        aria-label={m.card_title_top()}
        data-testid="card-folded-title"
        {@attach offsetHeight((h) => (foldedHeight = h))}
        onclick={d.folded.top}
      >
        <!-- The row's own box, done, won't-do and priority alike (it was a blue square when
             done, Lfeebvja). -->
        {#if d.note}
          <!-- Up half a pixel, as the row's (ROW_CHECK_LINE): the 19 px box in the 22 px line
               rests on whole pixels -->
          <NoteMark priority={p.task.priority} class={cn(ROW_NOTE_MARK, '-translate-y-[0.5px]')} />
        {:else}
          <TaskCheckbox
            mark
            checked={!!p.task.completedAt}
            data-priority={p.task.priority || undefined}
            cancelled={p.task.cancelled}
            class={cn(
              TASK_CHECKBOX,
              ROW_CHECKBOX,
              '-translate-y-[0.5px]',
              p.task.priority &&
                !p.task.completedAt &&
                `${d.currentPriority.border} ${d.currentPriority.fill}`,
            )}
          />
        {/if}
        <span class="min-w-0 flex-1 truncate">{p.task.title || m.untitled()}</span>
      </button>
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
    >
      <div class="shrink-0 ps-1">
        <TaskDetailFooter {p} {d} {edit} {checklist} />
      </div>
    </div>
  {:else if p.inline}
    <!-- No taller than the screen (InlineCard). -->
    <!-- The title row stays at the top, the bottom row at the bottom; what's between scrolls. A
         title taller than half the screen scrolls on its own: it ran past the card over the rows
         below. (Not shrinking with what's under it: then a long card's title row
         shrank under a short title, and its comments showed over it.) Only then a scroller: one
         would cut the title moving in it as the card opens and closes. Padding for the
         checkbox's focus ring, which a scroller cuts. -->
    <div
      class={cn(
        // (Its padding always, so the layout doesn't change as it starts scrolling: by 8 px a
        // frame after the card had started opening.)
        '-mx-1 -my-1 max-h-[calc(50svh+0.5rem)] shrink-0 px-1 py-1',
        d.titleScrolls &&
          'overflow-x-hidden overflow-y-auto overscroll-contain [--fade-size:1.25rem]',
      )}
      data-testid="inline-title"
      {@attach (el) => {
        // From the layout, not `scrollHeight`: that counts the title's `translate` as it opens
        // too. Opened from a row below a card that closes, it's 100 px down at the start, so
        // this became a scroller and cut the title away for most of the opening (bgw3FSTF).
        const check = () => {
          const first = el.firstElementChild as HTMLElement | null;
          const last = el.lastElementChild as HTMLElement | null;
          if (!first || !last) return (d.titleScrolls = false);
          const cs = getComputedStyle(el);
          const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
          const content = last.offsetTop + last.offsetHeight - first.offsetTop;
          d.titleScrolls = content + pad > el.clientHeight + 1;
        };
        const ro = new ResizeObserver(check);
        ro.observe(el);
        if (el.firstElementChild) ro.observe(el.firstElementChild);
        return () => ro.disconnect();
      }}
      {@attach scrollFade}
    >
      {@render titleRow(p.rowTitle ? openTitle(p.touch, true) : d.bigTitle)}
    </div>
    <div
      class="-me-2 flex min-h-0 flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-contain pe-2 [--fade-size:1.25rem]"
      data-testid="inline-scroll"
      data-follows-title
      data-gutter
      {@attach scrollFade}
    >
      <!-- Lined up with the title, past the checkbox (a new task has one too); on phones 4 px in
           from the checkbox's edge: they have no room to spare, but flush looked tight
           (hILmi7XO). A note's text starts where its mark does (IBFfyGAR). -->
      <div class={cn('flex flex-col', !d.note && (p.touch ? 'ps-1' : 'ps-7'))}>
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
          : 'pointer-fine:-ml-5 pointer-fine:pl-5',
        p.draft && p.touch && 'max-h-[45dvh] flex-none',
      )}
      data-sheet-scroll={p.touch || undefined}
      {@attach scrollFade}
      onmousedown={(e) => {
        // In the sheet its content is only as high as it needs (below), so the empty room under
        // it is this scroller's own: a tap there writes on too. Only on itself or the bare
        // content box, so the controls and comments in it keep their taps.
        if (p.touch && (e.target === e.currentTarget || e.target === d.sheetContent)) d.writeOn(e);
      }}
    >
      <!-- The title row stays at the top while the details scroll under it (as wide as the
           scroller, its background covering them). -->
      <div
        class={cn(
          'sticky top-0 z-10 flex flex-col gap-1',
          p.touch ? 'bg-popover -mx-4 px-4' : 'bg-background pointer-fine:-ml-5 pointer-fine:pl-5',
        )}
        data-sticky-top
        data-testid="detail-title-row"
      >
        {@render titleRow(d.bigTitle)}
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
            cn('bg-popover -mx-4 ps-5 pe-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]')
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
