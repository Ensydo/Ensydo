<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import type { PasswordError } from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { m } from '#lib/i18n.js';
  import SettingsFold from './settings/SettingsFold.svelte';

  /**
   * Settings › Sign-in › Password, a row of SignInGroup: Change opens the form in place. The
   * password also unlocks the data, so its key is re-wrapped and saved with it; the server logs
   * out the user's other devices.
   */
  let editing = $state(false);
  let busy = $state(false);
  /** Just changed: said under the button, until it's pressed again. */
  let changed = $state(false);
  let current = $state('');
  let password = $state('');
  let confirm = $state('');
  let error = $state<string | null>(null);

  const messages: Partial<Record<PasswordError, () => string>> = {
    invalid_credentials: m.settings_password_wrong,
    too_many_attempts: m.login_too_many,
    unreachable: m.settings_offline,
  };

  function reset() {
    editing = false;
    current = password = confirm = '';
    error = null;
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (password !== confirm) {
      error = m.login_password_mismatch();
      return;
    }
    busy = true;
    error = null;
    try {
      const failed = await app.changePassword(current, password);
      if (failed) {
        error = (messages[failed] ?? m.login_failed)();
        return;
      }
      reset();
      changed = true;
    } finally {
      busy = false;
    }
  }
</script>

<SettingsFold
  label={m.settings_account()}
  desc={m.settings_password_desc()}
  open={editing}
  testid="password-row"
>
  {#snippet details()}
    {#if changed && !editing}
      <span class="text-muted-foreground flex items-center gap-1.5 text-meta" role="status">
        <Check class="size-3.5 text-success" />{m.settings_password_changed()}
      </span>
    {/if}
  {/snippet}
  {#snippet action()}
    <Button
      size="sm"
      variant="outline"
      onclick={() => {
        changed = false;
        editing = true;
      }}
      data-testid="password-change-open">{m.action_change()}</Button
    >
  {/snippet}
  <form class="flex flex-col gap-3" onsubmit={submit}>
    <div class="flex flex-col gap-2">
      <Label for="current-password">{m.settings_password_current()}</Label>
      <Input
        id="current-password"
        type="password"
        autocomplete="current-password"
        bind:value={current}
        disabled={busy}
        required
      />
    </div>
    <div class="flex flex-col gap-2">
      <Label for="new-password">{m.settings_password_new()}</Label>
      <Input
        id="new-password"
        type="password"
        autocomplete="new-password"
        minlength={8}
        bind:value={password}
        disabled={busy}
        required
      />
      <p class="text-muted-foreground text-xs">{m.login_password_hint()}</p>
    </div>
    <div class="flex flex-col gap-2">
      <Label for="repeat-password">{m.login_password_repeat()}</Label>
      <Input
        id="repeat-password"
        type="password"
        autocomplete="new-password"
        bind:value={confirm}
        disabled={busy}
        required
      />
    </div>
    {#if error}
      <p class="text-destructive text-sm" role="alert">{error}</p>
    {/if}
    <div class="flex justify-end gap-2">
      <Button type="button" variant="ghost" disabled={busy} onclick={reset}>
        {m.action_cancel()}
      </Button>
      <Button type="submit" disabled={busy}>{m.settings_change_password()}</Button>
    </div>
  </form>
</SettingsFold>
