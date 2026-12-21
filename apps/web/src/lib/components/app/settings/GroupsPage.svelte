<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { MAX_GROUP_NAME, type Group } from '@ensydo/kernel/groups';
  import { app } from '#lib/app.svelte.js';
  import { groups, createGroup, refreshGroups } from '#lib/groups.svelte.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';
  import MemberAvatar from '../MemberAvatar.svelte';
  import GroupPage from './GroupPage.svelte';
  import SettingsBanner from './SettingsBanner.svelte';
  import SettingsGroup from './SettingsGroup.svelte';
  import SettingsRow from './SettingsRow.svelte';
  import type { SettingsPageProps } from './sections.js';

  /**
   * Settings › Groups (gpdH6hma): the groups this user is in, a field to
   * make a new one, and a group's page a level below (host.sub). Loaded only when it's opened
   * (pages.ts), so the groups' module isn't in app start.
   */
  let { host }: SettingsPageProps = $props();

  let failed = $state(false);
  let name = $state('');
  let busy = $state(false);
  /** The group whose page is shown (host.sub) */
  let shownId = $state<string | null>(null);
  const shown = $derived(
    host.sub && shownId ? (groups.list?.find((g) => g.id === shownId) ?? null) : null,
  );

  const nameOf = (g: Group) => g.name || m.groups_unnamed();

  $effect(() => {
    void refreshGroups()
      .then(() => (failed = false))
      .catch(() => (failed = true));
  });

  function open(g: Group) {
    shownId = g.id;
    host.sub = { title: nameOf(g), back };
  }
  function back() {
    shownId = null;
    host.sub = null;
  }

  // Renamed: the header follows. Gone (left, ended, removed): back to the list.
  $effect(() => {
    if (!shownId || !host.sub || !groups.list) return;
    const g = groups.list.find((x) => x.id === shownId);
    if (!g) back();
    else if (host.sub.title !== nameOf(g)) host.sub = { ...host.sub, title: nameOf(g) };
  });

  async function create(e: SubmitEvent) {
    e.preventDefault();
    const typed = name.trim();
    if (!typed || busy) return;
    busy = true;
    try {
      await createGroup(typed);
      name = '';
      failed = false;
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

{#if shown}
  {#key shown.id}<GroupPage group={shown} phone={host.phone} onleft={back} />{/key}
{:else}
  {#if failed}<SettingsBanner tone="danger">{m.settings_offline()}</SettingsBanner>{/if}
  <SettingsGroup testid="groups-page">
    {#if groups.list?.length}
      <ul class="contents">
        {#each groups.list as g (g.id)}
          <li class="row-rule">
            <button
              type="button"
              class="hover:bg-accent active:bg-accent flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-start focus-ring-inset"
              onclick={() => open(g)}
              data-testid="group-row"
            >
              <span class="flex shrink-0 -space-x-2" aria-hidden="true">
                {#each g.members.slice(0, 3) as p (p.id)}
                  <MemberAvatar
                    userId={p.id}
                    email={p.email}
                    class="ring-card size-7 ring-2"
                    fallbackClass="text-tiny"
                  />
                {/each}
              </span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-sm font-medium">{nameOf(g)}</span>
                <span class="text-muted-foreground truncate text-xs"
                  >{m.groups_people_count({ count: g.members.length })}{g.owner === app.me?.id
                    ? ` · ${m.share_owner()}`
                    : ''}</span
                >
              </span>
              <ChevronRight class="text-muted-foreground size-4 shrink-0" />
            </button>
          </li>
        {/each}
      </ul>
    {:else if groups.list}
      <SettingsRow>
        <p class="text-muted-foreground text-sm">{m.groups_none()}</p>
      </SettingsRow>
    {/if}
    <SettingsRow>
      <form onsubmit={create}>
        <InputGroup.Root class={cn('h-control-lg', host.phone && 'rounded-surface')}>
          <InputGroup.Input
            class={host.phone ? 'text-base' : undefined}
            placeholder={m.groups_new_name()}
            aria-label={m.groups_new_name()}
            maxlength={MAX_GROUP_NAME}
            bind:value={name}
            disabled={busy}
            data-testid="new-group-name"
          />
          <InputGroup.Addon align="inline-end">
            <InputGroup.Button
              type="submit"
              variant="default"
              size="sm"
              class={cn('rounded-md px-3', host.phone && 'h-8 rounded-control')}
              disabled={busy || !name.trim()}>{m.groups_create()}</InputGroup.Button
            >
          </InputGroup.Addon>
        </InputGroup.Root>
      </form>
    </SettingsRow>
  </SettingsGroup>
{/if}
