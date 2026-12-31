<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { m } from '#lib/i18n.js';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import { cn } from '#lib/utils.js';
  import BottomSheet from '../BottomSheet.svelte';
  import FeedbackForm from './FeedbackForm.svelte';
  import { PHONE } from '#lib/breakpoints.js';

  /**
   * Send feedback (FeedbackForm) as a sheet on phones and a dialog on desktops, opened from the
   * account menu, Settings › Help or a banner's Tell us (sendFeedback.open). A fresh form each
   * time it opens.
   */
  const phone = new MediaQuery(PHONE, false);
  const close = () => sendFeedback.close();
  /** A screenshot is open to black parts out: the dialog grows to show it big */
  let editing = $state(false);
</script>

{#snippet form()}
  {#key sendFeedback.sheet.round}
    <FeedbackForm
      phone={phone.current}
      error={sendFeedback.sheet.error}
      bind:editing
      onclose={close}
    />
  {/key}
{/snippet}

{#if phone.current}
  <BottomSheet
    bind:open={() => sendFeedback.sheet.open, (o) => !o && close()}
    label={m.feedback_send()}
    testid="feedback-sheet"
  >
    <div class="flex min-h-0 flex-col pb-safe-bottom">
      {@render form()}
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root open={sendFeedback.sheet.open} onOpenChange={(o) => !o && close()}>
    <Dialog.Content
      class={cn(
        // transition-none: the dialog's duration with no property animated every change of size,
        // so it grew into the screenshot's shape over a few frames (and the picture with it).
        'max-h-dialog-full grid-rows-[auto_minmax(0,1fr)] transition-none',
        editing ? 'sm:max-w-[min(72rem,calc(100%-2rem))]' : 'sm:max-w-md',
      )}
      data-testid="feedback-sheet"
    >
      <Dialog.Header>
        <Dialog.Title>{m.feedback_send()}</Dialog.Title>
      </Dialog.Header>
      {@render form()}
    </Dialog.Content>
  </Dialog.Root>
{/if}
