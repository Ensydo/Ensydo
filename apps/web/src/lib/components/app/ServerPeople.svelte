<script lang="ts">
  import { SettingsBanner, SettingsGroup, SettingsRow, SettingsSelect } from './settings/index.js';
  import type { AccountInfo } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import Ban from '@lucide/svelte/icons/ban';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { app } from '#lib/app.svelte.js';
  import { deleteUser, listAccounts, updateAccount } from '#lib/api.js';
  import { formatSize } from '#lib/attachments.js';
  import { closeOnBack } from '#lib/back.svelte.js';
  import { timeAgo } from '#lib/devices.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import SettingsBack from './settings/SettingsBack.svelte';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { planDay } from '#lib/billing.svelte.js';
  import { ReauthCancelled, withReauth } from '#lib/reauth.svelte.js';

  /**
   * Admin › People (admins only): every person's account with what the server knows
   * anyway (never content); a person's page to make or remove an admin, block or unblock, or
   * delete the account (their shared lists go to the member who's been in them longest). Roles,
   * blocking and deleting need a fresh sign-in: the server asks, ReauthDialog confirms.
   */

  let accounts = $state<AccountInfo[] | null>(null);
  let openId = $state<string | null>(null);
  let confirmBlock = $state(false);
  let confirmDelete = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function load() {
    try {
      accounts = await listAccounts();
    } catch {
      error = m.server_failed();
    }
  }
  $effect(() => void load());

  const person = $derived(accounts?.find((a) => a.id === openId) ?? null);
  const admins = $derived(accounts?.filter((a) => a.admin && !a.blocked).length ?? 0);
  const totals = $derived({
    accounts: accounts?.length ?? 0,
    agents: accounts?.reduce((n, a) => n + a.agents, 0) ?? 0,
    data: formatSize(accounts?.reduce((n, a) => n + a.dataBytes, 0) ?? 0),
    files: formatSize(accounts?.reduce((n, a) => n + a.fileBytes, 0) ?? 0),
  });

  function open(id: string | null) {
    openId = id;
    confirmBlock = false;
    confirmDelete = false;
    error = null;
  }
  // Phones: Back from a person goes back to the list first.
  closeOnBack(
    () => openId !== null,
    () => open(null),
  );

  const name = (a: AccountInfo) => app.nameOf(a.id, a.email) || a.email || a.id.slice(0, 8);
  const method = (s: string) =>
    s === 'password' ? m.server_password() : s === 'passkey' ? m.server_passkey() : s;
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

  async function remove(a: AccountInfo) {
    busy = true;
    error = null;
    try {
      const refused = await withReauth(() => deleteUser(a.id));
      if (refused === 'last_admin') error = m.server_only_admin();
      else if (refused && refused !== 'not_found') error = m.server_failed();
      else open(null);
      await load();
    } catch (err) {
      error = err instanceof ReauthCancelled ? m.reauth_cancelled() : m.server_failed();
    } finally {
      busy = false;
    }
  }

  /** Servers with billing (paid sync): an admin gives free sync, for good or for a while */
  const billed = $derived(app.me?.plan !== undefined);
  const planText = (a: AccountInfo) => {
    const p = a.plan;
    if (!p) return m.server_plan_none();
    if (p.plan === 'free')
      return p.until ? m.plan_free_until({ date: planDay(p.until, intlLocale()) }) : m.plan_free();
    const text = m.server_plan_paid({ plan: p.plan === 'year' ? m.plan_year() : m.plan_month() });
    return p.syncs ? text : `${text} · ${m.plan_paused()}`;
  };
  /** How long a free plan runs from now: '' for good, else a number of months */
  const lengths = $derived([
    { value: 'forever', label: m.server_free_forever() },
    { value: '1', label: m.server_free_month() },
    { value: '12', label: m.server_free_year() },
  ]);
  function freeUntil(months: string): string | null {
    if (months === 'forever') return null;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a value to send, not state
    const d = new Date();
    d.setMonth(d.getMonth() + Number(months));
    return d.toISOString();
  }

  async function change(
    a: AccountInfo,
    update: { admin?: boolean; blocked?: boolean; freePlan?: false | { until: string | null } },
  ) {
    busy = true;
    error = null;
    try {
      const refused = await withReauth(() => updateAccount(a.id, update));
      if (refused === 'last_admin') error = m.server_only_admin();
      else if (refused) error = m.server_failed();
      confirmBlock = false;
      await load();
    } catch (err) {
      error = err instanceof ReauthCancelled ? m.reauth_cancelled() : m.server_failed();
    } finally {
      busy = false;
    }
  }
