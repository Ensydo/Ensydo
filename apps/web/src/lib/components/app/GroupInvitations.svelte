<script lang="ts">
  import { fingerprint, peekKey } from '@ensydo/kernel';
  import type { GroupInvitation, GroupRequest } from '@ensydo/kernel/groups';
  import { app } from '#lib/app.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as grouped from '#lib/groups.svelte.js';

  /**
   * Invitations to groups (gpdH6hma), as list items for Invitations.svelte, each with Decline and
   * Accept (one Accept joins the group and what's shared with it). Loaded only with the groups
   * flag on. Without user discovery, requests to join someone's group come first: who asks, their
   * security code, Decline and Accept; accepted, "Joining <name>'s group…" until the invitation
   * comes and joins by itself (core groups.ts `expectedGroupInvitation`).
   */
  const { data } = getWorkspace();
  let answering = $state<string | null>(null);

  const groupInvitations = $derived(grouped.groups.invitations);
  const requests = $derived(grouped.groups.requests);
  const nameOf = (r: GroupRequest) => app.nameOf(r.from.id, r.from.email) || r.from.email || '?';

  /**
   * The security code of who sent a request or an invitation, and whether their key changed since
   * last seen; by the keys shown too, so another key under the same ID is looked at again.
   */
  let codes = $state<Record<string, { code: string; changed: boolean }>>({});
  const keyOf = ({ id, from }: GroupRequest | GroupInvitation) =>
    [id, from.publicKey, from.kemPublicKey].join(' ');
  async function check(r: GroupRequest | GroupInvitation) {
    const code = await fingerprint(r.from);
    const { status } = await peekKey(data.engine(), r.from);
    codes = { ...codes, [keyOf(r)]: { code, changed: status === 'changed' } };
  }
  /** The code of a changed key the user is accepting, with the warning on screen. */
  function trusted(r: GroupRequest | GroupInvitation) {
    const shown = codes[keyOf(r)];
    return shown?.changed ? shown.code : undefined;
  }
  $effect(() => {
    for (const r of [...requests.filter((r) => !r.accepted), ...groupInvitations])
      if (!codes[keyOf(r)]) void check(r).catch(() => {});
  });

  async function answerRequest(r: GroupRequest, yes: boolean) {
    answering = r.id;
    try {
      await (yes ? grouped.acceptGroupRequest(r, trusted(r)) : grouped.declineGroupRequest(r));
    } catch {
      // Refused for a key that changed only since it was looked at: the warning shows now.
      void check(r).catch(() => {});
      feedback.warn({ key: 'invite', message: m.settings_offline() });
    } finally {
      answering = null;
    }
  }

  /** Joins the group and what's shared with it (one Accept), or declines. */
  async function answerGroup(inv: GroupInvitation, yes: boolean) {
    answering = inv.id;
    try {
      if (yes) {
        if (!(await grouped.acceptGroupInvitation(inv, trusted(inv)))) throw new Error('gone');
      } else await grouped.declineGroupInvitation(inv);
    } catch {
      // As for a request.
      void check(inv).catch(() => {});
      feedback.warn({ key: 'invite', message: m.invite_unreadable() });
    } finally {
      answering = null;
    }
  }
</script>

{#each requests as r (r.id)}
  {@const shown = codes[keyOf(r)]}
  <li class="bg-sidebar-accent/60 rounded-md p-2 text-xs" data-testid="group-request">
    {#if r.accepted}
      <p>{m.groups_request_joining({ name: nameOf(r) })}</p>
    {:else}
      <p>{m.groups_request_title({ name: nameOf(r) })}</p>
      {#if r.from.email && r.from.email !== nameOf(r)}
        <p class="text-muted-foreground truncate">{r.from.email}</p>
      {/if}
      {#if shown}
        {#if shown.changed}<p class="text-destructive mt-1" role="alert">
            {m.invite_key_changed()}
          </p>{/if}
        <p class="text-muted-foreground mt-1">{m.share_security_code()}</p>
        <p class="font-mono" data-testid="group-request-code">{shown.code}</p>
      {/if}
      <div class="mt-2 flex justify-end gap-1">
        <Button
          variant="ghost"
          size="xs"
          disabled={answering === r.id}
          onclick={() => void answerRequest(r, false)}>{m.invite_decline()}</Button
        >
        <Button
          size="xs"
          variant={shown?.changed ? 'destructive' : 'default'}
          disabled={answering === r.id || !shown}
          data-testid="group-request-accept"
          onclick={() => void answerRequest(r, true)}>{m.invite_accept()}</Button
        >
      </div>
    {/if}
  </li>
{/each}

{#each groupInvitations as inv (inv.id)}
  {@const shown = codes[keyOf(inv)]}
  {@const params = {
    email: inv.from.email ?? '?',
    name: inv.name ?? m.groups_unnamed(),
    count: inv.shares.length,
  }}
  <li class="bg-sidebar-accent/60 rounded-md p-2 text-xs" data-testid="group-invitation">
    <p>
      {inv.shares.length ? m.groups_invitation_lists(params) : m.groups_invitation(params)}
    </p>
    {#if inv.name === null}
      <p class="text-destructive mt-1">{m.invite_unreadable()}</p>
    {/if}
    {#if shown?.changed}
      <p class="text-destructive mt-1" role="alert">{m.invite_key_changed()}</p>
      <p class="text-muted-foreground mt-1">{m.share_security_code()}</p>
      <p class="font-mono" data-testid="group-invitation-code">{shown.code}</p>
    {/if}
    <div class="mt-2 flex justify-end gap-1">
      <Button
        variant="ghost"
        size="xs"
        disabled={answering === inv.id}
        onclick={() => void answerGroup(inv, false)}>{m.invite_decline()}</Button
      >
      <Button
        size="xs"
        variant={shown?.changed ? 'destructive' : 'default'}
        disabled={answering === inv.id || inv.name === null || !shown}
        onclick={() => void answerGroup(inv, true)}>{m.invite_accept()}</Button
      >
    </div>
  </li>
{/each}
