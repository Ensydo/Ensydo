<script lang="ts">
  import { MenuRow } from '#lib/components/ui/menu-row/index.js';
  import {
    MAX_HABIT_REMINDERS,
    ONCE,
    type HabitAmount,
    type HabitMode,
    type HabitOften,
    type HabitWho,
    type RoutineKind,
    SHARED_WITH_YOU,
  } from '@ensydo/kernel';
  import type { HabitChanges } from '#lib/habits.js';
  import { m } from '#lib/i18n.js';
  import { tick } from 'svelte';
  import Bell from '@lucide/svelte/icons/bell';
  import BellPlus from '@lucide/svelte/icons/bell-plus';
  import Check from '@lucide/svelte/icons/check';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Hash from '@lucide/svelte/icons/hash';
  import Repeat from '@lucide/svelte/icons/repeat';
  import Users from '@lucide/svelte/icons/users';
  import Lock from '@lucide/svelte/icons/lock';
  import ListIconGlyph from '@lucide/svelte/icons/list';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { timeLabel } from '#lib/dates.js';
  import { habitIcon } from '#lib/habits.js';
  import {
    amountLabel,
    fitAmount,
    isOnce,
    oftenLabel,
    presetOf,
    switchedOften,
  } from '#lib/routine-editor.js';
  import { app } from '#lib/app.svelte.js';
  import { releaseKeyboard } from '#lib/keyboard.svelte.js';
  import type { Habit, HabitCategory, List } from '#lib/tasks.js';
  import { SectionIcon } from '#lib/section-icon.js';
  import { DESCRIPTION_MAX, oneLine } from '#lib/routine-description.js';
  import { cn, menuRow } from '#lib/utils.js';
  import HabitModeChoice from './HabitModeChoice.svelte';
  import ColorSwatches from './ColorSwatches.svelte';
  import { freshColor } from '#lib/colors.js';
  import IconChooser from './IconChooser.svelte';
  import IconNameField from './IconNameField.svelte';
  import TimePanel from './TimePanel.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import ListIcon from './ListIcon.svelte';
  import SharedFaces from './SharedFaces.svelte';
  import { doingWith } from '#lib/shared-with.js';
  import { showsAreas, sidebarAreas, takesRoutine } from '#lib/areas.svelte.js';
  import RoutineAmountPanel from './RoutineAmountPanel.svelte';
  import RoutineKindSwitch from './RoutineKindSwitch.svelte';
  import RoutineOftenPanel from './RoutineOftenPanel.svelte';
  import RoutineWhoPanel from './RoutineWhoPanel.svelte';
  import { morphPages, resizeSheet } from '#lib/sheet-pages.js';

  /**
   * Makes a new habit or edits one: the name, with its icon on a button beside it that holds the
   * icon and its colour (a popover on desktop, a page of the sheet on phones, as for lists), its
   * kind (Do · Avoid · Chore), how often and how much, reminders and its category. A new one also asks which list it goes into (the
   * user's own by default) and, in a list shared with others, whose check-ins count.
   *
   * Laid out as the app's other editors ("a lot of the inputs are
   * unusual"): the name in a filled field with the icon's tile beside it (New list), then a row each for
   * how often, how much, reminders, list, who (a chore in a shared list) and category (the When
   * menu's rows: what, its value, a chevron),
   * each opening its choices: a page of the sheet on phones, a popover on desktop. Phones: what
   * doesn't fit above the keyboard scrolls, the button stays under it.
   */
  let {
    habit,
    creating = false,
    phone = false,
    categories = [],
    newCategory = null,
    lists = [],
    newList = null,
    typed = '',
    usedColors = [],
    onsave,
    onclose,
  }: {
    /** The habit to edit; null (and not creating) closes the dialog */
    habit: Habit | null;
    creating?: boolean;
    /**
     * Phones: a bottom sheet as high as its content with the button at its foot (like New list;
     * /dev/when, aUilDwrO), the icon and colour and a reminder's time on
     * pages of it. Desktop: the dialog.
     */
    phone?: boolean;
    /** The categories to choose from (none: no choice shown) */
    categories?: HabitCategory[];
    /** A new habit's category (added by a category's +) */
    newCategory?: string | null;
    /** The lists a new habit can go into (none: no choice shown) */
    lists?: List[];
    /** A new habit's list (added from a list) */
    newList?: string | null;
    /** A new habit's name so far (typed while this was still loading) */
    typed?: string;
    /** The colours lists, areas and habits have now: a new one starts with another (7JWccrgq) */
    usedColors?: readonly (string | null)[];
    /** The habit's ID, or null for a new one; `was`: what it was when the editor opened */
    onsave: (id: string | null, changes: HabitChanges, was?: HabitChanges) => void;
    onclose: () => void;
  } = $props();

  let name = $state('');
  /** One line of Markdown under the name (PPEBEJPI) */
  let description = $state('');
  let icon = $state<string | null>(null);
  let color = $state<string | null>(null);
  /** The routine (GJmdMsRM): kind, how often, how much, who (a chore in a shared list) */
  let kind = $state<RoutineKind>('build');
  let often = $state<HabitOften>({ type: 'times', per: 'day', count: 1 });
  let amount = $state<HabitAmount>({ ...ONCE });
  let who = $state<HabitWho | null>(null);
  /** How often's Custom… is open (a chore's How much shows then) */
  let customOpen = $state(false);
  let reminders = $state<string[]>([]);
  let category = $state<string | null>(null);
  let listId = $state<string | null>(null);
  let mode = $state<HabitMode>('together');
  /** A row's choices: a page of the phone's sheet, a popover on desktop ('time': a new reminder's) */
  type Page = 'icon' | 'often' | 'amount' | 'reminders' | 'time' | 'list' | 'who' | 'category';
  let page = $state<Page | null>(null);
  const open = $derived(!!habit || creating);
  const title = $derived(creating ? m.habit_new() : m.habit_edit());
  /** Phones: the sheet, and what it holds (the page shown, the form kept beside it) */
  let sheet = $state<HTMLElement | null>(null);
  let pages = $state<HTMLElement | null>(null);
  /**
   * Shows another page: on a phone the sheet's top edge moves with the height, the new page
   * slides in from its side (from the left going back) and the old one fades out, as the date
   * sheet's panels do. Desktop: a row's popover opens or closes.
   */
  function go(next: Page | null) {
    if (next === page) return;
    if (!phone || !open) {
      page = next;
      return;
    }
    const back = next === null || (page === 'time' && next === 'reminders');
    void morphPages(sheet, pages, () => (page = next), { back, key: 'routine-page' });
  }
  /**
   * A change that makes what's shown taller or shorter (Do · Avoid · Chore, Custom…): on a phone
   * the sheet's edge moves with it, the rows glide to their places and what comes or goes fades.
   */
  function resize(change: () => void) {
    if (!phone || !open) change();
    else void resizeSheet(sheet, pages, change, { key: 'routine-resize' });
  }
  let nameInput = $state<HTMLInputElement | null>(null);
  let editingId = '';
  $effect(() => {
    if (habit && habit.id !== editingId) {
      editingId = habit.id;
      name = habit.name;
      description = oneLine(habit.description);
      icon = habit.icon;
      color = habit.color;
      const r = $state.snapshot(habit.routine);
      kind = r.kind;
      often = r.often;
      amount = r.amount;
      who = r.who;
      customOpen = false;
      reminders = [...habit.reminders];
      category = habit.category;
      page = null;
    } else if (creating && editingId !== 'new') {
      editingId = 'new';
      name = typed;
      description = '';
      icon = null;
      color = freshColor(usedColors);
      kind = 'build';
      often = { type: 'times', per: 'day', count: 1 };
      amount = { ...ONCE };
      who = null;
      customOpen = false;
      reminders = [];
      category = newCategory;
      listId = newList;
      mode = 'together';
      page = null;
      // Straight to typing the name, as New list (the desktop dialog does it in onOpenAutoFocus).
      if (phone) void tick().then(() => nameInput?.focus());
    } else if (!habit && !creating) editingId = '';
  });

  function setKind(k: RoutineKind) {
    if (k === kind) return;
    resize(() => {
      setOften(switchedOften(kind, k, often));
      kind = k;
      customOpen = false;
    });
  }
  function setOften(o: HabitOften) {
    often = o;
    amount = fitAmount(amount, o);
  }

  function addReminder(t: string | null) {
    if (t && !reminders.includes(t)) reminders = [...reminders, t].sort();
    go('reminders');
  }

  /** The list picked (none: only the user's), also once it takes none any more, made view-only meanwhile */
  const pickedList = $derived(lists.find((l) => l.id === listId && takesRoutine(l)) ?? null);
  /** A new habit going into a list (categories are the user's own, so they're not offered) */
  const inList = $derived(creating && !!pickedList);
  /** People in a list other than the user who do routines there (agents and watchers left out) */
  const others = doingWith;
  /** The lists it can go in, under their areas (never an area as a place) */
  const listGroups = $derived(sidebarAreas(lists));
  const listHeadings = $derived(showsAreas(listGroups));
  /** Whose check-ins count is only a question in a list shared with someone, for Do routines */
  const shared = $derived(inList && !!listId && others(listId).length > 0);
  /** The list the routine is (or goes) in, when someone else is in it: a chore's Who */
  const whoList = $derived.by(() => {
    const id = creating ? (inList ? listId : null) : (habit?.listId ?? null);
    return id && others(id).length ? id : null;
  });
  const showWho = $derived(kind === 'chore' && !!whoList);
  /** The list's people for Who, the user first */
  const people = $derived.by(() => {
    if (!whoList) return [];
    const me = app.personalSpace;
    const mine = app.membersOf(whoList).find((p) => p.id === me);
    return [
      ...(me ? [{ id: me, email: mine?.email ?? null, name: m.habit_you() }] : []),
      ...others(whoList).map((p) => ({
        id: p.id,
        email: p.email,
        name: app.nameOf(p.id, p.email),
      })),
    ];
  });
  const whoLabel = $derived.by(() => {
    const w = who;
    if (w?.mode === 'turns') return m.who_turns();
    if (w?.mode === 'one') return people.find((p) => p.id === w.person)?.name ?? m.who_one();
    return m.who_anyone();
  });
  /** A chore's How much only once Custom… is open (or it has one) */
  const showAmount = $derived(
    kind !== 'chore' || customOpen || !presetOf(kind, often) || !isOnce(amount),
  );
  const pickedCategory = $derived(categories.find((c) => c.id === category) ?? null);
  /** Phones: back from a page, the row that opened it takes the focus (and scrolls into sight) */
  let shownPage: Page | null = null;
  $effect(() => {
    const was = shownPage;
    shownPage = page;
    if (!phone || page || !was || !open) return;
    const testid =
      was === 'icon' ? 'habit-icon-button' : `habit-row-${was === 'time' ? 'reminders' : was}`;
    void tick().then(() =>
      document
        .querySelector<HTMLElement>(`[data-testid=habit-editor] [data-testid="${testid}"]`)
        ?.focus(),
    );
  });
  const pageTitle = (p: Page) =>
    ({
      icon: m.icon_and_colour(),
      often: kind === 'avoid' ? m.routine_limit() : m.routine_often(),
      amount: m.routine_how_much(),
      who: m.routine_who(),
      reminders: m.habit_reminders(),
      time: m.habit_add_reminder(),
      list: m.habit_in_list(),
      category: m.habit_category(),
    })[p];

  /** Who with only the list's people in it */
  function whoFor(w: HabitWho | null): HabitWho | null {
    const ids = people.map((p) => p.id);
    if (w?.mode === 'one') return ids.includes(w.person) ? w : null;
    if (w?.mode === 'turns') {
      const members = w.members.filter((id) => ids.includes(id));
      return members.length ? { mode: 'turns', members } : null;
    }
    return w;
  }

  /** What's saved of the form's fields, or of the habit's */
  const values = (
    f: Pick<
      Habit,
      'name' | 'description' | 'icon' | 'color' | 'reminders' | 'category' | 'routine'
    >,
  ): HabitChanges => ({
    name: f.name.trim(),
    description: oneLine(f.description),
    icon: f.icon,
    color: f.color,
    kind: f.routine.kind,
    often: f.routine.often,
    amount: isOnce(f.routine.amount) ? null : f.routine.amount,
    // Who as the list has it (a list changed after picking: anyone); a routine edited where
    // there's no Who to show (its others left) keeps its own
    ...(f.routine.kind === 'chore' && whoList
      ? { who: whoFor(f.routine.who) }
      : creating || f.routine.kind !== 'chore'
        ? { who: null }
        : {}),
    reminders: [...new Set(f.reminders)].sort(),
    category: !inList && categories.some((c) => c.id === f.category) ? f.category : null,
  });

  function save(e?: SubmitEvent) {
    e?.preventDefault();
    if (!name.trim()) return;
    const routine = { kind, often, amount, who };
    const form = values({ name, description, icon, color, reminders, category, routine });
    if (!creating && habit)
      onsave(habit.id, form, { ...values(habit), description: habit.description });
    else
      onsave(null, {
        ...form,
        ...(creating && inList
          ? { listId, mode: shared && kind === 'build' ? mode : 'together' }
          : {}),
      });
    onclose();
  }
