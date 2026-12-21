<script lang="ts">
  import { areaLabel } from '#lib/areas.svelte.js';
  import { flushSync, tick, untrack } from 'svelte';
  import { m } from '#lib/i18n.js';
  import * as Command from '#lib/components/ui/command/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { app } from '#lib/app.svelte.js';
  import { keyboardOnFocus } from '#lib/keyboard.svelte.js';
  import { Kbd, KbdGroup } from '#lib/components/ui/kbd/index.js';
  import {
    appCommands,
    matchCommands,
    taskCommands,
    type Command as PaletteCommand,
  } from '#lib/workspace/commands.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { dueLabel } from '#lib/dates.js';
  import { timeAgo } from '#lib/devices.js';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { colorBg, colorText } from '#lib/lists.js';
  import { habitIcon } from '#lib/habits.js';
  import { dayOf, routineFill } from '#lib/routine-view.js';
  import {
    buildTagTree,
    parseHlc,
    routineStats,
    shiftDate,
    visibleTagRows,
    weekOf,
  } from '@ensydo/kernel';
  import {
    recentTasks,
    searchTasks,
    searchLists,
    searchTags,
    type Habit,
    type List,
    type Task,
    type View,
  } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import { openAfterClose } from '#lib/back.svelte.js';
  import { calendarDot } from '#lib/calendars.js';
  import { eventWhen, prepareEventSearchIdle, searchEvents } from '#lib/search-events.js';
  import BottomSheet from './BottomSheet.svelte';
  import ListIcon from './ListIcon.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import Circle from '@lucide/svelte/icons/circle';
  import CommandIcon from '@lucide/svelte/icons/command';
  import Flame from '@lucide/svelte/icons/flame';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import NotebookText from '@lucide/svelte/icons/notebook-text';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import TagIcon from '@lucide/svelte/icons/tag';
  import User from '@lucide/svelte/icons/user';
  import X from '@lucide/svelte/icons/x';
  import { highlight, queryWords, type Piece } from '#lib/search-hits.js';
  import {
    FILTER_PREFIXES,
    lastChange,
    matchOptions,
    passesFilters,
    sameFilter,
    taskHit,
    typedFilter,
    withoutTyped,
    type Filter,
    type FilterKind,
    type HitSource,
    type TaskHit,
  } from '#lib/search-query.js';
  import { forgetSearch, prepareSearchIdle } from '#lib/search-warm.js';
  import { askFlag } from '#lib/dev-flags.svelte.js';
  import AskIcon from '@lucide/svelte/icons/message-circle-question-mark';
  import { openAsk } from '#lib/ai/ask-ui.svelte.js';
  import { readsLikeQuestion } from '#lib/ai/question.js';
  import { RelatedByMeaning, type RelatedWhy } from '#lib/meaning/related.svelte.js';

  /**
   * Search as a popup over whatever view is shown: a command palette on desktop, a full-height
   * bottom sheet on phones. Nothing typed: the open task's actions, the recently changed tasks
   * (who did what, when), then the tags as chips. Typed: the tags it matches, then lists (with
   * a matching section), habits (this week, streak), tasks (one line of context: where the words
   * are, a comment with who and when, and how many more matches) and commands. Filters are chips
   * in the field (search-query.ts): typing `#`, `in:`, `@` or `is:` offers what can follow, the
   * filter button lists the kinds, `?` shows them with the keys. A leading ">" lists commands
   * only. Arrow keys move, Enter chooses, Backspace in an empty field drops the last filter,
   * Escape closes.
   */
  let {
    open = $bindable(false),
    view,
    tags,
    lists,
    phone,
    onpicktask,
    onpicklist,
    onpicktag,
  }: {
    open: boolean;
    view: View;
    /** Every tag, with its open tasks */
    tags: { tag: string; open: number }[];
    /** The lists that can be opened (the archived ones too) */
    lists: List[];
    phone: boolean;
    onpicktask: (task: Task) => void;
    onpicklist: (list: List) => void;
    onpicktag: (tag: string) => void;
  } = $props();

  const ws = getWorkspace();
  // eslint-disable-next-line ensydo-style/tokens -- a letter inside a 16 px avatar
  const TINY_LETTER = 'text-[8px]';
  /** What's in the field */
  let query = $state('');
  /**
   * What the results are for: the field's text, a frame later when a letter was typed or
   * removed, the latest only (X5I8Y5Dw). The letter paints first; typing on before the search ran
   * skips it (a first letter matched nearly every task, and searching them held up the field).
   * A whole new text (pasted, a chosen filter) is searched at once.
   */
  let shown = $state('');
  // Apart: frame and timer IDs count separately, so a timer's ID given to cancelAnimationFrame
  // cancelled someone else's frame (knP33Y53: bits-ui's that ends the dialog's exit, which left
  // the closed search on screen).
  let showFrame = 0;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelShow = () => {
    cancelAnimationFrame(showFrame);
    clearTimeout(showTimer);
  };
  /** The text the results go to next, once its related tasks are in (`related.settled`) */
  let next = $state('');
  let typedFrom = '';
  $effect(() => {
    const q = query;
    const from = typedFrom;
    typedFrom = q;
    cancelShow();
    if (q === untrack(() => next)) return;
    if (Math.abs(q.length - from.length) !== 1) {
      next = q;
      return;
    }
    // After the frame that paints the field: a timeout from inside the frame's callback.
    showFrame = requestAnimationFrame(() => {
      showTimer = setTimeout(() => (next = q));
    });
  });

  /** What a field's text searches for: without a leading ">", a lone "?" or a filter being typed */
  function textOf(s: string): string {
    if (s.trimStart().startsWith('>')) return s.trimStart().slice(1);
    if (s.trim() === '?') return '';
    const f = typedFilter(s);
    return f && f.kind !== 'tag' ? withoutTyped(s) : s;
  }
  /** What a field's text asks search by meaning: null for commands, tips or a filter's values */
  function relatedText(s: string): string | null {
    if (s.trimStart().startsWith('>') || s.trim() === '?') return null;
    return typedFilter(s) ? null : s;
  }

  let input = $state<HTMLInputElement | null>(null);
  /** Phones: the sheet fills the screen from the start */
  let expanded = $state(false);
  /** The chips in the field */
  let filters = $state<Filter[]>([]);
  /** The filter button's list of kinds is showing */
  let filterMenu = $state(false);

  /** A leading ">" asks for commands only, a lone "?" for the tips */
  const commandsOnly = $derived(shown.trimStart().startsWith('>'));
  const tips = $derived(shown.trim() === '?');
  /** A filter being typed at the end of the field ("#tra"): its options show instead */
  const typing = $derived(commandsOnly || tips ? null : typedFilter(shown));
  /** A tag being typed still finds as before: the tags (to open) and the tasks with it */
  const tagTyping = $derived(typing?.kind === 'tag');
  const text = $derived(textOf(shown));
  const hasText = $derived(text.trim().length > 0);
  const typed = $derived(hasText || filters.length > 0);
  /** With filters on, only tasks are found (the filters are about tasks) */
  const tasksOnly = $derived(filters.length > 0);
  const picking = $derived(filterMenu || tips || (!!typing && !tagTyping));

  const me = $derived(app.me?.id ?? null);
  /** Who can be a person filter: this user and the members of their shared lists */
  const people = $derived.by(() => {
    if (typing?.kind !== 'person') return [];
    const found: Record<string, string | null> = me ? { [me]: app.me?.email ?? null } : {};
    for (const l of view.lists) for (const u of app.membersOf(l.id)) found[u.id] ??= u.email;
    return Object.entries(found).map(([id, email]) => ({
      id,
      email,
      name: id === me ? m.comment_you() : app.nameOf(id, email) || email || m.comment_someone(),
    }));
  });
  type Option = { filter: Filter; label: string; key: string };
  const options = $derived.by((): Option[] => {
    if (!typing) return [];
    const rest = typing.rest;
    const opts: Option[] =
      typing.kind === 'tag'
        ? matchOptions(tags, (t) => t.tag, rest).map((t) => ({
            filter: { kind: 'tag', tag: t.tag },
            label: t.tag,
            key: `tag:${t.tag}`,
          }))
        : typing.kind === 'list'
          ? matchOptions(lists, (l) => l.name || m.untitled(), rest).map((l) => ({
              filter: { kind: 'list', listId: l.id, name: l.name || m.untitled() },
              label: l.name || m.untitled(),
              key: `list:${l.id}`,
            }))
          : typing.kind === 'person'
            ? matchOptions(people, (p) => p.name, rest).map((p) => ({
                filter: { kind: 'person', userId: p.id, name: p.name },
                label: p.name,
                key: `person:${p.id}`,
              }))
            : matchOptions(
                [
                  { done: false, label: m.search_status_open() },
                  { done: true, label: m.search_done() },
                ],
                (s) => s.label,
                rest,
              ).map((s) => ({
                filter: { kind: 'status', done: s.done },
                label: s.label,
                key: `status:${s.done}`,
              }));
    return opts.filter((o) => !filters.some((f) => sameFilter(f, o.filter))).slice(0, 12);
  });
  const emailOf = (id: string | null, listId: string | null) =>
    !id
      ? null
      : id === me
        ? (app.me?.email ?? null)
        : listId
          ? (app.membersOf(listId).find((u) => u.id === id)?.email ?? null)
          : null;
  const personName = (id: string | null, listId: string | null) =>
    id === me ? m.comment_you() : app.nameOf(id, emailOf(id, listId)) || m.comment_someone();

  const kindLabel = (kind: FilterKind) =>
    ({
      tag: m.search_filter_tag,
      list: m.search_filter_list,
      person: m.search_filter_person,
      status: m.search_filter_status,
    })[kind]();
  const kindIcon = { tag: TagIcon, list: ListChecks, person: User, status: CircleCheck };
  /** What a chip shows: the prefix (muted) and the value */
  const chipParts = (f: Filter): [string, string] =>
    f.kind === 'tag'
      ? ['#', f.tag]
      : f.kind === 'list'
        ? ['in:', f.name]
        : f.kind === 'person'
          ? ['@', f.name]
          : ['is:', f.done ? m.search_done() : m.search_status_open()];

  const foundTags = $derived(commandsOnly || picking || tasksOnly ? [] : searchTags(tags, text));
  /** Nothing typed: a few recent tasks and tags, the rest behind Show more. */
  const FEW_TASKS = 6;
  const FEW_TAGS = 12;
  let moreTasks = $state(false);
  let moreTags = $state(false);
  /** Typed: the tags found; nothing typed: all, "work/meeting" right after "work", a few first. */
  const tagChips = $derived.by(() => {
    if (typed) return foundTags;
    const all = visibleTagRows(buildTagTree(foundTags), new Set()).map((n) => ({
      tag: n.tag,
      open: n.open,
    }));
    return moreTags ? all : all.slice(0, FEW_TAGS);
  });
  const hiddenTags = $derived(typed || moreTags ? 0 : foundTags.length - tagChips.length);
  /** Lists by name, or by a section's name (which then shows) */
  const foundLists = $derived.by(() => {
    if (commandsOnly || picking || tasksOnly || !hasText) return [];
    const byName = new Set(searchLists(lists, text).map((l) => l.id));
    return lists.flatMap((l): { list: List; section: string | null }[] => {
      if (byName.has(l.id)) return [{ list: l, section: null }];
      const section = searchLists(l.sections, text)[0];
      return section ? [{ list: l, section: section.name }] : [];
    });
  });
  /**
   * Typed: the habits it matches by name, the archived ones last; one opens in place. Not watched
   * ones (6p0xZrPZ): their details aren't this user's to open.
   */
  const foundHabits = $derived(
    commandsOnly || picking || tasksOnly || !hasText
      ? []
      : searchLists(
          [...view.habits, ...view.archivedHabits].filter((h) => !h.watching),
          text,
        ).slice(0, 8),
  );
  /** Typed: the shown calendars' events it finds by title, location or notes (zwPKuwNj) */
  const foundEvents = $derived(
    commandsOnly || picking || tasksOnly || !hasText
      ? []
      : searchEvents(view.calendars, ws.calendars.occurrences, queryWords(text), Date.now(), 8),
  );
  /** Not everything at once: a broad word would build thousands of rows. */
  const recent = $derived(commandsOnly || typed || picking ? [] : recentTasks(view, 20));
  const allTasks = $derived(
    view.lists.flatMap((l) => l.open).concat(view.lists.flatMap((l) => l.done)),
  );
  /** The tasks the words find, and the words as used (a typo allowed when nothing else matched) */
  const found = $derived(
    typed && hasText && !commandsOnly && !picking ? searchTasks(allTasks, text) : null,
  );
  /** Tasks related by meaning (n232y15P): asked for the field's text, ahead of the results */
  const related = new RelatedByMeaning(() => (open && !filterMenu ? relatedText(next) : null));
  $effect(() => related.stop);
  // The results go to the next text once its related tasks are in, so the list changes once
  // (ult3oach: rows came a moment after the rest and pushed them about).
  $effect(() => {
    const n = next;
    if (n !== untrack(() => shown) && related.settled(open && !filterMenu ? relatedText(n) : null))
      shown = n;
  });
  /**
   * Typed: the tasks the words find (through the filters), and apart from them, under a heading of
   * their own at the end (ult3oach), the related tasks they don't.
   */
  const typedTasks = $derived.by<{ found: Task[]; near: Task[] }>(() => {
    if (!typed || commandsOnly || picking) return { found: [], near: [] };
    const fits = (t: Task) => passesFilters(t, filters);
    const byWords = (found ? found.tasks : allTasks).filter(fits);
    if (!found) return { found: byWords.slice(0, 50), near: [] };
    const byId = new Map(allTasks.map((t) => [t.id, t]));
    const near = related.rowsAfter(
      text,
      byWords.map((t) => t.id),
      (id) => byId.get(id),
      fits,
      10,
    );
    return { found: byWords.slice(0, 50), near };
  });
  const nearTasks = $derived(typedTasks.near);
  const foundTasks = $derived(
    commandsOnly || picking
      ? []
      : typed
        ? typedTasks.found
        : moreTasks
          ? recent
          : recent.slice(0, FEW_TASKS),
  );
  const hiddenTasks = $derived(recent.length - foundTasks.length);
  /** Ask (cNWkU9Bm, behind Ask's flag): its row on top when the words read like a
   * question (from the text alone: the row Enter opens doesn't change after the fact) */
  const askRow = $derived(
    askFlag.on() && typed && !commandsOnly && !picking && !tagTyping && readsLikeQuestion(text),
  );
  /** Tasks completed more than 7 days ago aren't read yet (cold, data.svelte.ts): offered */
  const older = $derived(typed && !commandsOnly && !picking ? (ws.data.olderCount() ?? 0) : 0);
  let loadingOlder = $state(false);
  const commands = $derived(open ? [...taskCommands(ws), ...appCommands(ws)] : []);
  /** Typed: those that match (a few, after the tasks); ">" alone: all; nothing typed: the open
   * task's actions on top (moving is found by typing) and the app's at the end. */
  const foundCommands = $derived(
    commandsOnly && !hasText
      ? commands
      : picking || tasksOnly
        ? []
        : hasText
          ? matchCommands(commands, text).slice(0, commandsOnly ? 50 : 6)
          : [],
  );
  const taskActions = $derived(
    typed || commandsOnly || picking
      ? []
      : commands.filter((c) => c.group === 'task' && !c.id.startsWith('move-')),
  );
  const appActions = $derived(
    typed || commandsOnly || picking ? [] : commands.filter((c) => c.group === 'app'),
  );
  const none = $derived(
    (typed || commandsOnly) &&
      !picking &&
      !options.length &&
      !foundTags.length &&
      !foundLists.length &&
      !foundHabits.length &&
      !foundTasks.length &&
      !nearTasks.length &&
      !foundEvents.length &&
      !foundCommands.length &&
      !askRow,
  );
  const listNames = $derived(new Map(view.lists.map((l) => [l.id, areaLabel(view.lists, l)])));
  /** Where a task is: its list, and the section in it (as in its details: List › Section) */
  const sectionNames = $derived(
    new Map(view.lists.flatMap((l) => l.sections.map((s) => [s.id, s.name || m.untitled()]))),
  );
  const placeOf = (task: Task) => {
    const section = task.section ? sectionNames.get(task.section) : undefined;
    return section ? `${listNames.get(task.listId)} › ${section}` : listNames.get(task.listId);
  };
  const today = $derived(ws.nav.today);
  /** This week's days, for a habit's dots */
  const week = $derived.by(() => {
    const first = weekOf(today, weekStartsOn());
    return Array.from({ length: 7 }, (_, i) => shiftDate(first, i));
  });
  /** A list's members other than this user, by name */
  const othersIn = (listId: string) =>
    app
      .membersOf(listId)
      .filter((u) => u.id !== me && !u.agentOf)
      .map((u) => app.nameOf(u.id, u.email) || u.email);

  // A fresh field each time; the cursor goes in it (the dialog's focus trap does that on
  // desktop, the sheet needs telling). In the Android app only once the sheet is in (onopened):
  // the keyboard comes with the focus there, and its resize mid-slide froze the slide.
  const focusLater = $derived(phone && keyboardOnFocus);
  // (Gone, a lock or a sign-out: what search kept of the tasks goes too)
  $effect(() => forgetSearch);
  const focusField = () => input?.focus({ preventScroll: true });
  $effect(() => {
    if (!open) {
      cancelShow();
      untrack(forgetSearch);
      query = '';
      shown = next = '';
      typedFrom = '';
      filters = [];
      filterMenu = false;
      moreTasks = false;
      moreTags = false;
      return;
    }
    expanded = true;
    query = shown = next = typedFrom = ws.nav.searchText;
    ws.nav.searchText = '';
    // The tasks' text folded ahead, in idle moments, for the first letter typed (X5I8Y5Dw)
    untrack(() => prepareSearchIdle(allTasks));
    untrack(() => prepareEventSearchIdle(view.calendars, ws.calendars.occurrences));
    // The model loaded for the first words (search by meaning, n232y15P)
    void import('#lib/meaning/meaning.svelte.js').then(({ meaning }) => meaning.warm());
    if (!untrack(() => focusLater)) void tick().then(focusField);
  });

  const words = $derived(queryWords(text));
  /** For found tasks the words as search used them: with typos when it fell back to them */
  const hitOf = (task: Task) => taskHit(task, found?.words ?? words, m.untitled());
  const changeOf = (task: Task) =>
    lastChange(task, task.touched ? parseHlc(task.touched).wall : Date.now());
  const sourceIcon = { body: NotebookText, checklist: ListChecks, tag: TagIcon };
  const sourceLabel = (s: HitSource) =>
    s.kind === 'body'
      ? m.search_in_description()
      : s.kind === 'checklist'
        ? m.search_in_checklist()
        : m.search_in_tag();

  function choose(run: () => void) {
    open = false;
    run();
  }
  /** Puts a filter's prefix at the end of the field, to pick its value next */
  function startFilter(prefix: string) {
    filterMenu = false;
    const rest = tips ? '' : query.trimEnd();
    query = prefix === '>' ? '>' : rest ? `${rest} ${prefix}` : prefix;
    void tick().then(focusField);
  }
  function addFilter(f: Filter) {
    if (!filters.some((x) => sameFilter(x, f))) filters.push(f);
    query = withoutTyped(query);
    if (query) query += ' ';
    void tick().then(focusField);
  }
  function removeFilter(i: number) {
    filters.splice(i, 1);
    void tick().then(focusField);
  }
  function onfieldkey(e: KeyboardEvent) {
    // Enter right after typing chooses the first result for what's typed: they're brought up
    // to date now, and the first one chosen as the palette would (it highlights the first row
    // only a while after the rows change; waiting for that let more typing in between). Also
    // when the rows are up to date but none is highlighted yet: the palette's own Enter then
    // chose nothing and the search stayed open (knP33Y53, on a busy runner).
    const root = (e.currentTarget as HTMLElement).closest('[data-command-root]');
    const highlighted = () => root?.querySelector('[data-command-item][data-selected]');
    if (e.key === 'Enter' && !e.isComposing && (shown !== query || !highlighted())) {
      e.preventDefault();
      e.stopPropagation();
      cancelShow();
      flushSync(() => (shown = next = query));
      root?.querySelector<HTMLElement>('[data-command-item]:not([aria-disabled="true"])')?.click();
      return;
    }
    if (e.key === 'Backspace' && !query && filters.length) {
      e.preventDefault();
      filters.pop();
    }
  }
  const prefixes = $derived([...FILTER_PREFIXES, ['commands', '>'] as const]);
