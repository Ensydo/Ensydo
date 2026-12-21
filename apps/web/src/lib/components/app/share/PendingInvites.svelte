<script lang="ts">
  import { invitedDone, type PendingInvite } from '@ensydo/kernel';
  import * as api from '#lib/api.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * The share sheet's rows for people invited by email who have no account here yet (pending
   * shares, task ByFAQnn3): "Invited · waiting for them to join" or, on invite-only servers,
   * "Requested · waiting for the admin". The list's owner and whoever sent one withdraw it.
   * Goes inside the members' `<ul>`.
   */
  let {
    listId,
    pending,
    me,
    owner,
    discovery = true,
    phone = false,
    onchange,
    onerror,
    withdrawWith,
    class: className = '',
  }: {
    listId: string;
    pending: PendingInvite[];
    me: string | undefined;
    owner: boolean;
    /** Without user discovery every row reads the same: "Waiting for them" (yHxA385P) */
    discovery?: boolean;
    phone?: boolean;
    /** One was withdrawn: the members list is fetched again */
    onchange: () => void;
    onerror: (message: string) => void;
    /** Withdraws one to something else than the list `listId` (a group, gpdH6hma) */
    withdrawWith?: (p: PendingInvite) => Promise<void>;
    /** The rows' own look where they sit among other rows (Settings › Groups) */
    class?: string;
  } = $props();

  const { data } = getWorkspace();
  let busy = $state(false);

  async function withdraw(p: PendingInvite) {
    busy = true;
    try {
      const id = listId;
      if (withdrawWith) await withdrawWith(p);
      else {
        await api.withdrawPending(id, p.id);
        // Not sent later, even if the server kept it (cyy6scp7).
        if (p.invitedBy === me) await data.edit(() => invitedDone(data.engine(), id, p.email));
      }
      onchange();
    } catch {
      onerror(m.settings_offline());
    } finally {
      busy = false;
    }
  }
</script>

{#each pending as p (p.id)}
  <li
    class={cn('flex items-center gap-3 py-2', phone && 'flex-wrap gap-y-1', className)}
    data-testid="pending-invite"
  >
    <div class={cn('min-w-0 flex-1', phone && 'min-w-[55%]')}>
      <p class="truncate text-sm">{p.email}</p>
      <p class="text-muted-foreground text-xs">
        {!discovery
          ? m.share_pending_waiting()
          : p.via === 'admin'
            ? m.share_pending_admin()
            : m.share_pending_email()}
      </p>
    </div>
    {#if owner || p.invitedBy === me}
      <Button
        variant="ghost"
        size="xs"
        class={phone ? 'px-3 text-sm' : undefined}
        disabled={busy}
        onclick={() => void withdraw(p)}
        aria-label={m.share_pending_withdraw_label({ email: p.email })}
        >{m.share_pending_withdraw()}</Button
      >
    {/if}
  </li>
{/each}
