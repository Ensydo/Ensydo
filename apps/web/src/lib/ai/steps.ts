/**
 * Suggest steps (a9p7Ewvq, plan RDDu4kBq): a task's ⋯ menu asks the model to break the task down,
 * and the steps it suggests show as faded drafts under the task, made into subtasks only once
 * kept. This file builds the request (the task, its list, the subtasks it has) and reads the
 * answer back.
 */
import type { ChatRequest } from './client';

/** The most steps kept from one answer */
export const MAX_STEPS = 8;
const BODY_CHARS = 1500;
const STEP_CHARS = 200;

export const STEPS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['steps'],
  properties: {
    steps: {
      type: 'array',
      description: `The next steps, in order, at most ${MAX_STEPS}: each a short task title`,
      items: { type: 'string' },
    },
  },
} as const;

export interface StepsInput {
  title: string;
  body: string;
  checklist: string[];
  /** Its subtasks' titles (the steps it has) */
  subtasks: string[];
  list: string;
  /** Today, YYYY-MM-DD */
  today: string;
  /** The app's language, for the steps when the task doesn't say */
  language: string;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function stepsRequest(input: StepsInput): ChatRequest {
  const lines = [`Task: ${oneLine(input.title) || '(untitled)'}`, `List: ${oneLine(input.list)}`];
  if (input.body.trim()) lines.push(`Description: ${oneLine(cut(input.body, BODY_CHARS))}`);
  if (input.checklist.length) lines.push(`Checklist: ${input.checklist.map(oneLine).join('; ')}`);
  if (input.subtasks.length)
    lines.push(`Subtasks it has: ${input.subtasks.map(oneLine).join('; ')}`);
  return {
    system: [
      'You help a person break a task down into steps in Ensydo, a task manager.',
      `Suggest up to ${MAX_STEPS} concrete next steps, in order, each a short task title that starts with a verb.`,
      'Leave out steps the task already has as subtasks or checklist lines.',
      `Write them in the language of the task (the app is in ${input.language}).`,
      `Today is ${input.today}.`,
    ].join('\n'),
    messages: [{ role: 'user', content: lines.join('\n') }],
    schema: STEPS_SCHEMA,
  };
}

/** The steps from the model's JSON: trimmed, one line, no repeats or ones it has, at most MAX_STEPS */
export function readSteps(raw: unknown, has: string[] = []): string[] {
  const steps = (raw as { steps?: unknown } | null)?.steps;
  if (!Array.isArray(steps)) return [];
  const seen = new Set(has.map((s) => oneLine(s).toLowerCase()));
  const out: string[] = [];
  for (const s of steps) {
    if (typeof s !== 'string') continue;
    const text = cut(oneLine(s).replace(/^(?:[-*•]|\d+[.)])\s+/, ''), STEP_CHARS);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
    if (out.length >= MAX_STEPS) break;
  }
  return out;
}
