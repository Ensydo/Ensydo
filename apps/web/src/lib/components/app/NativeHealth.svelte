<script lang="ts">
  import { SettingsAction, SettingsGroup, SettingsRow, SettingsSelect } from './settings/index.js';
  import BellRing from '@lucide/svelte/icons/bell-ring';
  import Check from '@lucide/svelte/icons/check';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { formatDateTime } from '#lib/format.svelte.js';
  import { m } from '#lib/i18n.js';
  import { native, type NativeStatus, type WakeState } from '#lib/native/bridge.js';
  import { syncWake, wakeSubscription } from '#lib/native/wake.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { openLink } from '#lib/open.js';
  import { reportError } from '#lib/report.js';

  /**
   * The Android app's health check (Settings → Notifications): what keeps reminders from coming
   * on time on this phone, the next one, the last background sync, how updates from other
   * devices arrive (instant sync, Push.kt), a test reminder, and the quick-add notification.
   * From NativeApi.status.
   */
  let { notifications }: { notifications: string | null } = $props();

  let status = $state<NativeStatus | null>(null);

  async function refresh() {
    status = (await native.plugin?.status()) ?? null;
  }

  $effect(() => {
    void notifications;
    void refresh();
    // Coming back from Android's settings screen.
    const again = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  });

  type Fix = 'notifications' | 'exactAlarms' | 'battery' | 'unused';
  const fix = (what: Fix) => void native.plugin?.openSettings({ what });

  async function test() {
    await native.plugin?.testReminder();
    feedback.note(m.native_check_test_sent());
    await refresh();
  }

  async function quickAddNotification(on: boolean) {
    await native.plugin?.setQuickAddNotification({ on });
    await refresh();
  }

  const lastShown = $derived(status?.fired.filter((f) => f.shown).at(-1));

  /** Where UnifiedPush distributors are listed, for phones without one */
  const DISTRIBUTORS_URL = 'https://unifiedpush.org/users/distributors/';

  const wake = $derived(status?.wake);
  const wakeReady = $derived(!!wake && !!wakeSubscription(wake));

  function wakeText(w: WakeState): string {
    if (w.transport === 'fcm')
      return wakeReady ? m.native_check_wake_fcm() : m.native_check_wake_registering_fcm();
    if (w.transport === 'unifiedpush') {
      const name = w.distributor?.name ?? '';
      if (w.error) return m.native_check_wake_failed({ name, reason: w.error });
      return wakeReady
        ? m.native_check_wake_up({ name })
        : m.native_check_wake_registering({ name });
    }
    if (w.choice === 'off') return m.native_check_wake_off();
    if (w.distributors.length > 1) return m.native_check_wake_pick();
    return m.native_check_wake_none();
  }

  const wakeOptions = $derived(
    wake
      ? [
          { value: 'auto', label: m.native_check_wake_auto() },
          ...(wake.fcmAvailable ? [{ value: 'fcm', label: m.native_check_wake_google() }] : []),
          ...wake.distributors.map((d) => ({ value: d.id, label: d.name })),
          { value: 'off', label: m.native_check_wake_choice_off() },
        ]
      : [],
  );

  async function chooseWake(choice: string) {
    await native.plugin?.chooseWake({ choice });
    await refresh();
    // The endpoint comes later (the 'wake' listener sends it); FCM's token is usually there.
    await syncWake().catch((err: unknown) => reportError('wake subscription', err));
    await refresh();
  }
</script>

