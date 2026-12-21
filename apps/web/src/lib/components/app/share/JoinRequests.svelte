<script lang="ts">
  import type { JoinRequestInfo } from '@ensydo/kernel';
  import { dismissJoinRequest, listJoinRequests } from '#lib/api.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { SettingsGroup } from '../settings/index.js';

  /**
   * Admin › Invitations: addresses someone here wants to share a list with, on an
   * invite-only server (pending shares via `admin`, task qsRHlgMM). Invite sends the usual join
   * invitation (the parent's `oninvite`); once they're in, the list's invitation goes to them by
   * itself. Hidden while there are none.
   */
  let { oninvite, busy = false }: { oninvite: (email: string) => Promise<void>; busy?: boolean } =
    $props();

  let requests = $state<JoinRequestInfo[]>([]);

  async function load() {
    requests = await listJoinRequests().catch(() => requests);
  }
  $effect(() => void load());

  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric' });

  async function invite(r: JoinRequestInfo) {
    await oninvite(r.email);
    await load();
  }

  async function dismiss(r: JoinRequestInfo) {
    await dismissJoinRequest(r.email).catch(() => {});
    await load();
  }
</script>

{#if requests.length}
  <SettingsGroup title={m.server_requests()} desc={m.server_requests_desc()}>
    <ul class="contents">
      {#each requests as r (r.email)}
        <li
          class="flex min-h-13 items-center gap-2 px-4 py-2.5 not-first:border-t"
          data-testid="join-request"
        >
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-sm">{r.email}</span>
            <span class="text-muted-foreground text-xs">
              {r.invitedAt
                ? m.server_request_invited({ date: day(r.invitedAt) })
                : m.server_request_by({
                    emails: r.requestedBy.join(', '),
                    date: day(r.createdAt),
                  })}
            </span>
          </span>
          {#if !r.invitedAt}
            <Button
              size="sm"
              variant="ghost"
              class="shrink-0 px-2"
              disabled={busy}
              onclick={() => void invite(r)}>{m.server_request_invite()}</Button
            >
          {/if}
          <Button
            size="sm"
            variant="ghost"
            class="text-destructive shrink-0 px-2"
            onclick={() => void dismiss(r)}>{m.server_request_dismiss()}</Button
          >
        </li>
      {/each}
    </ul>
  </SettingsGroup>
{/if}
