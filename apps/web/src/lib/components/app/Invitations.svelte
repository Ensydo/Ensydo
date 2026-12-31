<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { Button } from '#lib/components/ui/button/index.js';

  /**
   * Invitations to shared lists, each with Decline and Accept: in the sidebar, and on phones on
   * top of the phone's Tools › All lists. An accepted list opens (`onopen`); one to watch, the
   * Routines page (`'habits'`, 6p0xZrPZ), as one made for a routine (the routine's invitation).
   * With an account, invitations to groups too (gpdH6hma; their module loaded then, not at app
   * start).
   */
  let { onopen, class: className = '' }: { onopen: (id: string) => void; class?: string } =
    $props();

  let answering = $state<string | null>(null);
  async function answer(inv: (typeof app.invitations)[number], yes: boolean) {
    answering = inv.id;
    try {
      if (yes) {
        await app.acceptInvitation(inv, false);
        // Accepted: it opens (that's the answer).
        onopen(inv.routine ? 'habits' : inv.spaceId);
      } else await app.declineInvitation(inv);
    } catch {
      feedback.warn({ key: 'invite', message: m.invite_unreadable() });
    } finally {
      answering = null;
    }
  }
</script>

<ul class={cn('flex flex-col gap-2', className)}>
  {#each app.invitations as inv (inv.id)}
    <li class="bg-sidebar-accent/60 rounded-md p-2 text-xs" data-testid="invitation">
      <p>
        {(inv.routine
          ? inv.role === 'viewer'
            ? m.invite_from_watch
            : m.invite_from_routine
          : inv.role === 'viewer'
            ? m.invite_from_look
            : m.invite_from)({
          email: inv.from.email ?? '?',
          name: inv.name ?? '…',
        })}
      </p>
      {#if inv.keyStatus === 'changed'}
        <p class="text-destructive mt-1">{m.invite_key_changed()}</p>
      {:else if inv.name === null}
        <p class="text-destructive mt-1">{m.invite_unreadable()}</p>
      {/if}
      <div class="mt-2 flex justify-end gap-1">
        <Button
          variant="ghost"
          size="xs"
          disabled={answering === inv.id}
          onclick={() => void answer(inv, false)}>{m.invite_decline()}</Button
        >
        <Button
          size="xs"
          variant={inv.keyStatus === 'changed' ? 'destructive' : 'default'}
          disabled={answering === inv.id || inv.name === null}
          onclick={() => void answer(inv, true)}>{m.invite_accept()}</Button
        >
      </div>
    </li>
  {/each}
  {#if !app.local}
    <!-- Invitations to groups (gpdH6hma): loaded only with an account, not at app start. -->
    {#await import('./GroupInvitations.svelte') then { default: GroupInvitations }}
      <GroupInvitations />
    {/await}
  {/if}
</ul>
