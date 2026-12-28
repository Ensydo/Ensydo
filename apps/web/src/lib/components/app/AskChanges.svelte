<script lang="ts">
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import { pickKey, ticked } from '#lib/ai/ask.svelte.js';
  import { findTask } from '#lib/ai/ask-changes.js';
  import { sharedText } from '#lib/ai/shared-text.js';
  import {
    stale,
    type FieldChange,
    type Field,
    type Preview,
    type Value,
    type Why,
  } from '#lib/ai/changes.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { dueLabel } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { Due } from '@ensydo/kernel';

  /**
   * Ask's proposed changes before → after (a9p7Ewvq), a checkbox per field: for an answer's
   * changes and for undoing the last Ask change. A field that changed since it was shown is
   * unticked and says so (ticked, that change is overwritten); what isn't offered says why.
   */
  let {
    preview,
    picks = $bindable(),
    disabled = false,
    id,
  }: {
    preview: Preview;
    picks: Record<string, boolean>;
    disabled?: boolean;
    /** For the checkboxes' IDs */
    id: string;
  } = $props();

  const ws = getWorkspace();
  const now = (taskId: string) => findTask(ws, taskId);

  const FIELD: Record<Field, () => string> = {
    title: m.ask_change_title,
    done: m.ask_change_done,
    start: m.ask_change_start,
    deadline: m.ask_change_deadline,
    priority: m.ask_change_priority,
    tags: m.ask_change_tags,
    list: m.ask_change_list,
  };
  const PRIORITY = [m.priority_none, m.priority_low, m.priority_medium, m.priority_high];

  function show(field: Field, v: Value): string {
    switch (field) {
      case 'start':
      case 'deadline':
        return v ? dueLabel(v as Due, ws.nav.today) : m.ask_change_none();
      case 'priority':
        return (PRIORITY[v as number] ?? m.priority_none)();
      case 'tags':
        return (v as string[]).length
          ? (v as string[]).map((t) => `#${t}`).join(' ')
          : m.ask_change_none();
      case 'list':
        return ws.model.listNames.get(v as string) ?? m.list_inbox();
      case 'done':
        return v ? m.ask_change_checked() : m.ask_change_open();
      default:
        return (v as string) || m.untitled();
    }
  }

  function why(w: Why | undefined, c?: FieldChange): string {
    switch (w) {
      case 'series':
        return m.ask_why_series();
      case 'along':
        return m.ask_why_along({ count: c?.n ?? 0 });
      case 'sharing':
        return m.ask_why_sharing();
      case 'changed':
        return m.ask_why_changed();
      case 'repeats':
        return m.ask_why_repeats();
      case 'note':
        return m.ask_why_note();
      case 'subtask':
        return m.ask_why_subtask();
      case 'gone':
        return m.ask_why_gone();
      default:
        return '';
    }
  }
</script>

<ul class="flex flex-col gap-3" data-testid="ask-changes">
  {#each preview.tasks as t (t.id)}
    <li class="flex flex-col gap-1" data-testid="ask-change">
      <p class="flex min-w-0 items-baseline gap-2 px-2 text-sm">
        <span class="min-w-0 flex-1 truncate font-medium" data-testid="ask-change-task"
          >{t.title || m.untitled()}</span
        >
        {#if t.sharedWith}
          <span class="text-muted-foreground text-meta shrink-0" data-testid="ask-change-shared"
            >{sharedText(t.sharedWith)}</span
          >
        {/if}
      </p>
      {#each t.fields as c (c.field)}
        {@const box = `${id}-${t.id}-${c.field}`}
        {@const changed = c.why === 'changed' || (!disabled && stale(c, now(t.id)))}
        <label
          for={box}
          class="flex items-start gap-2 px-2 py-1 text-sm"
          data-testid="ask-change-field"
          data-field={c.field}
        >
          <Checkbox
            id={box}
            class="mt-0.5"
            {disabled}
            checked={ticked(picks, t, c, now)}
            onCheckedChange={(on) => (picks = { ...picks, [pickKey(t, c.field)]: on === true })}
          />
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="flex min-w-0 flex-wrap items-center gap-x-1.5">
              <span class="text-muted-foreground">{FIELD[c.field]()}</span>
              <span class="text-muted-foreground line-through" data-testid="ask-change-before"
                >{show(c.field, c.before)}</span
              >
              <ArrowRight class="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
              <span data-testid="ask-change-after">{show(c.field, c.after)}</span>
            </span>
            {#if changed || c.why}
              <span class="text-muted-foreground text-meta" data-testid="ask-change-why"
                >{why(changed ? 'changed' : c.why, c)}</span
              >
            {/if}
          </span>
        </label>
      {/each}
      {#each t.left as l (l.field)}
        <p class="text-muted-foreground text-meta px-2 ps-8" data-testid="ask-change-left">
          {l.why === 'gone' ? why('gone') : `${FIELD[l.field]()}: ${why(l.why)}`}
        </p>
      {/each}
    </li>
  {/each}
  {#if preview.more}
    <li class="text-muted-foreground text-meta px-2" data-testid="ask-changes-more">
      {m.ask_changes_more({ count: preview.more })}
    </li>
  {/if}
</ul>
