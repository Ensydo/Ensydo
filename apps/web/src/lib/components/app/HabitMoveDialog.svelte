<script lang="ts">
  import { untrack } from 'svelte';
  import Lock from '@lucide/svelte/icons/lock';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import Mail from '@lucide/svelte/icons/mail';
  import UsersRound from '@lucide/svelte/icons/users-round';
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
  import ListIconGlyph from '@lucide/svelte/icons/list';
  import type { HabitMode } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { RowButton } from '#lib/components/ui/row-button/index.js';
  import { Chip } from '#lib/components/ui/chip/index.js';
  import { resizeSheet } from '#lib/sheet-pages.js';
  import { m } from '#lib/i18n.js';
  import type { Habit, List } from '#lib/tasks.js';
  import {
    emailId,
    emailOfId,
    ownList,
    planShare,
    sharePeople,
    tickArrived,
    type SharePlan,
  } from '#lib/routine-share.js';
  import type { Member } from '#lib/app/sharing.svelte.js';
  import * as api from '#lib/api.js';
  import type { ShareOpts } from '#lib/workspace/habits.svelte.js';
  import { sharedWith } from '#lib/shared-with.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import RoutineRoleSwitch from './RoutineRoleSwitch.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import ListIcon from './ListIcon.svelte';
  import MoveToMenu from './MoveToMenu.svelte';
  import HabitModeChoice from './HabitModeChoice.svelte';
  import { MenuSheet } from './menu-sheet/index.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import SharedFaces from './SharedFaces.svelte';
  import SegmentSwitch from './SegmentSwitch.svelte';

  /**
   * A routine's Share (KSGxtCti; FuAHxeXh before): one or the other, picked at the top (With
   * people | In a list, 2026-12-04, the mockup's "Two tabs"), each with only its own controls, the
   * button saying what it does. A routine is shared by the list it's in, so the people ticked are
   * matched to a place (`planShare`): the list it's in when they're its people, else a list of its
   * own named after it (or, for the routine's own list, a change to its people). What that means
   * is said by name before Share. Adding people to a list it's in offers adding them to all of
   * that list instead. In a list: one of the user's lists, or Only me. Going into a list, it asks
   * whose check-ins count there (Together, the default, or Each of us). Someone new…: an address
   * typed here, ticked like the others (by email when it has no account here); nothing happens
   * until Share. Each person ticked does it too or only watches (6p0xZrPZ).
   */
  let {
    habit,
    lists,
    phone,
    preset,
    onshare,
    onclose,
  }: {
    /** The habit to share or move; null: closed */
    habit: Habit | null;
    /** The lists it can go into, in the sidebar's order */
    lists: List[];
    phone: boolean;
    /** Opens with this picked instead of where it is (null: Only me): it was dropped there */
    preset?: string | null;
    onshare: (plan: SharePlan, mode: HabitMode, opts: ShareOpts) => void;
    onclose: () => void;
  } = $props();

  const { data } = getWorkspace();

  /**
   * Invited to the list it's in and not joined yet (asked of the server on opening; the members
   * kept for offline starts have only who joined): they count as its people
   */
  let invited = $state<{ listId: string; users: Member[] } | null>(null);
  const invitedTo = (listId: string) => (invited?.listId === listId ? invited.users : []);
  /** People in a list other than the user (agents left out): joined, then invited */
  const usersOf = (listId: string): Member[] => {
    const joined = sharedWith(listId);
    return [...joined, ...invitedTo(listId).filter((u) => !joined.some((p) => p.id === u.id))];
  };
  const peopleOf = (listId: string) => usersOf(listId).map((p) => p.id);
  /** (6p0xZrPZ) Who only watches in a list (joined or invited) */
  const watchersOf = (listId: string) =>
    usersOf(listId)
      .filter((p) => p.role === 'viewer')
      .map((p) => p.id);

  /** With people or In a list: which of the two it does */
  let way = $state<'people' | 'list'>('people');
  /** In a list: the one picked (null: Only me; undefined: none yet) */
  let place = $state<string | null | undefined>(undefined);
  /** With people: who's ticked (to start with, the people of the list it's in) */
  let picked = $state<string[]>([]);
  /** (6p0xZrPZ) Of those ticked, who only watches */
  let watchers = $state<string[]>([]);
  let mode = $state<HabitMode>('together');
  /** Someone new…: the address field is open, and who it added (with their keys, or `emailId`s) */
  let adding = $state(false);
  let address = $state('');
  let finding = $state(false);
  let findError = $state<string | null>(null);
  let found = $state<Member[]>([]);
  let added = $state<string[]>([]);
  /** Whose tick and role were set by hand: turning up in the list later doesn't change them */
  let byHand = { ticks: [] as string[], roles: [] as string[] };
  /** The people of the list it's in that the ticks took in already */
  let known: string[] = [];
  let opened: string | null = null;
  $effect(() => {
    const id = habit?.id ?? null;
    if (id === opened) return;
    opened = id;
    const h = habit;
    // (Only the habit opening reruns this: who's in the lists changing doesn't reset the picks.)
    if (h)
      untrack(() => {
        // Who was invited when it was last open may have another role by now, or be gone: asked again.
        invited = null;
        // In one of the user's lists (or dropped somewhere): In a list; else (Only me, or in a list
        // made for it) With people.
        way = preset !== undefined || realList(h.listId) ? 'list' : 'people';
        place = way === 'list' ? (preset === undefined ? h.listId : preset) : undefined;
        picked = h.listId ? peopleOf(h.listId) : [];
        watchers = h.listId ? watchersOf(h.listId) : [];
        mode = h.mode;
        byHand = { ticks: [], roles: [] };
        known = [...picked];
        adding = false;
        address = '';
        findError = null;
        found = [];
        added = [];
        if (h.listId && !app.local) void fetchInvited(h.listId);
      });
  });

  async function fetchInvited(listId: string) {
    const res = await api.getMembers(listId).catch(() => null);
    const me = app.me?.id;
    const users = (res?.invited ?? [])
      .filter((u) => u.id !== me && !u.agentOf)
      .map((u) => ({
        id: u.id,
        email: u.email,
        publicKey: u.publicKey,
        ...(u.role === 'viewer' ? { role: 'viewer' as const } : {}),
      }));
    if (!users.length || habit?.listId !== listId) return;
    invited = { listId, users };
  }
  // Who turns up in its list meanwhile (an invitation, someone who joined) is ticked too.
  $effect(() => {
    const now = habit?.listId ? usersOf(habit.listId) : [];
    untrack(() => {
      if (now.every((p) => known.includes(p.id))) return;
      ({ picked, watchers } = tickArrived({ picked, watchers, byHand }, known, now));
      known = [...known, ...now.map((p) => p.id)];
    });
  });

  /** The dialog or sheet, and what's in it: a change of height moves its edge (`resize`) */
  let surface = $state<HTMLElement | null>(null);
  let content = $state<HTMLElement | null>(null);
  /** The phone's sheet of lists (desktop: a dropdown) */
  let listsOpen = $state(false);
  /**
   * A change that makes what's shown taller or shorter (a note, Who counts): the sheet's top edge
   * or the dialog's bottom edge moves with it, what stays glides, what comes or goes fades.
   */
  function resize(change: () => void) {
    if (!habit) change();
    else void resizeSheet(surface, content, change, { key: 'routine-share', down: !phone });
  }
  const title = $derived(habit ? m.habit_share_title({ name: habit.name || m.untitled() }) : '');
  const name = $derived(habit?.name || m.untitled());
  const roleIn = (listId: string) => app.spaces.find((s) => s.id === listId)?.role ?? 'owner';
  const canInvite = (listId: string) => ['owner', 'editor'].includes(roleIn(listId));
  /** Any list, also one made for a routine (not among `lists`) */
  const listOf = (id: string | null) => data.view.lists.find((l) => l.id === id) ?? null;
  /** One of the user's lists, not one made for a routine */
  const realList = (id: string | null) => !!id && !!listOf(id) && !listOf(id)?.forRoutine;
  /** The place `planShare` matches to: the list picked, or (With people) the list it's in */
  const base = $derived(way === 'list' ? (place ?? null) : (habit?.listId ?? null));
  /** Who it's for: the list's people, or (With people) who's ticked */
  const chosen = $derived(way === 'list' ? (place ? peopleOf(place) : []) : picked);
  const listName = (id: string | null) => listOf(id)?.name || (id ? m.untitled() : '');
  /** Where people come from: every list the user is in, those made for a routine too */
  const peopleLists = $derived(data.view.lists.filter((l) => !l.inbox && !l.archivedAt));

  /** The list it's in was made for it and holds only it: its people change (`ownList`) */
  const isOwnList = $derived.by(() => {
    const list = listOf(habit?.listId ?? null);
    if (!habit || !list) return false;
    const { habits, archivedHabits } = data.view;
    const others =
      [...habits, ...archivedHabits].filter((h) => h.listId === list.id && h.id !== habit.id)
        .length + data.view.lists.filter((l) => l.parent === list.id).length;
    return ownList({ list, owner: roleIn(list.id) === 'owner', others });
  });

  /** Everyone the user shares a list with: the routine's list's people first */
  const people = $derived(
    habit
      ? [
          ...new Set([
            ...sharePeople(
              habit.listId,
              peopleLists.map((l) => l.id),
              peopleOf,
            ),
            ...added,
          ]),
        ]
      : [],
  );
  const memberOf = (id: string): Member | null =>
    [
      ...invitedTo(habit?.listId ?? ''),
      ...peopleLists.flatMap((l) => sharedWith(l.id)),
      ...found,
    ].find((p) => p.id === id) ?? null;
  /** Who's ticked, with the keys their lists know, to invite them */
  const users = () =>
    Object.fromEntries(
      picked.flatMap((id) => {
        const u = memberOf(id);
        return u ? [[id, u] as const] : [];
      }),
    );
  const nameOf = (id: string) => emailOfId(id) ?? app.nameOf(id, memberOf(id)?.email ?? null) ?? '';
  const names = (ids: readonly string[]) => ids.map(nameOf).join(', ');

  const result = $derived(
    habit
      ? planShare(
          {
            current: habit.listId,
            ownList: isOwnList,
            base,
            peopleOf,
            picked: chosen,
            modeChanged: mode !== habit.mode,
            watchers:
              way === 'list'
                ? place
                  ? watchersOf(place)
                  : []
                : watchers.filter((id) => picked.includes(id)),
            watchersOf,
          },
          canInvite,
        )
      : null,
  );
  /** In a list with none picked yet: nothing to do */
  const plan = $derived(
    way === 'list' && place === undefined
      ? { kind: 'none' as const }
      : (result?.plan ?? { kind: 'none' as const }),
  );
  /** Ends up in a list (Only me has no mode) */
  const inList = $derived(
    plan.kind === 'new' ||
      plan.kind === 'members' ||
      (plan.kind !== 'none' ? !!plan.listId : way === 'list' ? !!place : !!habit?.listId),
  );
  /** The base list's people are marked with its name: a list made for a routine has none to show */
  const via = $derived(realList(base) ? listName(base) : null);
  const basePeople = $derived(base ? peopleOf(base) : []);
  /** Shared now (its list has other people): Only me unshares it. Unshared, it's just moving lists, and Only me isn't offered. */
  const shared = $derived(!!habit?.listId && peopleOf(habit.listId).length > 0);

  /** Into a list (or Only me): where, by name */
  const moveTo = (listId: string | null) =>
    listId ? m.habit_move_to_list({ list: listName(listId) }) : m.habit_move_to_me();
  const action = $derived(
    (plan.kind === 'members' && !plan.add.length) ||
      (plan.kind === 'move' && plan.listId === (habit?.listId ?? null))
      ? m.action_save()
      : way === 'list'
        ? plan.kind === 'move'
          ? moveTo(plan.listId)
          : place !== undefined
            ? moveTo(place)
            : m.habit_move_action()
        : plan.kind === 'new' || plan.kind === 'members'
          ? picked.length === 1
            ? m.routine_share_with_one({ name: nameOf(picked[0]!) })
            : m.routine_share_with_many({ count: String(picked.length) })
          : plan.kind === 'move'
            ? moveTo(plan.listId)
            : m.habit_share_action(),
  );

  /** In a list: the list picked (null: Only me) */
  function pick(id: string | null) {
    resize(() => (place = id));
  }

  function toggle(id: string) {
    resize(() => {
      byHand.ticks.push(id);
      picked = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
    });
  }

  /** (6p0xZrPZ) Does it too, or only watches */
  function watch(id: string, on: boolean) {
    resize(() => {
      byHand.roles.push(id);
      watchers = on ? [...new Set([...watchers, id])] : watchers.filter((p) => p !== id);
    });
  }
  /** Of those ticked, who only watches */
  const watching = () => watchers.filter((id) => picked.includes(id));
  /** What watchers will see is said (6p0xZrPZ) */
  const watchNote = $derived(
    watching().length > 0 && (plan.kind === 'new' || plan.kind === 'members' || !!result?.widen),
  );

  function go() {
    if (!habit || plan.kind === 'none') return;
    onshare(plan, mode, { users: users(), watchers: watching() });
    onclose();
  }

  function widen() {
    if (!habit || !result?.widen) return;
    onshare(plan, mode, { widen: result.widen, users: users(), watchers: watching() });
    onclose();
  }

  /** Someone new…: the address field, in place of the chip */
  function startAdding() {
    resize(() => {
      adding = true;
      findError = null;
    });
  }

  /**
   * The address typed: its account (ticked with the key the server has, checked again on Share as
   * for anyone), else ticked to be invited by email. Already there: just ticked.
   */
  async function addAddress(e: SubmitEvent) {
    e.preventDefault();
    const to = address.trim().toLowerCase();
    if (!to || finding) return;
    findError = null;
    finding = true;
    try {
      const user = await api.findUser(to);
      if (user?.id === app.me?.id) {
        findError = m.routine_share_not_you();
        return;
      }
      const id = user ? user.id : emailId(to);
      resize(() => {
        if (user && !memberOf(user.id))
          found = [
            ...found,
            {
              id: user.id,
              email: user.email ?? to,
              publicKey: user.publicKey,
              kemPublicKey: user.kemPublicKey,
            },
          ];
        if (!people.includes(id)) added = [...added, id];
        byHand.ticks.push(id);
        if (!picked.includes(id)) picked = [...picked, id];
        address = '';
        adding = false;
      });
    } catch (err) {
      findError = err instanceof api.LimitError ? m.share_too_many() : m.settings_offline();
    } finally {
      finding = false;
    }
  }

  /** The user's category of it, which sharing doesn't change */
  const category = $derived(
    data.view.habitCategories.find((c) => c.id === habit?.category)?.name || null,
  );

  /** Ticked addresses with no account here: invited by email */
  const byEmail = $derived(
    way === 'people' ? picked.map(emailOfId).filter((e): e is string => !!e) : [],
  );
