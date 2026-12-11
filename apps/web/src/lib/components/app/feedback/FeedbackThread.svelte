<script lang="ts">
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import { untrack } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Textarea } from '#lib/components/ui/textarea/index.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { sendFeedback, type Thread } from '#lib/send-feedback.svelte.js';
  import { cn } from '#lib/utils.js';
  import FeedbackStatus from './FeedbackStatus.svelte';

  /**
   * One of your feedback threads (Settings › Feedback): its state on top, the
   * messages (yours on the right, the team's on the left), and a field to answer. Opening it
   * marks the team's reply as seen.
   */
  let { thread, phone }: { thread: Thread; phone: boolean } = $props();
  let reply = $state('');

  // Seen while it's open, a reply that comes in meanwhile too.
  $effect(() => {
    const id = thread.id;
    void thread.messages.length;
    untrack(() => sendFeedback.markSeen(id));
  });

  const when = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );
</script>

<div class="flex flex-col gap-4" data-testid="feedback-thread">
  <div class="flex items-center gap-2 max-sm:px-4">
    <FeedbackStatus status={thread.status} fixedIn={thread.fixedIn} />
    <span class="text-muted-foreground text-meta"
      >{m.feedback_started({ when: when(thread.createdAt) })}</span
    >
  </div>
  <ol class="flex flex-col gap-3">
    {#each thread.messages as msg (msg.id)}
      <li
        class={cn('flex flex-col gap-1', msg.team ? 'items-start pe-10' : 'items-end ps-10')}
        data-testid={msg.team ? 'feedback-team-message' : 'feedback-my-message'}
      >
        <span class="text-muted-foreground px-1 text-xs">
          {msg.team ? m.feedback_team() : m.feedback_you()} · {msg.waiting
            ? m.feedback_status_waiting()
            : when(msg.at)}
        </span>
        <div
          class={cn(
            'rounded-surface px-3.5 py-2.5 break-words whitespace-pre-line',
            phone ? 'text-row' : 'text-sm',
            msg.team ? 'bg-card ring-outline ring-1' : 'bg-primary/12',
          )}
        >
          {msg.text}
        </div>
        {#if msg.screenshot || msg.error}
          <span class="text-muted-foreground flex items-center gap-1 px-1 text-xs">
            <Paperclip class="size-3" />{[
              msg.screenshot && m.feedback_screenshot(),
              msg.error && m.feedback_attached_error(),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        {/if}
      </li>
    {/each}
  </ol>
  <form
    class="bg-card ring-outline rounded-surface flex flex-col gap-2 p-2 ring-1"
    onsubmit={(e) => {
      e.preventDefault();
      const text = reply.trim();
      if (!text) return;
      reply = '';
      void sendFeedback.answer(thread.id, text);
    }}
  >
    <Textarea
      bind:value={reply}
      rows={2}
      class={cn(
        'min-h-12 resize-none border-0 bg-transparent! [--focus-color:transparent]',
        phone && 'text-base',
      )}
      placeholder={m.feedback_answer()}
      aria-label={m.feedback_answer()}
      maxlength={8000}
      data-testid="feedback-answer"
    />
    <Button
      type="submit"
      size={phone ? 'lg' : 'sm'}
      class="self-end"
      disabled={!reply.trim()}
      data-testid="feedback-answer-send">{m.feedback_send_go()}</Button
    >
  </form>
</div>
