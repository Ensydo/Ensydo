<script lang="ts">
  import Bell from '@lucide/svelte/icons/bell';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import Flag from '@lucide/svelte/icons/flag';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import RepeatIcon from '@lucide/svelte/icons/refresh-cw';
  import Sofa from '@lucide/svelte/icons/sofa';
  import { app } from '#lib/app.svelte.js';
  import { chip } from '#lib/chip.js';
  import { deadlineLabel, dueByLabel, dueLabel, localDate } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { colorBg } from '#lib/lists.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import type { DetailProps } from '#lib/task-detail/props.js';
  import type { DetailState } from '#lib/task-detail/state.svelte.js';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * A task's bottom row where it can't be changed (TaskDetail `readonly`: a list's read-only
   * link): what's set and the comment count, as the chips the details show (TaskDetailFooter),
   * only to read: no pickers, no ⊕, no x.
   */
  let { p, d }: { p: DetailProps; d: DetailState } = $props();

  const today = localDate();
  const t = $derived(p.task);
  const open = $derived(!t.completedAt);
  const late = $derived(
    open && ((!!t.start && t.start.date < today) || (!!t.deadline && t.deadline.date <= today)),
  );
  const now = $derived(open && !late && t.start?.date === today);
  const reminders = $derived(t.reminders.length > 0 || t.deadlineReminders.length > 0);
  const fact = $derived(cn(chip(p.touch), 'hover:bg-fill-quiet cursor-default'));
</script>

<div class="flex flex-wrap items-center gap-x-0.5 gap-y-1" data-testid="detail-facts">
  <div class="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="detail-chips">
    {#if (t.start || t.someday || t.deadline) && !d.note}
      <span
        class={cn(
          fact,
          late
            ? 'bg-destructive/10 text-destructive hover:bg-destructive/10'
            : now
              ? 'bg-info/10 text-info hover:bg-info/10'
              : 'text-muted-foreground',
        )}
        data-testid="detail-when"
      >
        {#if t.start || t.someday}
          {#if t.someday && !t.start}<Sofa />{:else}<CalendarDays />{/if}
          <span data-testid="when-start"
            >{t.start
              ? t.evening
                ? m.this_evening()
                : dueLabel(t.start, today)
              : m.view_someday()}</span
          >
          {#if t.deadline}
            <span class="text-muted-foreground" aria-hidden="true">→</span>
            <Hourglass />
            <span data-testid="when-deadline">{deadlineLabel(t.deadline, today)}</span>
          {/if}
        {:else if t.deadline}
          <Hourglass />
          <span data-testid="when-deadline">{dueByLabel(t.deadline, today)}</span>
        {/if}
        {#if t.repeat}<RepeatIcon class="size-3.5" aria-label={m.repeats()} />{/if}
        {#if reminders}<Bell class="size-3.5" aria-label={m.reminders()} />{/if}
      </span>
    {/if}
    {#if t.priority}
      <span class={fact} data-testid="priority">
        <Flag class={cn(d.currentPriority.text, 'fill-current')} />
        {d.currentPriority.label()}
      </span>
    {/if}
    {#if d.assigneeMember && !d.note}
      {@const name = app.nameOf(d.assigneeMember.id, d.assigneeMember.email)}
      <span class={cn(fact, 'ps-1')} aria-label={m.assigned_to({ name })} data-testid="assignee">
        <MemberAvatar
          userId={d.assigneeMember.id}
          email={d.assigneeMember.email}
          class={p.touch ? 'size-5' : 'size-4'}
        />
        <span class="truncate">{name}</span>
      </span>
    {/if}
    {#each t.tags as tag (tag)}
      <span class={cn(fact, 'text-foreground')} data-testid="tag">
        <span class="size-1.5 shrink-0 rounded-full {colorBg(app.tagColor(tag))}" aria-hidden="true"
        ></span>
        {tag}
      </span>
    {/each}
    {#if t.comments.length}
      <!-- As the details' chip (TaskDetailFooter, dz8wcSxX): a tap shows the newest. -->
      <Button
        variant="ghost"
        class={cn(chip(p.touch), 'tabular-nums')}
        aria-label={m.comments_show({ count: t.comments.length })}
        {...tip(m.comments_show({ count: t.comments.length }))}
        data-testid="comments-jump"
        onclick={(e) => void d.jumpToComments(e.currentTarget)}
      >
        <MessageSquare class="text-muted-foreground" />
        <span aria-hidden="true">{t.comments.length}</span>
      </Button>
    {/if}
  </div>
</div>
