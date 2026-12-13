/**
 * The /dev labs Settings › Developer links to (DeveloperPage.svelte). Its own file so that adding a
 * lab changes nothing the app's tests see (1ur0Fwd4): plain data,
 * no imports but `$app/paths` (packages/release unseen.test.ts checks it).
 */
import { resolve } from '$app/paths';

export const devLabs = [
  {
    href: resolve('/dev/meaning'),
    name: 'Search by meaning',
    desc: 'The on-device embedding model: where it downloads from, the download, and how fast it runs here.',
  },
  {
    href: resolve('/dev/area-board'),
    name: 'Area board',
    desc: 'An area as a board: a column per list with its sections; the column width slider.',
  },
  {
    href: resolve('/dev/report-prompt'),
    name: 'Report prompt',
    desc: 'With diagnostics off, something going wrong asks once to send a report of that one error.',
  },
  {
    href: resolve('/dev/account'),
    name: 'Account lab',
    desc: 'Change email, fix a typo, two-factor authentication, log out other devices: on a pretend server.',
  },
  {
    href: resolve('/dev/style'),
    name: 'Style kit',
    desc: 'Every text size, colour, corner, shadow, layer and recipe the app uses, light and dark.',
  },
  {
    href: resolve('/dev/components'),
    name: 'Components',
    desc: 'Every ui component and variant, light and dark, with a mouse or on touch: look here before building a control.',
  },
  {
    href: resolve('/dev/moved'),
    name: 'Moved device lab',
    desc: "Local mode on a phone whose Keystore can't open the kept key: the recovery key, once.",
  },
  {
    href: resolve('/dev/motion'),
    name: 'Motion lab',
    desc: 'Animations on demo data: slowed down, paused, recorded frame by frame.',
  },
  {
    href: resolve('/dev/open'),
    name: 'Open a task lab',
    desc: 'How a task opens: the floating card and its swipes, tuned live, or a sheet.',
  },
  {
    href: resolve('/dev/image-edit'),
    name: 'Image editor lab',
    desc: 'Crop and draw on an attached picture: two ways to lay out the tools.',
  },
  {
    href: resolve('/dev/onboarding'),
    name: 'New user guide',
    desc: 'The whole first-run experience as a graph: minute 1, Get started, the Tour, week-1 offers, tips.',
  },
  {
    href: resolve('/dev/diagram'),
    name: 'Diagram lab',
    desc: 'Mermaid diagrams in descriptions: diagram or code, and wide diagrams on phones.',
  },
  {
    href: resolve('/dev/edge'),
    name: 'Scroll edge lab',
    desc: 'What shows at the top of a scrolled list',
  },
  {
    href: resolve('/dev/row-wrap'),
    name: 'Row details lab',
    desc: 'Where a row’s dates and marks go: beside the title or on a line of their own.',
  },
  {
    href: resolve('/dev/done'),
    name: 'Check-off lab',
    desc: 'Animations for checking off a task and lighting up a row',
  },
  {
    href: resolve('/dev/places'),
    name: 'Where things live',
    desc: 'Reminders, activity, completed, archive and trash: options',
  },
  {
    href: resolve('/dev/habits'),
    name: 'Habit views on phones',
    desc: 'More views for the Habits page on phones: options',
  },
  {
    href: resolve('/dev/habit-plan'),
    name: 'Habit features plan',
    desc: 'Notes, amounts, limits, pause, monthly goals and strength: where each would live.',
  },
  {
    href: resolve('/dev/calm'),
    name: 'Calm lab',
    desc: 'Animations while other work runs: a sync landing, the editor loading. With and without waiting for the motion.',
  },
  {
    href: resolve('/dev/attachments'),
    name: 'Attachment previews',
    desc: 'A preview for each kind of file (photo, video, PDF, audio, documents): options',
  },
  {
    href: resolve('/dev/viewer-look'),
    name: 'Viewer look',
    desc: 'The pictures’ viewer full screen with a panel to tune its buttons: icon sizes, strokes, names under the icons, spacing, centring.',
  },
  {
    href: resolve('/dev/islands-tune'),
    name: 'Islands tuner',
    desc: 'The real app with a panel to tune the islands live: grey, glass, shadows, rims, corners.',
  },
  {
    href: resolve('/dev/float-search'),
    name: 'Floating search lab',
    desc: "Go to's search on phones, its recents joined to the bar, then riding the keyboard; spacing tuned live.",
  },
  {
    href: resolve('/dev/slot-bar'),
    name: 'Slot bar lab',
    desc: 'The phone bar as Inbox · Today · + · Go to · Browse, on demo data.',
  },
  {
    href: resolve('/dev/pill-plus'),
    name: 'Pill plus lab',
    desc: 'The phone bar with + beside the pill, Inbox · Today · Search · Browse in it, the open one’s tint sliding between them.',
  },

  {
    href: resolve('/dev/type-tune'),
    name: 'Text tuner',
    desc: 'The real app with a panel to tune its text live: sizes, weights, line heights, row spacing, the font.',
  },
  {
    href: resolve('/dev/phone-size'),
    name: 'Phone sizes',
    desc: "A task row's text and checkbox on a phone: tune, compare side by side, see the hit area, and a tap test that counts misses per size.",
  },
  {
    href: resolve('/dev/assistant'),
    name: 'Assistant',
    desc: 'The real app with the Assistant on: the bot in the search field opens it in the task panel’s place (a demo conversation).',
  },
  {
    href: resolve('/dev/hold-plus'),
    name: 'Hold +',
    desc: 'The real app on a demo list with Hold + for Task, Note, Routine, Ask on: slide to one and let go.',
  },
  {
    href: resolve('/dev/list-look'),
    name: 'List look',
    desc: 'A busy list with a panel to change how rows look: checkbox, text, details, icons, tags, colours. Presets and your own saved looks.',
  },
  {
    href: resolve('/dev/layout'),
    name: 'List width and view options',
    desc: 'List width per list, centred or left, the task panel’s edge; a calmer View options menu: options',
  },
  {
    href: resolve('/dev/boot-shell'),
    name: 'Start skeleton',
    desc: 'The outline a desktop shows while the app starts, next to, over or in turn with the real app.',
  },
];
