<script lang="ts">
  import MessageSquareText from '@lucide/svelte/icons/message-square-text';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import FeedbackThread from '../feedback/FeedbackThread.svelte';
  import YourFeedback from '../feedback/YourFeedback.svelte';
  import type { SettingsPageProps } from './sections.js';

  /**
   * Settings › Feedback, next to Help (feedback was hard to find): Send
   * feedback, then your threads and the team's replies (ouzTWmji), a thread opening below the page.
   */
  let { host }: SettingsPageProps = $props();

  /** The feedback thread open below the page (host.sub) */
  let threadId = $state<string | null>(null);
  const thread = $derived(
    host.sub && threadId ? sendFeedback.threads.find((t) => t.id === threadId) : undefined,
  );
  function openThread(id: string) {
    threadId = id;
    host.sub = {
      title: m.feedback_yours(),
      back: () => {
        threadId = null;
        host.sub = null;
      },
    };
    void sendFeedback.refresh(0);
  }
  // Open: what the team answered since (at most once a minute, only while a thread is open).
  $effect(() => {
    if (host.open) void sendFeedback.refresh(60_000);
  });
</script>

{#if thread}
  <FeedbackThread {thread} phone={host.phone} />
{:else}
  <section
    class="bg-card ring-outline rounded-page flex items-center gap-4 p-5 ring-1 max-sm:flex-col max-sm:items-stretch"
    data-testid="help-feedback"
  >
    <div class="flex min-w-0 flex-1 items-start gap-4">
      <span
        class="bg-primary/12 text-primary-text flex size-11 shrink-0 items-center justify-center rounded-xl"
        ><MessageSquareText class="size-5.5" /></span
      >
      <div class="flex min-w-0 flex-col gap-1">
        <h4 class="text-base font-semibold">{m.feedback_send()}</h4>
        <p class="text-muted-foreground text-sm">{m.feedback_card_desc()}</p>
      </div>
    </div>
    <Button class="shrink-0" data-testid="help-feedback-write" onclick={() => sendFeedback.open()}
      >{m.feedback_card_go()}</Button
    >
  </section>
  <YourFeedback onopen={openThread} />
{/if}
