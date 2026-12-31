<script lang="ts">
  import { noteUsage } from '#lib/usage-note.js';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import MailPlus from '@lucide/svelte/icons/mail-plus';
  import {
    noteInvited,
    type InstanceInfo,
    type MemberRole,
    type PendingInviteResult,
  } from '@ensydo/kernel';
  import * as api from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { serverUrl } from '#lib/native/platform.js';

  /**
   * The share sheet's answer when nobody with a confirmed email uses the address the user typed
   * (tasks ByFAQnn3, qsRHlgMM): a pending share (docs/architecture.md, "Pending shares"), by
   * email on open sign-up, as a request to the admins on invite-only servers, or (no SMTP) the
   * server's address to pass on. The server answers the same whether an account exists or not.
   */
  let {
    listId,
    email,
    role,
    discovery = true,
    phone = false,
    onsent,
    onunconfirmed,
    invite,
    what = 'list',
  }: {
    listId: string;
    email: string;
    /** (TZUZD20X) What they may do in the list once they join */
    role?: MemberRole;
    /**
     * Without user discovery (yHxA385P) any address that isn't a contact or in a list with the
     * user gets this: one answer whether it has an account here or not.
     */
    discovery?: boolean;
    phone?: boolean;
    /** It went out: the pending share is in the members list now */
    onsent: () => void;
    /** The server wants this account's email confirmed first */
    onunconfirmed?: () => void;
    /**
     * Invites to something else than the list `listId` (a group, gpdH6hma): notes the address
     * and asks the server itself. Null: the server can't invite by email.
     */
    invite?: (email: string) => Promise<PendingInviteResult | null>;
    /** What the invitation is to, for the texts */
    what?: 'list' | 'group';
  } = $props();

  const { data } = getWorkspace();

  /** How the server invites new people; undefined until known (or an older server) */
  let mode = $state<InstanceInfo['shareInvites']>();
  let busy = $state(false);
  let error = $state<string | null>(null);
  let copied = $state(false);

  $effect(() => {
    void api
      .getInstanceInfo()
      .then((info) => (mode = info.shareInvites))
      .catch(() => {});
  });

  const address = $derived(serverUrl() || location.origin);

  async function send() {
    // Now: the sheet may close before the edit's turn comes (n9VRKRnK).
    const [id, to, as] = [listId, email, role];
    busy = true;
    error = null;
    try {
      let sent;
      if (invite) sent = await invite(to);
      else {
        // Only addresses noted here get the list's keys once their account is ready (cyy6scp7).
        // To look only: once the server says so (as core's invite by email). One it noted as to
        // change, which couldn't be taken back, then never gets the keys (TZUZD20X).
        const note = () => data.edit(() => noteInvited(data.engine(), id, to));
        if (as !== 'viewer') await note();
        await app.syncNow(); // the list must exist on the server first
        sent = await api.invitePending(id, to, as);
        if (sent && as === 'viewer') {
          await note();
          void app.syncNow();
        }
      }
      if (!sent) mode = null;
      else {
        noteUsage('list_shared');
        onsent();
      }
    } catch (err) {
      if (err instanceof api.EmailUnconfirmedError) {
        onunconfirmed?.();
        return;
      }
      error =
        err instanceof api.LimitError
          ? m.share_too_many()
          : err instanceof api.AlreadyMemberError
            ? what === 'group'
              ? m.groups_already_member()
              : m.share_already_member()
            : err instanceof Error && err.name === 'GroupFullError'
              ? m.groups_full()
              : err instanceof api.LookOnlyUnsupportedError
                ? m.share_look_unsupported()
                : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  async function copy() {
    copied = await copyLink(address);
  }
</script>

<div class="flex flex-col gap-2 rounded-md border p-3 text-sm" data-testid="share-new-person">
  {#if mode === undefined && !discovery}
    <!-- Still asking the server how it invites (a server without discovery always can). -->
  {:else if mode === undefined}
    <!-- An older server: it can't hold an invitation for later. -->
    <p>{m.share_no_user()}</p>
  {:else if mode && !discovery}
    <p class="text-muted-foreground text-xs">{m.share_request_invite_desc()}</p>
    <div class="flex justify-end">
      <Button
        size={phone ? 'sheet' : 'sm'}
        class={phone ? 'w-full' : undefined}
        disabled={busy}
        onclick={() => void send()}
        data-testid="share-new-send"><MailPlus />{m.share_request_invite({ email })}</Button
      >
    </div>
  {:else}
    <p class="break-words">{m.share_new_none({ email })}</p>
    {#if mode}
      <p class="text-muted-foreground text-xs">
        {#if what === 'group'}
          {mode === 'admin' ? m.groups_new_admin_desc() : m.groups_new_email_desc()}
        {:else}
          {mode === 'admin' ? m.share_new_admin_desc() : m.share_new_email_desc()}
        {/if}
      </p>
      <div class="flex justify-end">
        <Button
          size={phone ? 'sheet' : 'sm'}
          class={phone ? 'w-full' : undefined}
          disabled={busy}
          onclick={() => void send()}
          data-testid="share-new-send"
          ><MailPlus />{mode === 'admin'
            ? m.share_new_admin({ email })
            : m.share_new_email()}</Button
        >
      </div>
    {:else}
      <p class="text-muted-foreground text-xs">{m.share_new_no_mail()}</p>
      <div class="flex gap-2">
        <code
          class="bg-fill-quiet min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-xs"
          data-testid="share-new-address">{address}</code
        >
        <Button size="sm" variant="outline" onclick={() => void copy()}>
          {#if copied}<Check />{m.share_new_copied()}{:else}<Copy />{m.action_copy()}{/if}
        </Button>
      </div>
    {/if}
  {/if}
  {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
</div>
