<script lang="ts">
  import { WrongPassphraseError } from '@ensydo/core';
  import type { DeleteAccountError } from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { m } from '#lib/i18n.js';
  import { ReauthCancelled } from '#lib/reauth.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { SettingsGroup, SettingsRow, SettingsSelect } from './settings/index.js';

  /**
   * Settings › Sign-in & unlock › Delete account (task eZ25CUm9): what happens to each shared
   * list this user owns (handed to a member, the one in it longest by default, or deleted: the
   * server refuses unless each is decided on; 7Pck1ZTq), then
   * the password (or passphrase) and a typed word. The server deletes the rest
   * (apps/server/src/accounts.ts); this device forgets everything, as on logout.
   */
  const { data } = getWorkspace();
  let editing = $state(false);
  let busy = $state(false);
  let secret = $state('');
  let typed = $state('');
  let error = $state<string | null>(null);
  /** List ID → the member who takes it over, or '' to delete it */
  let picks = $state<Record<string, string>>({});
  /** Names of the shared lists this user owns, read from the local data when the form opens */
  let names = $state<Record<string, string>>({});

  const DELETE_FOR_ALL = '';
  const word = $derived(m.delete_account_word());
  const me = $derived(app.me?.id);

  /** Shared lists this user owns, with the people who could take them over. */
  const owned = $derived(
    app.spaces
      .filter((s) => s.kind === 'list' && s.role === 'owner' && s.members > 1)
      .map((s) => ({
        id: s.id,
        heirs: app.membersOf(s.id).filter((p) => p.id !== me && !p.agentOf),
      }))
      .filter((l) => l.heirs.length),
  );

  const pickOf = (l: (typeof owned)[number]) => picks[l.id] ?? l.heirs[0]!.id;

  async function open() {
    editing = true;
    error = null;
    // Who's in which list now: every shared list this user owns must be decided on.
    await app.syncNow().catch(() => undefined);
    const found: Record<string, string> = {};
    for (const l of owned) {
      const rec = await data.reader()?.storage.get(l.id);
      found[l.id] = (rec?.payload?.type === 'list' && rec.payload.fields.name) || m.untitled();
    }
    names = found;
  }

  function reset() {
    editing = false;
    secret = typed = '';
    picks = {};
    error = null;
  }

  const messages: Partial<Record<DeleteAccountError, () => string>> = {
    invalid_credentials: m.settings_password_wrong,
    too_many_attempts: m.login_too_many,
    last_admin: m.delete_account_last_admin,
    shared_lists: m.delete_account_lists_changed,
    unreachable: m.settings_offline,
  };

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (typed.trim().toLocaleUpperCase() !== word.toLocaleUpperCase()) {
      error = m.delete_account_type_wrong({ word });
      return;
    }
    busy = true;
    error = null;
    try {
      const lists = owned.map((l) => {
        const to = pickOf(l);
        return { list: l.id, to: to === DELETE_FOR_ALL ? null : to };
      });
      const failed = await app.deleteAccount(secret, lists);
      // The lists again, as they are now, with the message under them.
      if (failed === 'shared_lists') await open();
      if (failed) error = (messages[failed] ?? m.server_failed)();
    } catch (err) {
      error =
        err instanceof WrongPassphraseError
          ? m.settings_password_wrong()
          : err instanceof ReauthCancelled
            ? m.reauth_cancelled()
            : m.server_failed();
    } finally {
      busy = false;
    }
  }
</script>

<!-- Closed: one row, its button beside it; open: the form under the group's name. -->
<SettingsGroup
  title={editing ? m.delete_account() : undefined}
  desc={editing ? m.delete_account_desc() : undefined}
  testid="delete-account"
>
  {#if !editing}
    <SettingsRow label={m.delete_account()} desc={m.delete_account_desc()}>
      <Button
        variant="outline"
        size="sm"
        class="text-destructive shrink-0"
        onclick={open}
        aria-label={m.delete_account_start()}
        data-testid="delete-account-start">{m.local_delete_go()}</Button
      >
    </SettingsRow>
  {:else}
    <form class="contents" onsubmit={submit}>
      <SettingsRow>
        <p class="text-sm">{m.delete_account_what()}</p>
      </SettingsRow>
      {#each owned as l (l.id)}
        <SettingsRow
          label={names[l.id] ?? m.untitled()}
          desc={pickOf(l) === DELETE_FOR_ALL
            ? m.delete_account_list_deleted()
            : m.delete_account_list_kept()}
          testid="delete-account-list"
        >
          <SettingsSelect
            value={pickOf(l)}
            options={[
              ...l.heirs.map((p) => ({
                value: p.id,
                label: m.delete_account_hand_to({ name: app.nameOf(p.id, p.email) }),
              })),
              { value: DELETE_FOR_ALL, label: m.delete_account_delete_list() },
            ]}
            onchange={(v) => (picks = { ...picks, [l.id]: v })}
            testid="delete-account-pick"
          />
        </SettingsRow>
      {/each}
      <SettingsRow class="flex-col items-stretch gap-2">
        <Label for="delete-secret">{m.settings_password_current()}</Label>
        <Input
          id="delete-secret"
          type="password"
          autocomplete="current-password"
          bind:value={secret}
          disabled={busy}
          required
        />
      </SettingsRow>
      <SettingsRow class="flex-col items-stretch gap-2">
        <Label for="delete-word">{m.delete_account_type({ word })}</Label>
        <Input
          id="delete-word"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck={false}
          bind:value={typed}
          disabled={busy}
          required
        />
      </SettingsRow>
      <SettingsRow class="flex-col items-stretch gap-2">
        {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onclick={reset}
            >{m.action_cancel()}</Button
          >
          <Button
            type="submit"
            variant="destructive"
            disabled={busy || !secret || !typed}
            data-testid="delete-account-confirm">{m.delete_account_confirm()}</Button
          >
        </div>
      </SettingsRow>
    </form>
  {/if}
</SettingsGroup>