</script>

{#if person}
  {@const p = person}
  {@const you = p.id === app.me?.id}
  <div class="flex flex-col gap-6" data-testid="server-person">
    <SettingsBack label={m.server_back_people()} onclick={() => open(null)} />
    <div class="flex items-center gap-3 max-sm:px-4">
      <span
        class="bg-muted flex size-11 shrink-0 items-center justify-center rounded-full text-base font-semibold"
        >{name(p)[0]?.toUpperCase()}</span
      >
      <span class="flex min-w-0 flex-col">
        <span class="truncate font-medium"
          >{name(p)}{#if you}<span class="text-muted-foreground font-normal">
              {m.server_you()}</span
            >{/if}</span
        >
        {#if p.email && p.email !== name(p)}
          <span class="text-muted-foreground truncate text-sm">{p.email}</span>
        {/if}
      </span>
    </div>
    {#if p.blocked}
      <SettingsBanner tone="danger">{m.server_blocked_note()}</SettingsBanner>
    {/if}
    <SettingsGroup note={m.server_e2ee()}>
      <dl class="contents text-sm">
        {#each [[m.server_role(), p.admin ? m.server_admin() : m.server_member()], [m.server_signs_in(), p.signIn
              .map(method)
              .join(', ') || m.server_none()], [m.server_created(), day(p.createdAt)], [m.server_last_active(), p.lastActiveAt ? timeAgo(p.lastActiveAt) : m.server_never()], [m.server_storage_data(), formatSize(p.dataBytes)], [m.server_storage_files(), formatSize(p.fileBytes)], [m.server_devices(), String(p.devices)], [m.server_agents(), p.agents ? String(p.agents) : m.server_none()]] as [term, value] (term)}
          <div class="flex min-h-11 items-center justify-between gap-4 px-4 py-2 row-rule">
            <dt>{term}</dt>
            <dd class="text-muted-foreground min-w-0 text-end">{value}</dd>
          </div>
        {/each}
      </dl>
    </SettingsGroup>
    {#if billed}
      {@const free = p.plan?.plan === 'free'}
      <SettingsGroup
        title={m.server_free_sync()}
        desc={m.server_free_sync_desc()}
        testid="server-free-sync"
      >
        <SettingsRow label={m.settings_plan()}>
          <span class="text-muted-foreground text-end text-sm" data-testid="server-plan"
            >{planText(p)}</span
          >
        </SettingsRow>
        {#if p.plan?.admin}
          <!-- An admin syncs free while one (billing.ts): nothing to give or take here. -->
          <SettingsRow label={m.server_free_sync()}>
            <span class="text-muted-foreground text-end text-sm" data-testid="server-free-admin"
              >{m.server_free_admin()}</span
            >
          </SettingsRow>
        {:else}
          <SettingsRow label={m.server_free_sync()} for="free-sync">
            <Switch
              id="free-sync"
              checked={free}
              disabled={busy}
              onCheckedChange={(on) => change(p, { freePlan: on ? { until: null } : false })}
              data-testid="server-free-toggle"
            />
          </SettingsRow>
          {#if free}
            <SettingsRow label={m.server_free_until()} for="free-until">
              <SettingsSelect
                id="free-until"
                value={p.plan?.until ? '' : 'forever'}
                shown={p.plan?.until ? planDay(p.plan.until, intlLocale()) : undefined}
                options={lengths}
                onchange={(v) => change(p, { freePlan: { until: freeUntil(v) } })}
              />
            </SettingsRow>
          {/if}
        {/if}
      </SettingsGroup>
    {/if}
    <div class="flex flex-col gap-2 max-sm:px-4">
      {#if p.admin}
        <Button
          variant="outline"
          class="justify-start"
          disabled={busy || admins <= 1}
          onclick={() => change(p, { admin: false })}
          ><ShieldCheck />{m.server_remove_admin()}</Button
        >
        {#if admins <= 1}
          <p class="text-muted-foreground -mt-1 text-xs">{m.server_only_admin()}</p>
        {/if}
      {:else}
        <Button
          variant="outline"
          class="justify-start"
          disabled={busy || p.blocked}
          onclick={() => change(p, { admin: true })}
          data-testid="server-make-admin"><ShieldCheck />{m.server_make_admin()}</Button
        >
      {/if}
      {#if !you}
        {#if p.blocked}
          <Button
            variant="outline"
            class="justify-start"
            disabled={busy}
            onclick={() => change(p, { blocked: false })}
            data-testid="server-unblock"><Ban />{m.server_unblock()}</Button
          >
        {:else if confirmBlock}
          <div class="flex flex-col gap-2 rounded-control border p-3">
            <p class="text-sm">{m.server_block_confirm({ name: name(p) })}</p>
            <div class="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onclick={() => (confirmBlock = false)}
                >{m.action_cancel()}</Button
              >
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onclick={() => change(p, { blocked: true })}
                data-testid="server-block-confirm">{m.server_block()}</Button
              >
            </div>
          </div>
        {:else}
          <Button
            variant="outline"
            class="text-destructive justify-start"
            onclick={() => (confirmBlock = true)}
            data-testid="server-block"><Ban />{m.server_block()}</Button
          >
        {/if}
        {#if confirmDelete}
          <div class="flex flex-col gap-2 rounded-control border p-3">
            <p class="text-sm">{m.server_delete_confirm({ name: name(p) })}</p>
            <div class="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onclick={() => (confirmDelete = false)}
                >{m.action_cancel()}</Button
              >
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onclick={() => remove(p)}
                data-testid="server-delete-confirm">{m.server_delete()}</Button
              >
            </div>
          </div>
        {:else}
          <Button
            variant="outline"
            class="text-destructive justify-start"
            onclick={() => (confirmDelete = true)}
            data-testid="server-delete"><Trash2 />{m.server_delete()}</Button
          >
        {/if}
      {/if}
    </div>
    {#if error}<p class="text-destructive text-sm" role="alert">{error}</p>{/if}
  </div>
{:else}
  {#if error}<p class="text-destructive px-4 text-sm" role="alert">{error}</p>{/if}
  {#if accounts}
    <SettingsGroup note={m.server_people_summary(totals)}>
      <ul class="contents">
        {#each accounts as a (a.id)}
          <li class="row-rule">
            <button
              type="button"
              class="hover:bg-accent active:bg-accent flex min-h-13 w-full items-center gap-3 px-4 py-2.5 text-start focus-ring-inset"
              onclick={() => open(a.id)}
              data-testid="server-account"
            >
              <span
                class="bg-muted flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                >{name(a)[0]?.toUpperCase()}</span
              >
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="flex items-center gap-1.5 text-sm">
                  <span class="truncate">{name(a)}</span>
                  {#if a.admin}<span
                      class="bg-selection text-foreground rounded-pill px-1.5 text-tiny leading-4 font-semibold"
                      >{m.server_admin()}</span
                    >{/if}
                  {#if a.blocked}<span
                      class="bg-destructive-soft text-destructive rounded-pill px-1.5 text-tiny leading-4 font-semibold"
                      >{m.server_blocked()}</span
                    >{/if}
                </span>
                {#if a.email && a.email !== name(a)}
                  <span class="text-muted-foreground truncate text-xs">{a.email}</span>
                {/if}
                <span class="text-muted-foreground truncate text-xs"
                  >{m.server_person_line({
                    signIn: a.signIn.map(method)[0] ?? m.server_none(),
                    active: a.lastActiveAt ? timeAgo(a.lastActiveAt) : m.server_never(),
                    storage: formatSize(a.dataBytes + a.fileBytes),
                  })}</span
                >
              </span>
              <ChevronRight class="text-muted-foreground size-4 shrink-0" />
            </button>
          </li>
        {/each}
      </ul>
    </SettingsGroup>
  {/if}
{/if}