</script>

{#snippet marked(pieces: Piece[])}
  {#each pieces as p, i (i)}{#if p.hit}<mark
        class="text-foreground rounded-xs bg-highlight"
        data-testid="search-mark">{p.text}</mark
      >{:else}{p.text}{/if}{/each}
{/snippet}

{#snippet commandRows(heading: string, rows: PaletteCommand[])}
  {#if rows.length}
    <Command.Group {heading}>
      {#each rows as c (c.id)}
        <Command.Item
          value="cmd:{c.id}"
          class="gap-3"
          data-testid="search-command"
          data-command={c.id}
          onSelect={() => choose(c.run)}
        >
          {#if c.icon}<c.icon class="text-muted-foreground" />{/if}
          <span class="min-w-0 flex-1 truncate">{c.label}</span>
          {#if c.keys && !phone}
            <KbdGroup class="shrink-0 pointer-coarse:hidden">
              {#each c.keys as key (key)}<Kbd>{key}</Kbd>{/each}
            </KbdGroup>
          {/if}
        </Command.Item>
      {/each}
    </Command.Group>
  {/if}
{/snippet}

{#snippet tagGroup()}
  {#if tagChips.length}
    <!-- Tags live here, not in the sidebar: each opens its view. Chips, a few lines at most. -->
    <Command.Group heading={m.tags()}>
      <div class="flex flex-wrap gap-1.5 px-1 pb-1" data-testid="search-tags">
        {#each tagChips as t (t.tag)}
          <Command.Item
            value="tag:{t.tag}"
            class="bg-muted data-selected:bg-accent data-selected:ring-ring/40 data-selected:ring-2 h-control-sm min-h-control-sm gap-1.5 rounded-pill! px-3 py-0 text-meta"
            data-testid="tag-view"
            onSelect={() => choose(() => onpicktag(t.tag))}
          >
            <span class="size-2 rounded-full {colorBg(app.tagColor(t.tag))}" aria-hidden="true"
            ></span>
            {t.tag}
            {#if t.open}<span class="text-muted-foreground text-xs">{t.open}</span>{/if}
          </Command.Item>
        {/each}
        {#if hiddenTags > 0}
          <Command.Item
            value="more:tags"
            class="text-muted-foreground data-selected:bg-accent data-selected:ring-ring/40 data-selected:ring-2 h-control-sm min-h-control-sm rounded-pill! px-3 py-0 text-meta"
            data-testid="search-more-tags"
            onSelect={() => (moreTags = true)}
          >
            {m.search_show_more({ count: hiddenTags })}
          </Command.Item>
        {/if}
      </div>
    </Command.Group>
  {/if}
{/snippet}

<!-- Under a task's title: where the words are (a comment: who and when) or, nothing typed, what
     happened to it last. One line, so moving over the rows never changes their height. -->
{#snippet hitLine(task: Task, hit: TaskHit)}
  {#if hit.context}
    {@const src = hit.context.source}
    <span class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
      <span class="flex shrink-0 items-center gap-1" data-testid="search-context-source">
        {#if src.kind === 'comment'}
          <MemberAvatar
            userId={src.author}
            email={emailOf(src.author, task.listId)}
            class="size-4"
            fallbackClass={TINY_LETTER}
          />
          <span class="text-foreground font-medium">{personName(src.author, task.listId)}</span>
          <span>· {timeAgo(src.at)}</span>
        {:else if src.kind === 'file'}
          <Paperclip class="size-3" />
          <span class="max-w-32 truncate" data-testid="search-context-file">{src.name}</span>
        {:else}
          {@const Icon = sourceIcon[src.kind]}
          <Icon class="size-3" />
          <span>{sourceLabel(src)}</span>
        {/if}
      </span>
      <span class="-m-0.5 min-w-0 truncate p-0.5" data-testid="search-context"
        >{#if src.kind === 'checklist'}{src.done ? '☑ ' : '☐ '}{/if}{@render marked(
          hit.context.text,
        )}</span
      >
      {#if hit.more > 0}
        <span
          class="shrink-0 tabular-nums"
          title={m.search_more_matches({ count: hit.more })}
          data-testid="search-more-matches">+{hit.more}</span
        >
      {/if}
    </span>
  {/if}
{/snippet}

{#snippet recentLine(task: Task)}
  {@const c = changeOf(task)}
  <span
    class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs"
    data-testid="search-recent-change"
  >
    {#if c.who}
      <MemberAvatar
        userId={c.who}
        email={emailOf(c.who, task.listId)}
        class="size-4"
        fallbackClass={TINY_LETTER}
      />
    {/if}
    <span class="truncate"
      >{c.what === 'commented'
        ? m.search_commented({ name: personName(c.who, task.listId) })
        : c.what === 'completed' && c.who
          ? m.search_completed_by({ name: personName(c.who, task.listId) })
          : m.search_edited()} · {timeAgo(c.at)}</span
    >
  </span>
{/snippet}

<!-- What a related task matched by (ult3oach): where, and the piece's start -->
{#snippet whyLine(why: RelatedWhy)}
  <span
    class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs"
    data-testid="search-why"
  >
    <span class="flex shrink-0 items-center gap-1">
      {#if why.kind === 'file'}
        <Paperclip class="size-3" />
        <span class="max-w-32 truncate">{why.name ?? m.search_why_file()}</span>
      {:else if why.kind === 'title'}
        <Sparkles class="size-3" />
        <span>{m.search_why_title()}</span>
      {:else}
        {@const Icon = sourceIcon[why.kind]}
        <Icon class="size-3" />
        <span>{why.kind === 'body' ? m.search_in_description() : m.search_in_checklist()}</span>
      {/if}
    </span>
    {#if why.kind !== 'title'}<span class="min-w-0 truncate">{why.text}</span>{/if}
    {#if related.scores}<span class="shrink-0 tabular-nums">{why.score.toFixed(3)}</span>{/if}
  </span>
{/snippet}

<!-- `near`: related tasks, which say what they matched by -->
{#snippet taskRows(tasks: Task[], near = false)}
  {#each tasks as task (task.id)}
    {@const hit = typed ? hitOf(task) : null}
    {@const why = near ? related.why(text, task) : null}
    <Command.Item
      value="task:{task.id}"
      class="items-start gap-3 max-sm:flex-col max-sm:items-stretch max-sm:gap-0.5"
      data-testid="search-task"
      onSelect={() => choose(() => onpicktask(task))}
    >
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="flex min-w-0 items-baseline gap-2">
          <!-- -m-0.5 p-0.5: room for a hit's 2 px halo, which truncating would cut. -->
          <span
            class={cn('-m-0.5 min-w-0 truncate p-0.5', task.completedAt && 'text-muted-foreground')}
            >{#if words.length && hit}{@render marked(hit.title)}{:else}{task.title ||
                m.untitled()}{/if}</span
          >
          {#if task.tags.length}
            <!-- On phones the dots alone: the title gets the width. -->
            <span class="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs">
              {#each task.tags.slice(0, 3) as tag (tag)}
                <span class="flex items-center gap-1" title={tag}>
                  <span
                    class="size-1.5 rounded-full {colorBg(app.tagColor(tag))}"
                    aria-hidden="true"
                  ></span>
                  {#if !phone}{tag}{/if}
                </span>
              {/each}
            </span>
          {/if}
        </span>
        {#if why}
          {@render whyLine(why)}
        {:else if hit}
          {@render hitLine(task, hit)}
        {:else}
          {@render recentLine(task)}
        {/if}
      </span>
      <!-- On phones under the title, so the title gets the whole width (D3Z5jj6w: it was
           cut to "Prepare Q3 roa…" to keep the list and date whole). -->
      <span
        class="text-muted-foreground flex shrink-0 items-center gap-2 self-start pt-0.5 text-xs max-sm:max-w-full max-sm:min-w-0 max-sm:pt-0"
      >
        <!-- Done: a tick with the list, not struck through (hard to read); the titles stay
             in line. -->
        {#if task.cancelled}
          <CircleSlash
            class="size-3.5"
            aria-label={m.wontdo_name()}
            data-testid="search-task-wontdo"
          />
        {:else if task.completedAt}
          <CircleCheck
            class="size-3.5"
            aria-label={m.search_done()}
            data-testid="search-task-done"
          />
        {/if}
        <span class="max-w-44 truncate max-sm:max-w-none" data-testid="search-task-place"
          >{placeOf(task)}</span
        >
        {#if task.start}<span class="shrink-0">{dueLabel(task.start, today)}</span>{/if}
      </span>
    </Command.Item>
  {/each}
{/snippet}

{#snippet taskGroup()}
  {#if foundTasks.length}
    <Command.Group heading={typed ? m.tool_tasks() : m.search_recent()}>
      {@render taskRows(foundTasks)}
      {#if hiddenTasks > 0}
        <Command.Item
          value="more:tasks"
          class="text-muted-foreground"
          data-testid="search-more-tasks"
          onSelect={() => (moreTasks = true)}
        >
          <ChevronDown class="size-4" />
          {m.search_show_more({ count: hiddenTasks })}
        </Command.Item>
      {/if}
    </Command.Group>
  {/if}
{/snippet}

{#snippet habitRow(h: Habit)}
  {@const streak =
    h.routine.kind === 'build' ? routineStats(h.data, today, weekStartsOn()).streak : null}
  <Command.Item
    value="habit:{h.id}"
    class="items-start gap-3"
    data-testid="search-habit"
    onSelect={() => choose(() => ws.habits.show(h.id))}
  >
    <span class={cn('mt-0.5', colorText(h.color) || 'text-primary-text')}
      ><ListIcon list={habitIcon(h)} /></span
    >
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="-m-0.5 truncate p-0.5"
        >{@render marked(highlight(h.name || m.untitled(), words))}</span
      >
      <span class="text-muted-foreground flex items-center gap-2.5 text-xs">
        <span
          class={cn('flex gap-[3px]', colorText(h.color) || 'text-primary-text')}
          aria-hidden="true"
        >
          {#each week as d (d)}
            <span
              class={cn(
                'size-2 rounded-xs',
                routineFill(dayOf(h, d, today)),
                d === today && 'outline-muted-foreground outline-1 outline-offset-1',
              )}
            ></span>
          {/each}
        </span>
        {#if streak}<span class="flex items-center gap-0.5"><Flame class="size-3" />{streak}</span
          >{/if}
        {#if h.archivedAt}<span>{m.habit_archived()}</span>{/if}
      </span>
    </span>
    {#if dayOf(h, today, today) === 'done'}
      <CircleCheck
        class="text-muted-foreground mt-0.5 size-3.5 shrink-0"
        aria-label={m.search_done_today()}
        data-testid="search-habit-done"
      />
    {/if}
  </Command.Item>
{/snippet}

<!-- Picking a filter: the kinds (filter button, "?") or what can follow a typed prefix -->
{#snippet pickRows()}
  {#if filterMenu || tips}
    <Command.Group heading={tips ? m.search_tips() : m.search_filter_by()}>
      {#each prefixes as [kind, prefix] (kind)}
        {@const Icon = kind === 'commands' ? CommandIcon : kindIcon[kind]}
        <Command.Item
          value="kind:{kind}"
          class="gap-3"
          data-testid="search-filter-kind"
          onSelect={() => startFilter(prefix)}
        >
          <Icon class="text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate"
            >{kind === 'commands' ? m.cmd_group_commands() : kindLabel(kind)}</span
          >
          <Kbd>{prefix}</Kbd>
        </Command.Item>
      {/each}
    </Command.Group>
    {#if tips && !phone}
      <!-- The keys, to read: nothing to choose -->
      <div
        class="text-muted-foreground grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 px-3 pt-2 pb-3 text-xs pointer-coarse:hidden"
        data-testid="search-tips"
      >
        <span class="flex gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd></span><span>{m.search_tip_move()}</span>
        <span><Kbd>↵</Kbd></span><span>{m.search_tip_open()}</span>
        <span><Kbd>⌫</Kbd></span><span>{m.search_tip_remove()}</span>
        <span><Kbd>?</Kbd></span><span>{m.search_tip_tips()}</span>
        <span><Kbd>Esc</Kbd></span><span>{m.search_tip_close()}</span>
      </div>
    {/if}
  {:else if typing && options.length}
    <Command.Group heading={kindLabel(typing.kind)}>
      {#each options as o (o.key)}
        <Command.Item
          value="option:{o.key}"
          class="gap-3"
          data-testid="search-suggestion"
          onSelect={() => addFilter(o.filter)}
        >
          {#if o.filter.kind === 'tag'}
            <span class="flex size-4 items-center justify-center" aria-hidden="true"
              ><span class="size-2 rounded-full {colorBg(app.tagColor(o.filter.tag))}"></span></span
            >
          {:else if o.filter.kind === 'list'}
            {@const id = o.filter.listId}
            {@const l = lists.find((x) => x.id === id)}
            {#if l}<ListIcon list={l} />{/if}
          {:else if o.filter.kind === 'person'}
            <MemberAvatar
              userId={o.filter.userId}
              email={o.filter.userId === me ? (app.me?.email ?? null) : null}
              class="size-4"
              fallbackClass={TINY_LETTER}
            />
          {:else if o.filter.done}
            <CircleCheck class="text-muted-foreground" />
          {:else}
            <Circle class="text-muted-foreground" />
          {/if}
          <span class="min-w-0 flex-1 truncate">{o.label}</span>
        </Command.Item>
      {/each}
    </Command.Group>
  {:else if typing && !tagTyping}
    <p class="text-muted-foreground py-8 text-center text-sm">{m.search_none()}</p>
  {/if}
{/snippet}

{#snippet results()}
  <Command.List
    class={cn(
      'max-h-none flex-1 px-1 pb-2',
      // Desktop: the app's thin scrollbar, so it shows there's more (the list hides its own).
      phone
        ? 'px-2 pb-4'
        : 'max-h-[min(36rem,65dvh)] [scrollbar-width:auto]! [&::-webkit-scrollbar]:block!',
    )}
    data-sheet-scroll
  >
    {#if picking}
      {@render pickRows()}
    {:else}
      {#if tagTyping}{@render pickRows()}{/if}
      {#if askRow}
        <Command.Group heading={m.ask_title()}>
          <Command.Item
            value="ask"
            class="gap-3"
            data-testid="search-ask"
            onSelect={() => choose(() => openAsk(text.trim()))}
          >
            <AskIcon class="size-4" />
            <span class="min-w-0 flex-1 truncate">{m.ask_row({ question: text.trim() })}</span>
          </Command.Item>
        </Command.Group>
      {/if}
      {@render commandRows(m.cmd_group_task(), taskActions)}
      {#if typed}{@render tagGroup()}{:else}{@render taskGroup()}{@render tagGroup()}{/if}
      {#if foundLists.length}
        <Command.Group heading={m.nav_lists()}>
          {#each foundLists as { list: l, section } (l.id)}
            {@const others = othersIn(l.id)}
            <Command.Item
              value="list:{l.id}"
              class="items-start gap-3"
              data-testid="search-list"
              onSelect={() => choose(() => onpicklist(l))}
            >
              <span class="mt-0.5"><ListIcon list={l} /></span>
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="-m-0.5 truncate p-0.5"
                  >{@render marked(highlight(l.name || m.untitled(), words))}</span
                >
                <span class="text-muted-foreground truncate text-xs" data-testid="search-list-info"
                  >{[
                    section ? m.search_list_section({ name: section }) : '',
                    l.archivedAt
                      ? m.habit_archived()
                      : m.search_list_open({ count: l.open.length }),
                    others.length ? m.search_list_with({ names: others.join(', ') }) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}</span
                >
              </span>
            </Command.Item>
          {/each}
        </Command.Group>
      {/if}
      {#if foundHabits.length}
        <Command.Group heading={m.view_habits()}>
          {#each foundHabits as h (h.id)}{@render habitRow(h)}{/each}
        </Command.Group>
      {/if}
      {#if typed}{@render taskGroup()}{/if}
      {#if foundEvents.length}
        <Command.Group heading={m.search_events()}>
          {#each foundEvents as e (`${e.calendar.id}:${e.key}`)}
            <Command.Item
              value="event:{e.calendar.id}:{e.key}"
              class="items-start gap-3"
              data-testid="search-event"
              onSelect={() => choose(() => void openAfterClose(() => ws.calendars.open(e)))}
            >
              <span class="mt-0.5 grid size-4 shrink-0 place-items-center" aria-hidden="true"
                ><span class="size-2.5 rounded-full {calendarDot(e.calendar.color)}"></span></span
              >
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="-m-0.5 truncate p-0.5"
                  >{@render marked(highlight(e.title || m.untitled(), words))}</span
                >
                <span class="text-muted-foreground truncate text-xs" data-testid="search-event-info"
                  >{[eventWhen(e, today), e.calendar.name, e.location]
                    .filter(Boolean)
                    .join(' · ')}</span
                >
              </span>
            </Command.Item>
          {/each}
        </Command.Group>
      {/if}
      {#if older}
        <Command.Group>
          <Command.Item
            value="more:completed"
            class="text-muted-foreground"
            disabled={loadingOlder}
            data-testid="search-completed-too"
            onSelect={() => {
              loadingOlder = true;
              void ws.data.loadCold('', 'search').finally(() => (loadingOlder = false));
            }}
          >
            <CircleCheck class="size-4" />
            {m.search_completed_too({ count: older })}
          </Command.Item>
        </Command.Group>
      {/if}
      {@render commandRows(
        m.cmd_group_commands(),
        typed || commandsOnly ? foundCommands : appActions,
      )}
      {#if nearTasks.length}
        <Command.Group heading={m.search_related()} data-testid="search-related">
          {@render taskRows(nearTasks, true)}
        </Command.Group>
      {/if}
      {#if none && !older}
        <p class="text-muted-foreground py-8 text-center text-sm">{m.search_none()}</p>
      {/if}
    {/if}
  </Command.List>
{/snippet}

{#snippet palette()}
  <Command.Root shouldFilter={false} loop class={cn(phone && 'min-h-0 flex-1 rounded-none! p-0')}>
    <Command.Input
      placeholder={m.search_placeholder()}
      aria-label={m.view_search()}
      data-testid="search-input"
      bind:value={query}
      bind:ref={input}
      onkeydown={onfieldkey}
      class={cn(phone && 'text-base!')}
      wrapperClass={cn(phone && 'px-3 pt-1 pb-2')}
      inputGroupClass={cn(phone && 'h-12! *:data-[slot=input-group-addon]:pl-3! rounded-surface!')}
    >
      {#snippet start()}
        {#each filters as f, i (i)}
          {@const [prefix, value] = chipParts(f)}
          <span
            class="bg-muted text-foreground flex h-6 max-w-40 shrink-0 items-center rounded-md ps-1.5 text-xs font-normal"
            data-testid="search-filter-chip"
          >
            <span class="truncate"><span class="text-muted-foreground">{prefix}</span>{value}</span>
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground flex h-full items-center px-1"
              aria-label={m.search_remove_filter({ name: `${prefix}${value}` })}
              onclick={() => removeFilter(i)}><X class="size-3" /></button
            >
          </span>
        {/each}
      {/snippet}
      {#snippet end()}
        <button
          type="button"
          class={cn(
            'text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md',
            filterMenu && 'bg-accent text-foreground',
          )}
          aria-label={m.search_filter()}
          aria-pressed={filterMenu}
          title={m.search_filter()}
          data-testid="search-filter-button"
          onclick={() => {
            filterMenu = !filterMenu;
            void tick().then(focusField);
          }}><ListFilter class="size-4" /></button
        >
      {/snippet}
    </Command.Input>
    {@render results()}
    {#if !phone}
      <!-- The keys, at the dialog's foot (syaUe6h3): a few, "?" for the rest -->
      <div
        class="text-muted-foreground -mx-1 -mb-1 flex items-center gap-4 border-t px-4 py-2.5 text-xs pointer-coarse:hidden"
        data-testid="search-keys"
      >
        <span class="flex items-center gap-1.5"
          ><span class="flex gap-0.5"><Kbd>↑</Kbd><Kbd>↓</Kbd></span>{m.search_key_move()}</span
        >
        <span class="flex items-center gap-1.5"><Kbd>↵</Kbd>{m.search_key_open()}</span>
        <button
          type="button"
          class="hover:text-foreground flex items-center gap-1.5"
          data-testid="search-keys-tips"
          onclick={() => {
            query = '?';
            void tick().then(focusField);
          }}><Kbd>?</Kbd>{m.search_key_tips()}</button
        >
        <span class="flex items-center gap-1.5"><Kbd>Esc</Kbd>{m.search_key_close()}</span>
      </div>
    {/if}
  </Command.Root>
{/snippet}

{#if phone}
  <BottomSheet
    bind:open
    bind:expanded
    detents
    label={m.view_search()}
    testid="search-sheet"
    onopened={() => focusLater && focusField()}
  >
    {@render palette()}
  </BottomSheet>
{:else}
  <Dialog.Root bind:open>
    <Dialog.Content
      class="top-[12%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-3xl"
      showCloseButton={false}
      data-testid="search-dialog"
    >
      <Dialog.Header class="sr-only">
        <Dialog.Title>{m.view_search()}</Dialog.Title>
        <Dialog.Description>{m.search_placeholder()}</Dialog.Description>
      </Dialog.Header>
      {@render palette()}
    </Dialog.Content>
  </Dialog.Root>
{/if}
