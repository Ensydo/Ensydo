import type { Component } from 'svelte';
import CalendarSettings from '../CalendarSettings.svelte';
import PlanSettings from '../PlanSettings.svelte';
import ServerInvitations from '../ServerInvitations.svelte';
import ServerPeople from '../ServerPeople.svelte';
import TagSettings from '../TagSettings.svelte';
import TemplateSettings from '../TemplateSettings.svelte';
import AgentsPage from './AgentsPage.svelte';
import AboutPage from './AboutPage.svelte';
import AppearancePage from './AppearancePage.svelte';
import DataPage from './DataPage.svelte';
import ImportPage from './ImportPage.svelte';
import GeneralPage from './GeneralPage.svelte';
import HelpPage from './HelpPage.svelte';
import NotificationsPage from './NotificationsPage.svelte';
import PrivacyPage from './PrivacyPage.svelte';
import ProfilePage from './ProfilePage.svelte';
import type { SettingsSection } from './section-ids.js';
import SupportPage from './SupportPage.svelte';
import SyncPage from './SyncPage.svelte';
import YourFeedbackPage from './YourFeedbackPage.svelte';

/**
 * A page takes `SettingsPageProps` (sections.ts) or nothing (the ones that were components
 * already do), so any props: svelte-check can't tell a component without props from one taking
 * `host`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = Component<any>;

/** What a section shows: its page, in the bundle or loaded when it's first opened. */
export type SettingsPage = { page: Page } | { load: () => Promise<{ default: Page }> };

/** Every section's page (the type makes a new section name one). */
export const SETTINGS_PAGES: Record<SettingsSection, SettingsPage> = {
  profile: { page: ProfilePage },
  general: { page: GeneralPage },
  // Only in the desktop app.
  desktop: { load: () => import('./DesktopPage.svelte') },
  appearance: { page: AppearancePage },
  notifications: { page: NotificationsPage },
  calendars: { page: CalendarSettings },
  templates: { page: TemplateSettings },
  tags: { page: TagSettings },
  data: { page: DataPage },
  import: { page: ImportPage },
  sync: { page: SyncPage },
  plan: { page: PlanSettings },
  privacy: { page: PrivacyPage },
  agents: { page: AgentsPage },
  invitations: { page: ServerInvitations },
  people: { page: ServerPeople },
  // Only admins go there (the Admin menu).
  feedback: { load: () => import('../feedback/FeedbackInbox.svelte') },
  yourfeedback: { page: YourFeedbackPage },
  help: { page: HelpPage },
  support: { page: SupportPage },
  about: { page: AboutPage },
  // Loads search by meaning's controller.
  ai: { load: () => import('./AiPage.svelte') },
  // Loads the groups' state and flows.
  groups: { load: () => import('./GroupsPage.svelte') },
  // Only developers go there.
  dev: { load: () => import('./DeveloperPage.svelte') },
};
