<script lang="ts">
  import { readThenWrite } from '#lib/frame-batch.js';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import History from '@lucide/svelte/icons/history';
  import Check from '@lucide/svelte/icons/check';
  import { chip } from '#lib/chip.js';
  import { localDate } from '#lib/dates.js';
  import X from '@lucide/svelte/icons/x';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Pin from '@lucide/svelte/icons/pin';
  import Copy from '@lucide/svelte/icons/copy';
  import Link2 from '@lucide/svelte/icons/link-2';
  import { copied, copyFromMenu } from '#lib/copy.svelte.js';
  import { shareUrl } from '#lib/routes.js';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import ListTree from '@lucide/svelte/icons/list-tree';
  import type { Snippet } from 'svelte';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import ListIcon from './ListIcon.svelte';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import DueEditor from './DueEditor.svelte';
  import PriorityPicker from './PriorityPicker.svelte';
  import AssigneePicker from './AssigneePicker.svelte';
  import { app } from '#lib/app.svelte.js';
  import Bell from '@lucide/svelte/icons/bell';
  import BellOff from '@lucide/svelte/icons/bell-off';
  import TagEditor from './TagEditor.svelte';
  import TaskMoveMenu from './TaskMoveMenu.svelte';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Signature from '@lucide/svelte/icons/signature';
  import Flag from '@lucide/svelte/icons/flag';
  import TagIcon from '@lucide/svelte/icons/tag';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import UserRound from '@lucide/svelte/icons/user-round';
  import UserRoundX from '@lucide/svelte/icons/user-round-x';
  import { PRIORITIES } from '#lib/priority.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import { DETAIL_ACTIONS, type DetailAction } from '#lib/detail-actions.js';
  import { cn } from '#lib/utils.js';
  import TaskDetailMore from './TaskDetailMore.svelte';
  import TaskDetailFacts from './TaskDetailFacts.svelte';
  import DraftVoice from './DraftVoice.svelte';
  import TagDot from './TagDot.svelte';
  import { lookForVoice, voice } from '#lib/voice.svelte.js';
  import type { DetailProps } from '#lib/task-detail/props.js';
  import type { DetailState } from '#lib/task-detail/state.svelte.js';
  import type { EditBuffer } from '#lib/task-detail/edit-buffer.svelte.js';
  import type { ChecklistMode } from '#lib/task-detail/checklist.svelte.js';

  /**
   * A task's bottom row (TaskDetail): what's set and the comment count as chips, the actions, ⊕ first (VBFnoNnj).
   */
  let {
    p,
    d,
    edit,
    checklist,
  }: {
    p: DetailProps;
    d: DetailState;
    edit: EditBuffer;
    checklist: ChecklistMode;
  } = $props();
  /**
   * ✓ / Save: closes, as Escape would; a new task is added (without a title as "Unnamed task" if
   * anything else is written: qTu0DKlU). With nothing written there's nothing to add: the card
   * closes as a tap beside it does (it stayed open: cUleDrDa).
   */
  function save(e: MouseEvent) {
    // What was typed first: a description still being typed counts.
    edit.flush();
    // Where a title is needed (the calendar's new task) its placeholder flashes red instead
    if (p.draft && p.needsTitle && !edit.title.trim()) {
      const title = (e.currentTarget as HTMLElement)
        .closest('[data-testid=task-detail]')
        ?.querySelector<HTMLElement>('[data-detail-title]');
      if (title) {
        title.dataset.flash = '';
        title.focus();
        setTimeout(() => delete title.dataset.flash, 900);
      }
      return;
    }
    if (p.draft && !edit.title.trim() && !p.draftFilled && p.ondismiss) p.ondismiss();
    else edit.finish();
  }
  /** The mic is listening: it stays in the ↑'s place, the title filling as it hears */
  let voiceOn = $state(false);
  $effect(() => {
    if (p.touch && p.draft) void lookForVoice();
  });
  /**
   * The bottom row's icon buttons (xwLID0Cr): side by side, a 22 px icon on touch, an 18 px one
   * with a mouse; their height follows the pointer (kit.css "Control sizes"), their width is the
   * band's (`data-quick-actions` below: 40 px phones, 36 desktop, fIfRS3I6).
   */
  const QUICK = $derived(
    p.touch
      ? 'size-control [&_svg:not([class*=size-])]:size-[22px]'
      : 'size-control [&_svg:not([class*=size-])]:size-[18px]',
  );
  /**
   * The band (fIfRS3I6): the bottom row on a shade of its own, out to the edges of what it's in
   * (the card, the side panel, the sheet), measured while that rests, so it rides with the bottom
   * row in every motion and needs no clip.
   */
  let bandEl = $state<HTMLElement | null>(null);
  /** (In the band's style: its edges past its own box, and the corners of what it's in) */
  let bandBox = $state('');
  // What it's in marked as holding it (`data-banded`: its paddings, below), not by `:has()`: an
  // element's :has() made the browser look again at what else it might match on changes all over
  // the page (a bar card's open restyled most of it twice).
  $effect(() => {
    const b = bandEl;
    if (!b) return;
    const marked = [
      "[data-float-card], [data-testid='detail-panel'], [data-slot='sheet-content']",
      '[data-sheet-footer]',
    ]
      .map((q) => b.closest<HTMLElement>(q))
      .filter((e): e is HTMLElement => !!e);
    for (const e of marked) e.setAttribute('data-banded', '');
    return () => {
      for (const e of marked) e.removeAttribute('data-banded');
    };
  });
  $effect(() => {
    const b = bandEl;
    const host = b?.closest<HTMLElement>(
      "[data-float-card], [data-testid='detail-panel'], [data-slot='sheet-content'], [data-testid='task-sheet']",
    );
    if (!b || !host) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    /** Reads where it is in what it's in, and returns its style from that (null: not now) */
    const read = (): string | null => {
      // (Its layout's, not its box on the screen: mid-motion, moved or cut, that's the motion's,
      // and it opened as a rectangle that jumped into place once it rested.)
      let x = 0;
      let y = 0;
      let e: HTMLElement | null = b;
      while (e && e !== host) {
        x += e.offsetLeft;
        y += e.offsetTop;
        e = e.offsetParent as HTMLElement | null;
      }
      clearTimeout(retry);
      if (e !== host) {
        // (Not laid out in it as its offsets go: from the screen, once it rests.)
        if (host.matches('[data-morphing], [data-morph-moves], [data-dragged], [data-resizing]')) {
          retry = setTimeout(measure, 150);
          return null;
        }
        const r = host.getBoundingClientRect();
        const q = b.getBoundingClientRect();
        x = q.left - r.left;
        y = q.top - r.top;
      }
      const cs = getComputedStyle(host);
      const l = x + host.clientLeft;
      const t = y + host.clientTop;
      // (Offsets are whole pixels, its size isn't: rounded out, never a hairline of the card under
      // its edge. Sizes from the screen: moved only, never scaled.)
      const out = (v: number) => Math.ceil(v);
      const H = host.getBoundingClientRect();
      const Q = b.getBoundingClientRect();
      // (At rest from the screen, to the subpixel: rounded out, a hairline of the band stuck out
      // under the side panel's bottom edge. Mid-motion the layout's, and again once it rests.)
      const moving =
        host.matches('[data-morphing], [data-morph-moves], [data-dragged], [data-resizing]') ||
        document.getAnimations().some(
          (a) =>
            a.playState === 'running' &&
            a.effect instanceof KeyframeEffect &&
            // (…or what's in it, the band with it)
            !!a.effect.target?.contains(host.contains(a.effect.target) ? b : host),
        );
      // (The side panel and the sheets: what they hold slides in apart from them, so from the
      // screen, each frame, scaled back to their own px: from its layout, the band stuck out past
      // the panel's right edge as it slid in, its left edge bare.)
      const own = !host.matches('[data-float-card]');
      if (moving && own) {
        const s = H.width / (host.offsetWidth || H.width) || 1;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(measure);
        return `--band-l: ${(Q.left - H.left) / s}px; --band-r: ${(H.right - Q.right) / s}px; --band-b: ${(H.bottom - Q.bottom) / s}px; --band-radius: ${cs.borderBottomLeftRadius}`;
      }
      if (moving) retry = setTimeout(measure, 150);
      return moving
        ? `--band-l: ${out(l)}px; --band-r: ${out(H.width - l - Q.width)}px; --band-b: ${out(H.height - t - Q.height)}px; --band-radius: ${cs.borderBottomLeftRadius}`
        : `--band-l: ${Q.left - H.left}px; --band-r: ${H.right - Q.right}px; --band-b: ${H.bottom - Q.bottom}px; --band-radius: ${cs.borderBottomLeftRadius}`;
    };
    /** Read and written at once */
    const measure = () => {
      const v = read();
      if (v !== null) bandBox = v;
    };
    /**
     * Read with the page's other measurers, then written (frame-batch.ts): each reading after
     * another had written restyled what that write changed, a few times over in the frame a card
     * opens in
     */
    let job: (() => void) | null = null;
    const later = () => {
      job ??= readThenWrite(() => {
        job = null;
        const v = read();
        if (v !== null) return () => (bandBox = v);
      });
    };
    // (First in its first callback, once it's laid out: not in the tap that builds it.)
    const ro = new ResizeObserver(later);
    // (Its border box: a change of the card's padding alone leaves its content box as it was.)
    ro.observe(host, { box: 'border-box' });
    ro.observe(b);
    // (Come to rest, at once too: a frame later, a card come to rest from full screen showed its
    // band at the card's width for a frame, the screen's sides bare. Anything else, a frame on:
    // read in the tap that opens or moves the card, it restyled all the tap had changed.)
    const moves = () =>
      host.matches('[data-morphing], [data-morph-moves], [data-dragged], [data-resizing]');
    let moved = moves();
    let soon = 0;
    const mo = new MutationObserver(() => {
      const now = moves();
      if (moved && !now) measure();
      moved = now;
      // (Once, however many changes came, and a frame on: not in the frame a motion starts in.)
      soon ||= requestAnimationFrame(() => {
        soon = 0;
        later();
      });
    });
    mo.observe(host, {
      attributes: true,
      attributeFilter: [
        'data-state',
        'data-morphing',
        'data-morph-moves',
        'data-dragged',
        'data-resizing',
        'style',
      ],
    });
    return () => {
      clearTimeout(retry);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(soon);
      job?.();
      ro.disconnect();
      mo.disconnect();
    };
  });
  /** The workspace's clock, so the When chip turns blue or red at midnight */
  const today = $derived(d.ws?.nav.today ?? localDate());
