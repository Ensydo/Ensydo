import Info from '@lucide/svelte/icons/info';
import MessageSquareText from '@lucide/svelte/icons/message-square-text';
import Monitor from '@lucide/svelte/icons/monitor';
import Download from '@lucide/svelte/icons/download';
import Archive from '@lucide/svelte/icons/archive';
import Bell from '@lucide/svelte/icons/bell';
import Bot from '@lucide/svelte/icons/bot';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import CircleHelp from '@lucide/svelte/icons/circle-help';
import RefreshCw from '@lucide/svelte/icons/refresh-cw';
import CreditCard from '@lucide/svelte/icons/credit-card';
import HeartHandshake from '@lucide/svelte/icons/heart-handshake';
import FlaskConical from '@lucide/svelte/icons/flask-conical';
import LayoutTemplate from '@lucide/svelte/icons/layout-template';
import MailPlus from '@lucide/svelte/icons/mail-plus';
import Palette from '@lucide/svelte/icons/palette';
import Tag from '@lucide/svelte/icons/tag';
import Shield from '@lucide/svelte/icons/shield';
import BrainCircuit from '@lucide/svelte/icons/brain-circuit';
import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
import UserCog from '@lucide/svelte/icons/user-cog';
import UserRound from '@lucide/svelte/icons/user-round';
import Users from '@lucide/svelte/icons/users';
import { app } from '#lib/app.svelte.js';
import { billing } from '#lib/billing.svelte.js';
import { askFlag } from '#lib/dev-flags.svelte.js';
import { languageChoice, m } from '#lib/i18n.js';
import { isDesktop } from '#lib/native/platform.js';
import type { NotificationState } from '#lib/notifications.js';
import { prefs } from '#lib/prefs.svelte.js';
import { sendFeedback } from '#lib/send-feedback.svelte.js';
import { openSyncFlow } from '#lib/sync-flow.svelte.js';
import { themeChoice } from '#lib/theme-choice.svelte.js';
import { languages, themes } from './choices.js';
import type { SettingsSection } from './section-ids.js';

export type { SettingsSection };

/** What Settings.svelte gives its pages, the ones that need more than the app's own state. */
export interface SettingsHost {
  /** Settings are open (a page that fetches or builds something heavy waits for it) */
  readonly open: boolean;
  /** Phones: the sheet, not the dialog */
  readonly phone: boolean;
  /** Whether this device shows notifications (also beside the section in the phone's list) */
  notifications: NotificationState | null;
  /** Closes Settings at once */
  close(): void;
  /** Goes to another section */
  show(id: SettingsSection): void;
  /**
   * A level below the page (a thread in Help, an item in Feedback): its title in the header,
   * and the header's Back (and Back on phones) goes back to the page. The page sets and clears it.
   */
  sub: { title: string; back: () => void } | null;
}
export type SettingsPageProps = { host: SettingsHost };

export type SettingsGroupId = 'app' | 'data' | 'connections' | 'account' | 'admin' | 'help';
/** The groups, in the order of the list */
export const SETTINGS_GROUPS: { id: SettingsGroupId; label: () => string }[] = [
  { id: 'app', label: () => m.settings_group_app() },
  { id: 'connections', label: () => m.settings_group_connections() },
  { id: 'data', label: () => m.settings_group_data() },
  { id: 'account', label: () => m.settings_group_account() },
  { id: 'admin', label: () => m.settings_group_admin() },
  { id: 'help', label: () => m.settings_group_help() },
];

export interface SettingsSectionDef {
  id: SettingsSection;
  label: () => string;
  icon: typeof Bell;
  /** Where its tab is listed (the profile has a card of its own on top) */
  group: SettingsGroupId | null;
  /** Whether its tab is listed (it can still be opened by a link) */
  visible: () => boolean;
  /** What it is for, under its title (task pPydryye: grouped cards) */
  desc: () => string;
  /** What's set in it, next to it in the phone's list */
  value?: (host: SettingsHost) => string;
  /** Its page is built only while Settings are open */
  whileOpen?: true;
  /** Something new waits in it (a dot beside it: a feedback reply, new feedback) */
  dot?: () => boolean;
  /** Instead of its page: does this (Settings close) and says so with true */
  run?: () => boolean;
}

