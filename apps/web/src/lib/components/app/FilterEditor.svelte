<script lang="ts" module>
  import { DATE_PRESETS, type FilterDate, type FilterRules } from '@ensydo/kernel';

  export type FilterChanges = { name: string; icon: string | null; rules: FilterRules };
</script>

<script lang="ts">
  import { Chip } from '#lib/components/ui/chip/index.js';
  import { Segment } from '#lib/components/ui/segment/index.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import Flag from '@lucide/svelte/icons/flag';
  import { tick } from 'svelte';
  import { cyclePick, formatAssignees, parseAssignees } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { IconTile } from '#lib/components/ui/icon-tile/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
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
    /** The filter's ID, or null for a new one; `was`: what it was when the editor opened */
    onsave: (id: string | null, changes: FilterChanges, was?: FilterChanges) => void;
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

  /** What's saved of the form's fields, or of the filter's */
  function values(name: string, icon: string | null, r: FilterRules): FilterChanges {
    // Rules a newer client wrote that this one doesn't know are kept (as opened, in both: they
    // aren't a change).
    const rules: FilterRules = { ...filter?.rules };
    for (const k of KNOWN) delete rules[k];
    if (r.tags?.length) {
      rules.tags = r.tags;
      if (r.tagsAll && r.tags.length > 1) rules.tagsAll = true;
    }
    if (r.lists?.length) rules.lists = r.lists;
    if (r.priorities?.length) rules.priorities = r.priorities;
    if (r.assignees?.length) rules.assignees = r.assignees;
    if (r.start?.length) rules.start = r.start;
    if (r.deadline?.length) rules.deadline = r.deadline;
    if (r.status && r.status !== 'open') rules.status = r.status;
    // Plain arrays: IndexedDB can't store the state proxies.
    return { name: name.trim(), icon, rules: $state.snapshot(rules) as FilterRules };
  }

  function save(e?: SubmitEvent) {
    e?.preventDefault();
    if (!name.trim()) return;
    const known = { tags: ruleTags, tagsAll, lists: ruleLists, priorities, assignees };
    const changes = values(name, icon, { ...known, start, deadline, status });
    if (!creating && filter)
      onsave(filter.id, changes, values(filter.name, filter.icon, filter.rules));
    else onsave(null, changes);
    onclose();
  }
</script>

{#snippet pill(on: boolean, label: string, onclick: () => void, testid?: string, color?: string)}
  <Chip look="ring" touch={phone} {on} aria-pressed={on} data-testid={testid} {onclick}>
    {#if color}<Flag class={color} />{/if}
    <span class="truncate">{label}</span>
  </Chip>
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
          <Segment
            role="radio"
            aria-checked={tagsAll === o.all}
            data-testid={o.all ? 'filter-tags-all' : 'filter-tags-any'}
            onclick={() => (tagsAll = o.all)}
          >
            {o.label}
          </Segment>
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
      <Chip
        look="ring"
        touch={phone}
        on={ruleLists.includes(l.id)}
        aria-pressed={ruleLists.includes(l.id)}
        data-testid="filter-list"
        onclick={() => (ruleLists = toggle(ruleLists, l.id))}
      >
        <ListIcon list={l} class="size-3.5" />
        <span class="truncate">{l.inbox ? m.list_inbox() : l.name || m.untitled()}</span>
      </Chip>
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
      <Segment
        role="radio"
        aria-checked={status === o.value}
        data-testid="filter-status-{o.value}"
        onclick={() => (status = o.value as typeof status)}
      >
        {o.label}
      </Segment>
    {/each}
  </div>
{/snippet}

{#snippet iconButton(props: Record<string, unknown>)}
  <IconTile {...props} large={phone} aria-label={m.icon()} data-testid="filter-icon-button">
    <ListIcon
      list={{ icon: icon ?? 'lucide:list-filter', color: null, inbox: false }}
      class={phone ? 'size-6 text-xl' : 'size-5 text-lg'}
    />
  </IconTile>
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
      variant={phone ? 'underlined-lg' : 'underlined'}
      class="flex-1"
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
        <div class="shrink-0 px-4 pt-1 pb-safe-or-3">
          <Button
            size="sheet-lg"
            type="submit"
            class="w-full"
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
      class="max-h-dialog-tall gap-4 overflow-y-auto sm:max-w-lg"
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
