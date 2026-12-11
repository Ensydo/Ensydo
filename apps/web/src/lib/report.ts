import { version } from '$app/env';
import { redact } from '@ensydo/core/redact';
import { isNetworkFailure } from './network-failure';
import { noteProblem } from './review-prompt';
import {
  DEFAULT_SERVER,
  isBundled,
  isExtension,
  isNative,
  serverUrl,
  token,
} from './native/platform';
import type { WorkerReport } from './worker-report';

/**
 * Sends client errors and console warnings to the server's log (POST /api/client-errors), so
 * failures on a phone can be read without a debugger, but only from users who turned on Send
 * diagnostics (`setErrorReports`): by default the app sends nothing (https://app.ensydo.com/t/vMkj6Kku). Errors that can't be sent wait in localStorage for the
 * next try. Anonymous (the server doesn't tie them to the user) and redacted (`redact`): only
 * messages and stacks, never task content or keys.
 */

const QUEUE_KEY = 'ensydo:error-queue';
/**
 * Set while the signed-in user wants diagnostics (./telemetry syncTelemetry), kept in storage so
 * errors before the next login check and in background runs follow it too.
 */
const WANTED_KEY = 'ensydo:error-reports';
const MAX_QUEUED = 20;

interface ClientError {
  at: number;
  where: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  stack?: string;
  version: string;
  native: boolean;
}

function queued(): ClientError[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as ClientError[];
  } catch {
    return [];
  }
}

function save(errors: ClientError[]) {
  try {
    if (errors.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(errors.slice(-MAX_QUEUED)));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {
    // Storage full or unavailable: drop them.
  }
}

/** An API path on the chosen server in the app (or the default before the first login). */
export function apiUrl(path: string): string {
  const origin = isBundled ? serverUrl() || DEFAULT_SERVER : '';
  return `${origin}${path}`;
}

function endpoint(): string {
  return apiUrl('/api/client-errors');
}

let sending = false;
/** Queued while a send was out: sent right after it (else it waited for the next report) */
let again = false;

/** Whether reports may go out: the user wants diagnostics (never in local mode: no server). */
export function wanted(): boolean {
  // The extension sends none (./telemetry).
  if (isExtension) return false;
  try {
    return localStorage.getItem(WANTED_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Turns error reports on or off, with the user's Send diagnostics. Off forgets queued ones. */
export function setErrorReports(on: boolean) {
  try {
    if (on) localStorage.setItem(WANTED_KEY, 'true');
    else localStorage.removeItem(WANTED_KEY);
  } catch {
    // Storage unavailable: nothing is sent.
  }
  if (on) void flushErrors();
  else save([]);
}

/** Sends what's queued. Never throws. */
export async function flushErrors() {
  if (sending) return void (again = true);
  if (!wanted()) return save([]);
  const errors = queued();
  if (!errors.length) return;
  sending = true;
  try {
    const res = await fetch(endpoint(), {
      method: 'POST',
      // The app's session (another origin, no cookie): whose reports these are.
      headers: {
        'content-type': 'application/json',
        ...(token() ? { authorization: `Bearer ${token()}` } : {}),
      },
      body: JSON.stringify({ errors }),
      signal: AbortSignal.timeout(10_000),
    });
    // Sent, or refused for good: either way don't send these again.
    if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429))
      save(queued().slice(errors.length));
  } catch {
    // Offline: keep them for the next try.
    again = false;
  } finally {
    sending = false;
  }
  if (again) {
    again = false;
    await flushErrors();
  }
}

/** The console's own methods, before `reportConsole` wraps them. */
const original = { warn: console.warn.bind(console), error: console.error.bind(console) };

/** Each distinct report goes out once per page load, and at most this many per page load. */
const MAX_PER_PAGE = 50;
const seen = new Set<string>();
const seenDev = new Set<string>();

/**
 * The last errors and warnings, redacted like reports, kept on this device whatever Send
 * diagnostics says: only Send feedback's "Include device info" sends them, when the user taps
 * Send (and "See what's sent" shows them first).
 */
const RECENT_KEY = 'ensydo:recent-errors';
const MAX_RECENT = 20;
type Recent = { at: number; where: string; message: string };

/** Each distinct one is kept once per page load, like reports (a loop of warnings writes once) */
const remembered = new Set<string>();

function remember(entry: Omit<ClientError, 'at' | 'version' | 'native'>) {
  const key = `${entry.level} ${entry.where} ${entry.message}`;
  if (entry.level === 'info' || remembered.has(key) || remembered.size >= MAX_PER_PAGE) return;
  remembered.add(key);
  try {
    const recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as Recent[];
    recent.push({ at: Date.now(), where: entry.where, message: entry.message.slice(0, 400) });
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.slice(-MAX_RECENT)));
  } catch {
    // Storage full or unavailable: none kept.
  }
}

