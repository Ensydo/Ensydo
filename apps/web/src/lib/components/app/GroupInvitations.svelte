<script lang="ts">
  import { checkKey, fingerprint } from '@ensydo/kernel';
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

  /** Each request's security code, and whether the inviter's key changed since last seen */
  let codes = $state<Record<string, { code: string; changed: boolean }>>({});
  $effect(() => {
    for (const r of requests) {
      if (r.accepted || codes[r.id]) continue;
      void (async () => {
        const code = await fingerprint(r.from);
        const { status } = await checkKey(data.engine(), r.from);
        codes = { ...codes, [r.id]: { code, changed: status === 'changed' } };
      })().catch(() => {});
    }
  });

  async function answerRequest(r: GroupRequest, yes: boolean) {
    answering = r.id;
    try {
      await (yes ? grouped.acceptGroupRequest(r) : grouped.declineGroupRequest(r));
    } catch {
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
        if (!(await grouped.acceptGroupInvitation(inv))) throw new Error('gone');
      } else await grouped.declineGroupInvitation(inv);
    } catch {
      feedback.warn({ key: 'invite', message: m.invite_unreadable() });
    } finally {
      answering = null;
    }
  }
</script>

{#each requests as r (r.id)}
  {@const shown = codes[r.id]}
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
    <div class="mt-2 flex justify-end gap-1">
      <Button
        variant="ghost"
        size="xs"
        disabled={answering === inv.id}
        onclick={() => void answerGroup(inv, false)}>{m.invite_decline()}</Button
      >
      <Button
        size="xs"
        disabled={answering === inv.id || inv.name === null}
        onclick={() => void answerGroup(inv, true)}>{m.invite_accept()}</Button
      >
    </div>
  </li>
{/each}
