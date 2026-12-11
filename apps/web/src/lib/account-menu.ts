import type { Component } from 'svelte';
import CircleHelp from '@lucide/svelte/icons/circle-help';
import Globe from '@lucide/svelte/icons/globe';
import Keyboard from '@lucide/svelte/icons/keyboard';
import LogOut from '@lucide/svelte/icons/log-out';
import MessageSquareText from '@lucide/svelte/icons/message-square-text';
import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
import RefreshCw from '@lucide/svelte/icons/refresh-cw';
import Rocket from '@lucide/svelte/icons/rocket';
import RotateCw from '@lucide/svelte/icons/rotate-cw';
import SettingsIcon from '@lucide/svelte/icons/settings';
import ShieldCheck from '@lucide/svelte/icons/shield-check';
import type { SettingsSection } from '#lib/components/app/settings/section-ids.js';

/**
 * The account menu's rows, one list for the desktop's dropdown (NavUser) and the phone's sheet
 * (AccountSheet), so both always show the same things in the same order (the phone
 * matching the desktop exactly, from the same code). Each draws them its own way.
 *
 *   This device / you            (AccountCard)
 *   Start syncing                `start`: under the card, in local mode in the accent; with an
 *                                account, where its sync stands (`sync`: the trial and its days)
 *   ─────
 *   Theme                        (AccountCard)
 *   Settings                     `settings`
 *   Admin                        `admin`: only for admins and the agents they allowed
 *   ─────
 *   Get started · Send feedback · Help ›   `main` (Help's rows: `help`)
 *   ─────
 *   Log out                      `end`
 */
export interface AccountRow {
  testid: string;
  icon: Component<{ class?: string }>;
  label: string;
  /** A second, muted line (Start syncing's promise) */
  hint?: string;
  /** At the end: Get started's progress, Settings' shortcut */
  trail?: string;
  /** A dot: something new there */
  dot?: boolean;
  /** In the accent (Start syncing) */
  accent?: boolean;
  /** A thin bar under the hint, 0–1 (the trial's days) */
  progress?: number;
  /** Quieter (Log out) */
  muted?: boolean;
  /** Help: its rows, a submenu on desktop and a second sheet on phones */
  sub?: AccountRow[];
  run: () => void;
}

export interface AccountMenu {
  start: AccountRow | null;
  settings: AccountRow;
  /** The Admin menu (people, invitations, feedback): admins and the agents they allowed */
  admin: AccountRow | null;
  main: AccountRow[];
  end: AccountRow;
}

/** The sync row of an account (lib/trial-status.ts says which, the live menu words it) */
export interface AccountSyncRow {
  label: string;
  hint: string;
  accent: boolean;
  progress?: number;
  /** Opens the free trial's offer, not Settings › Plan */
  offer: boolean;
}

export interface AccountMenuState {
  local: boolean;
  /** With an account (the sync flow, T0GEFYhj): where its sync stands; null: no row */
  sync?: AccountSyncRow | null;
  /** Phones: no Keyboard shortcuts (no keyboard) */
  phone: boolean;
  /** Inside one of the apps: Get the apps is left out (you have one) */
  inAnApp: boolean;
  /** Admin menu: shown, and whether feedback waits in it */
  admin: boolean;
  feedbackNew: boolean;
  /** Get started while it has open steps: its progress, said as on the card ("1 of 4") */
  steps: { progress: string } | null;
  feedbackUnread: boolean;
  shortcut: string;
}

export interface AccountMenuText {
  syncStart: string;
  syncPromise: string;
  settings: string;
  admin: string;
  getStarted: string;
  feedbackSend: string;
  feedbackYours: string;
  help: string;
  helpTips: string;
  shortcuts: string;
  apps: string;
  site: string;
  reload: string;
  logout: string;
}

export interface AccountMenuActions {
  openSettings: (section?: SettingsSection) => void;
  /** The Admin menu, on its first section */
  openAdmin: () => void;
  /** The free trial's offer (TrialOfferScreen) */
  offerTrial: () => void;
  /** Local mode's Create an account: the sync flow's step 1, or Settings › its page */
  startSyncing: () => void;
  showSteps: () => void;
  sendFeedback: () => void;
  shortcuts: () => void;
  apps: () => void;
  site: () => void;
  reload: () => void;
  logout: () => void;
}

export function accountMenu(
  s: AccountMenuState,
  t: AccountMenuText,
  a: AccountMenuActions,
): AccountMenu {
  const help: AccountRow[] = [
    { testid: 'menu-help', icon: CircleHelp, label: t.helpTips, run: () => a.openSettings('help') },
    ...(s.phone
      ? []
      : [
          {
            testid: 'open-shortcuts',
            icon: Keyboard,
            label: t.shortcuts,
            trail: '?',
            run: a.shortcuts,
          },
        ]),
    ...(s.inAnApp
      ? []
      : [{ testid: 'menu-apps', icon: MonitorSmartphone, label: t.apps, run: a.apps }]),
    { testid: 'app-menu-site', icon: Globe, label: t.site, run: a.site },
    { testid: 'app-menu-reload', icon: RotateCw, label: t.reload, run: a.reload },
  ];
  return {
    start: s.local
      ? {
          testid: 'menu-start-syncing',
          icon: RefreshCw,
          label: t.syncStart,
          hint: t.syncPromise,
          accent: true,
          run: a.startSyncing,
        }
      : s.sync
        ? {
            testid: 'menu-sync',
            icon: RefreshCw,
            label: s.sync.label,
            hint: s.sync.hint,
            accent: s.sync.accent,
            ...(s.sync.progress !== undefined ? { progress: s.sync.progress } : {}),
            run: s.sync.offer ? a.offerTrial : () => a.openSettings('plan'),
          }
        : null,
    settings: {
      testid: 'open-settings',
      icon: SettingsIcon,
      label: t.settings,
      trail: s.phone ? undefined : s.shortcut,
      run: () => a.openSettings(),
    },
    admin: s.admin
      ? {
          testid: 'open-admin',
          icon: ShieldCheck,
          label: t.admin,
          dot: s.feedbackNew,
          run: a.openAdmin,
        }
      : null,
    main: [
      // Always here while steps are open, whatever was hidden or skipped (B4Wph02B)
      ...(s.steps
        ? [
            {
              testid: 'menu-start',
              icon: Rocket,
              label: t.getStarted,
              trail: s.steps.progress,
              run: a.showSteps,
            },
          ]
        : []),
      // Send feedback (ouzTWmji); with a reply waiting, Your feedback, with a dot
      s.feedbackUnread
        ? {
            testid: 'menu-feedback',
            icon: MessageSquareText,
            label: t.feedbackYours,
            dot: true,
            run: () => a.openSettings('yourfeedback'),
          }
        : {
            testid: 'menu-feedback',
            icon: MessageSquareText,
            label: t.feedbackSend,
            run: a.sendFeedback,
          },
      { testid: 'menu-help-more', icon: CircleHelp, label: t.help, sub: help, run: () => {} },
    ],
    // Local mode too: its Log out keeps the data (deleting everything is in Settings › Your data)
    end: { testid: 'logout', icon: LogOut, label: t.logout, run: a.logout },
  };
}