</script>

<!-- Desktop: a chip's x clears what it shows, as a tag's x does: in the chip's own room at its
     end (the chip leaves it free), muted until pointed at. -->
{#snippet clearable(inner: Snippet, label: string, testid: string, onclear: () => void)}
  {#if p.touch}
    {@render inner()}
  {:else}
    <span class="relative inline-flex max-w-full min-w-0 shrink-0">
      {@render inner()}
      <button
        type="button"
        class="text-muted-foreground hover:bg-background hover:text-foreground focus-ring absolute top-1/2 right-0.5 -translate-y-1/2 rounded-full p-0.5"
        aria-label={label}
        data-testid={testid}
        onclick={() => {
          edit.flush();
          onclear();
        }}
      >
        <X class="size-3" />
      </button>
    </span>
  {/if}
{/snippet}

<!-- When: one chip for the start and the deadline once either is set, until then an icon in the
     footer. `focus` is the date its menu picks first: the footer's deadline icon picks that. Its
     colours are fixed, whatever the accent (VBFnoNnj), as its row's dates are: red when
     late (started on an earlier day, or the deadline today or missed; RlOgrnxn), blue when it
     starts today, else grey. -->
{#snippet when(iconOnly: boolean, focus: 'start' | 'deadline' = 'start')}
  {#if !d.note}
    {@const open = !p.task.completedAt}
    {@const late =
      open &&
      ((!!p.task.start && p.task.start.date < today) ||
        (!!p.task.deadline && p.task.deadline.date <= today))}
    {@const now = open && !late && p.task.start?.date === today}
    {#snippet editor()}
      <DueEditor
        bind:open={
          () =>
            iconOnly
              ? focus === 'deadline'
                ? d.footerDeadlineOpen
                : d.footerDueOpen
              : d.chipDueOpen,
          (o) =>
            iconOnly
              ? focus === 'deadline'
                ? (d.footerDeadlineOpen = o)
                : (d.footerDueOpen = o)
              : (d.chipDueOpen = o)
        }
        start={p.task.start}
        someday={p.task.someday}
        reminders={p.task.reminders}
        repeat={p.task.repeat}
        duration={p.task.duration}
        evening={p.task.evening}
        deadline={p.task.deadline}
        deadlineReminders={p.task.deadlineReminders}
        {iconOnly}
        {focus}
        triggerClass={iconOnly
          ? cn('text-muted-foreground', QUICK)
          : cn(
              chip(p.touch),
              'ml-0',
              !p.touch && 'pe-6',
              late
                ? 'bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive'
                : now
                  ? 'bg-info/10 text-info hover:bg-info/20 hover:text-info'
                  : 'text-muted-foreground hover:text-muted-foreground',
            )}
        onchange={(c) => {
          edit.flush();
          // A new schedule replaces a snooze.
          p.onchange(p.task.id, { ...c, ...(c.start !== undefined ? { snoozedUntil: null } : {}) });
        }}
      />
    {/snippet}
    {#if iconOnly}
      {@render editor()}
    {:else}
      {@render clearable(editor, m.remove_dates(), 'clear-due', () =>
        p.onchange(p.task.id, {
          start: null,
          reminders: [],
          repeat: null,
          someday: false,
          snoozedUntil: null,
          deadline: null,
          deadlineReminders: [],
        }),
      )}
    {/if}
  {/if}
{/snippet}

{#snippet checklistToggle()}
  {#if !d.note}
    <Button
      variant="ghost"
      size="icon-sm"
      class={[QUICK, p.task.checklistMode ? 'text-foreground' : 'text-muted-foreground']}
      aria-label={m.checklist()}
      aria-pressed={p.task.checklistMode}
      {...tip(p.task.checklistMode ? m.checklist_off() : m.checklist_on())}
      data-testid="checklist-toggle"
      onclick={() => void checklist.toggleChecklist()}
    >
      <ListChecks />
    </Button>
  {/if}
{/snippet}

{#snippet moveMenu(align: 'start' | 'end')}
  <TaskMoveMenu {p} {d} {edit} {align} side="top" />
{/snippet}

<!-- An icon-only button in the bottom row for an action of ⊕ (Settings → Appearance), shown
     where the action is possible, like its entry in ⊕. -->
{#snippet quickButton(
  id: string,
  label: string,
  icon: Snippet,
  onclick?: () => void,
  pressed?: boolean,
  props: Record<string, unknown> = {},
)}
  <Button
    {...props}
    variant="ghost"
    size="icon-sm"
    class={[QUICK, pressed ? 'text-foreground' : 'text-muted-foreground']}
    aria-label={label}
    aria-pressed={pressed}
    {...tip(label)}
    data-testid="quick-{id}"
    {onclick}
  >
    {@render icon()}
  </Button>
{/snippet}

{#snippet quickMenu(id: string, label: string, icon: Snippet, items: Snippet)}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        {@render quickButton(id, label, icon, undefined, undefined, props)}
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" side="top" class="max-h-[60vh] min-w-48 overflow-y-auto">
      {@render items()}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

{#snippet quickAction(id: DetailAction)}
  {#if id === 'checklist'}
    {@render checklistToggle()}
  {:else if id === 'priority'}
    {#snippet icon()}<Flag
        class={cn(d.currentPriority.text, p.task.priority && 'fill-current')}
      />{/snippet}
    {#if p.touch}
      {@render quickButton(id, m.priority(), icon, () => (d.phoneSheet = 'priority'))}
    {:else}
      {@render quickMenu(id, m.priority(), icon, priorityItems)}
    {/if}
  {:else if id === 'assign'}
    {#if d.members.length > 1 && !d.note}
      {#snippet icon()}{#if d.assigneeMember}<MemberAvatar
            userId={d.assigneeMember.id}
            email={d.assigneeMember.email}
          />{:else}<UserRound />{/if}{/snippet}
      {#if p.touch}
        {@render quickButton(id, m.assign(), icon, () => (d.phoneSheet = 'assignee'))}
      {:else}
        {@render quickMenu(id, m.assign(), icon, assignItems)}
      {/if}
    {/if}
  {:else if id === 'tags'}
    {#snippet icon()}<TagIcon />{/snippet}
    {@render quickButton(id, m.add_tag(), icon, () => {
      if (p.touch) d.phoneSheet = 'tags';
      else d.tagsOpen = true;
    })}
  {:else if id === 'subtask'}
    {#if p.onaddsubtask && !d.note && !p.draft}
      {#snippet icon()}<ListTree />{/snippet}
      {@render quickButton(id, m.add_subtask(), icon, () => void d.startSubtask())}
    {/if}
  {:else if id === 'attach'}
    {#if app.me?.files}
      {#snippet icon()}<Paperclip />{/snippet}
      <!-- On a desktop: Files or a new drawing (XHNK3oSe; a new task's too, wVmBOEc3); phones
           choose in the paperclip's sheet. -->
      {#if p.touch}
        {@render quickButton(id, m.attach_file(), icon, () => d.pickFiles())}
      {:else}
        {@render quickMenu(id, m.attach_file(), icon, attachItems)}
      {/if}
    {/if}
  {:else if id === 'comment'}
    {#if !p.draft}
      {#snippet icon()}<MessageSquarePlus />{/snippet}
      {@render quickButton(id, m.comment_add(), icon, () => void d.comments?.start())}
    {/if}
  {:else if id === 'activity'}
    {#if d.events.length}
      {#snippet icon()}<History />{/snippet}
      {@render quickButton(
        id,
        m.history_task_toggle({ count: d.events.length }),
        icon,
        () => (d.activityOpen = true),
      )}
    {/if}
  {:else if id === 'follow'}
    {#if d.members.length > 1 && !p.draft}
      {#snippet icon()}{#if d.following}<BellOff />{:else}<Bell />{/if}{/snippet}
      {@render quickButton(
        id,
        d.following ? m.unfollow_task() : m.follow_task(),
        icon,
        d.toggleFollow,
      )}
    {/if}
  {:else if id === 'pin'}
    {#if p.onpin && !p.task.completedAt && !p.draft}
      {#snippet icon()}{#if p.task.pinnedAt}<PinOff />{:else}<Pin />{/if}{/snippet}
      {@render quickButton(id, p.task.pinnedAt ? m.unpin_task() : m.pin_task(), icon, p.onpin)}
    {/if}
  {:else if id === 'link'}
    {#if !p.draft}
      {@const url = shareUrl(d.ws.data.view.links, p.task.listId, p.task.id)}
      {#snippet icon()}{#if copied.url === url}<Check />{:else}<Link2 />{/if}{/snippet}
      {@render quickButton(
        id,
        copied.url === url ? m.link_copied_short() : m.copy_link(),
        icon,
        // Not in a menu: nothing to close once it has said Copied.
        () => copyFromMenu(new Event('copy'), url, () => {}),
      )}
    {/if}
  {:else if id === 'duplicate'}
    {#if !p.draft}
      {#snippet icon()}<Copy />{/snippet}
      {@render quickButton(id, m.duplicate(), icon, () => {
        edit.flush();
        void d.ws.act.duplicate(p.task);
      })}
    {/if}
  {/if}
{/snippet}

{#snippet tagChips()}
  <TagEditor
    part="chips"
    tags={p.task.tags}
    suggestions={p.tags}
    onchange={(t) => {
      edit.flush();
      p.onchange(p.task.id, { tags: t });
    }}
  />
{/snippet}

<!-- `keys`: with the key that sets it while the task is open (0–3) -->
{#snippet priorityItems(keys = false)}
  {#each PRIORITIES as level (level.value)}
    <DropdownMenu.Item onSelect={() => p.onchange(p.task.id, { priority: level.value })}>
      <Flag class={cn(level.text, level.value && 'fill-current')} />
      <span class="flex-1">{level.label()}</span>
      {#if p.task.priority === level.value}<Check class="size-4" />{/if}
      {#if keys}<DropdownMenu.Shortcut class="ms-0 w-3 text-center"
          >{level.value}</DropdownMenu.Shortcut
        >{/if}
    </DropdownMenu.Item>
  {/each}
{/snippet}

{#snippet attachItems()}
  <DropdownMenu.Item onSelect={() => d.pickFiles()} data-testid="attach-files">
    <FolderOpen />
    {m.attach_files()}
  </DropdownMenu.Item>
  <DropdownMenu.Item onSelect={d.draw} data-testid="attach-drawing">
    <Signature />
    {m.attach_drawing()}
  </DropdownMenu.Item>
{/snippet}

{#snippet assignItems()}
  {#each d.members as u (u.id)}
    <DropdownMenu.Item
      onSelect={() => {
        edit.flush();
        p.onchange(p.task.id, { assignee: u.id });
      }}
    >
      <MemberAvatar userId={u.id} email={u.email} />
      <span class="flex-1">
        {u.id === app.me?.id
          ? m.assignee_you({ name: app.nameOf(u.id, u.email) })
          : app.nameOf(u.id, u.email)}
      </span>
      {#if p.task.assignee === u.id}<Check class="size-4" />{/if}
    </DropdownMenu.Item>
  {/each}
  {#if p.task.assignee}
    <DropdownMenu.Separator />
    <DropdownMenu.Item
      onSelect={() => {
        edit.flush();
        p.onchange(p.task.id, { assignee: null });
      }}
    >
      <UserRoundX />
      {m.unassign()}
    </DropdownMenu.Item>
  {/if}
{/snippet}

<!-- Phones: what's set, as chips; each opens its sheet. -->
<!-- `line`: on one line, the words cut short with … (tags, a name), never wrapping under the
     icon as a long date may (sxMMh4jY). -->
{#snippet phoneChip(
  label: string,
  testid: string,
  onclick: () => void,
  inner: Snippet,
  line = false,
)}
  <Button
    variant="ghost"
    class={cn(chip(true), line && 'flex-nowrap whitespace-nowrap')}
    aria-label={label}
    data-testid={testid}
    {onclick}
  >
    {@render inner()}
  </Button>
{/snippet}

<!-- Where it is (fIfRS3I6), always at the start of the bottom row and nothing else there (that
     spot is the place's alone); a press opens Move to. Its list's icon on a grey tile, the list's
     name and a calm ⌄, its section small and grey under it. -->
{#snippet placeText()}
  {#if d.taskList}<span class="place-tile grid shrink-0 place-items-center"
      ><ListIcon list={d.taskList} class="shrink-0" /></span
    >{/if}
  <span class="flex min-w-0 flex-col items-start gap-0.5 text-start leading-tight">
    <span class="text-foreground flex max-w-full min-w-0 items-center gap-1">
      <span class="truncate">{d.listName}</span>
      <ChevronDown class="size-3.5 shrink-0 opacity-60" />
    </span>
    {#if d.taskSection}
      <span class="text-muted-foreground text-micro flex max-w-full min-w-0 items-center gap-1">
        <span class="truncate">{d.taskSection.name || m.untitled()}</span>
      </span>
    {/if}
  </span>
{/snippet}
{#snippet placeChip()}
  <!-- A chip without its fill (chip.ts: the chips' size, padding and type), its tile lined up with
       the card's edge; the fill shows under the pointer or a press. One line: the names shorten,
       the tile and ⌄ stay. -->
  {@const cls = cn(
    'min-w-0 shrink',
    chip(p.touch),
    'shrink flex-nowrap whitespace-nowrap bg-transparent rounded-control h-auto py-1 gap-2.5',
    p.touch ? '-ms-3' : '-ms-2.5',
    'text-muted-foreground',
  )}
  {#if p.touch}
    <Button
      variant="muted"
      size="sm"
      class={cls}
      aria-label={m.move_to()}
      data-testid="detail-place"
      onclick={() => (d.phoneSheet = 'place')}
    >
      {@render placeText()}
    </Button>
  {:else}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="muted"
            size="sm"
            class={cls}
            aria-label={m.move_to()}
            {...tip(m.move_to())}
            data-testid="detail-place"
          >
            {@render placeText()}
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      {@render moveMenu('start')}
    </DropdownMenu.Root>
  {/if}
{/snippet}

{#snippet commentChip()}
  {#if !p.draft && p.task.comments.length}
    <!-- The comments, as what's on the task, last (dz8wcSxX: no comment button in the row):
         tinted while some are new. A tap goes to the first new one, the next down to the end
         with the cursor in the reply field (TaskComments.reveal). -->
    <Button
      variant="ghost"
      class={cn(
        chip(p.touch),
        'shrink-0 tabular-nums',
        d.hadUnread &&
          'bg-primary/12 text-primary-text hover:bg-primary/18 hover:text-primary-text',
      )}
      aria-label={m.comments_show({ count: p.task.comments.length })}
      {...tip(m.comments_show({ count: p.task.comments.length }))}
      data-testid="comments-jump"
      data-unread={d.hadUnread || undefined}
      onclick={(e) => void d.jumpToComments(e.currentTarget)}
    >
      <MessageSquare class={d.hadUnread ? 'fill-current' : 'text-muted-foreground'} />
      {p.task.comments.length}
    </Button>
  {/if}
{/snippet}

{#snippet pinChip()}
  <!-- Pinned, as what's set on the task (fIfRS3I6). Phones: a tap opens ⋯, where Unpin is;
       desktop: its x unpins. -->
  {#if p.task.pinnedAt && p.onpin && !p.draft}
    {#snippet pinned()}
      <Pin class="text-muted-foreground" />
      {m.group_pinned()}
    {/snippet}
    {#if p.touch}
      {@render phoneChip(
        m.group_pinned(),
        'detail-pinned',
        () => {
          d.moreExpanded = false;
          d.phoneSheet = 'more';
        },
        pinned,
      )}
    {:else}
      {#snippet pinnedChip()}
        <span class={cn(chip(), 'pe-6')} data-testid="detail-pinned">{@render pinned()}</span>
      {/snippet}
      {@render clearable(pinnedChip, m.unpin_task(), 'clear-pinned', () => p.onpin!())}
    {/if}
  {/if}
{/snippet}

{#snippet chips()}
  <!-- What's set on the task, on its own line over the band; unset things are in the bottom row
       and ⋯. Closer to the band than to what's above it (fIfRS3I6). -->
  <div
    class="flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden"
    style="margin-top: -10px; margin-bottom: 4px"
    data-testid="detail-chips"
  >
    {#if p.onrestart}
      <!-- Restored from the new task given up last time: a tap starts empty instead. -->
      <button
        type="button"
        class={cn(chip(p.touch), 'focus-ring')}
        aria-label={m.draft_restored_drop()}
        {...tip(m.draft_restored_drop())}
        data-testid="draft-restored"
        onclick={() => {
          edit.flush();
          p.onrestart!();
        }}
      >
        <History />
        {m.draft_restored()}
        <X class="text-muted-foreground" />
      </button>
    {/if}
    {#if d.hasWhen && !d.note && !d.footerDueOpen && !d.footerDeadlineOpen}{@render when(
        false,
      )}{/if}
    {@render pinChip()}
    {#if p.task.priority}
      {#if p.touch}
        {#snippet flag()}
          <Flag class={cn(d.currentPriority.text, 'fill-current')} />
          {d.currentPriority.label()}
        {/snippet}
        {@render phoneChip(
          `${m.priority()}: ${d.currentPriority.label()}`,
          'priority',
          () => (d.phoneSheet = 'priority'),
          flag,
        )}
      {:else}
        {#snippet picker()}
          <PriorityPicker
            value={p.task.priority}
            chip
            class={cn(chip(), 'pe-6')}
            onchange={(priority) => p.onchange(p.task.id, { priority })}
          />
        {/snippet}
        {@render clearable(picker, m.remove_priority(), 'clear-priority', () =>
          p.onchange(p.task.id, { priority: 0 }),
        )}
      {/if}
    {/if}
    {#if p.touch}
      {#if d.assigneeMember && !d.note}
        {#snippet who()}
          <MemberAvatar
            userId={d.assigneeMember!.id}
            email={d.assigneeMember!.email}
            class="size-5"
          />
          <span class="truncate">{app.nameOf(d.assigneeMember!.id, d.assigneeMember!.email)}</span>
        {/snippet}
        {@render phoneChip(
          m.assigned_to({ name: app.nameOf(d.assigneeMember.id, d.assigneeMember.email) }),
          'assignee',
          () => (d.phoneSheet = 'assignee'),
          who,
          true,
        )}
      {/if}
      <!-- One chip each, with its colour (8bD84R6A). -->
      {#each p.task.tags as tag (tag)}
        {#snippet oneTag()}
          <TagDot {tag} />
          <span class="truncate">{tag}</span>
        {/snippet}
        {@render phoneChip(
          `${m.tags()}: ${tag}`,
          'detail-tags',
          () => (d.phoneSheet = 'tags'),
          oneTag,
          true,
        )}
      {/each}
    {:else}
      {#if d.assigneeMember && !d.note}
        {#snippet assigneePicker()}
          <AssigneePicker
            value={p.task.assignee}
            members={d.members}
            me={app.me?.id}
            class={cn(chip(), 'ps-1 pe-6')}
            onchange={(assignee) => {
              edit.flush();
              p.onchange(p.task.id, { assignee });
            }}
          />
        {/snippet}
        {@render clearable(assigneePicker, m.unassign(), 'clear-assignee', () =>
          p.onchange(p.task.id, { assignee: null }),
        )}
      {/if}
      {@render tagChips()}
    {/if}
    {@render commentChip()}
  </div>
{/snippet}

<!-- The bottom row, the same everywhere: what's set on the task and the comment count (as chips)
     on the left; on the right ⊕ first, then the date and deadline (until set), checklist and move
     (priority, moving and tags are in ⊕ too), or the actions chosen in Settings. Without room
     for both, the buttons go on a line of their own, and wrap when there are many. Changes save as
     they're made; Save at the end (a desktop's card in place, the phone's sheet) only closes.
     Phones, in place: a round ✓ instead, which adds a new task; a new task's sheet: a round ↑
     (send), which adds it (closing that sheet keeps it as a draft). -->
{#snippet footer()}
  <!-- Touch screens, typing: a tap on a button here keeps the field (and the keyboard) until it
       has done its part. Letting go of the field at once would close the keyboard and move
       everything before the tap ends, which then lands beside the button and does nothing. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="flex flex-col gap-1.5"
    onmousedown={(e) => {
      const field = document.activeElement;
      if (!p.touch || !(field instanceof HTMLElement) || !d.root?.contains(field)) return;
      if (!field.matches('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
      // Done (its click has run), and nothing else took over: the keyboard goes as it would have.
      (e.currentTarget as HTMLElement).addEventListener(
        'click',
        () =>
          setTimeout(() => {
            if (document.activeElement === field) field.blur();
          }),
        { once: true },
      );
    }}
  >
    {@render chips()}
    <!-- The band (fIfRS3I6): where it is, then the actions, on one line that never wraps (the
         list's and the section's names shorten to fit), on a shade of its own out to the card's
         edges (its ::before reaches past its sides and bottom: `bandBox`). -->
    <div
      class="flex min-w-0 flex-nowrap items-center gap-1.5"
      style={bandBox}
      bind:this={bandEl}
      data-place-band
      data-band-out={bandBox ? '' : undefined}
    >
      {@render placeChip()}
      <div class="ms-auto flex shrink-0 items-center justify-end gap-0" data-quick-actions>
        {#each DETAIL_ACTIONS as a (a.id)}
          {#if a.id === 'due'}
            <!-- Also while its menu is open from ⊕: the menu needs its button. -->
            {#if ((d.quick.has('due') && !d.hasWhen) || d.footerDueOpen) && !d.note}{@render when(
                true,
              )}{/if}
          {:else if a.id === 'deadline'}
            {#if ((d.quick.has('deadline') && !p.task.deadline) || d.footerDeadlineOpen) && !d.note}{@render when(
                true,
                'deadline',
              )}{/if}
          {:else if d.quick.has(a.id)}
            {@render quickAction(a.id)}
          {/if}
        {/each}
        <!-- ⋯, everything else that can be set or done: the last action, before Save (xwLID0Cr; a ⊕
           first until then, VBFnoNnj). The same menu as its row's right-click. -->
        {#if p.touch}
          <Button
            variant="ghost"
            size="icon"
            class={['text-muted-foreground', QUICK]}
            aria-label={m.more()}
            {...tip(m.more())}
            data-testid="detail-more"
            onclick={() => {
              d.moreExpanded = false;
              d.phoneSheet = 'more';
            }}
          >
            <Ellipsis />
          </Button>
        {:else}
          <TaskDetailMore {p} {d} {edit} {checklist} class={QUICK} />
        {/if}
        {#if p.touch && p.draft && voice.info && ((!edit.title.trim() && !edit.body.trim() && !p.draftFilled) || voiceOn)}
          <!-- A new task with nothing written yet: a mic in the ✓'s or ↑'s place speaks the title (it
             stays while listening). Once something is, ✓ or ↑ adds it (as "Unnamed task" without a
             title: qTu0DKlU). -->
          <DraftVoice
            value={edit.title}
            onheard={(t) => {
              edit.title = t;
              edit.queue({ title: t });
            }}
            bind:listening={voiceOn}
          />
        {:else if d.saveButton && d.inPlace}
          <!-- Phones, in place: a round ✓ (iDcuiHdM; its sizes: `data-round` below). -->
          <Button
            size="icon"
            class="rounded-full shadow-sm"
            data-round
            aria-label={m.save()}
            data-testid="detail-save"
            onclick={save}
          >
            <Check class="stroke-[2.5]" />
          </Button>
        {:else if d.sendButton}
          <!-- The new task's sheet: adds it, as Enter does; with nothing written there's nothing to add
             (without a title but with a description, it's an "Unnamed task": qTu0DKlU). -->
          <Button
            size="icon-lg"
            class="disabled:bg-muted disabled:text-muted-foreground rounded-full shadow-sm disabled:opacity-100 disabled:shadow-none"
            data-round
            aria-label={m.add_draft()}
            {...tip(m.add_draft())}
            disabled={!edit.title.trim() && !edit.body.trim() && !p.draftFilled}
            data-testid="draft-send"
            onclick={() => edit.finish()}
          >
            <ArrowUp class="stroke-[2.5]" />
          </Button>
        {:else if d.saveButton}
          <!-- Primary buttons, hover included (a ghost button with the accent on top went near black
             under the pointer in dark mode: the ghost's own dark hover won) -->
          <Button
            size="sm"
            class={cn(
              // An action: the accent, as the primary buttons
              'rounded-md',
              p.touch ? 'px-4 text-row' : 'px-3 text-meta',
            )}
            data-testid="detail-save"
            onclick={save}
          >
            {m.save()}
          </Button>
        {/if}
      </div>
    </div>
  </div>
{/snippet}

{#if p.readonly}
  <TaskDetailFacts {p} {d} />
{:else}
  {@render footer()}
{/if}

<style>
  /* The place's tile: its list's icon on a faint grey of the text's colour */
  .place-tile {
    width: 2rem;
    height: 2rem;
    border-radius: 0.625rem;
    background: color-mix(in oklab, var(--foreground) 5%, transparent);
  }
  .place-tile > :global(*) {
    width: 1.125rem !important;
    height: 1.125rem !important;
  }
  /* The bottom row's icon buttons side by side, 40 px wide on phones, 36 on desktop (by the card's
     own layout, else the pointer: `--quick-w` below); ✓ / Save keep theirs (fIfRS3I6) */
  :global([data-quick-actions] > :not([data-testid='detail-save'], [data-testid='draft-send'])) {
    width: var(--quick-w) !important;
    min-width: 0 !important;
  }
  /* ✓ / Save / ↑ a little apart from them */
  :global([data-quick-actions] > :is([data-testid='detail-save'], [data-testid='draft-send'])) {
    margin-inline-start: 8px;
  }
  /* The round ✓ (phones in place) and ↑ (a new task's sheet): a 42 px circle, a 24 px icon; its
     shadow lighter in dark mode, where the app's was too much; the ✓ a touch low in its circle,
     where it looks centred */
  :global([data-quick-actions] > [data-round]) {
    width: 42px !important;
    height: 42px !important;
    min-width: 0 !important;
    min-height: 0 !important;
  }
  :global([data-quick-actions] > [data-round] svg) {
    width: 24px !important;
    height: 24px !important;
  }
  :global([data-testid='detail-save'][data-round] svg) {
    translate: 0 1.5px;
  }
  :global(.dark [data-quick-actions] > [data-round]) {
    box-shadow:
      0 0 1px rgb(0 0 0 / 3%),
      0 1px 3px rgb(0 0 0 / 5%) !important;
  }
  /* The card's bottom and right padding with the band: 8 px below it; right, the text's room (4 px
     phones, 8 desktop: `--text-room`), the band's row keeping its own right of its ✓ (11 px
     phones, 13 desktop: `--band-room`), the card's padding made up for. The card at rest only:
     full screen keeps what it holds where the card had it, and the morph lays out its paddings
     itself, with these values (FloatTaskCard `bandPad`). */
  :global([data-float-card][data-state='card']:not([data-morphing], [data-dragged])[data-banded]) {
    padding-bottom: 8px !important;
    padding-inline-end: var(--text-room) !important;
  }
  :global([data-float-card] [data-place-band]) {
    margin-inline-end: calc(var(--band-room) - var(--text-room));
  }
  /* (What scrolls out to the card's edge, its bar there, the text's room inside it) */
  :global([data-float-card][data-banded] [data-testid='inline-scroll']) {
    margin-inline-end: calc(-1 * var(--text-room)) !important;
    padding-inline-end: var(--text-room) !important;
  }
  /* The side panel and the sheets, whose paddings aren't the card's: the band's room below and
     right (the band reaches past them), or the sheet's row's (above the phone's gesture bar) */
  :global([data-testid='detail-panel'][data-banded]),
  :global([data-slot='sheet-content'][data-banded]) {
    padding-bottom: 8px !important;
  }
  :global(:is([data-testid='detail-panel'], [data-slot='sheet-content']) [data-place-band]) {
    margin-inline-end: calc(var(--band-room) - var(--spacing) * 6);
  }
  :global([data-testid='task-sheet'] [data-sheet-footer][data-banded]) {
    padding-inline-end: var(--band-room) !important;
    padding-bottom: max(8px, env(safe-area-inset-bottom)) !important;
  }
  /* Phones' room or desktop's: by the card's layout (a phone's card in a narrow window with a
     mouse is a phone's), else by the pointer (the sheets, the panel) */
  :global(html) {
    --band-room: 13px;
    --text-room: 8px;
    --quick-w: 36px;
  }
  :global(html[data-pointer='touch']),
  :global([data-float-card][data-phone]) {
    --band-room: 11px;
    --text-room: 4px;
    --quick-w: 40px;
  }
  :global([data-float-card]:not([data-phone])) {
    --band-room: 13px;
    --text-room: 8px;
    --quick-w: 36px;
  }
  /* The band: 8 px above its line, its shade (black, 3 % light, 10 % dark) out to the edges of what
     it's in (measured above), square at the top, that one's corners at the bottom */
  :global([data-place-band]) {
    position: relative;
    isolation: isolate;
    padding-top: 8px;
  }
  :global([data-place-band]::before) {
    content: '';
    position: absolute;
    z-index: -1;
    inset: 0 calc(-1 * var(--band-r, 0px)) calc(-1 * var(--band-b, 0px))
      calc(-1 * var(--band-l, 0px));
    border-radius: 0 0 var(--band-radius, 0px) var(--band-radius, 0px);
    background: rgb(0 0 0 / 3%);
  }
  :global(.dark [data-place-band]::before) {
    background: rgb(0 0 0 / 10%);
  }
  /* Its shade only once it reaches out to those edges: grown there from its own box, it counted as
     a layout shift (a phone's link opening a task in the sheet, link-start.spec) */
  :global([data-place-band]:not([data-band-out])::before) {
    display: none;
  }
  /* With nothing set on the task (no chips over it), 4 px closer to what's above. (No :has():
     see `data-banded`.) */
  :global(
    :is([data-testid='detail-chips']:empty + [data-place-band], [data-place-band]:first-child)
  ) {
    margin-top: -4px;
  }
</style>
