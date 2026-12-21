<script lang="ts">
  import { copyText } from '#lib/copy.svelte.js';
  import { SettingsAction, SettingsGroup, SettingsRow } from './settings/index.js';
  import { app } from '#lib/app.svelte.js';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import { API_KEY_NAME_MAX, type ApiKey } from '@ensydo/kernel';
  import { AgentKeys, apiKeys, type KeyStore } from '#lib/api-keys.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { timeAgo } from '#lib/devices.js';
  import { m } from '#lib/i18n.js';
  import { confirmedFirst, ReauthCancelled, withReauth } from '#lib/reauth.svelte.js';

  /**
   * Settings → External access → API keys (docs/decisions.md): keys that sign in as the
   * user, for scripts. A new key is shown once; revoking signs out everything made with it. A new
   * key needs a fresh sign-in: asked before its name, so nothing typed is lost.
   *
   * With `keys` an agent's ([`AgentKeys`], under the agent in Settings → External access): each
   * machine logs in with the key as the agent, with a login of its own.
   */
  let {
    keys = apiKeys,
    agent,
  }: {
    keys?: KeyStore;
    /** The agent whose keys these are (with `keys` its AgentKeys) */
    agent?: { name: string };
  } = $props();
  let error = $state<string | null>(null);
  let busy = $state(false);
  let adding = $state(false);
  let name = $state('');
  let revoking = $state<ApiKey | null>(null);
  /** The new key's login command, on screen until Done: it can't be had again. */
  let shown = $state<string | null>(null);
  let copied = $state(false);

  const list = $derived(keys.list);
  const agentName = $derived(agent ? agent.name || m.agents_unnamed() : '');
  const label = (k: ApiKey) => k.name || (agent ? m.agent_keys_unnamed() : m.api_keys_unnamed());
  /** For an agent's key: the command each machine runs (the key from its secrets) */
  const login = $derived(keys instanceof AgentKeys ? keys.login() : null);

  async function run(fn: () => Promise<void>) {
    error = null;
    busy = true;
    try {
      await fn();
    } catch (err) {
      error =
        err instanceof ReauthCancelled
          ? m.reauth_cancelled()
          : err instanceof Error && err.message === 'too_many_api_keys'
            ? agent
              ? m.agent_keys_too_many()
              : m.api_keys_too_many()
            : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  function add(e: SubmitEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    void run(async () => {
      const key = await withReauth(() => keys.add(n));
      shown = keys.command(key);
      copied = false;
      name = '';
      adding = false;
    });
  }

  async function startAdding() {
    error = null;
    busy = true;
    try {
      if (await confirmedFirst()) adding = true;
      else error = m.reauth_cancelled();
    } finally {
      busy = false;
    }
  }

  async function copy() {
    if (!shown) return;
    await copyText(shown);
    copied = true;
  }

  $effect(() => {
    keys.load().catch(() => {
      error = agent ? m.agent_keys_load_failed() : m.api_keys_load_failed();
    });
  });
</script>

<SettingsGroup
  title={agent ? m.agent_keys_title({ name: agentName }) : m.api_keys_title()}
  desc={agent ? m.agent_keys_desc({ name: agentName }) : m.api_keys_desc()}
  id={agent ? 'agent-keys-title' : 'api-keys-title'}
  testid={agent ? 'agent-keys' : 'api-keys'}
  note={!agent && app.me?.admin && app.me?.feedback ? m.api_keys_no_feedback() : undefined}
>
  {#if error}
    <SettingsRow><p class="text-destructive text-sm" role="alert">{error}</p></SettingsRow>
  {/if}
  {#if shown}
    <SettingsRow class="gap-2" testid="api-key-new">
      <p class="text-sm">{agent ? m.agent_keys_shown_once() : m.api_keys_shown_once()}</p>
      <div class="flex items-start gap-2">
        <code
          class="bg-muted min-w-0 flex-1 rounded px-2 py-1.5 font-mono text-xs break-all select-all"
          data-testid="api-key-command">{shown}</code
        >
        <Button variant="outline" size="icon-sm" aria-label={m.action_copy()} onclick={copy}>
          {#if copied}<Check />{:else}<Copy />{/if}
        </Button>
      </div>
      {#if login}
        <p class="text-sm">{m.agent_keys_login()}</p>
        <code
          class="bg-muted rounded px-2 py-1.5 font-mono text-xs break-all select-all"
          data-testid="agent-key-login">{login}</code
        >
      {/if}
      <p class="text-muted-foreground text-xs">
        {agent ? m.agent_keys_secret({ name: agentName }) : m.api_keys_secret()}
      </p>
      <Button variant="outline" size="sm" class="self-end" onclick={() => (shown = null)}>
        {m.api_keys_done()}
      </Button>
    </SettingsRow>
  {/if}
  {#if list}
    {#if list.length}
      <ul class="contents">
        {#each list as k (k.id)}
          <li class="flex min-h-13 items-center gap-3 px-4 py-2.5 row-rule" data-testid="api-key">
            <span
              class="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-control"
              ><KeyRound class="size-4.5" aria-hidden="true" /></span
            >
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium">{label(k)}</div>
              <div class="text-muted-foreground truncate text-xs">
                {k.lastUsedAt
                  ? m.api_keys_used({
                      created: timeAgo(k.createdAt),
                      used: timeAgo(k.lastUsedAt),
                    })
                  : m.api_keys_never_used({ created: timeAgo(k.createdAt) })}
              </div>
            </div>
            <Button
              variant="ghost"
              class="text-destructive hover:text-destructive shrink-0"
              disabled={busy}
              onclick={() => (revoking = k)}
            >
              {m.api_keys_revoke()}
            </Button>
          </li>
        {/each}
      </ul>
    {:else}
      <SettingsRow
        ><p class="text-muted-foreground text-sm">
          {agent ? m.agent_keys_none() : m.api_keys_none()}
        </p></SettingsRow
      >
    {/if}
  {:else if !error}
    <SettingsRow><p class="text-muted-foreground text-sm">{m.loading()}</p></SettingsRow>
  {/if}
  {#if adding}
    <SettingsRow>
      <form class="flex gap-2" onsubmit={add}>
        <Input
          placeholder={agent ? m.agent_keys_name_placeholder() : m.api_keys_name_placeholder()}
          aria-label={m.api_keys_name()}
          bind:value={name}
          maxlength={API_KEY_NAME_MAX}
          disabled={busy}
          autocomplete="off"
        />
        <Button type="submit" disabled={busy || !name.trim()}>{m.api_keys_create()}</Button>
      </form>
    </SettingsRow>
  {:else if list}
    <SettingsAction disabled={busy} onclick={() => void startAdding()}>
      {agent ? m.agent_keys_add() : m.api_keys_add()}
    </SettingsAction>
  {/if}
</SettingsGroup>

<AlertDialog.Root
  open={revoking !== null}
  onOpenChange={(open) => {
    if (!open) revoking = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title
        >{m.api_keys_revoke_title({ name: revoking ? label(revoking) : '' })}</AlertDialog.Title
      >
      <AlertDialog.Description>{m.api_keys_revoke_desc()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="destructive"
        onclick={() => {
          const k = revoking;
          revoking = null;
          if (k) void run(() => keys.revoke(k.id));
        }}
      >
        {m.api_keys_revoke()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
