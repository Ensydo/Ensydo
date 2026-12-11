declare global {
  namespace App {
    interface Error {
      message: string;
      /** What was really thrown (hooks.client.ts handleError), for the crash report (crash.svelte.ts) */
      cause?: unknown;
    }
    interface PageState {
      /** A history entry of its own for the task sheet on phones, so Back closes it */
      sheet?: boolean;
      /** Open sheets and dialogs, each with an entry of its own, so Back closes them (lib/back.svelte.ts) */
      layers?: number[];
      /** How many task links were followed to this entry: closing it doesn't go Back */
      linked?: number;
      /** The task was enlarged into the side panel here (Back to a task a link was in) */
      expanded?: boolean;
      /** The calendar's range and the days it showed here: Back goes through the ranges (calendar-page/history) */
      calendar?: { step: number; range: string; anchor: string; picked: string };
    }
  }
  /** The commit this build is from (short hash), or 'dev' */
  const __APP_VERSION__: string;
  const __APP_TAG__: string;
}

export {};
