<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ListPlus from '@lucide/svelte/icons/list-plus';
  import Mail from '@lucide/svelte/icons/mail';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import Send from '@lucide/svelte/icons/send';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { FeedbackAdminThread } from '@ensydo/kernel/protocol';
  import { agentNames } from '#lib/agent-names.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Textarea } from '#lib/components/ui/textarea/index.js';
  import { timeAgo } from '#lib/devices.js';
  import {
    feedbackScreenshot,
    feedbackThread,
    saveFeedbackDraft,
    sendFeedbackReply,
    setFeedbackStatus,
  } from '#lib/feedback-admin.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { resolveTarget, saveTarget, savedTarget } from '#lib/feedback-task-target.js';
  import ListIcon from '../ListIcon.svelte';
  import MoveToMenu from '../MoveToMenu.svelte';
  import { MenuSheet } from '../menu-sheet/index.js';
  import { SettingsBanner, SettingsGroup, SettingsRow } from '../settings/index.js';

  /**
   * One feedback thread as an admin sees it (yXgpLgmS part 7): the messages, screenshots, the
   * sender's email when there is one, the device info (folded). Under it an agent's draft, marked
   * as not sent: only the admin sends it (as "Ensydo team"), edits it or throws it away. Then Mark
   * fixed in a version, Make a task (this browser makes it, end-to-end encrypted like any task;
   * the server can't write into lists) and Close. An allowed agent sees it read-only here.
   */
  let { id, phone, onchange }: { id: string; phone: boolean; onchange: () => void } = $props();
  const { data, act } = getWorkspace();

  let thread = $state<FeedbackAdminThread | null>(null);
  let failed = $state(false);
  let shots = $state<Record<string, string>>({});
  let deviceOpen = $state(false);
  let editing = $state(false);
  let text = $state('');
  let fixVersion = $state('');
  let made = $state(false);
  let busy = $state(false);
  /** Only admins send, mark and close; an allowed agent reads */
  const admin = $derived(!!app.me?.admin && !app.me?.agentOf);

  async function load() {
    try {
      thread = await feedbackThread(id);
      failed = false;
      text = thread.draft?.text ?? '';
      editing = false;
      for (const msg of thread.messages)
        if (msg.screenshot && !shots[msg.id])
          void feedbackScreenshot(id, msg.id).then((url) => (shots = { ...shots, [msg.id]: url }));
    } catch {
      failed = true;
    }
  }
  $effect(() => {
    void load();
    return () => Object.values(shots).forEach((url) => URL.revokeObjectURL(url));
  });

  async function run(step: () => Promise<void>) {
    busy = true;
    try {
      await step();
      await load();
      onchange();
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
  const send = () => run(() => sendFeedbackReply(id, text.trim()));
  const discard = () =>
    run(async () => {
      await saveFeedbackDraft(id, null);
    }).then(() => (editing = true));

  /**
   * Where Make a task puts it: what this admin picked (list and section, kept on this device),
   * else the list named Agents (the agents' plan), else the Inbox (37bfmTlK).
   */
  let picked = $state(savedTarget());
  const target = $derived(resolveTarget(data.view.lists, data.view.inbox, picked));
  let whereOpen = $state(false);
  const where = $derived(
    target
      ? target.section
        ? `${target.list.name} › ${target.section.name}`
        : target.list.name
      : '',
  );
  function pickWhere(listId: string, section: string | null) {
    picked = { listId, section };
    saveTarget(picked);
    made = false;
  }
  async function makeTask() {
    if (!thread || !target) return;
    const first = thread.messages.find((msg) => !msg.team)?.text ?? '';
    const link = new URL('/settings/feedback', location.origin).href;
    await act.addTask({
      title: `${m.settings_feedback()}: ${first.split('\n')[0]!.slice(0, 120)}`,
      listId: target.list.id,
      ...(target.section ? { section: target.section.id } : {}),
      start: null,
      reminders: [],
      repeat: null,
      tags: [],
      priority: 0,
      body: `${first}\n\n${m.settings_feedback()} ${thread.id}: ${link}`,
    });
    made = true;
  }

  const when = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );
  const draftBy = $derived(
    thread?.draft?.by
      ? agentNames.byId[thread.draft.by] || app.nameOf(thread.draft.by, null)
      : m.feedback_team(),
  );
  const big = $derived(phone ? 'text-row h-11' : '');
  const statusLabel = $derived(
    !thread
      ? ''
      : thread.status === 'fixed'
        ? m.feedback_status_fixed({ version: thread.fixedIn ?? '' })
        : {
            new: m.feedback_filter_new(),
            waiting: m.feedback_filter_waiting(),
            replied: m.feedback_filter_replied(),
            closed: m.feedback_filter_closed(),
          }[thread.status],
  );
</script>

{#if failed}<SettingsBanner tone="danger">{m.feedback_failed()}</SettingsBanner>{/if}
{#if thread}
  <div class="flex flex-col gap-4" data-testid="admin-item">
    <div class="flex flex-wrap items-center gap-2">
      <span
        class={cn(
          'rounded-pill px-2 py-0.5 text-xs font-medium',
          thread.status === 'fixed'
            ? 'bg-success/10 text-success'
            : thread.status === 'new' || thread.status === 'waiting'
              ? 'bg-primary/12 text-primary-text'
              : 'bg-fill-quiet text-muted-foreground',
        )}
        data-testid="inbox-status">{statusLabel}</span
      >
      <span class="text-muted-foreground text-meta"
        >{thread.locale.toUpperCase()} · {thread.mode === 'local'
          ? m.feedback_local_mode()
          : m.feedback_synced_short()} · {timeAgo(thread.createdAt)}</span
      >
    </div>

    <ol class="flex flex-col gap-3">
      {#each thread.messages as msg (msg.id)}
        <li
          class={cn('flex flex-col gap-1', msg.team ? 'items-end ps-10' : 'items-start pe-10')}
          data-testid={msg.team ? 'admin-team-message' : 'admin-sender-message'}
        >
          <span class="text-muted-foreground px-1 text-xs">
            {msg.team ? m.feedback_team() : m.feedback_sender()} · {when(msg.at)}
          </span>
          <div
            class={cn(
              'rounded-surface px-3.5 py-2.5 break-words whitespace-pre-line',
              phone ? 'text-row' : 'text-sm',
              msg.team ? 'bg-primary/12' : 'bg-card ring-outline ring-1',
            )}
          >
            {msg.text}
          </div>
          {#if msg.error}
            <span class="text-muted-foreground flex items-start gap-1 px-1 text-xs break-words">
              <TriangleAlert class="text-destructive mt-0.5 size-3 shrink-0" />{msg.error}
            </span>
          {/if}
          {#if msg.screenshot}
            {#if shots[msg.id]}
              <!-- eslint-disable svelte/no-navigation-without-resolve -- a blob: URL of the screenshot -->
              <a
                href={shots[msg.id]}
                target="_blank"
                rel="noopener"
                class="focus-ring rounded-control"
              >
                <img
                  src={shots[msg.id]}
                  alt={m.feedback_screenshot()}
                  class="ring-outline rounded-control max-h-48 w-auto max-w-full ring-1"
                  data-testid="admin-screenshot"
                />
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            {:else}
              <span class="text-muted-foreground flex items-center gap-1 px-1 text-xs">
                <Paperclip class="size-3" />{m.feedback_screenshot()}
              </span>
            {/if}
          {/if}
        </li>
      {/each}
    </ol>

    <SettingsGroup>
      <SettingsRow>
        <span class="flex items-center gap-2.5 text-sm" data-testid="admin-email">
          <Mail class="text-muted-foreground size-4 shrink-0" />
          {#if thread.email}
            <span class="min-w-0 break-all">{thread.email.address}</span>
            <span class="text-muted-foreground text-meta"
              >{thread.email.account ? m.feedback_email_account() : m.feedback_email_typed()}</span
            >
          {:else}
            <span class="text-muted-foreground">{m.feedback_no_email()}</span>
          {/if}
        </span>
      </SettingsRow>
      {#if thread.device}
        <button
          type="button"
          class="focus-ring-inset hover:bg-accent flex min-h-12 items-center justify-between gap-3 border-t px-4 text-left text-sm"
          aria-expanded={deviceOpen}
          onclick={() => (deviceOpen = !deviceOpen)}
          >{m.feedback_device_info()}<ChevronDown
            class={cn(
              'text-muted-foreground size-4 transition-transform',
              deviceOpen && 'rotate-180',
            )}
          /></button
        >
        {#if deviceOpen}
          <dl
            class="text-meta grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-t px-4 py-3"
            data-testid="admin-device"
          >
            <dt class="text-muted-foreground">{m.feedback_info_version()}</dt>
            <dd class="min-w-0 break-words">{thread.device.version}</dd>
            <dt class="text-muted-foreground">{m.feedback_info_platform()}</dt>
            <dd class="min-w-0 break-words">{thread.device.platform}</dd>
            {#if thread.device.device}
              <dt class="text-muted-foreground">{m.feedback_info_device()}</dt>
              <dd class="min-w-0 break-words">{thread.device.device}</dd>
            {/if}
            <dt class="text-muted-foreground">{m.feedback_info_language()}</dt>
            <dd class="min-w-0 break-words">{thread.device.language}</dd>
            <dt class="text-muted-foreground">{m.feedback_info_errors()}</dt>
            <dd class="min-w-0 font-mono text-xs break-words">
              {#each thread.device.errors as e, i (i)}<div>
                  {e}
                </div>{:else}{m.feedback_info_no_errors()}{/each}
            </dd>
          </dl>
        {/if}
      {/if}
    </SettingsGroup>

    {#if admin && (thread.draft || editing)}
      <section
        class={cn(
          'rounded-surface flex flex-col gap-3 border border-dashed p-4',
          thread.draft ? 'border-primary bg-primary/5' : 'bg-card',
        )}
        data-testid="admin-draft"
      >
        {#if thread.draft}
          <p class="text-primary-text flex items-center gap-2 text-sm font-medium">
            <Bot class="size-4 shrink-0" />{m.feedback_draft_by({ name: draftBy })}
          </p>
        {:else}
          <p class="text-sm font-medium">{m.feedback_your_reply()}</p>
        {/if}
        {#if editing}
          <Textarea
            bind:value={text}
            rows={5}
            class={cn('resize-none', phone && 'text-base')}
            aria-label={m.feedback_reply()}
            placeholder={m.feedback_reply_placeholder()}
            maxlength={8000}
            data-testid="admin-reply-text"
          />
        {:else}
          <p class={cn('whitespace-pre-line', phone ? 'text-row' : 'text-sm')}>{text}</p>
        {/if}
        <div class={cn('flex flex-wrap gap-2', phone && 'flex-col items-stretch')}>
          <Button
            class={big}
            onclick={send}
            disabled={!text.trim() || busy}
            data-testid="admin-send"><Send />{m.feedback_send_team()}</Button
          >
          {#if thread.draft}
            {#if !editing}
              <Button variant="outline" class={big} onclick={() => (editing = true)}
                >{m.feedback_edit()}</Button
              >
            {/if}
            <Button
              variant="ghost"
              class={cn(big, 'text-muted-foreground')}
              onclick={discard}
              disabled={busy}>{m.feedback_discard()}</Button
            >
          {/if}
        </div>
      </section>
    {:else if admin && thread.status !== 'closed'}
      <Button
        variant="outline"
        class={cn(big, 'self-start')}
        data-testid="admin-reply"
        onclick={() => (editing = true)}>{m.feedback_reply()}</Button
      >
    {:else if thread.draft}
      <!-- An allowed agent: its draft, read-only (it writes them through the CLI). -->
      <section
        class="rounded-surface border-primary bg-primary/5 flex flex-col gap-2 border border-dashed p-4"
      >
        <p class="text-primary-text flex items-center gap-2 text-sm font-medium">
          <Bot class="size-4 shrink-0" />{m.feedback_draft_by({ name: draftBy })}
        </p>
        <p class="text-sm whitespace-pre-line">{thread.draft.text}</p>
      </section>
    {/if}

    {#if admin}
      <SettingsGroup title={m.feedback_thread()}>
        <SettingsRow
          label={m.feedback_mark_fixed()}
          desc={m.feedback_mark_fixed_desc({ version: fixVersion.trim() || '1.x' })}
        >
          <div class="flex shrink-0 items-center gap-2">
            <Input
              bind:value={fixVersion}
              class={cn('w-20', phone && 'text-base')}
              aria-label={m.feedback_version()}
              placeholder="1.x"
              data-testid="admin-fix-version"
            />
            <Button
              variant="outline"
              size={phone ? 'icon-lg' : 'icon'}
              aria-label={m.feedback_mark_fixed_go()}
              disabled={!fixVersion.trim() || busy}
              data-testid="admin-mark-fixed"
              onclick={() =>
                run(() => setFeedbackStatus(id, { status: 'fixed', version: fixVersion.trim() }))}
              ><Check /></Button
            >
          </div>
        </SettingsRow>
        {#if target}
          <SettingsRow label={m.feedback_task_where()} desc={m.feedback_task_where_desc()}>
            {#if phone}
              <Button
                variant="outline"
                size="lg"
                class="max-w-48 min-w-0"
                data-testid="admin-task-where"
                onclick={() => (whereOpen = true)}
                ><ListIcon list={target.list} /><span class="truncate">{where}</span></Button
              >
              <MenuSheet bind:open={whereOpen} title={m.feedback_task_where()} sheet>
                <MoveToMenu
                  kind="sheet"
                  lists={data.view.lists}
                  listId={target.list.id}
                  section={target.section?.id ?? null}
                  onpick={pickWhere}
                />
              </MenuSheet>
            {:else}
              <DropdownMenu.Root>
                <DropdownMenu.Trigger>
                  {#snippet child({ props })}
                    <Button
                      {...props}
                      variant="outline"
                      size="sm"
                      class="max-w-56 min-w-0"
                      data-testid="admin-task-where"
                      ><ListIcon list={target.list} /><span class="truncate">{where}</span></Button
                    >
                  {/snippet}
                </DropdownMenu.Trigger>
                <DropdownMenu.Content
                  align="end"
                  class="max-h-[60vh] min-w-48 overflow-y-auto"
                  data-testid="admin-task-where-menu"
                >
                  <MoveToMenu
                    lists={data.view.lists}
                    listId={target.list.id}
                    section={target.section?.id ?? null}
                    onpick={pickWhere}
                  />
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            {/if}
          </SettingsRow>
          <SettingsRow
            label={m.feedback_make_task()}
            desc={m.feedback_make_task_desc({ list: where })}
          >
            <Button variant="outline" size="sm" disabled={made} onclick={() => void makeTask()}
              ><ListPlus />{made ? m.feedback_made() : m.feedback_make_task_go()}</Button
            >
          </SettingsRow>
        {/if}
        <SettingsRow label={m.feedback_close()} desc={m.feedback_close_desc()}>
          <Button
            variant="outline"
            size="sm"
            disabled={thread.status === 'closed' || busy}
            data-testid="admin-close"
            onclick={() => run(() => setFeedbackStatus(id, { status: 'closed' }))}
            >{m.feedback_close()}</Button
          >
        </SettingsRow>
      </SettingsGroup>
    {/if}
  </div>
{/if}
