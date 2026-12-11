<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { m } from '#lib/i18n.js';
  import { desktop } from '#lib/native/desktop.js';
  import { quickAddUser, saveQuickAdd } from '#lib/native/desktop-quick-add.js';
  import { reportError } from '#lib/report.js';

  /**
   * The desktop app's quick-add window (/quick-add): one title field, always the Inbox, the app's
   * quick-add parser (dates, `~list`, `#tag`, `!priority`), Enter saves, Escape closes. As
   * Android's quick add (docs/architecture.md), minus the mic. The window is only hidden between
   * uses, so a draft stays when it's clicked away; Escape drops it.
   */

  let title = $state('');
  let saving = $state(false);
  let failed = $state(false);
  let user = $state(quickAddUser());
  let field = $state<HTMLInputElement | null>(null);

  const focus = () => requestAnimationFrame(() => field?.focus());

  onMount(() => {
    document.title = m.desktop_quick_add_title();
    focus();
    desktop?.onQuickAddOpen(() => {
      // Signed in or got started since the window was last open.
      user = quickAddUser();
      failed = false;
      focus();
    });
  });

  async function save() {
    const text = title.trim();
    if (!text || saving) return;
    saving = true;
    failed = false;
    try {
      if ((await saveQuickAdd(text)) === 'no user') user = null;
      else {
        title = '';
        await desktop?.closeQuickAdd();
      }
    } catch (err) {
      failed = true;
      reportError('desktop quick add', err);
    } finally {
      saving = false;
    }
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      title = '';
      failed = false;
      void desktop?.closeQuickAdd();
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void save();
    }
  }
</script>

<svelte:window onkeydown={(e) => !user && e.key === 'Escape' && desktop?.closeQuickAdd()} />

<main
  class="bg-background text-foreground flex h-dvh flex-col justify-center gap-1.5 border px-3 py-2"
  data-testid="desktop-quick-add"
>
  {#if user}
    <Input
      bind:ref={field}
      bind:value={title}
      onkeydown={keydown}
      placeholder={m.desktop_quick_add_placeholder()}
      aria-label={m.desktop_quick_add_title()}
      autocomplete="off"
      disabled={saving}
      class="h-control-lg text-base"
      data-testid="desktop-quick-add-field"
    />
    {#if failed}
      <p class="text-destructive truncate px-1 text-xs" role="alert">
        {m.desktop_quick_add_failed()}
      </p>
    {:else}
      <p class="text-muted-foreground truncate px-1 text-xs">{m.desktop_quick_add_hint()}</p>
    {/if}
  {:else}
    <div class="flex items-center gap-3">
      <p class="text-muted-foreground min-w-0 flex-1 text-sm">{m.desktop_quick_add_no_user()}</p>
      <Button
        onclick={() => {
          void desktop?.showApp();
          void desktop?.closeQuickAdd();
        }}>{m.desktop_quick_add_open()}</Button
      >
    </div>
  {/if}
</main>
