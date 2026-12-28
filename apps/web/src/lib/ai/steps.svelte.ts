/**
 * Suggest steps (a9p7Ewvq): asks the model for a task's next steps and keeps them as drafts
 * (step-drafts.svelte.ts) until they're kept as subtasks or discarded. The same model, consent and
 * "What was sent" as Ask's.
 */
import type { Task } from '@ensydo/kernel';
import { localDate } from '../dates';
import { getLocale } from '../i18n';
import type { Workspace } from '../workspace/workspace.svelte';
import { agree, modelSetup, sendKept } from './ask.svelte';
import { openAsk } from './ask-ui.svelte';
import { sharedWith } from './ask-changes';
import { AiError } from './client';
import { stepDrafts } from './step-drafts.svelte';
import { readSteps, stepsRequest } from './steps';

/** Asks for `task`'s steps; without a model, Ask's sheet shows how to set one up */
export async function suggestSteps(ws: Workspace, task: Task): Promise<void> {
  if (stepDrafts[task.id]?.busy || stepDrafts[task.id]?.adding) return;
  const setup = await modelSetup();
  if (!setup) return openAsk();
  const abort = new AbortController();
  stepDrafts[task.id] = {
    busy: true,
    abort,
    consent: null,
    steps: [],
    error: null,
    adding: false,
  };
  const draft = stepDrafts[task.id]!;
  const list = ws.data.view.lists.find((l) => l.id === task.listId);
  const people = sharedWith(task.listId);
  const shared = list && people ? [{ id: list.id, name: list.name, sharedWith: people }] : [];
  const ok = await agree(setup, shared, (c) => (draft.consent = c));
  draft.consent = null;
  if (!ok) {
    delete stepDrafts[task.id];
    return;
  }
  const has = (ws.data.view.subtasks.get(task.id) ?? []).map((s) => s.title);
  const request = stepsRequest({
    title: task.title,
    body: task.body,
    checklist: task.checklist.map((c) => c.text),
    subtasks: has,
    list: list?.name ?? '',
    today: localDate(),
    language: getLocale() === 'de' ? 'German' : 'English',
  });
  try {
    const steps = readSteps(await sendKept(setup, request, abort.signal), [
      ...has,
      ...task.checklist.map((c) => c.text),
    ]);
    if (!steps.length) throw new AiError('answer', 'no steps');
    draft.steps = steps;
  } catch (e) {
    // Stopped: the draft is gone
    if (abort.signal.aborted) return;
    draft.error = e instanceof AiError ? e : new AiError('server', String(e));
  } finally {
    draft.busy = false;
  }
}

/** Makes steps of `task`'s draft its subtasks, word for word, in order (`at`: just that one, else all) */
export async function keepSteps(ws: Workspace, task: Task, at?: number): Promise<void> {
  const draft = stepDrafts[task.id];
  if (!draft || draft.adding) return;
  const steps = at === undefined ? [...draft.steps] : draft.steps.slice(at, at + 1);
  draft.adding = true;
  try {
    for (const s of steps) await ws.act.addSubtask(task, s, { asWritten: true });
  } finally {
    draft.adding = false;
  }
  draft.steps = draft.steps.filter((s) => !steps.includes(s));
  if (!draft.steps.length) delete stepDrafts[task.id];
}

/** Leaves a step out (`at`), or the whole draft (stopping its request when it's still waiting) */
export function dropSteps(taskId: string, at?: number): void {
  const draft = stepDrafts[taskId];
  if (!draft) return;
  if (at !== undefined) draft.steps = draft.steps.filter((_, i) => i !== at);
  if (at === undefined) draft.abort.abort();
  if (at === undefined || (!draft.steps.length && !draft.busy)) delete stepDrafts[taskId];
}