/**
 * The sections, in the order of the lists. Local mode has no account, so none of the account's
 * (they all need the server), and no lock; syncing starts there.
 */
export const SETTINGS_SECTIONS: SettingsSectionDef[] = [
  {
    id: 'profile',
    label: () => m.settings_profile(),
    icon: UserRound,
    group: null,
    visible: () => true,
    desc: () => m.profile_desc(),
  },
  {
    id: 'appearance',
    label: () => m.settings_appearance(),
    icon: Palette,
    group: 'app',
    visible: () => true,
    desc: () => m.settings_appearance_desc(),
    // Theme lives only in Appearance (2q5Zvvqh): a chosen one shows beside it, like a language.
    value: () =>
      themeChoice.current === 'system'
        ? ''
        : (themes().find((t) => t.value === themeChoice.current)?.label ?? ''),
  },
  {
    id: 'notifications',
    label: () => m.settings_notifications(),
    icon: Bell,
    group: 'app',
    visible: () => true,
    desc: () => m.settings_notifications_desc(),
    value: (host) =>
      host.notifications === 'on'
        ? m.settings_value_on()
        : host.notifications === 'off'
          ? m.settings_value_off()
          : '',
  },
  {
    id: 'general',
    label: () => m.settings_general(),
    icon: SlidersHorizontal,
    group: 'app',
    visible: () => true,
    desc: () => m.settings_general_desc(),
    // Following the system is the usual case and says nothing: only a chosen language shows.
    value: () => {
      const language = languageChoice();
      return language === 'system'
        ? ''
        : (languages().find((l) => l.value === language)?.label ?? '');
    },
  },
  {
    // Search by meaning (n232y15P), Ask's model and what it sent (cNWkU9Bm).
    id: 'ai',
    label: () => m.settings_ai(),
    // (K3ehW9jX: Search's said search, not AI; Sparkles is the Updates tab's, Bot the agents')
    icon: BrainCircuit,
    group: 'app',
    visible: () => true,
    desc: () => (askFlag.on() ? m.settings_ai_desc() : m.ai_meaning()),
  },
  {
    // What only the desktop app does (xBNvsl1f): quick add from any app, the background.
    id: 'desktop',
    label: () => m.settings_desktop(),
    icon: Monitor,
    group: 'app',
    visible: () => isDesktop,
    desc: () => m.settings_desktop_desc(),
  },
  {
    // Local mode: calendars are fetched through the server (CORS): a page that leads into sync.
    id: 'calendars',
    label: () => m.settings_calendars(),
    icon: CalendarDays,
    group: 'connections',
    // Local mode too: it says why it needs an account and leads to Start syncing.
    visible: () => true,
    desc: () => m.calendars_desc(),
  },
  {
    id: 'agents',
    label: () => m.settings_agents(),
    icon: Bot,
    group: 'connections',
    // Local mode too: it says why it needs an account and leads to Start syncing.
    visible: () => true,
    desc: () => m.settings_agents_desc(),
    whileOpen: true,
  },
  {
    id: 'templates',
    label: () => m.settings_templates(),
    icon: LayoutTemplate,
    group: 'data',
    visible: () => true,
    desc: () => m.settings_templates_desc(),
  },
  {
    id: 'tags',
    label: () => m.settings_tags(),
    icon: Tag,
    group: 'data',
    visible: () => true,
    desc: () => m.settings_tags_desc(),
  },
  {
    // Backup and Export (a page with one button each).
    id: 'data',
    label: () => m.settings_data(),
    icon: Archive,
    group: 'data',
    visible: () => true,
    desc: () => m.settings_data_desc(),
  },
  {
    // Its own item, to be found.
    id: 'import',
    label: () => m.settings_import(),
    icon: Download,
    group: 'data',
    visible: () => true,
    desc: () => m.import_desc(),
  },
  {
    id: 'sync',
    label: () => m.settings_sync(),
    // The account menu's Start syncing has the same.
    icon: RefreshCw,
    group: 'account',
    // Not a row of the lists: the profile card on top has its button (a row that closed Settings
    // read as a page). Its links (/settings/sync) still start it.
    visible: () => false,
    desc: () => m.sync_start_desc(),
    // The sync flow (T0GEFYhj): its step 1 over the app, the one place that says what an account
    // gives, not a page of Settings.
    run: () => {
      openSyncFlow('settings');
      return true;
    },
  },
  {
    // Servers with billing (paid sync): the plan, first.
    id: 'plan',
    label: () => m.settings_plan(),
    icon: CreditCard,
    group: 'account',
    visible: () => !app.local && app.me?.plan !== undefined,
    desc: () => m.plan_desc(),
    whileOpen: true,
  },
  {
    // Groups (gpdH6hma): free, with or without billing; they need the server.
    id: 'groups',
    label: () => m.settings_groups(),
    icon: Users,
    group: 'account',
    visible: () => !app.local,
    desc: () => m.settings_groups_desc(),
    whileOpen: true,
  },
  {
    // Here, not under Help (hidden 10 layers deep). With an account,
    // Sign-in & unlock and the signed-in devices too.
    id: 'privacy',
    label: () => (app.local ? m.privacy() : m.settings_privacy_security()),
    icon: Shield,
    group: 'account',
    visible: () => true,
    desc: () => (app.local ? m.privacy_desc() : m.settings_privacy_security_desc()),
  },
  // Admins manage the instance: who may join, the accounts (docs/decisions.md).
  {
    id: 'invitations',
    label: () => m.settings_invitations(),
    icon: MailPlus,
    group: 'admin',
    visible: () => !!app.me?.admin && !app.local,
    desc: () => '',
    whileOpen: true,
  },
  {
    id: 'people',
    label: () => m.settings_people(),
    icon: UserCog,
    group: 'admin',
    visible: () => !!app.me?.admin && !app.local,
    desc: () => '',
    whileOpen: true,
  },
  {
    // The in-app feedback's inbox, on the server that takes it (ouzTWmji): its admins, and the
    // agents they allowed (they draft, they can't send). In the Admin menu, not in Settings.
    id: 'feedback',
    label: () => m.settings_feedback(),
    icon: MessageSquareText,
    group: 'admin',
    visible: () => !app.local && !!app.me?.feedback,
    desc: () => m.feedback_admin_desc(),
    whileOpen: true,
    dot: () => (app.me?.feedback?.new ?? 0) > 0,
  },
  {
    // Your own feedback: Send feedback and the threads, next to Help.
    id: 'yourfeedback',
    label: () => m.settings_feedback(),
    icon: MessageSquareText,
    group: 'help',
    visible: () => true,
    desc: () => m.feedback_page_desc(),
    dot: () => sendFeedback.unread > 0,
  },
  {
    // The showcase project lives here on every screen (the rail's Help menu went).
    id: 'help',
    label: () => m.help(),
    icon: CircleHelp,
    group: 'help',
    visible: () => true,
    desc: () => '',
  },
  {
    // Servers without billing, never in the Play build (support.ts): the sidebar's button opens it.
    id: 'support',
    label: () => m.support_row(),
    icon: HeartHandshake,
    group: 'help',
    visible: () => !!billing.donate && billing.sells && !app.local,
    // (The page's row says what it's for)
    desc: () => '',
  },
  {
    // Its own page again: the app first, its links, then the licenses.
    id: 'about',
    label: () => m.settings_about(),
    icon: Info,
    group: 'help',
    visible: () => true,
    desc: () => '',
  },
  {
    id: 'dev',
    label: () => 'Developer',
    icon: FlaskConical,
    group: 'help',
    visible: () => prefs.devSettings.current,
    desc: () => 'Playgrounds for working on the app. They run on demo data and don’t touch yours.',
  },
];

const BY_ID = new Map(SETTINGS_SECTIONS.map((s) => [s.id, s]));
export const settingsSection = (id: SettingsSection) => BY_ID.get(id);
