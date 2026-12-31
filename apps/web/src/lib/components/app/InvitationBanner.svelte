<script lang="ts">
  import Mail from '@lucide/svelte/icons/mail';
  import { app } from '#lib/app.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BottomSheet from './BottomSheet.svelte';
  import Invitations from './Invitations.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import NamePrompt from './NamePrompt.svelte';
  import Banner from './Banner.svelte';

  /**
   * Invitations to shared lists on top of every main view, until they're answered (vC9O7W9Q):
   * one is the banner itself (who, which list, Decline, Accept); several are one line that opens
   * them all in a sheet (a dialog on desktop). No close button: answering is the way out.
   */
  let { class: className = '' }: { class?: string } = $props();
  const { data, nav, shell } = getWorkspace();

  const invitations = $derived(app.invitations);
  const one = $derived(invitations.length === 1 ? invitations[0]! : null);
  const from = $derived(one ? app.nameOf(one.from.id, one.from.email) : '');
  let sheet = $state(false);
  $effect(() => {
    if (invitations.length < 2) sheet = false;
  });

  /** An accepted list opens, like from the sidebar's; one to watch, the Routines page (6p0xZrPZ). */
  function open(id: string) {
    sheet = false;
    if (id === 'habits' || data.view.lists.some((l) => l.id === id)) nav.show(id);
  }

  let answering = $state(false);
  async function answer(yes: boolean) {
    const inv = one;
    if (!inv || answering) return;
    answering = true;
    try {
      if (yes) {
        await app.acceptInvitation(inv, false);
        open(inv.routine ? 'habits' : inv.spaceId);
      } else await app.declineInvitation(inv);
    } catch {
      feedback.warn({ key: 'invite', message: m.invite_unreadable() });
    } finally {
      answering = false;
    }
  }
</script>

{#snippet many()}
  <div class="flex flex-col gap-3">
    <NamePrompt />
    <Invitations class="[&>li]:bg-muted [&>li]:p-3 [&>li]:text-sm" onopen={open} />
  </div>
{/snippet}

{#if invitations.length}
  <div class={cn('below-title shrink-0 pb-2', className)}>
    <!-- One design with every other banner (Banner; bJcSv1Do): no ×, answering is the way out. -->
    <section aria-label={m.nav_invitations()} data-testid="invitation-banner">
      {#if one}
        {#snippet avatar()}
          <MemberAvatar
            userId={one.from.id}
            email={one.from.email}
            class="size-8 shrink-0 max-sm:size-9"
          />
        {/snippet}
        {#snippet answers()}
          <Button
            variant="ghost"
            size={shell.phone ? 'default' : 'sm'}
            disabled={answering}
            onclick={() => void answer(false)}>{m.invite_decline()}</Button
          >
          <Button
            size={shell.phone ? 'default' : 'sm'}
            variant={one.keyStatus === 'changed' ? 'destructive' : 'default'}
            disabled={answering || one.name === null}
            onclick={() => void answer(true)}>{m.invite_accept()}</Button
          >
        {/snippet}
        <Banner
          tone="offer"
          lead={avatar}
          title={(one.routine
            ? one.role === 'viewer'
              ? m.invite_banner_watch
              : m.invite_banner_routine
            : one.role === 'viewer'
              ? m.invite_banner_look
              : m.invite_banner)({
            name: from || '?',
            list: one.name ?? '…',
          })}
          actions={answers}
          titleTestid="invitation-banner-text"
        >
          {#if (one.from.email && one.from.email !== from) || one.keyStatus === 'changed' || one.name === null}
            <div class="-mt-1.5 flex flex-col gap-1 text-xs">
              {#if one.from.email && one.from.email !== from}
                <p class="text-muted-foreground truncate">{one.from.email}</p>
              {/if}
              {#if one.keyStatus === 'changed'}
                <p class="text-destructive">{m.invite_key_changed()}</p>
              {:else if one.name === null}
                <p class="text-destructive">{m.invite_unreadable()}</p>
              {/if}
            </div>
          {/if}
          <NamePrompt who={from} />
        </Banner>
      {:else}
        {#snippet showAll()}
          <Button
            size={shell.phone ? 'default' : 'sm'}
            onclick={() => (sheet = true)}
            data-testid="invitation-banner-show">{m.invite_banner_show()}</Button
          >
        {/snippet}
        <Banner
          tone="offer"
          icon={Mail}
          title={m.invite_banner_many({ count: invitations.length })}
          actions={showAll}
          titleTestid="invitation-banner-text"
        />
      {/if}
    </section>
  </div>
{/if}

{#if shell.phone}
  <BottomSheet bind:open={sheet} label={m.nav_invitations()} testid="invitations-sheet">
    <div class="flex flex-col gap-3 px-4 pt-1 pb-safe-or-4">
      <span class="text-base font-semibold">{m.nav_invitations()}</span>
      {@render many()}
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root bind:open={sheet}>
    <Dialog.Content class="sm:max-w-[480px]" data-testid="invitations-sheet">
      <Dialog.Header>
        <Dialog.Title>{m.nav_invitations()}</Dialog.Title>
      </Dialog.Header>
      {@render many()}
    </Dialog.Content>
  </Dialog.Root>
{/if}
