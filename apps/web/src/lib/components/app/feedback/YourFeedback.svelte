<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { intlLocale, m } from '#lib/i18n.js';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import { cn } from '#lib/utils.js';
  import { SettingsGroup } from '../settings/index.js';
  import FeedbackStatus from './FeedbackStatus.svelte';

  /**
   * Settings › Feedback, once something was sent: one row per thread with its state,
   * a dot on one with a reply not seen yet.
   */
  let { onopen }: { onopen: (id: string) => void } = $props();

  const day = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(), { dateStyle: 'medium' }).format(new Date(iso));
  const isNew = (t: (typeof sendFeedback.threads)[number]) => sendFeedback.isUnread(t.id);
</script>

{#if sendFeedback.threads.length}
  <SettingsGroup title={m.feedback_yours()} id="your-feedback" testid="your-feedback">
    <ul class="contents">
      {#each sendFeedback.threads as t (t.id)}
        {@const unread = isNew(t)}
        <li class="not-first:border-t">
          <button
            type="button"
            class="focus-ring-inset hover:bg-accent active:bg-accent flex min-h-13 w-full items-center gap-3 px-4 py-2.5 text-left"
            onclick={() => onopen(t.id)}
            data-testid="feedback-thread-row"
          >
            <span class="flex min-w-0 flex-1 flex-col gap-1">
              <span class={cn('truncate', unread && 'font-medium')}>{t.messages[0]?.text}</span>
              <span class="text-muted-foreground text-meta flex items-center gap-2">
                <FeedbackStatus status={t.status} fixedIn={t.fixedIn} />{day(
                  t.messages.at(-1)?.at ?? t.createdAt,
                )}
              </span>
            </span>
            {#if unread}
              <span
                class="bg-primary size-2.5 shrink-0 rounded-full"
                aria-label={m.feedback_new_reply()}
                data-testid="feedback-unread"
              ></span>
            {/if}
            <ChevronRight class="text-muted-foreground size-4 shrink-0" />
          </button>
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
