<script lang="ts">
  import Monitor from '@lucide/svelte/icons/monitor';
  import Smartphone from '@lucide/svelte/icons/smartphone';
  import { SettingsGroup } from './settings/index.js';
  import { m } from '#lib/i18n.js';
  import type { SessionInfo } from '@ensydo/kernel';
  import * as api from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { deviceLabel, isMobileDevice, timeAgo } from '#lib/devices.js';

  let sessions = $state<SessionInfo[] | null>(null);
  let error = $state<string | null>(null);

  async function load() {
    error = null;
    try {
      sessions = await api.listSessions();
    } catch {
      error = m.devices_load_failed();
    }
  }

  async function revoke(s: SessionInfo) {
    if (s.current) {
      await app.logout();
      return;
    }
    try {
      await api.revokeSession(s.id);
      await load();
    } catch {
      error = m.devices_logout_failed();
    }
  }

  $effect(() => {
    void load();
  });

  /** Other people's sessions, as the list shows them (API keys' have their own list) */
  const others = $derived(sessions?.filter((s) => !s.current && !s.apiKeyId).length ?? 0);
  let confirmAll = $state(false);
  let busy = $state(false);
  /** Settings' "Log out all other devices" (nLGOWYoo): one step instead of one per device. */
  async function revokeOthers() {
    busy = true;
    try {
      await api.logoutOtherSessions();
      confirmAll = false;
      await load();
    } catch {
      error = m.devices_logout_failed();
    } finally {
      busy = false;
    }
  }
</script>

{#if error}
  <p class="text-destructive px-4 text-sm" role="alert">{error}</p>
{/if}
{#if sessions}
  <SettingsGroup>
    <ul class="contents" data-testid="devices">
      {#each sessions as s (s.id)}
        {@const Icon = isMobileDevice(s.userAgent) ? Smartphone : Monitor}
        <li class="flex min-h-13 items-center gap-3 px-4 py-2.5 row-rule" data-testid="device">
          <span
            class="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg"
            ><Icon class="size-4.5" /></span
          >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate text-sm font-medium">{deviceLabel(s.userAgent)}</span>
              {#if s.current}<span
                  class="text-muted-foreground shrink-0 rounded-pill border px-2 py-0.5 text-micro font-medium"
                  >{m.devices_this_badge()}</span
                >{/if}
            </div>
            <div class="text-muted-foreground text-xs">
              {m.devices_times({ active: timeAgo(s.lastSeenAt), created: timeAgo(s.createdAt) })}
            </div>
          </div>
          <Button variant="outline" size="sm" class="shrink-0" onclick={() => revoke(s)}
            >{m.action_logout()}</Button
          >
        </li>
      {/each}
    </ul>
    {#if others > 0}
      <div class="flex flex-col gap-2 row-rule px-4 py-3" data-testid="devices-logout-others">
        {#if confirmAll}
          <p class="text-sm">{m.devices_logout_others_confirm({ count: others })}</p>
          <div class="flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onclick={() => (confirmAll = false)}
              >{m.action_cancel()}</Button
            >
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onclick={() => void revokeOthers()}
              data-testid="devices-logout-others-yes">{m.devices_logout_others()}</Button
            >
          </div>
        {:else}
          <Button size="sm" variant="outline" class="self-start" onclick={() => (confirmAll = true)}
            >{m.devices_logout_others()}</Button
          >
        {/if}
      </div>
    {/if}
  </SettingsGroup>
{:else if !error}
  <p class="text-muted-foreground px-4 text-sm">{m.loading()}</p>
{/if}
