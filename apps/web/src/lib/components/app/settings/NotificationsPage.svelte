<script lang="ts">
  import BellOff from '@lucide/svelte/icons/bell-off';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { nudgeSettingOf, streakSettingOf } from '@ensydo/core';
  import { reminderLabel, timeLabel, TIMED_REMINDERS } from '#lib/dates.js';
  import { unconfirmed } from '#lib/email-confirm.js';
  import { getLocale, m } from '#lib/i18n.js';
  import { isNative } from '#lib/native/platform.js';
  import {
    disableNotifications,
    enableNotifications,
    pushFailed,
    sendTestNotification,
  } from '#lib/notifications.js';
  import { setReminderEmails } from '#lib/api.js';
  import NativeHealth from '../NativeHealth.svelte';
  import { SettingsBanner, SettingsGroup, SettingsRow, SettingsSelect } from './index.js';
  import type { SettingsPageProps } from './sections.js';

  let { host }: SettingsPageProps = $props();

  let notifyBusy = $state(false);
  let notifyError = $state<string | null>(null);

  /** The automatic reminder of a task given a time: off, or one of the usual ones before it */
  const OFF = 'off';
  const defaultReminders = [
    { value: OFF, label: m.default_reminder_off() },
    ...TIMED_REMINDERS.map((r) => ({ value: String(r), label: reminderLabel(r, true) })),
  ];
  const defaultReminder = $derived(
    app.synced.defaultReminder.current === null ? OFF : String(app.synced.defaultReminder.current),
  );

  /**
   * The daily overdue nudge (core's nudge.ts): off, or every day or on weekdays at one of the
   * usual times, in one picker ("daily@09:00")
   */
  const NUDGE_TIMES = ['07:00', '08:00', '09:00', '10:00', '12:00', '18:00', '20:00'];
  const nudgeLabel = (days: string, time: string) =>
    days === 'off'
      ? m.nudge_off()
      : `${days === 'weekdays' ? m.nudge_weekdays() : m.nudge_daily()}, ${timeLabel(time)}`;
  const nudgeOptions = $derived([
    { value: 'off', label: m.nudge_off() },
    ...(['daily', 'weekdays'] as const).flatMap((days) =>
      NUDGE_TIMES.map((time) => ({
        value: `${days}@${time}`,
        label: nudgeLabel(days, time),
        group: days,
      })),
    ),
  ]);
  const nudge = $derived.by(() => {
    const { days, time } = nudgeSettingOf({
      overdueNudge: app.synced.overdueNudge.current,
      overdueNudgeTime: app.synced.overdueNudgeTime.current,
    });
    return { value: days === 'off' ? 'off' : `${days}@${time}`, label: nudgeLabel(days, time) };
  });
  function pickNudge(value: string) {
    const [days, time] = value.split('@');
    app.synced.overdueNudge.current = days!;
    if (time) app.synced.overdueNudgeTime.current = time;
  }

  /**
   * The streak reminder (core's streak-reminder.ts): off, or at one of the evening times, in one
   * picker
   */
  const STREAK_TIMES = ['12:00', '15:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'];
  const streakOptions = $derived([
    { value: 'off', label: m.nudge_off() },
    ...STREAK_TIMES.map((time) => ({ value: time, label: timeLabel(time) })),
  ]);
  const streak = $derived.by(() => {
    const { on, time } = streakSettingOf({
      streakReminder: app.synced.streakReminder.current,
      streakReminderTime: app.synced.streakReminderTime.current,
    });
    return { value: on ? time : 'off', label: on ? timeLabel(time) : m.nudge_off() };
  });
  function pickStreak(value: string) {
    app.synced.streakReminder.current = value === 'off' ? 'off' : 'on';
    if (value !== 'off') app.synced.streakReminderTime.current = value;
  }

  /** What others do in shared lists that's told, by default (lib/activity.ts) */
  const activitySwitches = $derived([
    {
      id: 'notify-assigned',
      label: m.notify_assigned(),
      desc: '',
      pref: app.synced.notifyAssigned,
    },
    {
      id: 'notify-comments',
      label: m.notify_comments(),
      desc: m.notify_comments_desc(),
      pref: app.synced.notifyComments,
    },
    {
      id: 'notify-completed',
      label: m.notify_completed(),
      desc: '',
      pref: app.synced.notifyCompleted,
    },
    {
      id: 'notify-all',
      label: m.notify_all(),
      desc: m.notify_all_desc(),
      pref: app.synced.notifyAll,
    },
  ]);

  async function toggleNotifications() {
    notifyBusy = true;
    notifyError = null;
    try {
      host.notifications =
        host.notifications === 'on' ? await disableNotifications() : await enableNotifications();
      // The Android app: reminders on or off in the snapshot.
      app.snapshotSoon();
    } catch (e) {
      notifyError = pushFailed(e) ? m.notifications_push_failed() : m.settings_offline();
    } finally {
      notifyBusy = false;
    }
  }

  /** Shows what a reminder looks like on this device */
  async function sendTest() {
    notifyError = null;
    try {
      if (!(await sendTestNotification())) notifyError = m.settings_notifications_test_failed();
    } catch {
      notifyError = m.settings_notifications_test_failed();
    }
  }

  let emailBusy = $state(false);
  /** Reminder emails, in the app's current language. */
  async function toggleEmails(on: boolean) {
    emailBusy = true;
    notifyError = null;
    try {
      await setReminderEmails(on, getLocale() === 'de' ? 'de' : 'en');
      if (app.me?.reminderEmails) app.me.reminderEmails.on = on;
    } catch {
      notifyError = m.settings_offline();
    } finally {
      emailBusy = false;
    }
  }
