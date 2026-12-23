<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Plus from '@lucide/svelte/icons/plus';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import {
    checkKey,
    fingerprint,
    listContacts,
    trustContact,
    type Contact,
    type UserInfo,
  } from '@ensydo/kernel';
  import { MAX_GROUP_NAME, type Group } from '@ensydo/kernel/groups';
  import * as api from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import {
    endGroup,
    invitePendingToGroup,
    inviteToGroup,
    leaveGroup,
    makeGroupOwner,
    ownedInGroup,
    removeFromGroup,
    renameGroup,
    withdrawPendingFromGroup,
  } from '#lib/groups.svelte.js';
  import { m } from '#lib/i18n.js';
  import { notCredential } from '#lib/not-credential.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';
  import AreaIcon from '../AreaIcon.svelte';
  import ListIcon from '../ListIcon.svelte';
  import MemberAvatar from '../MemberAvatar.svelte';
  import PendingInvites from '../share/PendingInvites.svelte';
  import ShareInviteNew from '../share/ShareInviteNew.svelte';
  import SettingsAction from './SettingsAction.svelte';
  import SettingsBanner from './SettingsBanner.svelte';
  import SettingsGroup from './SettingsGroup.svelte';
  import SettingsRow from './SettingsRow.svelte';

  /**
   * One group in Settings › Groups (gpdH6hma): its people (the owner's role menu on the others:
   * Make owner, Remove; an invitation's Withdraw), an email field to invite and the name (the
   * owner), the areas and lists shared with it that this user sees, and at the foot Leave (a
   * member, who may hand what they shared with it to the owner) or End the group (the owner).
   * Inviting looks the person up and trusts their key as the share dialog does.
   */
  let { group, phone, onleft }: { group: Group; phone: boolean; onleft: () => void } = $props();

  const { data } = getWorkspace();

  const me = $derived(app.me?.id);
  const mine = $derived(group.owner === me);
  const groupName = $derived(group.name || m.groups_unnamed());
  /** The owner first, then the others as the server lists them */
  const members = $derived([
    ...group.members.filter((p) => p.id === group.owner),
    ...group.members.filter((p) => p.id !== group.owner),
  ]);
  const ownerName = $derived(
    nameOf(group.members.find((p) => p.id === group.owner) ?? { id: group.owner, email: null }),
  );
  /** What's shared with the group that this user sees here (others' lists they aren't in: not) */
  const shared = $derived(
    group.spaces
      .map((s) => data.view.lists.find((l) => l.id === s.id))
      .filter((l) => l !== undefined),
  );

  type Person = UserInfo & { fingerprint: string; status: 'new' | 'known' | 'changed' };

  let busy = $state(false);
  let error = $state<string | null>(null);
  let email = $state('');
  /** Found by email with a key that changed since last time, waiting for the user's trust */
  let candidate = $state<Person | null>(null);
  // svelte-ignore state_referenced_locally
  let rename = $state(group.name ?? '');
  /** Waiting for a confirm: making someone the owner, removing them, ending the group */
  let confirm = $state<null | { kind: 'owner' | 'remove' | 'end'; who?: UserInfo }>(null);
  /** The leave dialog: what this user shared with the group (theirs), and whether it goes along */
  let leaving = $state<null | { owned: string[] }>(null);
  let handOver = $state(false);

  /** Whether the server finds people by email (as ShareDialog: without, the user's contacts) */
  let discovery: Promise<boolean> | null = null;
  let contacts = $state<Contact[]>([]);
  let discoveryOff = $state(false);

  $effect(() => {
    if (!mine) return;
    const asked = api
      .getInstanceInfo()
      .then((info) => info.discovery ?? true)
      .catch(() => true);
    discovery = asked;
    void asked.then(async (on) => {
      discoveryOff = !on;
      if (!on) contacts = await listContacts(data.engine()).catch(() => []);
    });
  });

  /** Contacts matching what's typed, not in the group yet: at most 5 */
  const suggestions = $derived.by(() => {
    const typed = email.trim().toLowerCase();
    if (!discoveryOff || !typed || busy) return [];
    const taken = new Set([...group.members, ...group.invited].map((p) => p.id));
    return contacts
      .filter((c) => !taken.has(c.userId) && c.email !== typed)
      .filter((c) => {
        const name = app.nameOf(c.userId, c.email)?.toLowerCase() ?? '';
        return c.email!.includes(typed) || name.includes(typed);
      })
      .slice(0, 5);
  });

  function nameOf(p: Pick<UserInfo, 'id' | 'email'>) {
    return app.nameOf(p.id, p.email) || (p.email ?? m.untitled());
  }

  /** As ShareDialog's userFor: the server's account, else a contact with a current key. */
  async function userFor(address: string): Promise<UserInfo | null> {
    const on = await (discovery ?? Promise.resolve(true));
    const found = await api.findUser(address);
    if (found || on) return found;
    const c = contacts.find((x) => x.email === address.toLowerCase());
    if (!c || c.keyEpoch < (await data.engine().identityEpoch())) return null;
    return { id: c.userId, email: c.email, publicKey: c.publicKey, kemPublicKey: c.kemPublicKey };
  }

  function failed(err: unknown) {
    error =
      err instanceof api.EmailUnconfirmedError
        ? m.share_confirm_email_first()
        : err instanceof api.LimitError
          ? m.share_too_many()
          : err instanceof api.ApiError && err.status === 413
            ? m.groups_leave_no_room({ name: ownerName })
            : m.settings_offline();
  }

  /** Runs one action, busy meanwhile; a failure shows above the people. */
  async function run(action: () => Promise<unknown>) {
    error = null;
    busy = true;
    try {
      await action();
      return true;
    } catch (err) {
      failed(err);
      return false;
    } finally {
      busy = false;
    }
  }

  /** An address nobody here uses (as far as this user may know): offered an invitation by email */
  let newPerson = $state<string | null>(null);
  async function add(address: string) {
    candidate = null;
    newPerson = null;
    if (!address) return;
    await run(async () => {
      const user = await userFor(address);
      if (!user) {
        // Nobody here with that address (or, without user discovery, nobody this user knows):
        // an invitation by email, sent on once they have an account (gpdH6hma).
        newPerson = address;
        return;
      }
      if ([...group.members, ...group.invited].some((p) => p.id === user.id)) {
        error = m.groups_already_member();
        return;
      }
      // Trust on first use; only a changed key asks (YodAdst8).
      const check = user.publicKey
        ? await checkKey(data.engine(), user)
        : { status: 'new' as const };
      const p: Person = {
        ...user,
        status: check.status,
        fingerprint: user.publicKey ? await fingerprint(user) : '',
      };
      if (p.status === 'changed') candidate = p;
      else await invite(p);
    });
  }

  async function invite(p: Person) {
    // Trust on first use (or the user's explicit trust in a changed key).
    if (p.status !== 'known') await data.edit(() => trustContact(data.engine(), p, false));
    await inviteToGroup(group, p, data.view);
    candidate = null;
    email = '';
  }

  function find(e: SubmitEvent) {
    e.preventDefault();
    void add(email.trim());
  }

  function saveName(e: SubmitEvent) {
    e.preventDefault();
    const typed = rename.trim();
    if (typed && typed !== group.name) void run(() => renameGroup(group, typed));
  }

  async function openLeave() {
    handOver = false;
    const owned = await ownedInGroup(group).catch(() => []);
    leaving = { owned };
  }

  function done() {
    const c = confirm;
    confirm = null;
    if (!c) return;
    if (c.kind === 'owner' && c.who) void run(() => makeGroupOwner(group, c.who!.id));
    if (c.kind === 'remove' && c.who) void run(() => removeFromGroup(group, c.who!.id));
    if (c.kind === 'end') void run(() => endGroup(group)).then((ok) => ok && onleft());
  }

  function leave() {
    const l = leaving;
    leaving = null;
    if (!l) return;
    const ids = handOver ? l.owned : [];
    void run(() => leaveGroup(group, ids, data.view)).then((ok) => ok && onleft());
  }

  const listName = (id: string) => data.view.lists.find((l) => l.id === id)?.name || m.untitled();

  const asked = $derived.by(() => {
    if (!confirm) return null;
    const who = confirm.who ? nameOf(confirm.who) : '';
    if (confirm.kind === 'owner')
      return {
        title: m.groups_make_owner_title({ name: who, group: groupName }),
        desc: m.groups_make_owner_desc({ name: who }),
        action: m.share_make_owner_confirm(),
      };
    if (confirm.kind === 'remove')
      return {
        title: m.groups_remove_title({ name: who, group: groupName }),
        desc: m.groups_remove_desc({ name: who, group: groupName }),
        action: m.share_remove_confirm(),
      };
    return {
      title: m.groups_end_title({ group: groupName }),
      desc: m.groups_end_desc(),
      action: m.groups_end(),
    };
  });

  /** The small buttons in the rows: thumb-sized on a phone */
  const rowAction = $derived(phone ? 'h-10 px-3 text-sm' : undefined);
