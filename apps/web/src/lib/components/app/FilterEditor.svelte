<script lang="ts" module>
  import { DATE_PRESETS, type FilterDate, type FilterRules } from '@ensydo/kernel';

  export type FilterChanges = { name: string; icon: string | null; rules: FilterRules };
</script>

<script lang="ts">
  import { segmentGlide } from '#lib/segment-glide.js';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Flag from '@lucide/svelte/icons/flag';
  import { tick } from 'svelte';
  import { cyclePick, formatAssignees, parseAssignees } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { chip } from '#lib/chip.js';
  import { m } from '#lib/i18n.js';
  import { PRIORITIES } from '#lib/priority.js';
  import { tagKey, type List, type SavedFilter } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import IconChooser from './IconChooser.svelte';
  import ListIcon from './ListIcon.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import { releaseKeyboard } from '#lib/keyboard.svelte.js';
  import { scrollFade } from '#lib/scroll-fade.js';

  /**
   * Makes a saved filter or edits one: a name, an icon, and rules built from toggle chips (tags,
   * lists, priority, start date, deadline, assignee, status). A row with nothing chosen doesn't
   * restrict; the rows together all have to match. An assignee chip goes round as it's chosen
   * again: Me, Not me, off (Unassigned, Assigned, off), as the filter bar's Assigned to does.
   */
  let {
    filter,
    creating = false,
    phone = false,
    lists,
    tags,
    onsave,
    onclose,
  }: {
    /** The filter to edit; null (and not creating) closes the dialog */
    filter: SavedFilter | null;
    creating?: boolean;
    phone?: boolean;
    /** Lists a rule can name (not the trash or archive) */
    lists: List[];
    /** The tags in use */
    tags: string[];
    /** The filter's ID, or null for a new one */
    onsave: (id: string | null, changes: FilterChanges) => void;
    onclose: () => void;
  } = $props();

  const KNOWN = [
    'tags',
    'tagsAll',
    'lists',
    'priorities',
    'assignees',
    'start',
    'deadline',
    'status',
  ] as const;
  type Priority = 0 | 1 | 2 | 3;

  let name = $state('');
  let icon = $state<string | null>(null);
  let iconOpen = $state(false);
  let ruleTags = $state<string[]>([]);
  let tagsAll = $state(false);
  let ruleLists = $state<string[]>([]);
  let priorities = $state<Priority[]>([]);
  let assignees = $state<string[]>([]);
  let start = $state<FilterDate[]>([]);
  let deadline = $state<FilterDate[]>([]);
  let status = $state<'open' | 'done' | 'wontdo' | 'all'>('open');
  let nameInput = $state<HTMLInputElement | null>(null);
  let editingId = '';

  $effect(() => {
    if (filter && filter.id !== editingId) {
      editingId = filter.id;
      const r = filter.rules;
      name = filter.name;
      icon = filter.icon;
      ruleTags = [...(r.tags ?? [])];
      tagsAll = !!r.tagsAll;
      ruleLists = [...(r.lists ?? [])];
      priorities = [...(r.priorities ?? [])];
      assignees = [...(r.assignees ?? [])];
      start = [...(r.start ?? [])];
      deadline = [...(r.deadline ?? [])];
      status = r.status ?? 'open';
    } else if (creating && editingId !== 'new') {
      editingId = 'new';
      name = '';
      icon = null;
      ruleTags = [];
      tagsAll = false;
      ruleLists = [];
      priorities = [];
      assignees = [];
      start = [];
      deadline = [];
      status = 'open';
      void tick().then(() => nameInput?.focus());
    } else if (!filter && !creating) editingId = '';
  });

  /** The tags to offer: those in use, and chosen ones that nothing has any more (to let go) */
  const tagChoices = $derived([
    ...tags,
    ...ruleTags.filter((t) => !tags.some((x) => tagKey(x) === tagKey(t))),
  ]);

  const toggle = <T,>(xs: T[], x: T, same: (a: T, b: T) => boolean = (a, b) => a === b): T[] =>
    xs.some((y) => same(y, x)) ? xs.filter((y) => !same(y, x)) : [...xs, x];

  const DATE_LABELS: Record<FilterDate, () => string> = {
    overdue: m.filter_date_overdue,
    today: m.day_today,
    tomorrow: m.day_tomorrow,
    next7: m.filter_date_next7,
    later: m.filter_date_later,
    any: m.filter_date_any,
    none: m.filter_date_none,
  };

  const title = $derived(creating ? m.new_filter() : m.filter_edit());

  function save(e?: SubmitEvent) {
    e?.preventDefault();
    if (!name.trim()) return;
    // Rules a newer client wrote that this one doesn't know are kept.
    const rules: FilterRules = { ...filter?.rules };
    for (const k of KNOWN) delete rules[k];
    if (ruleTags.length) {
      rules.tags = ruleTags;
      if (tagsAll && ruleTags.length > 1) rules.tagsAll = true;
    }
    if (ruleLists.length) rules.lists = ruleLists;
    if (priorities.length) rules.priorities = priorities;
    if (assignees.length) rules.assignees = assignees;
    if (start.length) rules.start = start;
    if (deadline.length) rules.deadline = deadline;
    if (status !== 'open') rules.status = status;
    onsave(creating ? null : (filter?.id ?? null), {
      name: name.trim(),
      icon,
      // Plain arrays: IndexedDB can't store the state proxies.
      rules: $state.snapshot(rules) as FilterRules,
    });
    onclose();
  }
