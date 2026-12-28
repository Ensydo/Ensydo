import {
  accountMenu,
  type AccountMenu,
  type AccountMenuActions,
  type AccountSyncRow,
} from '#lib/account-menu.js';
import { app } from '#lib/app.svelte.js';
import { billing, planDay } from '#lib/billing.svelte.js';
import { getStarted } from '#lib/get-started.svelte.js';
import { intlLocale, m } from '#lib/i18n.js';
import { isDesktop } from '#lib/native/platform.js';
import { sendFeedback } from '#lib/send-feedback.svelte.js';
import { syncStatus } from '#lib/trial-status.js';
import { isApple } from '#lib/ui.svelte.js';

/**
 * An account's sync row (the sync flow, T0GEFYhj): the free trial waiting, its days left, or sync
 * paused after it. Nothing without billing, with a paid or free plan, or before the server said
 * what it offers.
 */
function syncRow(): AccountSyncRow | null {
  if (app.local || app.demo || !billing.offer) return null;
  const s = syncStatus(app.me, billing.offer.trialDays ?? 0);
  if (!s) return null;
  const day = (iso: string) => planDay(iso, intlLocale());
  if (s.kind === 'offer')
    return {
      label: m.menu_sync_offer(),
      hint: m.menu_sync_offer_hint({ days: s.days }),
      accent: true,
      offer: true,
    };
  if (s.kind === 'trial')
    return {
      label: m.menu_sync_trial({ days: s.left }),
      hint: m.menu_sync_trial_hint({ date: day(s.until) }),
      accent: s.soon,
      progress: s.progress,
      offer: false,
    };
  return {
    label: m.menu_sync_paused(),
    hint: s.deletes
      ? m.menu_sync_paused_hint({ date: day(s.deletes) })
      : m.menu_sync_paused_local(),
    accent: true,
    offer: false,
  };
}

/**
 * The account menu's rows from the app's state, for the dropdown and the sheet alike
 * (lib/account-menu.ts). Read it in a `$derived` so it follows the state.
 */
export function liveAccountMenu(phone: boolean, actions: AccountMenuActions): AccountMenu {
  return accountMenu(
    {
      local: app.local,
      sync: syncRow(),
      phone,
      inAnApp: isDesktop,
      admin: !app.local && (!!app.me?.admin || !!app.me?.feedback),
      feedbackNew: (app.me?.feedback?.new ?? 0) > 0,
      steps:
        getStarted.begun && getStarted.open.length
          ? { progress: m.start_progress({ done: getStarted.done, total: getStarted.total }) }
          : null,
      feedbackUnread: !!sendFeedback.unread,
      shortcut: isApple ? '⌘,' : 'Ctrl+,',
    },
    {
      syncStart: m.sync_start(),
      syncPromise: m.sync_start_e2e(),
      settings: m.settings_title(),
      admin: m.menu_admin(),
      getStarted: m.start_title(),
      feedbackSend: m.feedback_send(),
      feedbackYours: m.feedback_yours(),
      help: m.menu_help_short(),
      helpTips: m.menu_help(),
      shortcuts: m.shortcuts_title(),
      apps: m.menu_apps(),
      site: m.app_menu_site(),
      reload: m.app_menu_reload(),
      logout: m.action_logout(),
    },
    actions,
  );
}
