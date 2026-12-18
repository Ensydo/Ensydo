<script lang="ts">
  import { copyText } from '#lib/copy.svelte.js';
  import { SettingsAction, SettingsGroup, SettingsRow } from './settings/index.js';
  import Bot from '@lucide/svelte/icons/bot';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import { agents, type Agent } from '#lib/agents.svelte.js';
  import { AgentKeys } from '#lib/api-keys.svelte.js';
  import ApiKeyList from './ApiKeyList.svelte';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { app } from '#lib/app.svelte.js';
  import { setAgentFeedback } from '#lib/feedback-admin.js';
  import { deviceLabel, timeAgo } from '#lib/devices.js';
  import { m } from '#lib/i18n.js';
  import { confirmedFirst, ReauthCancelled, withReauth } from '#lib/reauth.svelte.js';

  /**
   * Settings → External access (docs/decisions.md, "Agents"): the user's agents, adding one, connecting it
   * with a one-time code, signing it out and removing it. Adding one and a new code need a fresh
   * sign-in: asked before the name, so nothing typed is lost.
   */
  let error = $state<string | null>(null);
  let busy = $state(false);
  let adding = $state(false);
  let name = $state('');
  let removing = $state<Agent | null>(null);
  /** The agent whose name is being edited, and the new name */
  let renaming = $state<{ id: string; name: string } | null>(null);
  /** The code on screen, for one agent; waits until the agent pairs. */
  let pairing = $state<{
    id: string;
    command: string;
    expiresAt: string;
    sessions: number;
  } | null>(null);
  let copied = $state(false);
  /** Shown once an agent paired with the code on screen */
  let connected = $state<string | null>(null);
  /** The agent whose keys are open below the list (reusable logins, oWEeDNxJ) */
  let keysFor = $state<{ agent: Agent; keys: AgentKeys } | null>(null);

  const list = $derived(agents.list);
  /**
   * An admin of a server that takes feedback may let an agent read it and write reply drafts,
   * never send them.
   */
  const feedbackAdmin = $derived(!!app.me?.admin && !!app.me?.feedback);

  async function load() {
    try {
      await agents.load();
    } catch {
      error = m.agents_load_failed();
    }
  }

  async function run(fn: () => Promise<void>) {
    error = null;
    busy = true;
    try {
      await fn();
    } catch (err) {
      error =
        err instanceof ReauthCancelled
          ? m.reauth_cancelled()
          : err instanceof Error && err.message === 'too_many_agents'
            ? m.agents_too_many()
            : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  const connect = (a: Pick<Agent, 'id' | 'sessions'>) =>
    run(async () => {
      connected = null;
      const { code, expiresAt } = await withReauth(() => agents.connect(a.id));
      pairing = { id: a.id, command: agents.command(code), expiresAt, sessions: a.sessions.length };
      copied = false;
    });

  function add(e: SubmitEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    void run(async () => {
      const id = await withReauth(() => agents.add(n));
      name = '';
      adding = false;
      await connect({ id, sessions: [] });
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

  /** The name only lives in the user's own data (the agent keeps its profile name). */
  function rename(e: SubmitEvent) {
    e.preventDefault();
    const r = renaming;
    const n = r?.name.trim();
    if (!r || !n) return;
    void run(async () => {
      await agents.rename(r.id, n);
      renaming = null;
    });
  }

  async function copy() {
    if (!pairing) return;
    await copyText(pairing.command);
    copied = true;
  }

  function stopPairing() {
    if (pairing) void agents.cancel(pairing.id).catch(() => {});
    pairing = null;
  }

  // While a code is shown: is the agent there yet? Every 3 s, until it pairs or the code expires.
  $effect(() => {
    const p = pairing;
    if (!p) return;
    const timer = setInterval(() => {
      if (Date.parse(p.expiresAt) < Date.now()) {
        pairing = null;
        error = m.agents_code_expired();
        return;
      }
      void agents
        .load()
        .then((all) => {
          const a = all.find((x) => x.id === p.id);
          if (pairing === p && a && a.sessions.length > p.sessions && !a.pairingExpiresAt) {
            connected = a.name;
            pairing = null;
          }
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    void load();
  });
</script>

{#if error}
  <p class="text-destructive px-4 text-sm" role="alert">{error}</p>
{:else if connected}
  <p class="px-4 text-sm" role="status">{m.agents_connected({ name: connected })}</p>
{/if}

{#if pairing}
  <SettingsGroup testid="agent-code">
    <SettingsRow class="gap-2">
      <p class="text-sm">{m.agents_code_intro()}</p>
      <div class="flex items-start gap-2">
        <code
          class="bg-muted min-w-0 flex-1 rounded px-2 py-1.5 font-mono text-xs break-all select-all"
          data-testid="agent-command">{pairing.command}</code
        >
        <Button variant="outline" size="icon-sm" aria-label={m.action_copy()} onclick={copy}>
          {#if copied}<Check />{:else}<Copy />{/if}
        </Button>
      </div>
      <p class="text-muted-foreground text-xs">{m.agents_code_hint()}</p>
      <Button variant="ghost" size="sm" class="self-end" onclick={stopPairing}>
        {m.action_cancel()}
      </Button>
    </SettingsRow>
  </SettingsGroup>
{/if}

{#if list}
  <SettingsGroup>
    {#if list.length}
      <ul class="contents" data-testid="agents">
        {#each list as a (a.id)}
          <li
            class="flex min-h-13 flex-col gap-2 px-4 py-2.5 row-rule sm:flex-row sm:items-center sm:gap-3"
            data-testid="agent"
          >
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <span
                class="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-control"
                ><Bot class="size-4.5" aria-hidden="true" /></span
              >
              <div class="min-w-0 flex-1">
                {#if renaming?.id === a.id}
                  <form class="flex gap-2 py-0.5" onsubmit={rename}>
                    <Input
                      aria-label={m.agents_name()}
                      bind:value={renaming.name}
                      maxlength={100}
                      disabled={busy}
                      autocomplete="off"
                      autofocus
                      onkeydown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          renaming = null;
                        }
                      }}
                    />
                    <Button type="submit" disabled={busy || !renaming.name.trim()}
                      >{m.action_save()}</Button
                    >
                  </form>
                  <p class="text-muted-foreground mt-1 text-xs">{m.agents_rename_hint()}</p>
                {:else}
                  <div class="truncate text-sm font-medium">{a.name || m.agents_unnamed()}</div>
                {/if}
                {#if a.sessions.length}
                  <!-- Every machine it's connected on, each with its own Sign out (2uQpvp2b). -->
                  <ul class="flex flex-col" data-testid="agent-connections">
                    {#each a.sessions as s (s.id)}
                      {@const where = deviceLabel(s.userAgent)}
                      <li
                        class="text-muted-foreground flex min-h-6 items-center gap-1 text-xs"
                        data-testid="agent-connection"
                      >
                        <span class="min-w-0 flex-1 truncate"
                          >{m.agents_active({ where, active: timeAgo(s.lastSeenAt) })}</span
                        >
                        <Button
                          variant="ghost"
                          size="xs"
                          class="-me-2 shrink-0"
                          aria-label={m.agents_connection_sign_out({ where })}
                          disabled={busy}
                          onclick={() => run(() => agents.signOut(a.id, s.id))}
                          >{m.agents_sign_out()}</Button
                        >
                      </li>
                    {/each}
                  </ul>
                {:else}
                  <div class="text-muted-foreground truncate text-xs">
                    {m.agents_not_connected()}
                  </div>
                {/if}
              </div>
            </div>
            <!-- Under the name on phones (beside it the row was cramped); wraps beside it past half the row. -->
            <div class="flex shrink-0 flex-wrap gap-2 ps-12 sm:max-w-1/2 sm:justify-end sm:ps-0">
              <Button variant="outline" disabled={busy} onclick={() => connect(a)}>
                {m.agents_connect()}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                aria-expanded={keysFor?.agent.id === a.id}
                onclick={() =>
                  (keysFor =
                    keysFor?.agent.id === a.id ? null : { agent: a, keys: new AgentKeys(a.id) })}
              >
                {m.agents_keys()}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onclick={() => (renaming = { id: a.id, name: a.name })}
              >
                {m.agents_rename()}
              </Button>
              {#if a.sessions.length > 1}
                <Button
                  variant="outline"
                  disabled={busy}
                  onclick={() => run(() => agents.signOut(a.id))}>{m.agents_sign_out_all()}</Button
                >
              {/if}
              <Button
                variant="ghost"
                class="text-destructive hover:text-destructive"
                disabled={busy}
                onclick={() => (removing = a)}
              >
                {m.passkeys_remove()}
              </Button>
            </div>
          </li>
          {#if feedbackAdmin}
            <SettingsRow
              el="li"
              label={m.agent_feedback()}
              desc={m.agent_feedback_desc({ name: a.name || m.agents_unnamed() })}
              for="agent-feedback-{a.id}"
              testid="agent-feedback-permission"
            >
              <Switch
                id="agent-feedback-{a.id}"
                checked={!!a.feedbackDrafts}
                disabled={busy}
                onCheckedChange={(on) =>
                  run(async () => {
                    await setAgentFeedback(a.id, on);
                    a.feedbackDrafts = on;
                  })}
              />
            </SettingsRow>
          {/if}
        {/each}
      </ul>
    {:else}
      <SettingsRow><p class="text-muted-foreground text-sm">{m.agents_none()}</p></SettingsRow>
    {/if}
    {#if adding}
      <SettingsRow>
        <form class="flex gap-2" onsubmit={add}>
          <Input
            placeholder={m.agents_name_placeholder()}
            aria-label={m.agents_name()}
            bind:value={name}
            maxlength={100}
            disabled={busy}
            autocomplete="off"
          />
          <Button type="submit" disabled={busy || !name.trim()}>{m.agents_add_short()}</Button>
        </form>
      </SettingsRow>
    {:else}
      <SettingsAction disabled={busy} onclick={() => void startAdding()}>
        {m.agents_add()}
      </SettingsAction>
    {/if}
  </SettingsGroup>
  {#if keysFor}
    {#key keysFor.agent.id}
      <ApiKeyList keys={keysFor.keys} agent={keysFor.agent} />
    {/key}
  {/if}
{:else if !error}
  <p class="text-muted-foreground px-4 text-sm">{m.loading()}</p>
{/if}

<AlertDialog.Root
  open={removing !== null}
  onOpenChange={(open) => {
    if (!open) removing = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.agents_remove_title({ name: removing?.name ?? '' })}</AlertDialog.Title>
      <AlertDialog.Description>{m.agents_remove_desc()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="destructive"
        onclick={() => {
          const a = removing;
          removing = null;
          if (a) void run(() => agents.remove(a.id));
        }}
      >
        {m.passkeys_remove()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
