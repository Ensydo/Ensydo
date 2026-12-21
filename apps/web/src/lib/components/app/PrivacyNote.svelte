<script lang="ts">
  import type { InstanceInfo } from '@ensydo/kernel';
  import { m } from '#lib/i18n.js';
  import { getInstanceInfo } from '#lib/api.js';
  import Lock from '@lucide/svelte/icons/lock';
  import Server from '@lucide/svelte/icons/server';

  /**
   * The privacy note: what's end-to-end encrypted and what the server still sees (the
   * dialog from the login screen and sign-up, and Settings › Privacy). `server`: the origin to ask about, as
   * typed on the app's login screen; else the one signed in to (or serving the page).
   */
  let { server = '' }: { server?: string } = $props();

  /** What this server says about itself; null when it can't be asked (the note stays general). */
  let info = $state<InstanceInfo | null>(null);
  $effect(() => {
    let stale = false;
    void getInstanceInfo(server)
      .then((got) => {
        if (!stale) info = got;
      })
      .catch(() => {
        if (!stale) info = null;
      });
    return () => {
      stale = true;
    };
  });

  const operator = $derived(info?.operator ?? {});
  // The encrypted list is the long one: what the server sees stays short and general, the details
  // in the sections below.
  const encrypted = $derived([
    m.privacy_e2ee_items(),
    m.privacy_e2ee_dates(),
    m.privacy_e2ee_tags(),
    m.privacy_e2ee_people(),
    m.privacy_e2ee_lists(),
    m.privacy_e2ee_files(),
    m.privacy_e2ee_habits(),
    m.privacy_e2ee_settings(),
    m.privacy_e2ee_profile(),
  ]);
  const seen = $derived([
    m.privacy_sees_account(),
    m.privacy_sees_sharing(),
    m.privacy_sees_activity(),
    m.privacy_sees_file_text(),
    m.privacy_sees_reminders(),
  ]);
</script>

<!-- A container, so the page and the dialog both go to two columns once there's room. -->
<div class="@container text-sm leading-relaxed" data-testid="privacy-note">
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-1">
      <p>{m.privacy_intro()}</p>
      {#if operator.name || operator.email}
        <p data-testid="privacy-operator">
          {#if operator.name}{m.privacy_operator({ name: operator.name })}{/if}
          {#if operator.email}
            {m.privacy_contact()}
            <a class="underline underline-offset-2" href="mailto:{operator.email}"
              >{operator.email}</a
            >
          {/if}
        </p>
      {:else}
        <p class="text-muted-foreground">{m.privacy_operator_unknown()}</p>
      {/if}
    </div>

    <div class="grid gap-4 @2xl:grid-cols-2">
      <section class="bg-card flex flex-col gap-2 rounded-page border p-4">
        <h2 class="flex items-center gap-2 font-semibold">
          <Lock class="size-4 text-success" aria-hidden="true" />
          {m.privacy_e2ee_title()}
        </h2>
        <p class="text-muted-foreground">{m.privacy_e2ee_lead()}</p>
        <ul class="flex list-disc flex-col gap-1 pl-5">
          {#each encrypted as line (line)}
            <li>{line}</li>
          {/each}
        </ul>
        <p class="text-muted-foreground mt-auto pt-1">{m.privacy_e2ee_lost()}</p>
      </section>

      <section class="bg-card flex flex-col gap-2 rounded-page border p-4">
        <h2 class="flex items-center gap-2 font-semibold">
          <Server class="size-4 text-warning" aria-hidden="true" />
          {m.privacy_sees_title()}
        </h2>
        <p class="text-muted-foreground">{m.privacy_sees_lead()}</p>
        <ul class="flex list-disc flex-col gap-1 pl-5">
          {#each seen as line (line)}
            <li>{line}</li>
          {/each}
        </ul>
        <p class="text-muted-foreground mt-auto pt-1">{m.privacy_sees_code()}</p>
      </section>
    </div>

    <div class="grid gap-x-8 gap-y-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_account_title()}</h2>
        <p>{m.privacy_account_text()}</p>
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_lists_title()}</h2>
        <p>{m.privacy_lists_text()}</p>
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_diag_title()}</h2>
        {#if info?.telemetry === 'none'}
          <p data-testid="privacy-telemetry">{m.privacy_diag_none()}</p>
        {:else}
          <p data-testid="privacy-telemetry">
            {info?.telemetry === 'on' ? m.privacy_diag_on() : m.privacy_diag_off()}
            {m.privacy_diag_what()}
          </p>
          <p>{m.privacy_diag_errors()}</p>
        {/if}
        {#if info?.usageStats}
          <p>{m.privacy_diag_usage()}</p>
        {/if}
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_push_title()}</h2>
        <p>{m.privacy_push_web()}</p>
        <p>{(info?.fcm ?? true) ? m.privacy_push_android_fcm() : m.privacy_push_android()}</p>
      </section>

      {#if info?.email ?? true}
        <section class="flex flex-col gap-1">
          <h2 class="font-semibold">{m.privacy_email_title()}</h2>
          <p>{m.privacy_email_text()}</p>
        </section>
      {/if}

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_calendar_title()}</h2>
        <p>{m.privacy_calendar_text()}</p>
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_import_title()}</h2>
        <p>{m.privacy_import_text()}</p>
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_link_titles_title()}</h2>
        <p>{m.privacy_link_titles_text()}</p>
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_device_title()}</h2>
        <p>{m.privacy_device_text()}</p>
      </section>

      <section class="flex flex-col gap-1" data-testid="privacy-extension">
        <h2 class="font-semibold">{m.privacy_extension_title()}</h2>
        <p>{m.privacy_extension_text()}</p>
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_backup_title()}</h2>
        <p>{m.privacy_backup_text()}</p>
      </section>

      <section class="flex flex-col gap-1">
        <h2 class="font-semibold">{m.privacy_delete_title()}</h2>
        <p>{m.privacy_delete_text()}</p>
      </section>
    </div>
  </div>
</div>
