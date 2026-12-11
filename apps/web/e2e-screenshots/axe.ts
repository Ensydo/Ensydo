import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { AxeFinding } from '../dev/axe-report';

/**
 * The accessibility check (BJoidY8h): axe-core over what's on the screen, run by the screenshot
 * tool on the main screens it takes (every one with AXE=all), desktop and phone, light and dark.
 * Rules, not values: axe decides what fails (contrast, names, labels, roles, focus), the spec
 * restates no colour or size.
 * What fails the run and what's known: dev/axe-report.ts.
 */

/** WCAG 2.2 A and AA, as axe tags them (2.0, 2.1 and 2.2 rules each carry their own tag). */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * The screens checked (`<area>/<name>` of the screenshot tool), at each size they're taken at: the
 * main ones (sign-in, Today, a list, the board, the calendar, task details, search, habits,
 * settings, the phone's menus). axe takes 1-3 s a screen, so all ~110 would add ~9 min to the
 * release's `visual` gate; `AXE=all` checks every screen (the nightly run, a11y-nightly.yaml).
 */
const MAIN = new Set([
  'Account/start',
  'Account/login',
  'Smart views/today',
  'Smart views/upcoming',
  'Lists/list-view',
  'Board/board',
  'Sidebar/calendar',
  'Task details/side-panel',
  'Task details/phone-full-screen',
  'Task details/more-menu',
  'Search/search-empty',
  'Habits/habits',
  'Settings/settings-general',
  'Settings/settings-menu',
  'Round buttons/nav-all-lists',
]);

/** Whether the screenshot tool runs axe on this screen. */
export const checks = (area: string, name: string) =>
  process.env.AXE === 'all' || MAIN.has(`${area}/${name}`);

/**
 * Runs axe on the page as it is now: every rule, or only `color-contrast` (the one rule the
 * theme changes, so the second theme of a screen needs no more).
 */
export async function axe(page: Page, only?: 'color-contrast'): Promise<AxeFinding[]> {
  let builder = new AxeBuilder({ page }).options({ resultTypes: ['violations'] });
  builder = only ? builder.withRules([only]) : builder.withTags(TAGS);
  const { violations } = await builder.analyze();
  return violations.map((v) => ({
    rule: v.id,
    impact: v.impact ?? 'unknown',
    help: v.help,
    targets: v.nodes.map((n) => n.target.map(String).join(' >> ')),
    html: v.nodes.map((n) => n.html),
  }));
}
