<script lang="ts">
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
  import FolderInput from '@lucide/svelte/icons/folder-input';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import DueEditor from './DueEditor.svelte';
  import PriorityPicker from './PriorityPicker.svelte';
  import AssigneePicker from './AssigneePicker.svelte';
  import { app } from '#lib/app.svelte.js';
  import Bell from '@lucide/svelte/icons/bell';
  import BellOff from '@lucide/svelte/icons/bell-off';
  import TagEditor from './TagEditor.svelte';
  import MoveToMenu from './MoveToMenu.svelte';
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
   * The bottom row's icon buttons (xwLID0Cr), 4 px apart: the phone card's 48 px on touch with a
   * 22 px icon (Material's 48 dp target, 24 dp icon), the panel's 32 px with an 18 px one. Sizes
   * follow the pointer (kit.css "Control sizes"): a narrow mouse window keeps them dense.
   */
  const QUICK = $derived(
    p.touch
      ? 'size-control-lg [&_svg:not([class*=size-])]:size-[22px]'
      : 'size-control [&_svg:not([class*=size-])]:size-[18px]',
  );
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

{#snippet moveButton()}
  {#if p.touch}
    <Button
      variant="ghost"
      size="icon"
      class={['text-muted-foreground', QUICK]}
      aria-label={m.move_to()}
      {...tip(m.move_to())}
      data-testid="move-button"
      onclick={() => (d.phoneSheet = 'place')}
    >
      <FolderInput />
    </Button>
  {:else}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="icon-sm"
            class={['text-muted-foreground', QUICK]}
            aria-label={m.move_to()}
            {...tip(m.move_to())}
            data-testid="move-button"
          >
            <FolderInput />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      {@render moveMenu('end')}
    </DropdownMenu.Root>
  {/if}
{/snippet}

<!-- Desktop: the lists and their sections to move it to (or a new task's to put it in). -->
{#snippet moveMenu(align: 'start' | 'end')}
  <DropdownMenu.Content
    {align}
    side="top"
    class="max-h-[60vh] min-w-48 overflow-y-auto"
    data-testid="move-menu"
  >
    <MoveToMenu
      lists={p.lists}
      listId={p.task.listId}
      section={d.taskSection?.id ?? null}
      onpick={(listId, section) => {
        edit.flush();
        if (p.draft && listId === p.task.listId) p.onchange(p.task.id, { section });
        else p.onmove(listId, section);
      }}
    />
  </DropdownMenu.Content>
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
  {:else if id === 'move'}
    <!-- A new task's: where it'll be added (phones' sheets and cards over the page have their
         place chip for that). -->
    {#if !p.draft || (!p.touch && !p.showPlace)}{@render moveButton()}{/if}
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
{#snippet phoneChip(label: string, testid: string, onclick: () => void, inner: Snippet)}
  <Button variant="ghost" class={chip(true)} aria-label={label} data-testid={testid} {onclick}>
    {@render inner()}
  </Button>
{/snippet}

{#snippet chips()}
  <!-- What's set on the task, and where it lives; unset things are in the footer and ⊕. -->
  <div class="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="detail-chips">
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
    {#snippet place()}
      {#if d.taskList}<ListIcon list={d.taskList} class="shrink-0" />{/if}
      <span class="truncate"
        >{d.taskList?.name || m.untitled()}{#if d.taskSection}&nbsp;› {d.taskSection.name ||
            m.untitled()}{/if}</span
      >
    {/snippet}
    <!-- A desktop's new task over the page (another list's, as I's for the Inbox): where it goes,
         as the phone's sheet shows it; a press picks another place (rkxoYMdZ). -->
    {#if !p.touch && p.draft && p.showPlace}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="ghost"
              class={chip()}
              aria-label={m.list()}
              {...tip(m.move_to())}
              data-testid="detail-place"
            >
              {@render place()}
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        {@render moveMenu('start')}
      </DropdownMenu.Root>
    {/if}
    {#if p.touch}
      <!-- Where a new task goes, in the sheet over any page (in place, it's the list it's in, as
           on a desktop); a task's place is under ⊕ → Move to. -->
      {#if p.draft && !p.inline}{@render phoneChip(
          m.list(),
          'detail-place',
          () => (d.phoneSheet = 'place'),
          place,
        )}{/if}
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
        )}
      {/if}
      {#if p.task.tags.length}
        {#snippet tagList()}
          <TagIcon class="text-muted-foreground shrink-0" />
          <span class="truncate">{p.task.tags.join(' ')}</span>
        {/snippet}
        {@render phoneChip(
          `${m.tags()}: ${p.task.tags.join(', ')}`,
          'detail-tags',
          () => (d.phoneSheet = 'tags'),
          tagList,
        )}
      {/if}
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
    {#if !p.draft && p.task.comments.length}
      <!-- The comments, as what's on the task, last (dz8wcSxX: no comment button in the row):
           tinted while some are new. A tap goes to the first new one, the next down to the end
           with the cursor in the reply field (TaskComments.reveal). -->
      <Button
        variant="ghost"
        class={cn(
          chip(p.touch),
          'tabular-nums',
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
    class="flex flex-wrap items-center gap-x-0.5 gap-y-1"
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
    <div class="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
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
        <!-- Phones, in place: a round ✓ (iDcuiHdM). -->
        <Button
          size="icon-lg"
          class="ms-1.5 rounded-full shadow-sm [&_svg:not([class*='size-'])]:size-5.5"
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
          class="disabled:bg-muted disabled:text-muted-foreground ms-1.5 rounded-full shadow-sm disabled:opacity-100 disabled:shadow-none [&_svg:not([class*='size-'])]:size-5.5"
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
            'ms-1.5 rounded-md',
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
{/snippet}

{#if p.readonly}
  <TaskDetailFacts {p} {d} />
{:else}
  {@render footer()}
{/if}
