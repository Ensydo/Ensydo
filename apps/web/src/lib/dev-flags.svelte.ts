import { PersistedState } from 'runed';

/**
 * A feature in the making, off until its last step lands (AGENTS.md › Workflow: a feature that
 * takes more than one landing keeps its UI behind one of these, so main stays releasable). Each
 * shows as a switch in Settings › Developer, on this device only. Done = the flag and its
 * `on()` checks are removed.
 */
export interface DevFlag {
  /** Stored as `ensydo:<name>`; the Developer switch's test ID is `dev-<name>` */
  readonly name: string;
  readonly label: string;
  readonly desc: string;
  /** The task the feature belongs to */
  readonly task: string;
  readonly state: PersistedState<boolean>;
  on(): boolean;
}

/** Every flag, in the order Settings › Developer lists them */
export const devFlags: DevFlag[] = [];

/** A new feature flag: `export const fooFlag = devFlag('foo', 'Foo', 'What it does.', '<task>')` */
export function devFlag(name: string, label: string, desc: string, task: string): DevFlag {
  if (devFlags.some((f) => f.name === name)) throw new Error(`dev flag ${name} exists twice`);
  // On by default in a test build that names it (VITE_DEV_FLAGS_ON=a,b: an APK to try a feature).
  const on = ((import.meta.env.VITE_DEV_FLAGS_ON as string | undefined) ?? '').split(',');
  const state = new PersistedState<boolean>(`ensydo:${name}`, on.includes(name));
  const flag: DevFlag = { name, label, desc, task, state, on: () => state.current };
  devFlags.push(flag);
  return flag;
}

// Ask had search by meaning's flag (n232y15P): a device that had it on keeps Ask.
if (typeof localStorage !== 'undefined' && localStorage.getItem('ensydo:meaning-search') !== null) {
  if (localStorage.getItem('ensydo:meaning-search') === 'true')
    localStorage.setItem('ensydo:ask', 'true');
  localStorage.removeItem('ensydo:meaning-search');
}

// The flags of features in the making, one line each. Remove a line when its feature is done.
export const playBillingFlag = devFlag(
  'play-billing',
  'Buy Sync in the Play build',
  'Settings › Plan in the Play build sells Sync through Google Play Billing (prices, purchase, manage).',
  'H4wPz55r',
);
export const askFlag = devFlag(
  'ask',
  'Ask',
  'Ask (search, ⌘K, the sidebar, holding +), Suggest steps in a task’s menu, and Ask’s model in Settings › Assist.',
  'RDDu4kBq',
);
export const predictiveBackFlag = devFlag(
  'predictive-back',
  'Predictive Back',
  'Android: Back’s gesture peeks what it goes back to (the open card or sheet, the list before) and shows Android’s home peek with nothing to close. After a restart of the app.',
  'hYNd0mag',
);
export const assistantFlag = devFlag(
  'assistant',
  'Assistant',
  'The Assistant: the bot in the sidebar’s search field (Ctrl/⌘+J) opens it in the task panel’s place; on phones a row at the top of Browse. A demo conversation until a model is wired up.',
  'RDDu4kBq',
);
// Not a feature in the making: a debug option that stays (2026-12-06, ult3oach).
export const meaningScoresFlag = devFlag(
  'meaning-scores',
  'Search by meaning: scores',
  'Search shows each related task’s score next to what it matched by (a debug option for tuning which related tasks come).',
  'ult3oach',
);