</script>

<!-- Where it goes, as one line: the lists open from it, as Move to's (a dropdown; a phone's
     sheet over this one) -->
{#snippet placeButton(props: Record<string, unknown> = {})}
  {@const list = place ? listOf(place) : null}
  <RowButton
    {...props}
    look="place"
    data-testid="habit-move-place"
    data-list-id={place === undefined ? '' : (place ?? 'me')}
  >
    {#if place === undefined}
      <ListIconGlyph class="text-muted-foreground size-4.5" />
      <span class="text-muted-foreground min-w-0 flex-1 truncate"
        >{m.routine_share_pick_list()}</span
      >
    {:else if list}
      <ListIcon {list} class="size-4.5" />
      <span class="min-w-0 flex-1 truncate">{list.name || m.untitled()}</span>
      <SharedFaces
        listId={list.id}
        max={4}
        label={false}
        class="space-x-0.5"
        avatarClass="size-5"
      />
    {:else}
      <Lock class="size-4.5" />
      <span class="min-w-0 flex-1 truncate">{m.habit_only_me_long()}</span>
    {/if}
    <ChevronsUpDown class="text-muted-foreground size-4 shrink-0" />
  </RowButton>
{/snippet}

{#snippet faces(l: List)}
  <SharedFaces listId={l.id} max={3} label={false} class="space-x-0.5" avatarClass="size-5" />
{/snippet}

{#snippet listItems(kind: 'dropdown' | 'sheet')}
  <MoveToMenu
    {kind}
    {lists}
    listId={place === undefined ? '' : place}
    sections={false}
    trail={faces}
    nowhere={shared
      ? {
          label: m.habit_only_me_long(),
          icon: Lock,
          onpick: () => pick(null),
          testid: 'habit-move-me',
        }
      : undefined}
    onpick={(id) => pick(id)}
  />
{/snippet}

{#snippet note()}
  {@const r = result!}
  {@const lead = 'text-foreground font-medium'}
  {#if plan.kind === 'new' && base && base === habit?.listId && basePeople.length}
    <!-- Out of a shared list it's in, into its own: said by name (A1, A2) -->
    <p class="text-muted-foreground text-xs" data-testid="habit-share-note" data-glide>
      {#if r.removed.length}
        <span class={lead}>{m.routine_share_loses({ names: names(r.removed), name })}</span>
        {m.routine_share_leaves({ list: listName(base), names: names(picked) })}
      {:else if !r.added.length}
        <!-- Only someone's role changed: in a list with more in it, that's for all of it (6p0xZrPZ) -->
        {m.routine_share_role_moves({ name, names: names(picked), list: listName(base) })}
      {:else}
        <span class={lead}
          >{r.added.length === 1
            ? m.routine_share_not_in_one({ name: nameOf(r.added[0]!), list: listName(base) })
            : m.routine_share_not_in_many({ names: names(r.added), list: listName(base) })}</span
        >
        {m.routine_share_own_list({ name, names: names(picked), list: listName(base) })}
      {/if}
    </p>
  {:else if plan.kind === 'new' || plan.kind === 'members'}
    {@const doers = (plan.kind === 'new' ? picked : plan.add).filter(
      (id) => !watching().includes(id),
    )}
    {@const nowDo =
      plan.kind === 'members' ? (plan.roles ?? []).filter((x) => x.role === 'editor') : []}
    {@const removing = plan.kind === 'members' ? plan.remove : []}
    <!-- Watchers are said below, apart (6p0xZrPZ) -->
    <!-- (With only watchers, "yours" goes with what they'll see, below) -->
    {#if removing.length || doers.length || nowDo.length || (!habit?.listId && !watchNote)}
      <p class="text-muted-foreground text-xs" data-testid="habit-share-note" data-glide>
        {#if removing.length}
          <span class={lead}>{m.routine_share_loses({ names: names(removing), name })}</span>
        {/if}
        {#if doers.length}
          <span class={lead}>{m.habit_move_sees({ names: names(doers) })}</span>
        {/if}
        {#if nowDo.length}
          <span class={lead}
            >{m.routine_share_does_now({ names: names(nowDo.map((x) => x.id)) })}</span
          >
        {/if}
        {#if !habit?.listId}{m.habit_move_yours()}{/if}
        {#if doers.length && category}{m.routine_share_stays({ category })}{/if}
      </p>
    {/if}
  {:else if plan.kind === 'move' && plan.listId}
    {@const others = peopleOf(plan.listId)}
    <p class="text-muted-foreground text-xs" data-testid="habit-share-note" data-glide>
      <span class={lead}
        >{others.length
          ? m.habit_move_sees({ names: names(others) })
          : m.habit_move_sees_nobody()}</span
      >
      {#if !habit?.listId}{m.habit_move_yours()}{/if}
      {m.habit_move_prefs()}
    </p>
  {:else if plan.kind === 'move' && habit?.listId}
    <p class="text-muted-foreground text-xs" data-testid="habit-share-note" data-glide>
      {#if r.removed.length}
        <span class={lead}>{m.routine_share_loses({ names: names(r.removed), name })}</span>
      {/if}
      {m.habit_move_out()}
    </p>
  {/if}
{/snippet}

{#snippet body()}
  <div data-glide>
    <SegmentSwitch
      options={[
        { value: 'people', label: m.routine_share_way_people(), icon: UsersRound },
        { value: 'list', label: m.routine_share_way_list(), icon: ListIconGlyph },
      ]}
      value={way}
      onchange={(w) => resize(() => (way = w))}
      testid="habit-share-way"
      label={m.habit_share_desc()}
    />
  </div>
  {#if way === 'people'}
    <div class="flex flex-col gap-2" data-glide>
      <div class="flex flex-wrap gap-1.5" data-testid="habit-share-people">
        {#each people as id (id)}
          {@const on = picked.includes(id)}
          {@const left = !on && basePeople.includes(id)}
          <Chip
            role="checkbox"
            aria-checked={on}
            look={left ? 'person-off' : 'person'}
            {on}
            data-testid="habit-share-person"
            onclick={() => toggle(id)}
          >
            {#if emailOfId(id)}
              <span class="bg-accent flex size-6 shrink-0 items-center justify-center rounded-full"
                ><Mail class="size-3.5" /></span
              >
            {:else}
              <MemberAvatar
                userId={id}
                email={memberOf(id)?.email ?? null}
                class="size-6 shrink-0"
              />
            {/if}
            <span class="min-w-0 truncate">{nameOf(id)}</span>
            {#if via && basePeople.includes(id)}
              <span class="text-muted-foreground shrink-0 text-xs">· {via}</span>
            {/if}
          </Chip>
        {/each}
        {#if !adding}
          <Chip
            look="person"
            class="max-w-none ps-2"
            data-testid="habit-share-someone-new"
            onclick={startAdding}
          >
            <UserPlus class="size-4" />
            {m.routine_share_someone_new()}
          </Chip>
        {/if}
      </div>
      {#if adding}
        <!-- Someone new…: their address, in place (no list's Share dialog on top) -->
        <form class="flex gap-2" onsubmit={addAddress} data-testid="habit-share-new-form">
          <Input
            type="email"
            bind:value={address}
            placeholder={m.share_email_placeholder()}
            aria-label={m.share_email_placeholder()}
            autocomplete="email"
            autofocus
            class="flex-1"
            data-testid="habit-share-new-email"
          />
          <Button
            type="submit"
            disabled={finding || !address.trim()}
            data-testid="habit-share-new-add">{m.share_add()}</Button
          >
        </form>
        {#if findError}
          <p class="text-destructive text-sm" role="alert">{findError}</p>
        {/if}
      {/if}
      {#if picked.length}
        <!-- (6p0xZrPZ) Each person ticked: does it too, or only watches -->
        <ul class="flex flex-col" data-testid="habit-share-roles">
          {#each people.filter((id) => picked.includes(id) && !emailOfId(id)) as id (id)}
            {@const watches = watchers.includes(id)}
            <li class="flex items-center gap-2 py-1" data-testid="habit-share-role">
              <MemberAvatar
                userId={id}
                email={memberOf(id)?.email ?? null}
                class="size-6 shrink-0"
              />
              <span class="min-w-0 flex-1 truncate text-sm">{nameOf(id)}</span>
              <RoutineRoleSwitch
                class="shrink-0"
                {watches}
                onchange={(on) => watch(id, on)}
                label={m.routine_role_of({ name: nameOf(id) })}
                testid="habit-share"
              />
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <div data-glide>
      {#if phone}
        {@render placeButton({ onclick: () => (listsOpen = true), 'aria-haspopup': 'menu' })}
        <MenuSheet
          bind:open={listsOpen}
          title={m.routine_share_way_list()}
          testid="habit-move-lists"
        >
          {@render listItems('sheet')}
        </MenuSheet>
      {:else}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}{@render placeButton(props)}{/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="start"
            class="max-h-menu w-(--bits-dropdown-menu-anchor-width) min-w-48 overflow-y-auto"
            data-testid="habit-move-lists"
          >
            {@render listItems('dropdown')}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}
    </div>
  {/if}
  {@render note()}
  {#if byEmail.length}
    <p class="text-muted-foreground text-xs" data-testid="habit-share-email-note" data-glide>
      {m.routine_share_by_email({ emails: byEmail.join(', ') })}
    </p>
  {/if}
  {#if watchNote}
    <p class="text-muted-foreground text-xs" data-testid="habit-share-watch-note" data-glide>
      {m.routine_share_watch({ names: names(watching()), name })}
      {#if !habit?.listId && plan.kind === 'new' && !picked.some((id) => !watching().includes(id))}
        {m.habit_move_yours()}
      {/if}
    </p>
  {/if}
  {#if inList}
    <div data-glide>
      <p class="mb-1.5 text-sm font-medium">{m.habit_who_counts()}</p>
      <HabitModeChoice {mode} onchange={(id) => resize(() => (mode = id))} />
    </div>
  {/if}
{/snippet}

{#snippet widenButton()}
  {#if result?.widen}
    <div class="flex shrink-0 flex-col gap-1" data-glide>
      <Button
        variant="secondary"
        size={phone ? 'flush-round' : 'flush'}
        class="w-full"
        onclick={widen}
        data-testid="habit-share-widen"
      >
        <span class="truncate"
          >{m.routine_share_widen({
            names: names(result.widen.add),
            list: listName(result.widen.listId),
          })}</span
        >
      </Button>
      <p class="text-muted-foreground text-center text-xs">{m.routine_share_widen_desc()}</p>
    </div>
  {/if}
{/snippet}

{#if phone}
  <BottomSheet
    bind:open={() => !!habit, (o) => !o && onclose()}
    label={title}
    class="px-4 pt-1 pb-safe-bottom"
    testid="habit-move"
    bind:ref={surface}
  >
    <!-- Its title and buttons stay; what's between scrolls, so Share is reachable with many lists -->
    <div class="flex min-h-0 flex-col gap-4 pb-4" bind:this={content}>
      <span class="text-muted-foreground shrink-0 text-sm font-semibold" data-glide>
        {title}
      </span>
      <div
        class="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-1 py-0.5"
        data-sheet-scroll
      >
        {@render body()}
      </div>
      <div class="flex shrink-0 flex-col gap-2" data-glide>
        <Button
          size="sheet-lg"
          class="w-full"
          disabled={plan.kind === 'none'}
          onclick={go}
          data-testid="habit-move-go"
        >
          {action}
        </Button>
        {@render widenButton()}
      </div>
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root
    open={!!habit}
    onOpenChange={(o) => {
      if (!o) onclose();
    }}
  >
    <!-- Its top stays put (not centred): a note coming or going moves only its bottom edge -->
    <Dialog.Content
      bind:ref={surface}
      class="top-[max(1rem,12dvh)] max-h-[84dvh] translate-y-0 overflow-y-auto sm:max-w-md"
      data-testid="habit-move"
    >
      <div class="flex min-w-0 flex-col gap-4" bind:this={content}>
        <Dialog.Header>
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description class="sr-only">{m.habit_share_desc()}</Dialog.Description>
        </Dialog.Header>
        {@render body()}
        <div class="flex flex-col gap-2" data-glide>
          <Dialog.Footer>
            <Button variant="ghost" onclick={onclose}>{m.action_cancel()}</Button>
            <Button disabled={plan.kind === 'none'} onclick={go} data-testid="habit-move-go">
              {action}
            </Button>
          </Dialog.Footer>
          {@render widenButton()}
        </div>
      </div>
    </Dialog.Content>
  </Dialog.Root>
{/if}