</script>

<!-- The icon and its colour (the popover on desktop, a page of its own on phones) -->
{#snippet chooser()}
  <div class="flex min-h-0 min-w-0 flex-col gap-4">
    <ColorSwatches
      id="habit-colour"
      label={m.colour()}
      spread
      value={color}
      onchange={(c) => (color = c)}
    />
    <IconChooser value={icon} {color} stacked onchange={(i) => (icon = i)} />
  </div>
{/snippet}

<!-- A page's heading in the phone's sheet, with the way back -->
{#snippet pageHead(title: string, onback: () => void)}
  <div class="-mt-1 -ml-2 flex items-center gap-1" data-glide>
    <Button
      variant="ghost"
      size="icon-bar"
      aria-label={m.action_back()}
      data-panel-back
      onclick={onback}
    >
      <ChevronLeft class="size-5" />
    </Button>
    <span class="font-semibold">{title}</span>
  </div>
{/snippet}

<!-- A choice in a page or popover: its name, a tick when it's the one -->
{#snippet choice(on: boolean, onpick: () => void, body: import('svelte').Snippet, testid?: string)}
  <MenuRow
    role="radio"
    aria-checked={on}
    large={phone}
    chosen={on}
    data-testid={testid}
    onclick={onpick}
  >
    {@render body()}
    {#if on}<Check class="text-primary-text ms-auto" />{/if}
  </MenuRow>
{/snippet}

<!-- How often (Limit for Avoid), how much and who: their panels -->
{#snippet oftenPanel()}
  <RoutineOftenPanel
    {kind}
    value={often}
    {amount}
    bind:custom={() => customOpen, (c) => resize(() => (customOpen = c))}
    large={phone}
    onchange={(o) => resize(() => setOften(o))}
  />
{/snippet}
{#snippet amountPanel()}
  <RoutineAmountPanel
    value={amount}
    {often}
    large={phone}
    onchange={(a) => resize(() => (amount = a))}
  />
{/snippet}
{#snippet whoPanel()}
  <RoutineWhoPanel value={who} {people} large={phone} onchange={(w) => resize(() => (who = w))} />
{/snippet}

<!-- The reminders: each time (× takes it away), then Add a reminder -->
{#snippet remindersPanel()}
  <div class="flex flex-col" data-testid="habit-reminders">
    {#each reminders as time (time)}
      <div class={cn(menuRow(phone), 'hover:bg-transparent active:bg-transparent pe-0')}>
        <Bell class="text-muted-foreground" />
        <span class="flex-1 tabular-nums">{timeLabel(time)}</span>
        <Button
          variant="muted"
          size="icon-bar"
          aria-label={m.habit_remove_reminder({ time: timeLabel(time) })}
          onclick={() => (reminders = reminders.filter((r) => r !== time))}
        >
          <X />
        </Button>
      </div>
    {/each}
    <MenuRow
      large={phone}
      action
      disabled={reminders.length >= MAX_HABIT_REMINDERS}
      onclick={() => go('time')}
    >
      <BellPlus />{m.habit_add_reminder()}
    </MenuRow>
  </div>
  <p class={cn('text-muted-foreground px-2 pt-1 text-xs', phone && 'text-meta px-3')}>
    {m.habit_reminders_hint()}
  </p>
{/snippet}

<!-- Where a new habit goes: only the user's, or a list (its members' faces beside it). The
     lists scroll, in the sidebar's order, as Move to's (any number of them). -->
{#snippet listPanel()}
  <div
    class="flex flex-col"
    role="radiogroup"
    aria-label={m.habit_in_list()}
    data-testid="habit-list"
  >
    {#snippet me()}<Lock class="text-muted-foreground" /><span class="flex-1"
        >{m.habit_only_me()}</span
      >{/snippet}
    {@render choice(
      !pickedList,
      () => {
        listId = null;
        go(null);
      },
      me,
      'habit-list-me',
    )}
    <!-- Under their areas, as everywhere (NATTSBKu) -->
    {#each listGroups as g (g.key)}
      {#if listHeadings}
        <h3
          class="text-muted-foreground truncate px-3 pt-2 pb-1 text-xs font-medium"
          data-testid="habit-list-area"
        >
          {g.area
            ? g.area.name || m.untitled()
            : g.key === SHARED_WITH_YOU
              ? m.area_shared_with_you()
              : m.area_default()}
        </h3>
      {/if}
      {#each g.lists as { list: l, name } (l.id)}
        {#snippet listRow()}
          <ListIcon list={l} />
          <span class="min-w-0 flex-1 truncate">{name || l.name || m.untitled()}</span>
          <SharedFaces listId={l.id} avatarClass="ring-popover size-5 ring-2" label={false} />
        {/snippet}
        {@render choice(
          listId === l.id,
          () => {
            listId = l.id;
            go(null);
          },
          listRow,
          `habit-list-${l.id}`,
        )}
      {/each}
    {/each}
  </div>
{/snippet}

{#snippet categoryPanel()}
  <div
    class="flex flex-col"
    role="radiogroup"
    aria-label={m.habit_category()}
    data-testid="habit-category"
  >
    {#each [{ id: null, name: m.habit_category_none() }, ...categories] as c (c.id)}
      {#snippet categoryRow()}
        {#if c.id}<SectionIcon class="text-muted-foreground" />{/if}
        <span class="min-w-0 flex-1 truncate">{c.name || m.untitled()}</span>
      {/snippet}
      {@render choice(
        category === c.id,
        () => {
          category = c.id;
          go(null);
        },
        categoryRow,
      )}
    {/each}
  </div>
{/snippet}

<!-- A row of the editor: what, its value, a chevron; opens its page (phones) or popover -->
{#snippet rowButton(
  props: Record<string, unknown>,
  Icon: import('svelte').Component,
  label: string,
  value: string,
  testid: string,
  faces?: string | null,
)}
  <MenuRow
    {...props}
    large={phone}
    class={phone ? '-mx-3 w-[calc(100%+1.5rem)]' : '-mx-2 w-[calc(100%+1rem)]'}
    data-testid={testid}
    data-glide
    onclick={(e) => {
      (props.onclick as ((e: MouseEvent) => void) | undefined)?.(e);
      if (phone) go(testid.replace('habit-row-', '') as Page);
    }}
  >
    <Icon class="text-muted-foreground" />
    <span class="shrink-0">{label}</span>
    <span class="text-muted-foreground min-w-0 flex-1 truncate text-end">{value}</span>
    {#if faces}<SharedFaces
        listId={faces}
        label={false}
        avatarClass="ring-popover size-4 ring-2"
        testid="habit-row-faces"
      />{/if}
    <ChevronRight class="text-muted-foreground" />
  </MenuRow>
{/snippet}

<!-- A row and, on desktop, its popover -->
{#snippet row(
  which: Page,
  Icon: import('svelte').Component,
  label: string,
  value: string,
  panel: import('svelte').Snippet,
  faces?: string | null,
)}
  {#if phone}
    {@render rowButton({}, Icon, label, value, `habit-row-${which}`, faces)}
  {:else}
    <Popover.Root
      bind:open={
        () => page === which || (which === 'reminders' && page === 'time'),
        (o) => (page = o ? which : null)
      }
    >
      <Popover.Trigger>
        {#snippet child({ props })}{@render rowButton(
            props,
            Icon,
            label,
            value,
            `habit-row-${which}`,
            faces,
          )}{/snippet}
      </Popover.Trigger>
      <Popover.Content
        class="max-h-(--bits-floating-available-height) w-72 overflow-y-auto p-1.5"
        align="end"
        collisionPadding={8}
        data-testid="habit-{which}-popover"
      >
        {#if page === 'time'}
          <div class="-m-1.5"><TimePanel value={null} kind="reminder" onpick={addReminder} /></div>
        {:else}
          {@render panel()}
        {/if}
      </Popover.Content>
    </Popover.Root>
  {/if}
{/snippet}

<!-- Name, kind, then the rows: how often, how much, reminders, list (a new one), who, category -->
{#snippet fields()}
  <!-- The icon's tile beside the name, as New list has it (fboSpOsC) -->
  <IconNameField
    icon={habitIcon({ icon, color })}
    bind:name
    bind:input={nameInput}
    {phone}
    pen={!creating}
    placeholder={m.habit_name_placeholder()}
    maxlength={200}
    testid="habit-icon-button"
    popoverTestid="habit-icon-popover"
    {chooser}
    onpick={() => go('icon')}
  />

  <!-- Its description: one line of Markdown, a filled field like the name's (PPEBEJPI) -->
  <div data-glide>
    <Input
      bind:value={description}
      variant={phone ? 'filled-lg' : 'filled'}
      placeholder={m.habit_description_field()}
      aria-label={m.view_description()}
      enterkeyhint="done"
      maxlength={DESCRIPTION_MAX}
      data-testid="habit-description-field"
    />
  </div>

  <div data-glide><RoutineKindSwitch value={kind} {phone} onchange={setKind} /></div>

  <div class="flex min-w-0 flex-col">
    {@render row(
      'often',
      Repeat,
      kind === 'avoid' ? m.routine_limit() : m.routine_often(),
      oftenLabel(kind, often),
      oftenPanel,
    )}
    {#if showAmount}
      {@render row('amount', Hash, m.routine_how_much(), amountLabel(amount), amountPanel)}
    {/if}
    {@render row(
      'reminders',
      Bell,
      m.habit_reminders(),
      reminders.length ? reminders.map(timeLabel).join(', ') : m.value_none(),
      remindersPanel,
    )}
    {#if creating && lists.length}
      {@render row(
        'list',
        pickedList ? ListIconGlyph : Lock,
        // "Shared with" says who sees it: only me, or a list's people; a list nobody else is in
        // is just its list (FuAHxeXh)
        pickedList && !others(pickedList.id).length ? m.habit_list() : m.habit_in_list(),
        pickedList ? pickedList.name || m.untitled() : m.habit_only_me(),
        listPanel,
        pickedList?.id,
      )}
    {/if}
    {#if showWho}
      {@render row('who', Users, m.routine_who(), whoLabel, whoPanel)}
    {/if}
    {#if categories.length && !inList}
      {@render row(
        'category',
        SectionIcon,
        m.habit_category(),
        pickedCategory ? pickedCategory.name || m.untitled() : m.habit_category_none(),
        categoryPanel,
      )}
    {/if}
  </div>

  {#if shared && kind === 'build'}
    <!-- Whose check-ins count: only a question for Do in a list shared with someone -->
    <div class="flex min-w-0 flex-col gap-2" data-glide>
      <HabitModeChoice {mode} onchange={(id) => (mode = id)} />
      <p class="text-muted-foreground text-xs">{m.habit_in_list_sees()}</p>
    </div>
  {/if}
{/snippet}

{#if phone}
  <BottomSheet
    bind:open={() => open, (o) => !o && onclose()}
    label={title}
    class="pt-1 pb-safe-bottom"
    testid="habit-editor"
    bind:ref={sheet}
    onclosed={() => void tick().then(releaseKeyboard)}
  >
    <!-- The page shown and the form, which take each other's place (morphPages). Each on a layer
         of its own for good, as in the date sheet: layers made only for the slide went as it
         ended, and Chrome on a phone drew the sheet empty for a frame (aZ8gNxiF). So are the
         parts resizeSheet glides and fades (`routine-pages`, below; 8ht5mdTa). -->
    <div
      bind:this={pages}
      class="routine-pages flex min-h-0 flex-col will-change-transform *:will-change-transform"
      data-routine-page={page ?? 'main'}
    >
      {#if page}
        <div class="flex min-h-0 flex-col gap-3 px-4 pb-4">
          {@render pageHead(pageTitle(page), () => go(page === 'time' ? 'reminders' : null))}
          <div class="-mx-1 min-h-0 overflow-y-auto overscroll-contain" data-sheet-panel>
            {#if page === 'icon'}
              <div class="px-1">{@render chooser()}</div>
            {:else if page === 'often'}
              {@render oftenPanel()}
            {:else if page === 'amount'}
              {@render amountPanel()}
            {:else if page === 'who'}
              {@render whoPanel()}
            {:else if page === 'reminders'}
              {@render remindersPanel()}
            {:else if page === 'time'}
              <div class="-mx-3">
                <TimePanel value={null} kind="reminder" large onpick={addReminder} />
              </div>
            {:else if page === 'list'}
              {@render listPanel()}
            {:else}
              {@render categoryPanel()}
            {/if}
          </div>
        </div>
      {/if}
      <!-- What doesn't fit above the keyboard scrolls; the button stays at the foot. The sides'
           room is inside the scroller (the sheet's inner layer clips): the name's focus ring and
           the rows' hover reach into it uncut. Kept (hidden) while a page shows, so what's typed
           and where it was stay; back from a page, its row has the focus again. -->
      <form class="flex min-h-0 flex-col" hidden={!!page} onsubmit={save}>
        <div
          class="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4 *:shrink-0"
          data-testid="habit-editor-scroll"
        >
          <span class="text-muted-foreground text-sm font-semibold" data-glide>{title}</span>
          {@render fields()}
        </div>
        <!-- Like New list: one big button at the foot; swiping down or Back cancels. On a layer
             for good: while the rows above glide (resizeSheet) Chrome gave it one of its own,
             which went as their motion ended, a blank frame on phones (card-frames
             phone-routine-resize on the emulator). -->
        <Button
          size="sheet-lg"
          type="submit"
          class="mx-4 mb-3 shrink-0 will-change-transform"
          disabled={!name.trim()}
          data-testid="habit-editor-save"
        >
          {creating ? m.habit_create() : m.action_save()}
        </Button>
      </form>
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root
    {open}
    onOpenChange={(o) => {
      if (!o) onclose();
    }}
  >
    <Dialog.Content
      class="max-h-dialog-tall overflow-y-auto sm:max-w-md"
      data-testid="habit-editor"
      onOpenAutoFocus={(e) => {
        // A new habit: straight to typing its name, not the icon button.
        if (!creating || !nameInput) return;
        e.preventDefault();
        nameInput.focus();
      }}
    >
      <form class="flex min-w-0 flex-col gap-4" onsubmit={save}>
        <Dialog.Header>
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description class="sr-only">{m.habit_edit_desc()}</Dialog.Description>
        </Dialog.Header>
        {@render fields()}
        <Dialog.Footer>
          <Button variant="outline" onclick={onclose}>{m.action_cancel()}</Button>
          <Button type="submit" disabled={!name.trim()}>
            {creating ? m.habit_create() : m.action_save()}
          </Button>
        </Dialog.Footer>
      </form>
    </Dialog.Content>
  </Dialog.Root>
{/if}

<style>
  /* What resizeSheet moves (sheet-pages.ts GLIDES: rows marked to glide, a page's parts and their
     rows) each on a layer of its own while the sheet is open: layers made only for a glide or a
     fade went as it ended, and Chrome on a phone could draw those parts blank for a frame
     (card-frames phone-routine-resize, 8ht5mdTa). Do · Avoid · Chore's track too: its thumb
     (segmentGlide) gave it one only while it slid to the kind picked. Only on the pages that
     resize: a list's or category's rows, as many as there are, would each hold one for nothing. */
  .routine-pages:is(
      [data-routine-page='main'],
      [data-routine-page='often'],
      [data-routine-page='amount'],
      [data-routine-page='who']
    )
    :global(
      :is(
        [data-glide],
        [data-glide] > [role='radiogroup'],
        [data-sheet-panel] > *,
        [data-sheet-panel] > * > *
      )
    ) {
    will-change: transform;
  }
</style>
