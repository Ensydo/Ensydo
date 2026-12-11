<script lang="ts">
  import { m } from '#lib/i18n.js';
  import type { ThreadStatus } from '#lib/send-feedback.svelte.js';
  import { cn } from '#lib/utils.js';

  /** A thread's state as its sender sees it: Waiting to send, Not sent, Sent, Replied, Fixed in 1.x */
  let { status, fixedIn }: { status: ThreadStatus; fixedIn: string | null } = $props();
  const label = $derived(
    status === 'waiting'
      ? m.feedback_status_waiting()
      : status === 'failed'
        ? m.feedback_status_failed()
        : status === 'sent'
          ? m.feedback_status_sent()
          : status === 'replied'
            ? m.feedback_status_replied()
            : m.feedback_status_fixed({ version: fixedIn ?? '' }),
  );
</script>

<span
  class={cn(
    'rounded-pill px-2 py-0.5 text-xs font-medium',
    status === 'fixed'
      ? 'bg-success/10 text-success'
      : status === 'replied'
        ? 'bg-primary/12 text-primary-text'
        : status === 'failed'
          ? 'bg-destructive/10 text-destructive'
          : 'bg-fill-quiet text-muted-foreground',
  )}
  data-testid="feedback-status">{label}</span
>
