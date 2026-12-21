<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { FeedbackInboxItem, FeedbackInboxStatus } from '@ensydo/kernel/protocol';
  import { app } from '#lib/app.svelte.js';
  import { timeAgo } from '#lib/devices.js';
  import { feedbackInbox } from '#lib/feedback-admin.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { SettingsBanner, SettingsGroup } from '../settings/index.js';
  import type { SettingsPageProps } from '../settings/sections.js';
  import FeedbackItem from './FeedbackItem.svelte';

  /**
   * Admin › Feedback (the admin's inbox, yXgpLgmS part 7): filters by state, one row
   * per thread with the start of its latest message, the sender's language, local or synced, its
   * age, and "Draft ready" where an agent wrote a reply draft (agents only draft, never send). A row opens the thread below the page (host.sub).
   */
  let { host }: SettingsPageProps = $props();

  const FILTERS: [FeedbackInboxStatus, () => string][] = [
    ['new', () => m.feedback_filter_new()],
    ['waiting', () => m.feedback_filter_waiting()],
    ['replied', () => m.feedback_filter_replied()],
    ['fixed', () => m.feedback_filter_fixed()],
    ['closed', () => m.feedback_filter_closed()],
  ];

  let items = $state<FeedbackInboxItem[] | null>(null);
  let failed = $state(false);
  let filter = $state<FeedbackInboxStatus>('new');
  let openId = $state<string | null>(null);
  const shown = $derived((items ?? []).filter((i) => i.status === filter));
  const count = (s: FeedbackInboxStatus) => (items ?? []).filter((i) => i.status === s).length;

  async function load() {
    try {
      items = await feedbackInbox();
      failed = false;
      // The dot on Settings and the avatar follows (it counts the new ones).
      if (app.me?.feedback) app.me.feedback.new = count('new');
    } catch {
      failed = true;
    }
  }
  $effect(() => {
    void load();
  });

  function open(id: string) {
    openId = id;
    host.sub = {
      title: m.feedback_item(),
      back: () => {
        openId = null;
        host.sub = null;
        void load();
      },
    };
  }
</script>

{#if host.sub && openId}
  <FeedbackItem id={openId} phone={host.phone} onchange={load} />
{:else}
  {#if failed}<SettingsBanner tone="danger">{m.feedback_failed()}</SettingsBanner>{/if}
  <!-- Wraps on phones too: a scrolling row hid Closed past the edge (tfmYbOwc). (p-1: room for the
       chips' focus rings.) -->
  <div
    class="-m-1 flex flex-wrap gap-2 p-1"
    role="radiogroup"
    aria-label={m.feedback_filter()}
    data-testid="inbox-filters"
  >
    {#each FILTERS as [id, name] (id)}
      {@const n = count(id)}
      <button
        type="button"
        role="radio"
        aria-checked={filter === id}
        class={cn(
          'rounded-pill focus-ring flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-sm ring-1',
          filter === id
            ? 'bg-foreground text-background ring-foreground font-medium'
            : 'bg-card ring-outline hover:bg-accent',
        )}
        onclick={() => (filter = id)}
        >{name()}{#if n}<span class="tabular-nums">{n}</span>{/if}</button
      >
    {/each}
  </div>

  <SettingsGroup testid="admin-inbox">
    {#if shown.length}
      <ul class="contents">
        {#each shown as item (item.id)}
          <li class="not-first:border-t">
            <button
              type="button"
              class="focus-ring-inset hover:bg-accent active:bg-accent flex min-h-13 w-full items-center gap-3 px-4 py-2.5 text-left"
              onclick={() => open(item.id)}
              data-testid="inbox-row"
            >
              <span class="flex min-w-0 flex-1 flex-col gap-1">
                <span class={cn('line-clamp-2 break-words', item.status === 'new' && 'font-medium')}
                  >{item.preview}</span
                >
                <span
                  class="text-muted-foreground text-meta flex flex-wrap items-center gap-x-2 gap-y-1"
                >
                  {#if item.draft}
                    <span
                      class="bg-primary/12 text-primary-text rounded-pill flex items-center gap-1 px-2 py-0.5 text-xs font-medium"
                      data-testid="draft-ready"
                      ><Bot class="size-3" />{m.feedback_draft_ready()}</span
                    >
                  {/if}
                  {#if item.status === 'fixed' && item.fixedIn}
                    <span
                      class="bg-success/10 text-success rounded-pill px-2 py-0.5 text-xs font-medium"
                      >{m.feedback_status_fixed({ version: item.fixedIn })}</span
                    >
                  {/if}
                  <span>{item.locale.toUpperCase()}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    >{item.mode === 'local'
                      ? m.feedback_local_short()
                      : m.feedback_synced_short()}</span
                  >
                  <span aria-hidden="true">·</span>
                  <span>{timeAgo(item.lastMessageAt)}</span>
                </span>
              </span>
              {#if item.status === 'new'}
                <span
                  class="bg-primary size-2.5 shrink-0 rounded-full"
                  aria-label={m.feedback_filter_new()}
                ></span>
              {/if}
              <ChevronRight class="text-muted-foreground size-4 shrink-0" />
            </button>
          </li>
        {/each}
      </ul>
    {:else if items}
      <p class="text-muted-foreground px-4 py-6 text-center text-sm">{m.feedback_inbox_empty()}</p>
    {/if}
  </SettingsGroup>
{/if}
