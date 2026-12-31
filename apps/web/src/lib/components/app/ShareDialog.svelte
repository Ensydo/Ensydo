<script lang="ts">
  import { noteUsage } from '#lib/usage-note.js';
  import { getLocale, m } from '#lib/i18n.js';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import {
    checkKey,
    fingerprint,
    listContacts,
    peekKey,
    trustContact,
    type Contact,
    type MemberRole,
    type PendingInvite,
    type UserInfo,
  } from '@ensydo/kernel';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { lookOf } from '#lib/workspace/list-looks.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import * as api from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { unconfirmed } from '#lib/email-confirm.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { RowButton } from '#lib/components/ui/row-button/index.js';
  import type { List, View } from '#lib/tasks.js';
  import { inviteToList, makeOwner, removeFromList, setRole, stillInLists } from '#lib/nesting.js';
  import { removedHere } from '#lib/activity.js';
  import { agents } from '#lib/agents.svelte.js';
  import Bot from '@lucide/svelte/icons/bot';
  import Crown from '@lucide/svelte/icons/crown';
  import Plus from '@lucide/svelte/icons/plus';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import UserMinus from '@lucide/svelte/icons/user-minus';
  import { afterClose } from '#lib/back.svelte.js';
  import { releaseKeyboard } from '#lib/keyboard.svelte.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { tick } from 'svelte';
  import BottomSheet from './BottomSheet.svelte';
  import PendingInvites from './share/PendingInvites.svelte';
  import ShareGroups from './share/ShareGroups.svelte';
  import ShareInviteNew from './share/ShareInviteNew.svelte';
  import ShareLink from './share/ShareLink.svelte';
  import ShareRoleMenu from './share/ShareRoleMenu.svelte';
  import NamePrompt from './NamePrompt.svelte';
  import ConfirmEmail from './auth/ConfirmEmail.svelte';
  import { cn } from '#lib/utils.js';
  import { notCredential } from '#lib/not-credential.js';

  /**
   * Sharing a list or an area (its lists come along), people first (vAY5xwez): an email field
   * with Add, then the people in it and the invited with their role on the right (a menu where
   * there's something to do: Can change or Can look (TZUZD20X, the owner's to say), Make owner,
   * Remove, Withdraw). Who's added joins to do what the pill under the field says. Adding trusts a key on first use; a
   * key that changed since last time needs the user's explicit trust. Tapping a person shows their
   * details with their security code (YodAdst8: no fingerprints in the list). Removing a member
   * rotates the list key. Editors invite too and withdraw what they sent, and take their own
   * agents out (docs/decisions.md, "Editors invite"). The owner can hand the list to another
   * person in it, after a confirm (docs/decisions.md, "Handing a list over"). Members leave from
   * the footer (LeaveListDialog asks).
   */
  let {
    list,
    view,
    phone = false,
    onclose,
  }: {
    list: List | null;
    view: View;
    /** A bottom sheet instead of the dialog */
    phone?: boolean;
    onclose: () => void;
  } = $props();

  type Person = UserInfo & {
    role?: string;
    invitedBy?: string;
    fingerprint: string;
    status: 'new' | 'known' | 'changed';
    verified: boolean;
  };

  let members = $state<Person[]>([]);
  let invited = $state<Person[]>([]);
  /** Invited by email, no account to send it to yet (pending shares) */
  let pending = $state<PendingInvite[]>([]);
  /** The address just looked up that nobody with a confirmed email uses */
  let newPerson = $state<string | null>(null);
  /**
   * Whether the server finds people by email (ENSYDO_USER_DISCOVERY; yHxA385P). Off, the field
   * suggests this user's own contacts (no server lookup), and any other address gets the same
   * "Invite <address>", whether or not it has an account.
   */
  let discovery = $state<boolean | undefined>(undefined);
  /** The server's answer, which an Add waits for (a contact is invited differently without) */
  let discoveryAsked: Promise<boolean> | null = null;
  /** This user's contacts: whom they shared with or were invited by (core listContacts) */
  let contacts = $state<Contact[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let email = $state('');
  /** Found by email with a key that changed since last time, waiting for the user's trust */
  let candidate = $state<Person | null>(null);
  let busy = $state(false);
  /** The server refused an invitation: this account's email isn't confirmed */
  let mustConfirm = $state(false);
  /** Confirming the email with a code, right here (QTz8rUC7) */
  let confirming = $state(false);
  /** A code went out from here already: opening it again shows its boxes, mails none */
  let asked = $state(false);
  const confirmFirst = $derived(mustConfirm || unconfirmed(app.me));
  /** The member the owner is about to make the owner, waiting for the confirm */
  let handingTo = $state<Person | null>(null);
  /** A member about to be removed: asked first, it's undone only by a new invitation */
  let removing = $state<Person | null>(null);
  /** An area: sharing it shares its lists; a member removed loses them (core removeFromList) */
  const area = $derived(list?.kind === 'area');
  /** The person whose details are shown instead of the list */
  let details = $state<Person | null>(null);
  const { lists, data, nav } = getWorkspace();

  const me = $derived(app.me?.id);
  /** The people (not agents) this list is shared with, the newest last */
  const others = $derived([...members, ...invited].filter((p) => p.id !== me && !p.agentOf));
  const role = $derived(
    list ? (app.spaces.find((s) => s.id === list.id)?.role ?? 'owner') : 'owner',
  );
  const owner = $derived(role === 'owner');
  const canInvite = $derived(role === 'owner' || role === 'editor');
  /** A list made for a routine: its people do it too or only watch (chosen in its own Share) */
  const routine = $derived(!!list?.forRoutine);
  /** What whoever is added next may do (TZUZD20X) */
  let adding = $state<MemberRole>('editor');

  /** The owner removes anyone; others withdraw invitations they sent and take their agents out. */
  const removable = (p: Person) =>
    p.id !== me && (owner || p.invitedBy === me || (!!me && p.agentOf === me));

  /** A row's person: `peekKey` for the rows on screen (nothing remembered), `checkKey` to invite */
  async function person(
    u: UserInfo & { role?: string; invitedBy?: string },
    ask = peekKey,
  ): Promise<Person> {
    const own = u.id === me;
    const check = own
      ? { status: 'known' as const, verified: true }
      : u.publicKey
        ? await ask(data.engine(), u)
        : { status: 'new' as const, verified: false };
    return { ...u, fingerprint: u.publicKey ? await fingerprint(u) : '', ...check };
  }

  async function load() {
    if (!list) return;
    loading = true;
    error = null;
    // Confirmed since the app started (on another device, say): asked again, not kept from then.
    if (unconfirmed(app.me)) void app.refreshMe().catch(() => {});
    try {
      const res = await api.getMembers(list.id);
      members = await Promise.all(res.members.map((u) => person(u)));
      invited = await Promise.all(res.invited.map((u) => person(u)));
      pending = res.pending ?? [];
    } catch (err) {
      // A list that hasn't synced yet has no members on the server: just the user.
      members = [];
      invited = [];
      pending = [];
      if (!(err instanceof Error && err.message.endsWith('404'))) error = m.settings_offline();
    } finally {
      loading = false;
    }
  }

  // Fetches who's in the list each time it opens, and the user's agents (to add them).
  $effect(() => {
    if (!list) return;
    void load();
    if (canInvite) void agents.load().catch(() => {});
  });

  // Without user discovery: the contacts to suggest, read here, never asked of the server.
  $effect(() => {
    if (!list || !canInvite) return;
    const asked = api
      .getInstanceInfo()
      .then((info) => info.discovery ?? true)
      .catch(() => true);
    discoveryAsked = asked;
    void asked.then(async (on) => {
      discovery = on;
      if (!on) contacts = await listContacts(data.engine()).catch(() => []);
    });
  });

  /** Contacts matching what's typed, not in the list yet: at most 5 */
  const suggestions = $derived.by(() => {
    const typed = email.trim().toLowerCase();
    if (discovery !== false || !typed || busy) return [];
    const taken = new Set([...members, ...invited].map((p) => p.id));
    return contacts
      .filter((c) => !taken.has(c.userId) && c.email !== typed)
      .filter((c) => {
        const name = app.nameOf(c.userId, c.email)?.toLowerCase() ?? '';
        return c.email!.includes(typed) || name.includes(typed);
      })
      .slice(0, 5);
  });

  /** A contact as the user the invitation is sealed for: the key this user knows */
  const asUser = (c: Contact): UserInfo => ({
    id: c.userId,
    email: c.email,
    publicKey: c.publicKey,
    kemPublicKey: c.kemPublicKey,
  });

  /** Invites a suggested contact at once, as if their address was typed. */
  function pick(c: Contact) {
    email = c.email!;
    void add(c.email!);
  }

  /**
   * Who to invite for an address: the server's account (anyone with discovery; without, only
   * people in a list with this user now, with their current key), else a contact of this user's
   * whose key is of the current generation (an older one they no longer hold; yHxA385P).
   */
  async function userFor(address: string): Promise<UserInfo | null> {
    const on = await (discoveryAsked ?? Promise.resolve(true));
    const found = await api.findUser(address);
    if (found || on) return found;
    const c = contacts.find((x) => x.email === address.toLowerCase());
    if (!c || c.keyEpoch < (await data.engine().identityEpoch())) return null;
    return asUser(c);
  }

  /** The user's agents not in the list yet (only its owner adds an agent). */
  const addable = $derived(
    canInvite && agents.list
      ? agents.list.filter(
          (a) => !members.some((p) => p.id === a.id) && !invited.some((p) => p.id === a.id),
        )
      : [],
  );

  /** Adds one of the user's agents: its key comes from the master key kept here, so it's trusted. */
  async function addAgent(id: string) {
    error = null;
    busy = true;
    try {
      await app.syncNow(); // the list must exist on the server first
      const user = await agents.asUser(id);
      if (!user) {
        error = m.settings_offline();
        return;
      }
      await data.edit(() => trustContact(data.engine(), user, true));
      await inviteToList(view, list!, user, adding);
      await load();
    } catch {
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }

  const title = $derived(m.share_title({ name: list?.name || m.untitled() }));
  /** The small buttons (in the rows, the agents): thumb-sized on a phone */
  const rowAction = $derived(phone ? 'h-10 px-3 text-sm' : undefined);
  /** A person's details: the one in the list now (roles change while it's open) */
  const shownDetails = $derived(
    details ? ([...members, ...invited].find((p) => p.id === details!.id) ?? details) : null,
  );
  const detailsMember = $derived(!!shownDetails && members.some((p) => p.id === shownDetails.id));

  function close() {
    email = '';
    candidate = null;
    newPerson = null;
    details = null;
    error = null;
    adding = 'editor';
    onclose();
  }

  function find(e: SubmitEvent) {
    e.preventDefault();
    void add(email.trim());
  }

  async function add(address: string) {
    error = null;
    candidate = null;
    newPerson = null;
    if (!address) return;
    busy = true;
    try {
      await app.syncNow(); // the list must exist on the server first
      const user = await userFor(address);
      if (!user) {
        newPerson = address.toLowerCase();
        return;
      }
      if (members.some((p) => p.id === user.id)) {
        error = area ? m.share_area_already_member() : m.share_already_member();
        return;
      }
      // Trust on first use; only a changed key asks (YodAdst8).
      const p = await person(user, checkKey);
      if (p.status === 'changed') candidate = p;
      else await invite(p);
    } catch (err) {
      if (err instanceof api.EmailUnconfirmedError) mustConfirm = true;
      else error = err instanceof api.LimitError ? m.share_too_many() : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  async function invite(p: Person) {
    busy = true;
    try {
      // Trust on first use (or the user's explicit trust in a changed key).
      if (p.status !== 'known') await data.edit(() => trustContact(data.engine(), p, false));
      // A shared area shares its lists too.
      await inviteToList(view, list!, p, adding);
      noteUsage('list_shared');
      candidate = null;
      email = '';
      // They show up in the members below.
      await load();
    } catch (err) {
      if (err instanceof api.EmailUnconfirmedError) mustConfirm = true;
      else error = err instanceof api.LimitError ? m.share_too_many() : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  /**
   * The owner says what someone may do. Whoever may only look now keeps what they hadn't sent yet as
   * drafts (core `settleViewed`), and the list keeps its key: they can still read it.
   */
  async function changeRole(p: Person, to: MemberRole) {
    busy = true;
    error = null;
    try {
      await app.syncNow();
      await setRole(view, list!, p.id, to);
      await load();
    } catch (err) {
      // An agent never does more than the person it works for (409).
      const agent = err instanceof api.ApiError && err.status === 409;
      error = agent ? m.share_agent_follows() : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  /** Removes a member or withdraws an invitation; a member's removal rotates the list key. */
  async function remove(p: Person) {
    busy = true;
    try {
      // Not news to the one who did it (ActivityWatch).
      removedHere.set(p.id, Date.now());
      await removeFromList(view, list!, p.id);
      if (details?.id === p.id) details = null;
      const still = area ? await stillInLists(view, list!, p.id) : [];
      await load();
      if (still.length) error = stillIn(nameOf(p), still);
    } catch {
      error = m.settings_offline();
    } finally {
      busy = false;
    }
  }

  /** An area's lists that others own keep the person removed from it: said, with whom to ask. */
  function stillIn(name: string, still: Awaited<ReturnType<typeof stillInLists>>) {
    const lists = still.map((l) =>
      m.share_still_in_list({ list: l.name, owner: app.nameOf(l.owner.id, l.owner.email) }),
    );
    return m.share_still_in({
      name,
      lists: new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(lists),
    });
  }

  /** Hands the list over: this user stays as an editor; the roles change with the sync. */
  async function handOver(p: Person) {
    busy = true;
    try {
      await makeOwner(view, list!, p.id);
      await app.syncNow();
      await load();
    } catch (err) {
      const full = err instanceof api.ApiError && err.status === 413;
      error = full ? m.share_make_owner_no_room() : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  /** Leaving asks first (LeaveListDialog), once this sheet is out of the way. */
  function leave() {
    const l = list;
    close();
    if (l) void afterClose(() => (lists.leaving = l));
  }

  /** The name shown for a person: an agent's name, else their profile name or email */
  const nameOf = (p: Person) =>
    p.agentOf
      ? app.nameOf(p.id, null) || m.agents_unnamed()
      : app.nameOf(p.id, p.email) || (p.email ?? m.untitled());
  const roleOf = (p: Person, isMember: boolean) =>
    isMember
      ? p.role === 'owner'
        ? m.share_owner()
        : p.role === 'viewer'
          ? routine
            ? m.routine_role_watches()
            : m.share_can_look()
          : m.share_member()
      : p.role === 'viewer'
        ? routine
          ? m.share_pending_watch()
          : m.share_pending_look()
        : m.share_pending();
  /** The owner hands the list to people (not agents) */
  const canHandTo = (p: Person) => owner && p.id !== me && !p.agentOf && p.role !== 'owner';
  /** The owner says what everyone else may do; in a routine's list, the routine's Share asks. */
  const canSetRole = (p: Person) => owner && !routine && p.id !== me && p.role !== 'owner';
</script>

{#snippet agentBadge()}
  <span
    class="bg-muted text-muted-foreground inline-flex shrink-0 items-center gap-0.5 rounded-pill px-1 text-tiny font-medium"
    data-testid="agent-badge"><Bot class="size-3" aria-hidden="true" />{m.agent_badge()}</span
  >
{/snippet}

{#snippet personRow(p: Person, isMember: boolean)}
  {@const name = nameOf(p)}
  {@const sub = !p.agentOf && p.email && p.email !== name ? p.email : null}
  <li class="flex items-center gap-1" data-testid={isMember ? 'member' : 'invited'}>
    <!-- The person: their details (security code) on a tap. -->
    <RowButton
      look="person"
      class="min-w-0 flex-1 py-2"
      onclick={() => (details = p)}
      aria-label={m.share_details_label({ name })}
      data-testid="person"
    >
      <MemberAvatar userId={p.id} email={p.email} class="size-9" fallbackClass="text-xs" />
      <span class="min-w-0 flex-1">
        <span class="flex items-center gap-1.5 text-sm">
          <span class="truncate">{name}</span>
          {#if p.agentOf}{@render agentBadge()}{/if}
          {#if p.id === me}<span class="text-muted-foreground shrink-0">({m.share_you()})</span
            >{/if}
          {#if p.status === 'changed'}<TriangleAlert
              class="text-destructive size-3.5 shrink-0"
              aria-label={m.share_key_changed_short()}
            />{/if}
        </span>
        {#if !isMember && canSetRole(p)}
          <span class="text-muted-foreground block truncate text-xs"
            >{sub ? `${m.share_pending()} · ${sub}` : m.share_pending()}</span
          >
        {:else if sub}<span class="text-muted-foreground block truncate text-xs">{sub}</span>{/if}
      </span>
    </RowButton>
    {#if !isMember && !canSetRole(p)}
      {#if removable(p)}
        <Button
          variant="muted"
          size="sm"
          class={cn('shrink-0', rowAction)}
          disabled={busy}
          onclick={() => void remove(p)}
          aria-label={m.share_withdraw_label({ email: p.email ?? name })}
          >{m.share_withdraw()}</Button
        >
      {:else}
        <span class="text-muted-foreground shrink-0 px-2 text-xs">{roleOf(p, false)}</span>
      {/if}
    {:else if canSetRole(p) || canHandTo(p) || removable(p)}
      <!-- The role, as a menu of what can be done about it. -->
      <ShareRoleMenu
        role={p.role === 'viewer' ? 'viewer' : 'editor'}
        text={canSetRole(p) ? undefined : roleOf(p, isMember)}
        label={(r) => m.share_role_label({ name, role: r })}
        disabled={busy}
        {phone}
        testid="member-role"
        onrole={canSetRole(p) ? (to) => void changeRole(p, to) : undefined}
      >
        {#if isMember && canHandTo(p)}
          <DropdownMenu.Item onSelect={() => (handingTo = p)}
            ><Crown />{m.share_make_owner()}</DropdownMenu.Item
          >
        {/if}
        {#if !isMember}
          <DropdownMenu.Item onSelect={() => void remove(p)}
            ><Undo2 />{m.share_withdraw_invitation()}</DropdownMenu.Item
          >
        {:else if removable(p)}
          <DropdownMenu.Item variant="destructive" onSelect={() => (removing = p)}
            ><UserMinus />{m.share_remove({ email: p.email ?? name })}</DropdownMenu.Item
          >
        {/if}
      </ShareRoleMenu>
    {:else}
      <span class="text-muted-foreground shrink-0 px-2 text-xs">{roleOf(p, true)}</span>
    {/if}
  </li>
{/snippet}

{#snippet personDetails(p: Person)}
  {@const name = nameOf(p)}
  <div class="flex flex-col gap-4" data-testid="person-details">
    <Button
      variant="ghost"
      size="sm"
      class={cn('-ml-2 self-start', rowAction)}
      onclick={() => (details = null)}><ChevronLeft />{m.action_back()}</Button
    >
    <div class="flex items-center gap-3">
      <MemberAvatar userId={p.id} email={p.email} class="size-12" fallbackClass="text-base" />
      <div class="min-w-0">
        <p class="flex items-center gap-1.5 font-medium">
          <span class="truncate">{name}</span>
          {#if p.agentOf}{@render agentBadge()}{/if}
        </p>
        {#if !p.agentOf && p.email}<p class="text-muted-foreground truncate text-sm">
            {p.email}
          </p>{/if}
        <p class="text-muted-foreground text-xs">{roleOf(p, detailsMember)}</p>
      </div>
    </div>
    {#if p.status === 'changed'}
      <p class="text-destructive flex items-start gap-1.5 text-sm" role="alert">
        <TriangleAlert class="mt-0.5 size-4 shrink-0" />
        {m.share_key_changed({ email: p.email ?? name })}
      </p>
    {/if}
    {#if p.fingerprint}
      <div class="flex flex-col gap-1.5">
        <p class="text-sm font-medium">{m.share_security_code()}</p>
        <!-- 8 groups of 4, two rows, so it reads like the one in Settings › Profile. -->
        <p
          class="bg-muted grid grid-cols-4 gap-x-3 gap-y-1 rounded-control px-3 py-2 text-center font-mono text-sm tracking-wide"
          data-testid="security-code"
          aria-label={p.fingerprint}
        >
          {#each p.fingerprint.split(' ') as group, i (i)}<span>{group}</span>{/each}
        </p>
        {#if p.id !== me}<p class="text-muted-foreground text-xs">
            {m.share_security_hint()}
          </p>{/if}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet content()}
  {#if shownDetails}
    {@render personDetails(shownDetails)}
  {:else}
    {#if canInvite}
      {#if confirmFirst}
        <div class="flex flex-col items-start gap-2" data-testid="share-confirm-first">
          <p class="text-sm">{m.share_confirm_email_first()}</p>
          {#if confirming}
            <ConfirmEmail
              codeSent={asked}
              onsent={() => (asked = true)}
              oncancel={() => (confirming = false)}
              onconfirmed={() => (confirming = mustConfirm = false)}
            />
          {:else}
            <Button
              variant="outline"
              size="sm"
              class={rowAction}
              onclick={() => (confirming = true)}
              data-testid="share-confirm-open">{m.email_confirm_action()}</Button
            >
          {/if}
        </div>
        {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
      {:else}
        <form class="flex flex-col gap-2" onsubmit={find}>
          <InputGroup.Root size={phone ? 'sheet' : 'lg'}>
            <InputGroup.Input
              type="email"
              placeholder={m.share_email_placeholder()}
              aria-label={m.share_email()}
              bind:value={email}
              disabled={busy}
              autocapitalize="none"
              spellcheck="false"
              {...notCredential}
            />
            <InputGroup.Addon align="inline-end">
              <InputGroup.Button
                type="submit"
                variant="default"
                size={phone ? 'action-sheet' : 'action'}
                disabled={busy || !email.trim()}>{m.share_add()}</InputGroup.Button
              >
            </InputGroup.Addon>
          </InputGroup.Root>
          {#if !routine}
            <!-- What they'll be able to do, said in full (TZUZD20X). -->
            <div class="flex items-start gap-2" data-testid="share-adding">
              <ShareRoleMenu
                role={adding}
                label={(r) => m.share_adding_label({ role: r })}
                disabled={busy}
                {phone}
                align="start"
                testid="share-adding-role"
                onrole={(to) => (adding = to)}
              />
              <p class="text-muted-foreground min-w-0 flex-1 self-center text-xs">
                {adding === 'viewer'
                  ? area
                    ? m.share_area_look_desc()
                    : m.share_look_desc()
                  : area
                    ? m.share_area_change_desc()
                    : m.share_change_desc()}
              </p>
            </div>
          {/if}
          {#if suggestions.length}
            <!-- Without user discovery: this user's own contacts, from here, invited at once. -->
            <ul
              class="flex flex-col"
              aria-label={m.share_suggestions()}
              data-testid="share-suggestions"
            >
              {#each suggestions as c (c.userId)}
                {@const name = app.nameOf(c.userId, c.email) || c.email!}
                <li>
                  <RowButton
                    look="person"
                    class="w-[calc(100%+1rem)]"
                    disabled={busy}
                    onclick={() => void pick(c)}
                    data-testid="share-suggestion"
                  >
                    <MemberAvatar
                      userId={c.userId}
                      email={c.email}
                      class="size-8"
                      fallbackClass="text-xs"
                    />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm">{name}</span>
                      {#if name !== c.email}<span
                          class="text-muted-foreground block truncate text-xs">{c.email}</span
                        >{/if}
                    </span>
                    <Plus class="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
                  </RowButton>
                </li>
              {/each}
            </ul>
          {/if}
          {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
        </form>
      {/if}
    {:else if error}
      <p class="text-destructive text-sm" role="alert">{error}</p>
    {/if}

    {#if newPerson && list && !confirmFirst}
      <ShareInviteNew
        listId={list.id}
        email={newPerson}
        role={adding}
        discovery={discovery !== false}
        {phone}
        onunconfirmed={() => (mustConfirm = true)}
        onsent={() => {
          newPerson = null;
          email = '';
          void load();
        }}
      />
    {/if}

    {#if candidate}
      <!-- A key that changed since last time: loud, and only the user's explicit trust adds them. -->
      <div
        class="border-destructive bg-destructive-soft flex flex-col gap-2 rounded-control border p-3 text-sm"
        data-testid="share-candidate"
      >
        <p class="text-destructive flex items-start gap-1.5 font-medium">
          <TriangleAlert class="mt-0.5 size-4 shrink-0" />
          {m.share_key_changed({ email: candidate.email ?? '' })}
        </p>
        <p
          class="bg-muted rounded-sm px-2 py-1 text-center font-mono text-xs"
          data-testid="fingerprint"
        >
          {candidate.fingerprint}
        </p>
        <div class="flex justify-end gap-2">
          <Button
            variant="ghost"
            size={phone ? 'sheet' : 'sm'}
            class={phone ? 'flex-1' : undefined}
            onclick={() => (candidate = null)}>{m.action_cancel()}</Button
          >
          <Button
            size={phone ? 'sheet' : 'sm'}
            variant="destructive"
            class={phone ? 'flex-1' : undefined}
            disabled={busy}
            onclick={() => void invite(candidate!)}>{m.share_trust_and_invite()}</Button
          >
        </div>
      </div>
    {/if}

    {#if others.length}
      <!-- Shared with someone: no name yet, so it's asked here (ddtwhtV0). -->
      <NamePrompt who={nameOf(others[others.length - 1]!)} />
    {/if}

    {#if addable.length}
      <!-- Only for someone who has agents (YodAdst8). -->
      <div class="flex flex-wrap items-center gap-1.5" data-testid="share-agents">
        <span class="text-muted-foreground text-xs">{m.share_your_agents()}</span>
        {#each addable as a (a.id)}
          <Button
            variant="outline"
            size="xs"
            class={rowAction}
            disabled={busy}
            onclick={() => void addAgent(a.id)}
          >
            <Plus />{m.share_add_agent({ name: a.name || m.agents_unnamed() })}
          </Button>
        {/each}
      </div>
    {/if}

    {#if list}
      <!-- Groups (gpdH6hma): "Everyone in <group>" rows and Add <group>. -->
      <ShareGroups
        {list}
        {view}
        {owner}
        {canInvite}
        {adding}
        {phone}
        onchange={() => void load()}
        onerror={(message) => (error = message)}
      />
    {/if}

    <ul class="flex flex-col">
      {#each members as p (p.id)}{@render personRow(p, true)}{/each}
      {#each invited as p (p.id)}{@render personRow(p, false)}{/each}
      {#if list}
        <PendingInvites
          listId={list.id}
          {pending}
          {me}
          {owner}
          roles={!routine}
          discovery={discovery !== false}
          {phone}
          onchange={() => void load()}
          onerror={(message) => (error = message)}
        />
      {/if}
    </ul>
    {#if !loading && members.length === 0}
      <p class="text-muted-foreground text-sm">{m.share_only_you()}</p>
    {/if}

    {#if list && !area}
      <!-- A live read-only link (1i6f9mqd): one per list, the owner's. -->
      <ShareLink
        listId={list.id}
        name={list.name || m.untitled()}
        {owner}
        others={members.filter((p) => p.id !== me).map(nameOf)}
        layout={lookOf(nav.shownLooks, list).layout}
        {phone}
      />
    {/if}

    {#if !owner}
      <div class="flex justify-end border-t pt-3">
        <Button
          variant="destructive-ghost"
          size={phone ? 'sheet' : 'sm'}
          class={phone ? 'w-full' : undefined}
          disabled={busy}
          onclick={leave}
          data-testid="share-leave">{m.share_leave_more()}</Button
        >
      </div>
    {/if}
  {/if}
{/snippet}

{#if phone}
  <!-- As tall as what it holds, all of it in sight (not half open, Xt2CW60h) -->
  <BottomSheet
    bind:open={() => !!list, (o) => !o && close()}
    label={title}
    class="pt-1"
    testid="share-dialog"
    onclosed={() => void tick().then(releaseKeyboard)}
  >
    <div
      class="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-safe-or-4"
      data-sheet-scroll
      {@attach scrollFade}
    >
      {#if !shownDetails}
        <div class="flex flex-col gap-1">
          <span class="text-base font-semibold">{title}</span>
          <span class="text-muted-foreground text-sm"
            >{area ? m.share_area_desc() : m.share_desc()}</span
          >
        </div>
      {/if}
      {@render content()}
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root
    open={!!list}
    onOpenChange={(o) => {
      if (!o) close();
    }}
  >
    <Dialog.Content class="sm:max-w-[480px]" data-testid="share-dialog">
      <Dialog.Header>
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Description>{area ? m.share_area_desc() : m.share_desc()}</Dialog.Description>
      </Dialog.Header>
      {@render content()}
    </Dialog.Content>
  </Dialog.Root>
{/if}

<AlertDialog.Root
  open={handingTo !== null}
  onOpenChange={(open) => {
    if (!open) handingTo = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title
        >{m.share_make_owner_title({ email: handingTo?.email ?? '' })}</AlertDialog.Title
      >
      <AlertDialog.Description
        >{(area ? m.share_area_make_owner_desc : m.share_make_owner_desc)({
          name: list?.name || m.untitled(),
        })}</AlertDialog.Description
      >
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        onclick={() => {
          const p = handingTo;
          handingTo = null;
          if (p) void handOver(p);
        }}
        data-testid="make-owner-confirm">{m.share_make_owner_confirm()}</AlertDialog.Action
      >
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
  open={removing !== null}
  onOpenChange={(open) => {
    if (!open) removing = null;
  }}
>
  <AlertDialog.Content data-testid="remove-member-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title
        >{m.share_remove_title({
          email: removing ? (removing.email ?? nameOf(removing)) : '',
          name: list?.name || m.untitled(),
        })}</AlertDialog.Title
      >
      <AlertDialog.Description
        >{area ? m.share_area_remove_desc() : m.share_remove_desc()}</AlertDialog.Description
      >
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <!-- Solid, as in the approved mockup (eCzIJd9X). -->
      <AlertDialog.Action
        variant="destructive-solid"
        onclick={() => {
          const p = removing;
          removing = null;
          if (p) void remove(p);
        }}
        data-testid="remove-member-confirm">{m.share_remove_confirm()}</AlertDialog.Action
      >
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
