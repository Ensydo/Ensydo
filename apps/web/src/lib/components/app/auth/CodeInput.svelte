<script lang="ts">
  import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * A 6-digit code (an email's or an authenticator app's; nLGOWYoo): six large boxes over one real
   * input, so typing fills the next box, Backspace empties the last, and a paste or the phone's
   * one-time-code autofill fills all six. The full code submits the form by itself. Paste reads
   * the clipboard where the browser allows it (Firefox and Brave refuse: then it says so and
   * puts the cursor in the field). Backup codes use a plain field instead.
   */
  let {
    id,
    value = $bindable(''),
    disabled = false,
    autofocus = false,
    class: className,
    testid,
  }: {
    id: string;
    value?: string;
    disabled?: boolean;
    autofocus?: boolean;
    class?: string;
    testid?: string;
  } = $props();

  let input = $state<HTMLInputElement>();
  let focused = $state(false);
  /** Why Paste didn't fill it */
  let note = $state<string | null>(null);
  const boxes = $derived(Array.from({ length: 6 }, (_, i) => value[i] ?? ''));
  /** The box the next digit goes into (the last one once all are filled) */
  const at = $derived(Math.min(value.length, 5));

  /** Takes the digits of what was typed or pasted; six of them submit the form. */
  function take(typed: string) {
    const before = value;
    value = typed.replace(/\D/g, '').slice(0, 6);
    if (input && input.value !== value) input.value = value;
    note = null;
    toEnd();
    if (value.length === 6 && before !== value && !disabled)
      queueMicrotask(() => input?.form?.requestSubmit());
  }

  /** The cursor stays after the last digit: typing goes on from there, Backspace goes back. */
  function toEnd() {
    const end = input?.value.length ?? 0;
    if (input && document.activeElement === input) input.setSelectionRange(end, end);
  }

  async function paste() {
    note = null;
    try {
      const text = (await navigator.clipboard.readText()).replace(/\D/g, '');
      if (text.length < 6) {
        note = m.code_paste_none();
        input?.focus();
        return;
      }
      input?.focus();
      take(text);
    } catch {
      note = m.code_paste_blocked();
      input?.focus();
    }
  }

  // Once it can take typing (it often appears while the form is still busy).
  $effect(() => {
    if (autofocus && !disabled) input?.focus();
  });
</script>

<div class={cn('flex flex-col gap-1.5', className)}>
  <div class="relative flex w-full max-w-88 items-center gap-1.5 self-start sm:gap-2">
    {#each boxes as digit, i (i)}
      <div
        class={cn(
          'bg-background ring-outline flex h-14 min-w-0 flex-1 items-center justify-center rounded-lg font-mono text-2xl font-semibold ring-1 transition-shadow',
          i === 3 && 'ms-2 sm:ms-3',
          focused && i === at && 'ring-ring ring-2',
          disabled && 'opacity-50',
        )}
        aria-hidden="true"
        data-testid={testid ? `${testid}-box` : undefined}
      >
        {#if digit}{digit}{:else if focused && i === at}<span
            class="bg-foreground h-7 w-0.5 animate-pulse"
          ></span>{/if}
      </div>
    {/each}
    <!-- The real field, over the boxes: autofill, paste, the number pad and screen readers use it. -->
    <input
      bind:this={input}
      {id}
      class="absolute inset-0 size-full cursor-text bg-transparent text-base text-transparent caret-transparent outline-none selection:bg-transparent"
      inputmode="numeric"
      autocomplete="one-time-code"
      pattern="[0-9]*"
      maxlength={6}
      {value}
      {disabled}
      required
      data-testid={testid}
      oninput={(e) => take(e.currentTarget.value)}
      onpaste={(e) => {
        const text = e.clipboardData?.getData('text') ?? '';
        if (!text) return;
        e.preventDefault();
        take(text);
      }}
      onfocus={() => {
        focused = true;
        toEnd();
      }}
      onblur={() => (focused = false)}
      onclick={toEnd}
      onkeyup={toEnd}
    />
  </div>
  <div class="flex min-h-8 items-center gap-2">
    <Button
      type="button"
      variant="ghost"
      size="sm"
      class="-ms-2"
      {disabled}
      onclick={() => void paste()}
      data-testid={testid ? `${testid}-paste` : undefined}
    >
      <ClipboardPaste />{m.code_paste()}
    </Button>
    {#if note}<p class="text-muted-foreground text-xs" role="status">{note}</p>{/if}
  </div>
</div>
