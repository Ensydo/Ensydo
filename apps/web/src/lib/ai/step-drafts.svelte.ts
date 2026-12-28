import type { ConsentAsk } from './ask.svelte';
import type { AiError } from './client';

/**
 * Suggest steps' drafts, by task ID (a9p7Ewvq): asked for in a task's ⋯ menu, they show faded
 * under the task's subtasks (StepDrafts) until kept or discarded. Apart from steps.svelte.ts so the
 * task's details only look here, loading the model's code once there's a draft. Not kept: a
 * reload drops them.
 */
export interface StepDraft {
  /** Waiting for the answer */
  busy: boolean;
  /** Stops the request under way (`dropSteps`) */
  abort: AbortController;
  /** Asking before the first request to a place (the consent part, in place) */
  consent: ConsentAsk | null;
  steps: string[];
  error: AiError | null;
  /** Making them subtasks */
  adding: boolean;
}

export const stepDrafts = $state<Record<string, StepDraft>>({});
