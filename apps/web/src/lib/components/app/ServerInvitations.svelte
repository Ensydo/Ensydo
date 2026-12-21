<script lang="ts">
  import { SettingsBanner, SettingsGroup, SettingsRow } from './settings/index.js';
  import type { AuthMethods, InvitationInfo } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import MailPlus from '@lucide/svelte/icons/mail-plus';
  import X from '@lucide/svelte/icons/x';
  import { app } from '#lib/app.svelte.js';
  import {
    createInvitation,
    LimitError,
    getAuthMethods,
    listInvitations,
    withdrawInvitation,
  } from '#lib/api.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { getLocale, intlLocale, m } from '#lib/i18n.js';
  import { notCredential } from '#lib/not-credential.js';
  import JoinRequests from './share/JoinRequests.svelte';

  /**
   * Admin › Invitations (admins only): invite someone by email, the link shown once
   * to copy; the invitations sent, to send again or withdraw (docs/decisions.md).
   */

  let invitations = $state<InvitationInfo[] | null>(null);
  let methods = $state<AuthMethods | null>(null);
  let email = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  /** The link just made: only ever shown now (the server keeps its hash) */
  let fresh = $state<{ email: string; link: string; emailed: boolean } | null>(null);
  let copied = $state(false);

  async function load() {
    try {
      invitations = await listInvitations();
    } catch {
      error = m.server_failed();
    }
  }
  $effect(() => {
    void load();
    void getAuthMethods()
      .then((got) => (methods = got))
      .catch(() => {});
  });

  const myName = $derived(app.nameOf(app.me?.id, null) || null);
  /** Servers with billing (paid sync): the invitation can come with free sync */
  const billed = $derived(app.me?.plan !== undefined);
  let freeSync = $state(false);

  async function invite(to: string, free = freeSync) {
    busy = true;
    error = null;
    try {
      const made = await createInvitation(
        to,
        myName,
        getLocale() === 'de' ? 'de' : 'en',
        billed && free,
      );
      fresh = { email: to, link: made.link, emailed: made.emailed };
      copied = false;
      await load();
    } catch (err) {
      error = err instanceof LimitError ? m.server_invite_too_many() : m.server_invite_failed();
    } finally {
      busy = false;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const to = email.trim().toLowerCase();
    if (!to) return;
    await invite(to);
    if (!error) email = '';
  }

  async function withdraw(i: InvitationInfo) {
    try {
      await withdrawInvitation(i.id);
      if (fresh?.email === i.email) fresh = null;
      await load();
    } catch {
      error = m.server_failed();
    }
  }

  async function copy() {
    if (fresh && (await copyLink(fresh.link))) copied = true;
  }

  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric' });
  const expired = (i: InvitationInfo) => !i.usedAt && Date.parse(i.expiresAt) <= Date.now();
</script>

{#if methods}
  <SettingsBanner tone="info" testid="server-mode">
    {#if methods.inviteOnly}
      <b class="text-foreground font-medium">{m.server_mode_invite()}</b>
      {m.server_mode_invite_all()}
    {:else}
      <b class="text-foreground font-medium">{m.server_mode_open()}</b>
      {m.server_mode_open_desc()}
    {/if}
  </SettingsBanner>
{/if}
<SettingsGroup>
  <form class="flex flex-col gap-2 px-4 py-3" onsubmit={submit}>
    <Label for="invite-address">{m.server_invite_label()}</Label>
    <div class="flex gap-2">
      <Input
        id="invite-address"
        type="email"
        placeholder={m.server_invite_email()}
        autocapitalize="none"
        bind:value={email}
        class="min-w-0 flex-1"
        disabled={busy}
        required
        spellcheck="false"
        {...notCredential}
      />
      <Button type="submit" disabled={busy} data-testid="server-invite"
        ><MailPlus />{m.server_invite()}</Button
      >
    </div>
  </form>
  {#if billed}
    <SettingsRow label={m.invite_free_sync()} desc={m.invite_free_sync_desc()} for="invite-free">
      <Switch id="invite-free" bind:checked={freeSync} data-testid="server-invite-free" />
    </SettingsRow>
  {/if}
  {#if fresh}
    <SettingsRow class="gap-2" testid="server-invite-link">
      <div class="flex items-start gap-2">
        <Check class="mt-0.5 size-4 shrink-0 text-success" />
        <p class="min-w-0 flex-1 text-sm break-words">
          {fresh.emailed
            ? m.server_invite_sent({ email: fresh.email })
            : m.server_invite_made({ email: fresh.email })}
        </p>
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground"
          aria-label={m.settings_close()}
          onclick={() => (fresh = null)}><X class="size-4" /></button
        >
      </div>
      <div class="flex gap-2">
        <code
          class="bg-muted min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-xs"
          data-testid="server-invite-url">{fresh.link}</code
        >
        <Button size="sm" variant="outline" onclick={copy}>
          {#if copied}<Check />{m.server_copied()}{:else}<Copy />{m.action_copy()}{/if}
        </Button>
      </div>
      <p class="text-muted-foreground text-xs">{m.server_invite_link_note()}</p>
    </SettingsRow>
  {/if}
</SettingsGroup>
{#if error}<p class="text-destructive px-4 text-sm" role="alert">{error}</p>{/if}
<JoinRequests oninvite={(to) => invite(to, false)} {busy} />
{#if invitations}
  <SettingsGroup title={m.server_sent()}>
    {#if !invitations.length}
      <SettingsRow
        ><p class="text-muted-foreground text-sm">{m.server_no_invitations()}</p></SettingsRow
      >
    {/if}
    <ul class="contents">
      {#each invitations as i (i.id)}
        <li
          class="flex min-h-13 items-center gap-2 px-4 py-2.5 row-rule"
          data-testid="server-invitation"
        >
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-sm">{i.email}</span>
            <span class="text-muted-foreground text-xs">
              {#if i.usedAt}
                {m.server_invitation_used({
                  sent: day(i.createdAt),
                  used: day(i.usedAt),
                  email: i.usedBy ?? '?',
                })}
              {:else if expired(i)}
                {m.server_invitation_expired({
                  sent: day(i.createdAt),
                  expires: day(i.expiresAt),
                })}
              {:else}
                {m.server_invitation_open({ sent: day(i.createdAt), expires: day(i.expiresAt) })}
              {/if}
            </span>
          </span>
          {#if i.usedAt}
            <span class="text-muted-foreground flex shrink-0 items-center gap-1 text-xs"
              ><Check class="size-3.5" />{m.server_joined()}</span
            >
          {:else}
            <Button
              size="sm"
              variant="ghost"
              class="shrink-0 px-2"
              disabled={busy}
              onclick={() => invite(i.email, !!i.freePlan)}>{m.server_send_again()}</Button
            >
            {#if !expired(i)}
              <Button
                size="sm"
                variant="ghost"
                class="text-destructive shrink-0 px-2"
                onclick={() => withdraw(i)}>{m.server_withdraw()}</Button
              >
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
