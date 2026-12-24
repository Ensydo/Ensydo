<script lang="ts">
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { fingerprint, peekKey, type ShareRequest } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import Banner from './Banner.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * Share requests (servers without user discovery, yHxA385P; docs/architecture/sharing.md): a
   * sheet "<Inviter> wants to share a list with you" with the inviter's email and security code,
   * Accept and Decline, for each one not answered yet; then, while the accepted ones wait for the
   * invitation, a banner "Joining <Inviter>'s list…". The list itself joins when it comes (core
   * share-requests.ts). Closing the sheet without answering leaves it for the next start.
   */
  let { class: className = '' }: { class?: string } = $props();
  const { data, shell } = getWorkspace();

  /** Closed without an answer, this start */
  let later = $state<string[]>([]);
  const asking = $derived(
    app.shareRequests.find((r) => !r.accepted && !later.includes(r.id)) ?? null,
  );
  const waiting = $derived(app.shareRequests.filter((r) => r.accepted));
  const nameOf = (r: ShareRequest) => app.nameOf(r.from.id, r.from.email) || r.from.email || '?';

  /** The sheet shows the first request not answered; closing it leaves that one for later. */
  const open = $derived(!!asking && data.loaded);
  /** What the sheet shows, kept while it slides away after the last answer */
  let showing = $state<ShareRequest | null>(null);
  $effect(() => {
    if (asking) showing = asking;
  });

  /**
   * The security code and whether the key changed since this user last saw it; by the keys it's
   * of, so another key under the same ID is looked at again.
   */
  let shown = $state<{ key: string; code: string; changed: boolean } | null>(null);
  const keyOf = ({ id, from }: ShareRequest) => [id, from.publicKey, from.kemPublicKey].join(' ');
  /** The key couldn't be checked: no Accept, which would trust it unseen */
  let checkFailed = $state(false);
  $effect(() => {
    const r = asking;
    if (!r) return;
    checkFailed = false;
    void check(r).catch(() => {
      if (asking && keyOf(asking) === keyOf(r)) checkFailed = true;
    });
  });
  async function check(r: ShareRequest) {
    const code = await fingerprint(r.from);
    const { status } = await peekKey(data.engine(), r.from);
    if (!asking || keyOf(asking) !== keyOf(r)) return;
    shown = { key: keyOf(r), code, changed: status === 'changed' };
    checkFailed = false;
  }
  /** Accept only once the security code and any changed-key warning are on screen */
  const checked = (r: ShareRequest) => shown?.key === keyOf(r);

  let answering = $state(false);
  async function answer(yes: boolean) {
    const r = asking;
    if (!r || answering) return;
    answering = true;
    try {
      const trusted = shown?.key === keyOf(r) && shown.changed ? shown.code : undefined;
      await (yes ? app.acceptShareRequest(r, trusted) : app.declineShareRequest(r));
    } catch {
      // Refused for a key that changed only since it was looked at: the warning shows now.
      void check(r).catch(() => {});
      feedback.warn({ key: 'share-request', message: m.settings_offline() });
    } finally {
      answering = false;
    }
  }

  function setOpen(isOpen: boolean) {
    if (!isOpen && asking) later = [...later, asking.id];
  }
</script>

{#snippet request(r: ShareRequest)}
  <div class="flex flex-col gap-4" data-testid="share-request">
    <div class="flex items-center gap-3">
      <MemberAvatar userId={r.from.id} email={r.from.email} class="size-10 shrink-0" />
      <div class="min-w-0">
        <p class="text-base font-semibold" data-testid="share-request-title">
          {m.share_request_title({ name: nameOf(r) })}
        </p>
        {#if r.from.email}<p class="text-muted-foreground truncate text-sm">{r.from.email}</p>{/if}
      </div>
    </div>
    {#if shown?.key === keyOf(r)}
      {#if shown.changed}
        <p class="text-destructive flex items-start gap-1.5 text-sm" role="alert">
          <TriangleAlert class="mt-0.5 size-4 shrink-0" />
          {m.invite_key_changed()}
        </p>
      {/if}
      <div class="flex flex-col gap-1.5">
        <p class="text-sm font-medium">{m.share_security_code()}</p>
        <p
          class="bg-muted grid grid-cols-4 gap-x-3 gap-y-1 rounded-control px-3 py-2 text-center font-mono text-sm tracking-wide"
          data-testid="share-request-code"
          aria-label={shown.code}
        >
          {#each shown.code.split(' ') as group, i (i)}<span>{group}</span>{/each}
        </p>
        <p class="text-muted-foreground text-xs">{m.share_security_hint()}</p>
      </div>
    {/if}
    {#if checkFailed}<p class="text-destructive text-sm" role="alert">
        {m.settings_offline()}
      </p>{/if}
    <div class={cn('flex justify-end gap-2', shell.phone && '[&>*]:flex-1')}>
      <Button
        variant="ghost"
        size={shell.phone ? 'lg' : 'default'}
        disabled={answering || asking?.id !== r.id}
        onclick={() => void answer(false)}
        data-testid="share-request-decline">{m.invite_decline()}</Button
      >
      <Button
        variant={shown?.key === keyOf(r) && shown.changed ? 'destructive' : 'default'}
        size={shell.phone ? 'lg' : 'default'}
        disabled={answering || !checked(r) || asking?.id !== r.id}
        onclick={() => void answer(true)}
        data-testid="share-request-accept">{m.invite_accept()}</Button
      >
    </div>
  </div>
{/snippet}

{#if waiting.length}
  <div class={cn('below-title flex shrink-0 flex-col gap-2 pb-2', className)}>
    {#each waiting as r (r.id)}
      <Banner
        tone="offer"
        icon={Hourglass}
        title={m.share_request_joining({ name: nameOf(r) })}
        detail={m.share_request_joining_desc({ name: nameOf(r) })}
        titleTestid="share-request-joining"
      />
    {/each}
  </div>
{/if}

{#if shell.phone}
  <BottomSheet
    bind:open={() => open, setOpen}
    label={showing ? m.share_request_title({ name: nameOf(showing) }) : ''}
    testid="share-request-sheet"
  >
    <div class="px-4 pt-1 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {#if showing}{@render request(showing)}{/if}
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root bind:open={() => open, setOpen}>
    <Dialog.Content class="sm:max-w-[440px]" data-testid="share-request-sheet">
      <Dialog.Header class="sr-only">
        <Dialog.Title
          >{showing ? m.share_request_title({ name: nameOf(showing) }) : ''}</Dialog.Title
        >
      </Dialog.Header>
      {#if showing}{@render request(showing)}{/if}
    </Dialog.Content>
  </Dialog.Root>
{/if}
