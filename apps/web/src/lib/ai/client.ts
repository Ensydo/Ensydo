/**
 * Ask's requests to the chosen model (providers.ts), straight from this device: no Ensydo server
 * in between. Two API shapes: Anthropic's Messages API and OpenAI's chat completions (OpenAI,
 * Mistral, Ollama, LM Studio and "Other" all speak it). Answers come back as JSON in a schema
 * (structured output), parsed here.
 */
import { lanFetch, viaLan } from './lan';
import type { Provider } from './providers';

/** What a request needs: where, which model, the key (if any) */
export interface ModelSetup {
  provider: Provider;
  /** The API's address (the provider's, or the one typed for a home computer / "Other") */
  base: string;
  model: string;
  key: string | null;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** One request as sent (minus the key): what Settings › Assist › What was sent shows */
export interface ChatRequest {
  system: string;
  messages: ChatTurn[];
  /** The answer's JSON schema */
  schema: Record<string, unknown>;
}

type AiErrorKind =
  /** No answer: offline, refused by CORS, the server isn't running */
  | 'unreachable'
  /** 401/403: the key is wrong or missing */
  | 'key'
  /** 404 on the model, or the server doesn't know it */
  | 'model'
  /** 429 */
  | 'rate'
  /** The answer wasn't the JSON asked for (cut off, refused, a model without structured output) */
  | 'answer'
  | 'server';

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

/** The Messages API version the requests are written for */
const ANTHROPIC_VERSION = '2026-10-21';
/** Room for the answer: Ask's answers are short, but a list of tasks to make can run long (kept
 * within what small and older models allow) */
const MAX_TOKENS = 8192;

const trimBase = (base: string) => base.replace(/\/+$/, '');

function headers(s: ModelSetup): Record<string, string> {
  if (s.provider.anthropic)
    return {
      'content-type': 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      // Anthropic answers a page's request only with this (the key is the user's own, on their
      // own device: what the header is for).
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(s.key ? { 'x-api-key': s.key } : {}),
    };
  return {
    'content-type': 'application/json',
    ...(s.key ? { authorization: `Bearer ${s.key}` } : {}),
  };
}

/** The body sent for `req` (also what "What was sent" keeps, as the key isn't in it) */
export function requestBody(s: ModelSetup, req: ChatRequest): Record<string, unknown> {
  if (s.provider.anthropic)
    return {
      model: s.model,
      max_tokens: MAX_TOKENS,
      system: req.system,
      messages: req.messages,
      output_config: { format: { type: 'json_schema', schema: req.schema } },
    };
  return {
    model: s.model,
    // (OpenAI's own API takes only the newer name for its reasoning models; the others the old)
    ...(s.provider.id === 'openai'
      ? { max_completion_tokens: MAX_TOKENS }
      : { max_tokens: MAX_TOKENS }),
    messages: [{ role: 'system', content: req.system }, ...req.messages],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'answer', strict: true, schema: req.schema },
    },
  };
}

async function send(s: ModelSetup, path: string, init: RequestInit, signal?: AbortSignal) {
  let res: Response;
  try {
    // Plain http from the Android app (a home computer on the Wi-Fi): through the app (lan.ts)
    res = await (viaLan(s.base) ? lanFetch : fetch)(`${trimBase(s.base)}${path}`, {
      ...init,
      headers: headers(s),
      signal,
      // A server that sends the request on elsewhere: refused, as the consent named this address
      redirect: 'error',
      // Never the page's cookies or referrer to someone else's server
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new AiError('unreachable', e instanceof Error ? e.message : String(e));
  }
  if (res.ok) return res;
  const text = await res.text().catch(() => '');
  const message = errorMessage(text) ?? `${res.status} ${res.statusText}`;
  const kind: AiErrorKind =
    res.status === 401 || res.status === 403
      ? 'key'
      : res.status === 404
        ? 'model'
        : res.status === 429
          ? 'rate'
          : 'server';
  throw new AiError(kind, message, res.status);
}

/** The error's own message, from either API's error JSON */
function errorMessage(text: string): string | undefined {
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof j.error === 'string') return j.error;
    return j.error?.message ?? j.message;
  } catch {
    return text.trim().slice(0, 200) || undefined;
  }
}

/** The answer's text, from either API's reply */
export function answerText(s: ModelSetup, reply: unknown): string {
  if (s.provider.anthropic) {
    const r = reply as { stop_reason?: string; content?: { type: string; text?: string }[] };
    if (r.stop_reason === 'refusal') throw new AiError('answer', 'The model declined to answer.');
    if (r.stop_reason === 'max_tokens') throw new AiError('answer', 'The answer was cut off.');
    return (r.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('');
  }
  const r = reply as {
    choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string } }[];
  };
  const c = r.choices?.[0];
  if (c?.message?.refusal) throw new AiError('answer', c.message.refusal);
  if (c?.finish_reason === 'length') throw new AiError('answer', 'The answer was cut off.');
  return c?.message?.content ?? '';
}

/** The JSON in an answer (some local models wrap it in a code fence despite the schema) */
export function parseAnswer<T>(text: string): T {
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(t) as T;
  } catch {
    throw new AiError('answer', 'The answer wasn’t in the expected form.');
  }
}

/** Sends `req` and returns the answer's JSON (not checked against the schema: ask.ts does) */
export async function chat<T>(s: ModelSetup, req: ChatRequest, signal?: AbortSignal): Promise<T> {
  const path = s.provider.anthropic ? '/v1/messages' : '/chat/completions';
  const res = await send(
    s,
    path,
    { method: 'POST', body: JSON.stringify(requestBody(s, req)) },
    signal,
  );
  return parseAnswer<T>(answerText(s, await res.json()));
}

/** The server's models (IDs), to pick from; throws like `chat` (a wrong key, not running) */
export async function listModels(s: ModelSetup, signal?: AbortSignal): Promise<string[]> {
  const path = s.provider.anthropic ? '/v1/models?limit=100' : '/models';
  const res = await send(s, path, { method: 'GET' }, signal);
  const j = (await res.json()) as { data?: { id?: string }[] };
  return (j.data ?? []).map((m) => m.id).filter((id): id is string => !!id);
}

/**
 * Ollama and LM Studio on this computer, with their models: only on a tap ("Find on this
 * computer"), never by itself (a page probing local ports unasked is what browsers warn about).
 */
export async function findLocal(
  providers: Provider[],
  timeoutMs = 2000,
): Promise<{ provider: Provider; models: string[] }[]> {
  const found = await Promise.all(
    providers.map(async (p) => {
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const models = await listModels(
          { provider: p, base: p.base, model: '', key: null },
          signal,
        );
        return [{ provider: p, models }];
      } catch {
        return [];
      }
    }),
  );
  return found.flat();
}
