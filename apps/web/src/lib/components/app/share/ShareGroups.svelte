<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import UserMinus from '@lucide/svelte/icons/user-minus';
  import type { MemberRole } from '@ensydo/kernel';
  import type { Group } from '@ensydo/kernel/groups';
  import * as api from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { m } from '#lib/i18n.js';
  import type { List, View } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import MemberAvatar from '../MemberAvatar.svelte';
  import ShareRoleMenu from './ShareRoleMenu.svelte';

  /**
   * The share dialog's groups (gpdH6hma): one row "Everyone in <group>"
   * for each group the list is shared with (its owner says whether its people can change the list or
   * only look at it, TZUZD20X, and removes it, after a confirm), and for
   * someone who may invite, an "Add <group>" button for each of their groups it isn't shared
   * with. Nothing for someone in no group. The groups' module loads only with an account.
   */
  let {
    list,
    view,
    owner,
    canInvite,
    adding,
    phone = false,
    onchange,
    onerror,
  }: {
    list: List;
    view: View;
    /** This user owns the list */
    owner: boolean;
    /** This user may invite (the owner, an editor) */
    canInvite: boolean;
    /** What a group added next may do (TZUZD20X) */
    adding: MemberRole;
    phone?: boolean;
    /** Shared with a group or not any more: the members are fetched again */
    onchange: () => void;
    onerror: (message: string) => void;
  } = $props();

  type Groups = typeof import('#lib/groups.svelte.js');
  let grouped = $state<Groups | null>(null);
  $effect(() => {
    if (!app.local && !grouped) void import('#lib/groups.svelte.js').then((g) => (grouped = g));
  });

  const on = $derived(!app.local && grouped ? grouped : null);
  const linked = $derived(on ? on.groups.of(list.id) : []);
  const addable = $derived(
    on && canInvite ? (on.groups.list ?? []).filter((g) => !linked.includes(g)) : [],
  );

  let busy = $state(false);
  /** The group about to stop sharing the list, waiting for the confirm */
  let removing = $state<Group | null>(null);

  const me = $derived(app.me?.id);
  const nameOf = (g: Group) => g.name || m.groups_unnamed();
  const peopleOf = (g: Group) =>
    g.members
      .map((p) => (p.id === me ? m.share_you() : app.nameOf(p.id, p.email) || p.email || '?'))
      .join(', ');
  /** The small buttons: thumb-sized on a phone */
  const rowAction = $derived(phone ? 'h-10 px-3 text-sm' : undefined);

  async function run(action: (g: Groups) => Promise<unknown>) {
    if (!grouped) return;
    busy = true;
    try {
      // The list must exist on the server first.
      await app.syncNow();
      await action(grouped);
      onchange();
    } catch (err) {
      onerror(
        err instanceof api.LookOnlyUnsupportedError
          ? m.share_look_unsupported()
          : m.settings_offline(),
      );
    } finally {
      busy = false;
    }
  }

  const add = (g: Group) => void run((mod) => mod.shareWithGroup(view, list, g, adding));
  const roleOf = (g: Group) => grouped!.groupRole(g, list.id);
  const setRole = (g: Group, role: MemberRole) =>
    void run((mod) => mod.setGroupRole(view, list, g, role));
  function remove() {
    const g = removing;
    removing = null;
    if (g) void run((mod) => mod.unshareFromGroup(list, g));
  }
</script>

{#if addable.length}
  <!-- As the agents' row: the user's groups the list isn't shared with. -->
  <div class="flex flex-wrap items-center gap-1.5" data-testid="share-groups">
    <span class="text-muted-foreground text-xs">{m.share_your_groups()}</span>
    {#each addable as g (g.id)}
      <Button
        variant="outline"
        size="xs"
        class={rowAction}
        disabled={busy}
        onclick={() => add(g)}
        data-testid="share-add-group"><Plus />{m.share_add_group({ group: nameOf(g) })}</Button
      >
    {/each}
  </div>
{/if}

{#if linked.length}
  <ul class="flex flex-col">
    {#each linked as g (g.id)}
      {@const others = g.members.filter((p) => p.id !== me)}
      <li class="flex items-center gap-1" data-testid="share-group">
        <span class="-mx-2 flex min-w-0 flex-1 items-center gap-3 rounded-control px-2 py-2">
          <span class="relative flex size-9 shrink-0" aria-hidden="true">
            {#each others.slice(0, 2) as p, i (p.id)}
              <MemberAvatar
                userId={p.id}
                email={p.email}
                class={cn(
                  'ring-background absolute size-6 ring-2',
                  i === 0 ? 'start-0 top-0' : 'end-0 bottom-0',
                )}
                fallbackClass="text-tiny"
              />
            {/each}
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm"
              >{m.share_group_everyone({ group: nameOf(g) })}</span
            >
            <span class="text-muted-foreground block truncate text-xs">{peopleOf(g)}</span>
          </span>
        </span>
        {#if owner}
          <!-- Its people's role changes with the group's: said in the menu. -->
          <ShareRoleMenu
            role={roleOf(g)}
            label={(role) =>
              m.share_role_label({ name: m.share_group_everyone({ group: nameOf(g) }), role })}
            disabled={busy}
            {phone}
            testid="share-group-role"
            onrole={list.forRoutine ? undefined : (role) => setRole(g, role)}
          >
            <DropdownMenu.Label class="max-w-60">{m.share_group_role_note()}</DropdownMenu.Label>
            <DropdownMenu.Item variant="destructive" onSelect={() => (removing = g)}
              ><UserMinus />{m.share_group_remove({ group: nameOf(g) })}</DropdownMenu.Item
            >
          </ShareRoleMenu>
        {:else}
          <span class="text-muted-foreground shrink-0 px-2 text-xs"
            >{roleOf(g) === 'viewer' ? m.share_can_look() : m.share_member()}</span
          >
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<AlertDialog.Root open={removing !== null} onOpenChange={(o) => !o && (removing = null)}>
  <AlertDialog.Content data-testid="share-group-remove-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title
        >{m.share_group_remove_title({
          name: list.name || m.untitled(),
          group: removing ? nameOf(removing) : '',
        })}</AlertDialog.Title
      >
      <AlertDialog.Description
        >{m.share_group_remove_desc({
          group: removing ? nameOf(removing) : '',
        })}</AlertDialog.Description
      >
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="destructive-solid"
        onclick={remove}
        data-testid="share-group-remove-confirm">{m.share_remove_confirm()}</AlertDialog.Action
      >
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