{#snippet row(ok: boolean, text: string, what: Fix)}
  <li class="flex min-h-13 items-center gap-2.5 px-4 py-2.5 text-sm row-rule">
    {#if ok}
      <Check class="size-4 shrink-0 text-success" aria-hidden="true" />
    {:else}
      <TriangleAlert class="size-4 shrink-0 text-warning" aria-hidden="true" />
    {/if}
    <span class="min-w-0 flex-1">{text}</span>
    {#if !ok}
      <Button variant="outline" size="sm" onclick={() => fix(what)}>{m.native_check_fix()}</Button>
    {/if}
  </li>
{/snippet}

{#if status}
  <SettingsGroup title={m.native_check()} testid="native-health">
    <ul class="contents">
      {@render row(
        status.notifications,
        status.notifications ? m.native_check_notifications() : m.native_check_notifications_off(),
        'notifications',
      )}
      {@render row(
        status.exactAlarms,
        status.exactAlarms ? m.native_check_exact() : m.native_check_exact_off(),
        'exactAlarms',
      )}
      {@render row(
        status.unrestricted,
        status.unrestricted ? m.native_check_battery() : m.native_check_battery_off(),
        'battery',
      )}
      {#if status.keptIfUnused !== undefined}
        {@render row(
          status.keptIfUnused,
          status.keptIfUnused ? m.native_check_unused() : m.native_check_unused_off(),
          'unused',
        )}
      {/if}
      {#if status.bucket === 'restricted'}
        {@render row(false, m.native_check_restricted(), 'battery')}
      {/if}
      {#if wake}
        <li
          class="flex min-h-13 items-center gap-2.5 px-4 py-2.5 text-sm row-rule"
          data-testid="native-wake"
        >
          {#if wakeReady}
            <Check class="size-4 shrink-0 text-success" aria-hidden="true" />
          {:else}
            <TriangleAlert class="size-4 shrink-0 text-warning" aria-hidden="true" />
          {/if}
          <span class="min-w-0 flex-1">{wakeText(wake)}</span>
          {#if !wake.fcmAvailable && !wake.distributors.length}
            <Button variant="outline" size="sm" onclick={() => void openLink(DISTRIBUTORS_URL)}>
              {m.native_check_wake_get()}
            </Button>
          {/if}
        </li>
      {/if}
    </ul>
    {#if wake && wakeOptions.length > 2}
      <SettingsRow label={m.native_check_wake_choice()} for="wake-choice">
        <SettingsSelect
          id="wake-choice"
          value={wake.choice}
          options={wakeOptions}
          onchange={(v) => void chooseWake(v)}
        />
      </SettingsRow>
    {/if}
    <SettingsRow class="items-start">
      <div class="text-muted-foreground text-meta flex flex-col gap-0.5">
        <span>
          {status.next
            ? m.native_check_next({
                title: status.next.title,
                when: formatDateTime(new Date(status.next.at)),
              })
            : m.native_check_next_none()}
        </span>
        <span>
          {status.lastRun
            ? m.native_check_last_run({
                when: formatDateTime(new Date(status.lastRun.at)),
                result: status.lastRun.result,
              })
            : m.native_check_last_run_none()}
        </span>
        {#if wake?.lastWake}
          <span>
            {m.native_check_last_wake({
              when: formatDateTime(new Date(wake.lastWake.at)),
              transport: wake.lastWake.urgency
                ? `${wake.lastWake.transport}, ${wake.lastWake.urgency}`
                : wake.lastWake.transport,
            })}
          </span>
        {/if}
        {#if lastShown}
          <span>
            {m.native_check_last_shown({
              seconds: String(Math.max(0, Math.round((lastShown.shownAt - lastShown.at) / 1000))),
            })}
          </span>
        {/if}
      </div>
    </SettingsRow>
    <!-- A whole row, not a lone outlined button under the lines above. -->
    <SettingsAction icon={BellRing} onclick={() => void test()} testid="native-test">
      {m.native_check_test()}
    </SettingsAction>
    <SettingsRow
      label={m.settings_quick_add_notification()}
      desc={m.settings_quick_add_notification_desc()}
      for="quick-add-notification"
    >
      <Switch
        id="quick-add-notification"
        checked={status.quickAddNotification}
        onCheckedChange={(on) => void quickAddNotification(on)}
      />
    </SettingsRow>
  </SettingsGroup>
{/if}