/** The last client errors on this device, newest first, as Send feedback sends them. */
export function recentErrors(): string[] {
  try {
    const recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as Recent[];
    return recent
      .slice(-MAX_RECENT)
      .reverse()
      .map((e) => `${e.message} · ${e.where} · ${new Date(e.at).toISOString()}`.slice(0, 600));
  } catch {
    return [];
  }
}

/** Logging out of an account: the next person here starts without its errors. */
export function forgetRecentErrors() {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    // Unavailable: nothing kept anyway.
  }
}

function queue(entry: Omit<ClientError, 'at' | 'version' | 'native'>) {
  // A client error holds the store review prompt back for a few days (sent or not).
  if (entry.level === 'error') noteProblem();
  remember(entry);
  if (!wanted()) return;
  const key = `${entry.level} ${entry.where} ${entry.message}`;
  // Development diagnostics have a budget of their own: they never crowd out errors.
  const counted = entry.level === 'info' ? seenDev : seen;
  if (counted.has(key) || counted.size >= MAX_PER_PAGE) return;
  counted.add(key);
  save([...queued(), { ...entry, at: Date.now(), version, native: isNative }]);
  void flushErrors();
}

function describe(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/**
 * Reports an error (or anything thrown) with where it happened. Network failures (offline, a
 * timeout, the server restarting) go as warnings. Never throws.
 */
export function reportError(where: string, err: unknown) {
  const network = isNetworkFailure(err);
  (network ? original.warn : original.error)(where, err);
  try {
    const e = err instanceof Error ? err : null;
    queue({
      where: where.slice(0, 100),
      level: network ? 'warn' : 'error',
      message: redact(describe(err)).slice(0, 2000),
      ...(e?.stack ? { stack: redact(e.stack).slice(0, 4000) } : {}),
    });
  } catch {
    // Reporting must never break the app.
  }
}

/**
 * Settings → Developer → Send diagnostics: on by default, but only on devices where Developer is
 * unlocked (prefs.svelte.ts `devSettings`, `devDiagnostics`). Read from storage, not the prefs,
 * so the background run needs no Svelte state.
 */
function diagnosticsOn(): boolean {
  try {
    return (
      localStorage.getItem('ensydo:dev-settings') === 'true' &&
      localStorage.getItem('ensydo:dev-diagnostics') !== 'false'
    );
  } catch {
    return false;
  }
}

/**
 * Development diagnostics: to the server's log like errors, at level info, with the user. Only
 * from devices with Developer unlocked and Send diagnostics on (https://app.ensydo.com/t/bPGhJFzZ),
 * so other people's devices never send them. Like everything sent, never task details (titles,
 * texts, names, https://app.ensydo.com/t/5QemksMo), only IDs, counts and
 * states; redacted on the way like errors. Never throws.
 */
export function reportDev(where: string, message: string) {
  try {
    if (!diagnosticsOn()) return;
    queue({
      where: `dev: ${where}`.slice(0, 100),
      level: 'info',
      message: redact(message).slice(0, 2000),
    });
  } catch {
    // Reporting must never break the app.
  }
}

/**
 * What a problem report may carry: counts, lengths, flags, timings and short names of states or
 * steps (letters, digits and `:_-.+= `, at most 60), never what was written.
 */
export type ProblemState = Record<string, number | boolean | null | string | string[]>;

/** A state name as sent: only the characters a name of ours has, cut short. */
function stateName(text: string) {
  return text.replace(/[^\w:.+\- =]/g, '?').slice(0, 60);
}

/**
 * Something went wrong that throws nothing (a new task that may be lost, lJpkbOZ4): a warning
 * in the server's log with where it happened, the state given and the stack of this call. Sent
 * like errors (anonymous, redacted, with Send diagnostics on), so it also comes from devices
 * without Developer. Never throws.
 */
export function reportProblem(where: string, state: ProblemState) {
  try {
    // As `key=value`, lists as `key: a | b`: quoted (JSON), redact takes longer ones for values.
    const fields = Object.entries(state).map(([k, v]) =>
      Array.isArray(v)
        ? `${stateName(k)}: ${v.map(stateName).join(' | ')}`
        : `${stateName(k)}=${typeof v === 'string' ? stateName(v) : v}`,
    );
    const message = `${where}: ${fields.join(' ')}`;
    original.warn(message);
    const stack = new Error().stack?.split('\n').slice(2).join('\n');
    queue({
      where: where.slice(0, 100),
      level: 'warn',
      message: redact(message).slice(0, 2000),
      ...(stack ? { stack: redact(stack).slice(0, 4000) } : {}),
    });
  } catch {
    // Reporting must never break the app.
  }
}

/**
 * A console argument as text. Only strings and errors: objects can hold anything (a task, a
 * key), so they show as their type.
 */
function argText(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return describe(arg);
  if (typeof arg === 'number' || typeof arg === 'boolean' || arg == null) return String(arg);
  if (Array.isArray(arg)) return `[Array(${arg.length})]`;
  return `[${(arg as object).constructor?.name ?? typeof arg}]`;
}

/** Messages that say nothing about our code. */
const IGNORED = [/^ResizeObserver loop/];

/** Also reports what's written with console.warn and console.error. */
function reportConsole() {
  for (const level of ['warn', 'error'] as const) {
    console[level] = (...args: unknown[]) => {
      original[level](...args);
      try {
        const message = args.map(argText).join(' ');
        if (IGNORED.some((pattern) => pattern.test(message))) return;
        // Where it was called from: the first error's stack, or the call itself (minus this frame).
        const err = args.find((arg) => arg instanceof Error);
        const stack = err?.stack ?? new Error().stack?.split('\n').slice(2).join('\n');
        queue({
          where: `console.${level}`,
          level,
          message: redact(message).slice(0, 2000),
          ...(stack ? { stack: redact(stack).slice(0, 4000) } : {}),
        });
      } catch {
        // Reporting must never break logging.
      }
    };
  }
}

/**
 * Reports uncaught errors, unhandled promise rejections and console warnings and errors, and the
 * service worker's errors (it can't read the user's choice, so it hands them to the page).
 */
export function reportUncaught() {
  navigator.serviceWorker?.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as Partial<WorkerReport> | null;
    if (data?.type !== 'error-report' || typeof data.message !== 'string') return;
    try {
      queue({
        where: String(data.where).slice(0, 100),
        level: data.level === 'warn' ? 'warn' : 'error',
        message: redact(data.message).slice(0, 2000),
        ...(typeof data.stack === 'string' ? { stack: redact(data.stack).slice(0, 4000) } : {}),
      });
    } catch {
      // Reporting must never break the app.
    }
  });
  window.addEventListener('error', (event) => {
    if (IGNORED.some((pattern) => pattern.test(String(event.message)))) return;
    reportError('uncaught', event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    // native/bridge.ts: the background page's run was ended by native code, not an error
    if ((event.reason as { name?: unknown } | null)?.name === 'BridgeGone') return;
    reportError('unhandled', event.reason);
  });
  reportConsole();
  void flushErrors();
}