</script>

{#snippet pill(on: boolean, label: string, onclick: () => void, testid?: string, color?: string)}
  <button
    type="button"
    aria-pressed={on}
    class={cn(
      chip(phone),
      'focus-ring cursor-pointer',
      on && 'bg-accent text-foreground ring-foreground/25 ring-1',
    )}
    data-testid={testid}
    {onclick}
  >
    {#if color}<Flag class={color} />{/if}
    <span class="truncate">{label}</span>
  </button>
{/snippet}

{#snippet row(label: string, id: string, content: import('svelte').Snippet)}
  <div class="flex min-w-0 flex-col gap-1.5" role="group" aria-labelledby={id}>
    <span class="text-sm font-medium" {id}>{label}</span>
    {@render content()}
  </div>
{/snippet}

{#snippet tagRow()}
  {#if tagChoices.length}
    <!-- (On a phone the sheet scrolls; no scroller inside it.) -->
    <div class={cn('flex flex-wrap gap-1.5 py-0.5', !phone && 'max-h-28 overflow-y-auto')}>
      {#each tagChoices as tag (tag)}
        {@render pill(
          ruleTags.some((t) => tagKey(t) === tagKey(tag)),
          tag,
          () => (ruleTags = toggle(ruleTags, tag, (a, b) => tagKey(a) === tagKey(b))),
          'filter-tag',
        )}
      {/each}
    </div>
    {#if ruleTags.length > 1}
      <div
        class={cn('segmented grid w-fit grid-cols-2', phone && 'segmented-lg')}
        role="radiogroup"
        {@attach segmentGlide}
      >
        {#each [{ all: false, label: m.filter_tags_any() }, { all: true, label: m.filter_tags_all() }] as o (o.label)}
          <button
            type="button"
            role="radio"
            aria-checked={tagsAll === o.all}
            class={cn('segment')}
            data-testid={o.all ? 'filter-tags-all' : 'filter-tags-any'}
            onclick={() => (tagsAll = o.all)}
          >
            {o.label}
          </button>
        {/each}
      </div>
    {/if}
  {:else}
    <p class="text-muted-foreground text-xs">{m.filter_tags_none()}</p>
  {/if}
{/snippet}

{#snippet listRow()}
  <div class={cn('flex flex-wrap gap-1.5 py-0.5', !phone && 'max-h-28 overflow-y-auto')}>
    {#each lists.filter((l) => !l.forRoutine) as l (l.id)}
      <button
        type="button"
        aria-pressed={ruleLists.includes(l.id)}
        class={cn(
          chip(phone),
          'focus-ring cursor-pointer',
          ruleLists.includes(l.id) && 'bg-accent text-foreground ring-foreground/25 ring-1',
        )}
        data-testid="filter-list"
        onclick={() => (ruleLists = toggle(ruleLists, l.id))}
      >
        <ListIcon list={l} class="size-3.5" />
        <span class="truncate">{l.inbox ? m.list_inbox() : l.name || m.untitled()}</span>
      </button>
    {/each}
  </div>
{/snippet}

{#snippet priorityRow()}
  <div class="flex flex-wrap gap-1.5">
    {#each PRIORITIES as p (p.value)}
      {@render pill(
        priorities.includes(p.value),
        p.label(),
        () => (priorities = toggle(priorities, p.value)),
        'filter-priority',
        p.text,
      )}
    {/each}
  </div>
{/snippet}

{#snippet dateRow(value: FilterDate[], set: (v: FilterDate[]) => void, testid: string)}
  <div class="flex flex-wrap gap-1.5">
    {#each DATE_PRESETS as d (d)}
      {@render pill(value.includes(d), DATE_LABELS[d](), () => set(toggle(value, d)), testid)}
    {/each}
  </div>
{/snippet}

{#snippet assigneeRow()}
  {@const picks = parseAssignees(assignees)}
  <div class="flex flex-wrap gap-1.5">
    {#each [{ id: 'me', in: m.filter_assignee_me(), out: m.filter_assignee_not_me() }, { id: 'none', in: m.filter_assignee_none(), out: m.filter_assignee_any() }] as o (o.id)}
      {@const pick = picks.get(o.id)}
      {@render pill(
        !!pick,
        pick === 'out' ? o.out : o.in,
        () => {
          const next = cyclePick(pick);
          if (next) picks.set(o.id, next);
          else picks.delete(o.id);
          assignees = formatAssignees(picks);
        },
        'filter-assignee',
      )}
    {/each}
  </div>
{/snippet}

{#snippet statusRow()}
  <div
    class={cn('segmented grid grid-cols-4', phone && 'segmented-lg')}
    role="radiogroup"
    {@attach segmentGlide}
  >
    {#each [{ value: 'open', label: m.filter_status_open() }, { value: 'done', label: m.filter_status_done() }, { value: 'wontdo', label: m.filter_status_wontdo() }, { value: 'all', label: m.filter_status_all() }] as o (o.value)}
      <button
        type="button"
        role="radio"
        aria-checked={status === o.value}
        class={cn('segment')}
        data-testid="filter-status-{o.value}"
        onclick={() => (status = o.value as typeof status)}
      >
        {o.label}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet iconButton(props: Record<string, unknown>)}
  <button
    {...props}
    type="button"
    class={cn(
      'bg-muted hover:bg-accent focus-ring relative flex shrink-0 items-center justify-center rounded-xl border',
      phone ? 'size-12' : 'size-10',
    )}
    aria-label={m.icon()}
    data-testid="filter-icon-button"
  >
    <ListIcon
      list={{ icon: icon ?? 'lucide:list-filter', color: null, inbox: false }}
      class={phone ? 'size-6 text-xl' : 'size-5 text-lg'}
    />
    <span
      class="bg-background text-muted-foreground absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border shadow-sm"
      aria-hidden="true"
    >
      <Pencil class="size-2.5" />
    </span>
  </button>
{/snippet}

{#snippet fields()}
  <div class="flex items-center gap-3">
    {#if phone}
      {@render iconButton({ onclick: () => (iconOpen = true) })}
    {:else}
      <Popover.Root bind:open={iconOpen}>
        <Popover.Trigger>
          {#snippet child({ props })}{@render iconButton(props)}{/snippet}
        </Popover.Trigger>
        <Popover.Content
          class="max-h-(--bits-floating-available-height) w-[min(24rem,calc(100vw-2rem))] p-3"
          align="start"
          collisionPadding={8}
        >
          <IconChooser value={icon} color={null} stacked onchange={(i) => (icon = i)} />
        </Popover.Content>
      </Popover.Root>
    {/if}
    <Input
      bind:ref={nameInput}
      bind:value={name}
      class={cn(
        'border-foreground flex-1 rounded-none border-0 border-b-2 bg-transparent px-0.5 font-semibold shadow-none [--focus-color:transparent] dark:bg-transparent',
        'h-auto',
        phone ? 'py-2 text-xl' : 'py-1.5 text-lg',
      )}
      placeholder={m.filter_name_placeholder()}
      aria-label={m.name()}
      data-testid="filter-name"
      maxlength={200}
      enterkeyhint="done"
    />
  </div>

  <p class="text-muted-foreground -mb-1 text-xs">{m.filter_rules_hint()}</p>
  {@render row(m.filter_rule_tags(), 'fr-tags', tagRow)}
  {@render row(m.filter_rule_lists(), 'fr-lists', listRow)}
  {@render row(m.filter_rule_priority(), 'fr-priority', priorityRow)}
  {@render row(m.filter_rule_start(), 'fr-start', startRow)}
  {@render row(m.filter_rule_deadline(), 'fr-deadline', deadlineRow)}
  {@render row(m.filter_rule_assignee(), 'fr-assignee', assigneeRow)}
  {@render row(m.filter_rule_status(), 'fr-status', statusRow)}
{/snippet}

{#if phone}
  <!-- Like New list: a sheet as high as its content, the rules scrolling between the name and
       one big button at the foot; swiping down or Back cancels. The icon is the sheet's second
       page. -->
  <BottomSheet
    bind:open={() => !!filter || creating, (o) => !o && onclose()}
    label={title}
    class="pt-1"
    testid="filter-editor"
    onclosed={() => {
      iconOpen = false;
      void tick().then(releaseKeyboard);
    }}
  >
    {#if iconOpen}
      <div class="flex min-h-0 flex-col gap-3 px-4 pb-4">
        <div class="-ml-2 flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-bar"
            aria-label={m.action_back()}
            onclick={() => (iconOpen = false)}
          >
            <ChevronLeft class="size-5" />
          </Button>
          <!-- (Back to it: the chooser names the icon itself.) -->
          <span class="font-semibold">{title}</span>
        </div>
        <IconChooser
          value={icon}
          color={null}
          stacked
          onchange={(i) => {
            icon = i;
            iconOpen = false;
          }}
        />
      </div>
    {:else}
      <form class="flex min-h-0 flex-col" onsubmit={save}>
        <div
          class="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4"
          data-sheet-scroll
          {@attach scrollFade}
        >
          <span class="text-muted-foreground text-sm font-semibold">{title}</span>
          {@render fields()}
        </div>
        <div class="shrink-0 px-4 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Button
            size="lg"
            type="submit"
            class="w-full rounded-xl text-base"
            disabled={!name.trim()}
            data-testid="filter-save"
          >
            {creating ? m.filter_create() : m.action_save()}
          </Button>
        </div>
      </form>
    {/if}
  </BottomSheet>
{:else}
  <Dialog.Root
    open={!!filter || creating}
    onOpenChange={(o) => {
      if (!o) onclose();
    }}
  >
    <Dialog.Content
      class="max-h-[90dvh] gap-4 overflow-y-auto sm:max-w-lg"
      data-testid="filter-editor"
      onOpenAutoFocus={(e) => {
        if (!nameInput) return;
        e.preventDefault();
        nameInput.focus();
      }}
    >
      <form class="flex min-w-0 flex-col gap-4" onsubmit={save}>
        <Dialog.Header>
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description class="sr-only">{m.filter_edit_desc()}</Dialog.Description>
        </Dialog.Header>
        {@render fields()}
        <Dialog.Footer>
          <Button variant="outline" onclick={onclose}>{m.action_cancel()}</Button>
          <Button type="submit" disabled={!name.trim()} data-testid="filter-save">
            {creating ? m.filter_create() : m.action_save()}
          </Button>
        </Dialog.Footer>
      </form>
    </Dialog.Content>
  </Dialog.Root>
{/if}

{#snippet startRow()}
  {@render dateRow(start, (v) => (start = v), 'filter-start')}
{/snippet}
{#snippet deadlineRow()}
  {@render dateRow(deadline, (v) => (deadline = v), 'filter-deadline')}
{/snippet}