</script>

{#snippet person(p: UserInfo, member: boolean)}
  {@const name = nameOf(p)}
  <li class="row-rule flex min-h-13 items-center gap-3 px-4 py-2" data-testid="group-person">
    <MemberAvatar userId={p.id} email={p.email} class="size-9" fallbackClass="text-xs" />
    <span class="min-w-0 flex-1">
      <span class="flex items-center gap-1.5 text-sm">
        <span class="truncate">{name}</span>
        {#if p.id === me}<span class="text-muted-foreground shrink-0">({m.share_you()})</span>{/if}
      </span>
      {#if p.email && p.email !== name}
        <span class="text-muted-foreground block truncate text-xs">{p.email}</span>
      {/if}
    </span>
    {#if !member}
      {#if mine}
        <Button
          variant="ghost"
          size="sm"
          class={cn('text-muted-foreground shrink-0', rowAction)}
          disabled={busy}
          aria-label={m.share_withdraw_label({ email: p.email ?? name })}
          onclick={() => void run(() => removeFromGroup(group, p.id))}>{m.share_withdraw()}</Button
        >
      {:else}
        <span class="text-muted-foreground shrink-0 px-2 text-xs">{m.share_pending()}</span>
      {/if}
    {:else if mine && p.id !== group.owner}
      <!-- The role, as a menu of what the owner can do about it. -->
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="ghost"
              size="sm"
              class={cn('text-muted-foreground shrink-0 gap-0.5', rowAction)}
              disabled={busy}
              aria-label={m.share_role_label({ name, role: m.groups_member() })}
              data-testid="group-role">{m.groups_member()}<ChevronDown class="size-3.5" /></Button
            >
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.Item onSelect={() => (confirm = { kind: 'owner', who: p })}
            >{m.share_make_owner()}</DropdownMenu.Item
          >
          <DropdownMenu.Item
            variant="destructive"
            onSelect={() => (confirm = { kind: 'remove', who: p })}
            >{m.share_remove({ email: name })}</DropdownMenu.Item
          >
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else}
      <span class="text-muted-foreground shrink-0 px-2 text-xs"
        >{p.id === group.owner ? m.share_owner() : m.groups_member()}</span
      >
    {/if}
  </li>
{/snippet}

<div class="flex flex-col gap-6" data-testid="group-page">
  {#if error}<SettingsBanner tone="danger">{error}</SettingsBanner>{/if}

  <SettingsGroup
    title={m.groups_people()}
    note={mine ? m.groups_people_note_owner() : m.groups_people_note({ name: ownerName })}
  >
    <ul class="contents">
      {#each members as p (p.id)}{@render person(p, true)}{/each}
      {#each group.invited as p (p.inviteId)}{@render person(p, false)}{/each}
      {#if mine && group.pending?.length}
        <PendingInvites
          class="row-rule min-h-13 px-4"
          listId={group.id}
          pending={group.pending}
          {me}
          owner
          discovery={!discoveryOff}
          {phone}
          withdrawWith={(p) => withdrawPendingFromGroup(group, p)}
          onchange={() => {}}
          onerror={(message) => (error = message)}
        />
      {/if}
    </ul>
    {#if mine}
      <SettingsRow>
        <form class="flex flex-col gap-2" onsubmit={find}>
          <InputGroup.Root class={cn('h-control-lg', phone && 'rounded-surface')}>
            <InputGroup.Input
              class={phone ? 'text-base' : undefined}
              type="email"
              placeholder={m.share_email_placeholder()}
              aria-label={m.groups_invite_email()}
              bind:value={email}
              disabled={busy}
              autocapitalize="none"
              spellcheck="false"
              data-testid="group-invite-email"
              {...notCredential}
            />
            <InputGroup.Addon align="inline-end">
              <InputGroup.Button
                type="submit"
                variant="default"
                size="sm"
                class={cn('rounded-md px-3', phone && 'h-8 rounded-control')}
                disabled={busy || !email.trim()}>{m.groups_invite()}</InputGroup.Button
              >
            </InputGroup.Addon>
          </InputGroup.Root>
          {#if suggestions.length}
            <!-- Without user discovery: this user's own contacts, invited at once. -->
            <ul class="flex flex-col" aria-label={m.share_suggestions()}>
              {#each suggestions as c (c.userId)}
                {@const name = app.nameOf(c.userId, c.email) || c.email!}
                <li>
                  <button
                    type="button"
                    class="hover:bg-accent active:bg-accent focus-ring -mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center gap-3 rounded-control px-2 py-1.5 text-left"
                    disabled={busy}
                    onclick={() => {
                      email = c.email!;
                      void add(c.email!);
                    }}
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
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </form>
        {#if newPerson && newPerson === email.trim()}
          <ShareInviteNew
            listId={group.id}
            email={newPerson}
            discovery={!discoveryOff}
            {phone}
            what="group"
            invite={(to) => invitePendingToGroup(group, to)}
            onunconfirmed={() => (error = m.share_confirm_email_first())}
            onsent={() => {
              newPerson = null;
              email = '';
            }}
          />
        {/if}
        {#if candidate}
          <!-- A key that changed since last time: only the user's explicit trust invites them. -->
          <div
            class="border-destructive bg-destructive-soft flex flex-col gap-2 rounded-control border p-3 text-sm"
            data-testid="group-candidate"
          >
            <p class="text-destructive flex items-start gap-1.5 font-medium">
              <TriangleAlert class="mt-0.5 size-4 shrink-0" />
              {m.share_key_changed({ email: candidate.email ?? '' })}
            </p>
            <p class="bg-muted rounded-sm px-2 py-1 text-center font-mono text-xs">
              {candidate.fingerprint}
            </p>
            <div class="flex justify-end gap-2">
              <Button
                variant="ghost"
                class={phone ? 'flex-1 rounded-surface text-base' : undefined}
                onclick={() => (candidate = null)}>{m.action_cancel()}</Button
              >
              <Button
                variant="destructive"
                class={phone ? 'flex-1 rounded-surface text-base' : undefined}
                disabled={busy}
                onclick={() => {
                  const p = candidate!;
                  void run(() => invite(p));
                }}>{m.share_trust_and_invite()}</Button
              >
            </div>
          </div>
        {/if}
      </SettingsRow>
    {/if}
  </SettingsGroup>

  {#if mine}
    <SettingsGroup title={m.groups_name()}>
      <SettingsRow>
        <form onsubmit={saveName}>
          <InputGroup.Root class={cn('h-control-lg', phone && 'rounded-surface')}>
            <InputGroup.Input
              class={phone ? 'text-base' : undefined}
              aria-label={m.groups_name()}
              maxlength={MAX_GROUP_NAME}
              bind:value={rename}
              disabled={busy}
              data-testid="group-name"
            />
            <InputGroup.Addon align="inline-end">
              <InputGroup.Button
                type="submit"
                variant="outline"
                size="sm"
                class={cn('rounded-md px-3', phone && 'h-8 rounded-control')}
                disabled={busy || !rename.trim() || rename.trim() === group.name}
                >{m.groups_rename()}</InputGroup.Button
              >
            </InputGroup.Addon>
          </InputGroup.Root>
        </form>
      </SettingsRow>
    </SettingsGroup>
  {/if}

  <SettingsGroup title={m.groups_shared()}>
    {#if shared.length}
      <ul class="contents">
        {#each shared as l (l.id)}
          <SettingsRow el="li" class="min-h-11 flex-row items-center gap-3 py-2.5">
            {#if l.kind === 'area'}<AreaIcon area={l} />{:else}<ListIcon list={l} />{/if}
            <span class="min-w-0 flex-1 truncate text-sm">{l.name || m.untitled()}</span>
          </SettingsRow>
        {/each}
      </ul>
    {:else}
      <SettingsRow>
        <p class="text-muted-foreground text-sm">{m.groups_shared_none({ group: groupName })}</p>
      </SettingsRow>
    {/if}
  </SettingsGroup>

  <SettingsGroup note={mine ? m.groups_owner_leave_hint() : undefined}>
    {#if mine}
      <SettingsAction
        icon={Trash2}
        destructive
        disabled={busy}
        onclick={() => (confirm = { kind: 'end' })}
        testid="group-end">{m.groups_end()}</SettingsAction
      >
    {:else}
      <SettingsAction
        icon={LogOut}
        destructive
        disabled={busy}
        onclick={() => void openLeave()}
        testid="group-leave">{m.groups_leave()}</SettingsAction
      >
    {/if}
  </SettingsGroup>
</div>

<AlertDialog.Root open={confirm !== null} onOpenChange={(o) => !o && (confirm = null)}>
  <AlertDialog.Content data-testid="group-confirm-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>{asked?.title}</AlertDialog.Title>
      <AlertDialog.Description>{asked?.desc}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        class={confirm?.kind === 'owner'
          ? undefined
          : 'bg-destructive hover:bg-destructive/90 text-white'}
        onclick={done}
        data-testid="group-confirm">{asked?.action}</AlertDialog.Action
      >
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root open={leaving !== null} onOpenChange={(o) => !o && (leaving = null)}>
  <AlertDialog.Content data-testid="group-leave-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.groups_leave_title({ group: groupName })}</AlertDialog.Title>
      <AlertDialog.Description>{m.groups_leave_desc({ group: groupName })}</AlertDialog.Description>
    </AlertDialog.Header>
    {#if leaving?.owned.length}
      <div class="flex flex-col gap-2 text-sm">
        <p class="text-muted-foreground">{m.groups_leave_owned()}</p>
        <ul class="flex flex-col gap-0.5 ps-1">
          {#each leaving.owned as id (id)}<li class="truncate">{listName(id)}</li>{/each}
        </ul>
        <label class="flex items-center gap-2" data-testid="group-hand-over">
          <Checkbox bind:checked={handOver} />
          <span>{m.groups_hand_over({ name: ownerName })}</span>
        </label>
      </div>
    {/if}
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        class="bg-destructive hover:bg-destructive/90 text-white"
        onclick={leave}
        data-testid="group-leave-confirm">{m.groups_leave_confirm()}</AlertDialog.Action
      >
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
