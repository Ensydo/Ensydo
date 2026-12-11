/**
 * The stage's device settings, from its scenario. Loaded only on the stage (hooks.client.ts): the
 * scenarios are the playground's whole table, which no other start needs (review 12#1).
 */
import { scenarioById } from './scenarios';
import type { StageConfig } from './stage-env';

/** Device settings for the stage, before anything reads them (hooks.client.ts). */
export function stagePrefs(config: StageConfig): Record<string, string> {
  const scenario = scenarioById(config.scenario);
  // (A scenario about the theme has its own.)
  const theme = scenario.theme ?? config.theme;
  return {
    'ensydo:animation-speed': JSON.stringify(String(config.speed ?? 1)),
    ...(theme ? { 'ensydo:theme': theme } : {}),
    // Boards' scenarios open cards in their column (the app's default until kRmk1IQE).
    'ensydo:board-details': '"column"',
    // (The pull to search's hint, lib/pull-hints.ts, learned: no peek moving a list that opens)
    'ensydo:pull-peeks': '3',
    ...scenario.prefs,
    // (/dev/open: its card, over the task's row.)
    ...(config.open ? { 'ensydo:phone-details': '"inline"' } : {}),
    ...config.prefs,
  };
}
