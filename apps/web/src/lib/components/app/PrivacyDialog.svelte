<script lang="ts">
  import { m } from '#lib/i18n.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import PrivacyNote from './PrivacyNote.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { PHONE } from '#lib/breakpoints.js';

  /**
   * The privacy note over the screen it was opened from (the login screen, sign-up and Settings ›
   * Privacy & security): the app stays where it was. There's no page of it: Ensydo's own policy is
   * https://ensydo.com/privacy (apps/site), this is the per-server notice (ySnjDHzo).
   */
  let { open = $bindable(false), server = '' }: { open?: boolean; server?: string } = $props();

  /** A phone (shell.phone's width; the login screen has no shell): a sheet, half open first */
  const phone = new MediaQuery(PHONE, false);
  let content = $state<HTMLElement | null>(null);
</script>

{#if phone.current}
  <BottomSheet bind:open detents label={m.privacy_title()} testid="privacy-dialog">
    <div
      class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-safe-or-4"
      data-sheet-scroll
      {@attach scrollFade}
    >
      <span class="text-base font-semibold">{m.privacy_title()}</span>
      <PrivacyNote {server} />
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root bind:open>
    <!-- Not the first link focused (the operator's address):
         that scrolled the dialog down as it opened. The dialog itself takes the focus. -->
    <Dialog.Content
      bind:ref={content}
      tabindex={-1}
      class="max-h-dialog overflow-y-auto sm:max-w-3xl"
      data-testid="privacy-dialog"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        content?.focus({ preventScroll: true });
      }}
    >
      <Dialog.Header>
        <Dialog.Title>{m.privacy_title()}</Dialog.Title>
      </Dialog.Header>
      <PrivacyNote {server} />
    </Dialog.Content>
  </Dialog.Root>
{/if}