</script>

<SettingsGroup title={m.reminders()}>
  {#if host.notifications === 'unsupported' || host.notifications === 'blocked'}
    <SettingsRow>
      <SettingsBanner icon={BellOff}>
        {#if host.notifications === 'unsupported'}
          {m.settings_notifications_unsupported()}
        {:else}
          {m.settings_notifications_blocked()}
          {#if !isNative}<span class="mt-0.5 block text-xs opacity-80"
              >{m.settings_notifications_blocked_fix()}</span
            >{/if}
        {/if}
      </SettingsBanner>
    </SettingsRow>
  {:else if host.notifications}
    <SettingsRow label={m.settings_notifications_here()} for="notifications-here">
      <Switch
        id="notifications-here"
        checked={host.notifications === 'on'}
        disabled={notifyBusy}
        onCheckedChange={() => void toggleNotifications()}
      />
    </SettingsRow>
    {#if host.notifications === 'on'}
      <SettingsRow label={m.settings_notifications_test()}>
        <Button
          variant="outline"
          size="sm"
          data-testid="notifications-test"
          onclick={() => void sendTest()}>{m.settings_notifications_test()}</Button
        >
      </SettingsRow>
    {/if}
  {/if}
  {#if app.me?.reminderEmails?.available}
    {@const waiting = unconfirmed(app.me)}
    <!-- Only to a confirmed address (the server sends none before): off until then. -->
    <SettingsRow
      label={m.settings_reminder_emails()}
      desc={`${
        waiting
          ? m.settings_reminder_emails_unconfirmed({ email: app.me.email ?? '' })
          : m.settings_reminder_emails_desc({ email: app.me.email ?? '' })
      } ${m.settings_reminder_emails_limit()}`}
      for="reminder-emails"
    >
      <Switch
        id="reminder-emails"
        checked={!waiting && (app.me.reminderEmails?.on ?? false)}
        disabled={emailBusy || waiting}
        onCheckedChange={(on) => void toggleEmails(on)}
      />
    </SettingsRow>
  {/if}
  <SettingsRow label={m.default_reminder()} desc={m.default_reminder_desc()} for="default-reminder">
    <SettingsSelect
      id="default-reminder"
      testid="default-reminder"
      value={defaultReminder}
      options={defaultReminders}
      shown={reminderLabel(Number(defaultReminder), true)}
      onchange={(v) => (app.synced.defaultReminder.current = v === OFF ? null : Number(v))}
    />
  </SettingsRow>
  <SettingsRow label={m.nudge_setting()} desc={m.nudge_setting_desc()} for="overdue-nudge">
    <SettingsSelect
      id="overdue-nudge"
      testid="overdue-nudge"
      value={nudge.value}
      options={nudgeOptions}
      shown={nudge.label}
      onchange={pickNudge}
    />
  </SettingsRow>
  <SettingsRow label={m.streak_setting()} desc={m.streak_setting_desc()} for="streak-reminder">
    <SettingsSelect
      id="streak-reminder"
      testid="streak-reminder"
      value={streak.value}
      options={streakOptions}
      shown={streak.label}
      onchange={pickStreak}
    />
  </SettingsRow>
</SettingsGroup>
{#if notifyError}
  <p class="text-destructive px-4 text-sm" role="alert">{notifyError}</p>
{/if}
{#if isNative}
  <NativeHealth notifications={host.notifications} />
{/if}
<!-- Worked out on each device (lib/activity.ts): the defaults; a list's menu can
     say otherwise. -->
<SettingsGroup title={m.settings_activity()} desc={m.settings_activity_desc()}>
  {#each activitySwitches as a (a.id)}
    <SettingsRow label={a.label} desc={a.desc || undefined} for={a.id}>
      <Switch id={a.id} checked={a.pref.current} onCheckedChange={(on) => (a.pref.current = on)} />
    </SettingsRow>
  {/each}
</SettingsGroup>
<!-- lib/own-edits.ts: worked out on each device too. -->
<SettingsGroup title={m.settings_own_devices()}>
  <SettingsRow
    label={m.notify_own_devices()}
    desc={m.notify_own_devices_desc()}
    for="notify-own-devices"
  >
    <Switch
      id="notify-own-devices"
      checked={app.synced.notifyOwnDevices.current}
      onCheckedChange={(on) => (app.synced.notifyOwnDevices.current = on)}
    />
  </SettingsRow>
</SettingsGroup>
