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
    href: resolve('/dev/report-prompt'),
    name: 'Report prompt',
    desc: 'With diagnostics off, something going wrong asks once to send a report of that one error.',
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
    href: resolve('/dev/two-step'),
    name: 'Two-factor setup lab',
    desc: 'Setting up two-factor authentication step by step, on made-up data.',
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
    href: resolve('/dev/onboarding'),
    name: 'New user guide',
    desc: 'The whole first-run experience as a graph: minute 1, Get started, the Tour, week-1 offers, tips.',
  },
  {
    href: resolve('/dev/done'),
    name: 'Check-off lab',
    desc: 'Animations for checking off a task and lighting up a row',
  },
  {
    href: resolve('/dev/assistant'),
    name: 'Assistant',
    desc: 'The real app with the Assistant on: the bot in the search field opens it in the task panel’s place (a demo conversation).',
  },
  {
    href: resolve('/dev/boot-shell'),
    name: 'Start skeleton',
    desc: 'The outline a desktop shows while the app starts, next to, over or in turn with the real app.',
  },
];
