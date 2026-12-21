<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { failed, feedback, isProblem } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { redact } from '@ensydo/kernel/redact';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import { noticeMotion } from '#lib/motion.svelte.js';
  import Banner from './Banner.svelte';

  /**
   * What didn't work and needs the user (feedback.svelte.ts): a banner under the page header (Banner,
   * the islands' material), until it's closed or its action fixes it. Never gone by itself. Rarely an
   * offer instead (`tone: 'offer'`, e.g. add a passkey; one at a time, `feedback.banners`): its disc in
   * the accent, not red. A problem
   * offers Tell us: Send feedback with the problem attached (not pasted into the text; ouzTWmji);
   * not where the account stands (`account`, the plan's banners). What failed
   * shows on the crash card instead (CrashCard, `failed`).
   */
  const shown = $derived(feedback.banners.filter((n) => !failed(n)));
  const told = (n: (typeof feedback.notices)[number]) =>
    redact([n.message, n.detail].filter(Boolean).join(' · ')).slice(0, 2000);
</script>

{#each shown as n (n.key)}
  <div
    role={n.tone === 'offer' ? 'status' : 'alert'}
    class="below-title px-2 pb-2 md:ps-[calc(var(--gs,var(--g,0rem))+1rem+var(--sb,0px))] md:pe-[calc(var(--ge,var(--g,0rem))+1rem+var(--sb,0px)+var(--r,0px))]"
    in:noticeMotion
    out:noticeMotion
    data-notice
    data-testid="notice"
  >
    {#snippet act()}
      {#if n.action}
        <Button
          class="rounded-full px-3.5 text-sm font-semibold"
          variant={n.tone === 'offer' || n.update ? 'default' : 'destructive'}
          onclick={() => {
            feedback.clear(n.key);
            void n.action!.run();
          }}>{n.action.label}</Button
        >
      {/if}
      {#each n.more ?? [] as b (b.label)}
        <Button
          class={[
            'rounded-full px-3.5 text-sm',
            b.faint ? 'text-muted-foreground hover:text-foreground font-normal' : 'font-semibold',
          ]}
          variant={b.faint ? 'ghost' : 'secondary'}
          data-testid={b.testid}
          onclick={() => {
            feedback.clear(n.key);
            void b.run();
          }}>{b.label}</Button
        >
      {/each}
      {#if isProblem(n)}
        <Button
          class="rounded-full px-3.5 text-sm font-semibold"
          variant="secondary"
          data-testid="notice-tell-us"
          onclick={() => sendFeedback.open(told(n))}>{m.notice_tell_us()}</Button
        >
      {/if}
    {/snippet}
    <Banner
      tone={n.tone === 'offer' ? 'offer' : 'problem'}
      icon={n.icon}
      title={n.message}
      detail={n.detail}
      actions={n.action || isProblem(n) ? act : undefined}
      onclose={() => {
        feedback.clear(n.key);
        n.onclose?.();
      }}
    />
  </div>
{/each}
