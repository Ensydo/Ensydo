<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { aiStore } from '#lib/ai/ask.svelte.js';
  import { provider } from '#lib/ai/providers.js';
  import type { SentEntry } from '#lib/ai/store.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { SettingsGroup, SettingsRow } from './index.js';

  /**
   * Settings › Assist › What was sent (cNWkU9Bm): every request Ask sent in the last 30 days, from
   * the sealed log on this device (lib/ai/store.ts): when, where, the question, how many tasks,
   * and on a tap the whole request as sent (the key is never in it).
   */
  let entries = $state.raw<SentEntry[]>([]);
  let shown = $state<string | null>(null);

  $effect(() => {
    let gone = false;
    void aiStore()
      .then((s) => s?.sent() ?? [])
      .then((e) => {
        if (!gone) entries = e;
      });
    return () => {
      gone = true;
    };
  });

  const question = (e: SentEntry) =>
    e.request.messages.findLast((x) => x.role === 'user')?.content ?? '';
  /** Tasks in the request: its lines that start with a task ref */
  const taskCount = (e: SentEntry) => e.request.system.match(/^t\d+: /gm)?.length ?? 0;
  const when = (at: number) =>
    new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  async function clear() {
    await (await aiStore())?.clearSent();
    entries = [];
  }
</script>

<SettingsGroup title={m.ai_sent()} desc={m.ai_sent_desc()} testid="ai-sent">
  {#if !entries.length}
    <SettingsRow label={m.ai_sent_none()} testid="ai-sent-none" />
  {:else}
    <ul class="contents">
      {#each entries as e (e.id)}
        <SettingsRow el="li" testid="ai-sent-entry">
          <div class="flex w-full min-w-0 flex-col gap-1">
            <button
              type="button"
              class="focus-ring rounded-control flex w-full min-w-0 items-start gap-2 text-start"
              aria-expanded={shown === e.id}
              aria-label={m.ai_sent_show()}
              onclick={() => (shown = shown === e.id ? null : e.id)}
            >
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-sm" data-testid="ai-sent-question">{question(e)}</span>
                <span class="text-muted-foreground text-meta"
                  >{[
                    when(e.at),
                    `${provider(e.provider).name} · ${e.model}`,
                    m.ai_sent_tasks({ count: taskCount(e) }),
                  ].join(' · ')}</span
                >
              </span>
              <ChevronDown
                class={cn(
                  'text-muted-foreground mt-0.5 size-4 shrink-0 transition-transform',
                  shown === e.id && 'rotate-180',
                )}
              />
            </button>
            {#if shown === e.id}
              <pre
                class="bg-fill-quiet rounded-control text-meta max-h-72 overflow-auto p-3 font-mono break-words whitespace-pre-wrap"
                data-testid="ai-sent-request">{e.request.system}

{e.request.messages.map((x) => `${x.role}: ${x.content}`).join('\n\n')}</pre>
            {/if}
          </div>
        </SettingsRow>
      {/each}
    </ul>
    <SettingsRow>
      <Button
        variant="ghost"
        size="sm"
        class="text-muted-foreground"
        data-testid="ai-sent-clear"
        onclick={() => void clear()}>{m.ai_sent_clear()}</Button
      >
    </SettingsRow>
  {/if}
</SettingsGroup>
