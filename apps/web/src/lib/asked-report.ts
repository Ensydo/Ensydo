import { redact } from '@ensydo/core/redact';
import { viewAtSegment } from './routes';

/**
 * A report the person is asked for when something goes wrong while Send diagnostics is off
 * (https://app.ensydo.com/t/8hkzzCvi; "Something went wrong. Send a
 * report?"). One report is that one error: what kind it was, its message and stack, the app's
 * version and platform, the screen and two timings. **Never task details** (titles, bodies,
 * comments, tags, list names, file names, search text): the builder keeps
 * an allowlist of fields, takes the screen from the path's shape (never the path itself), drops
 * every quoted value from the message and keeps only the stack's frames. What it returns is
 * exactly what's sent, and "What's in it" shows it before sending.
 *
 * Pure functions, no Svelte and no storage, so the unit tests can check every rule; the state
 * (once per kind, the queue) is in ./asked-report-queue.
 */

/** Where the error showed: a crash toast, an uncaught error, a problem banner */
export type ReportSource = 'crash' | 'uncaught' | 'banner';

export interface AskedReport {
  /** Tells one kind of error from another (`reportKind`): asked once per kind and session */
  kind: string;
  source: ReportSource;
  /** Our name for the place (a part's name, a banner's key stem): `[a-z0-9 :._-]`, ≤ 60 */
  where: string;
  /** The error's name and message, redacted, quoted values out, ≤ 300 characters */
  message: string;
  /** The stack's frames only (function, file, line), redacted, ≤ 30 frames */
  stack: string[];
  version: string;
  platform: 'android' | 'desktop' | 'web';
  /** The screen's shape: `/today`, `/l/:id`, `/settings/privacy`, `/other` */
  screen: string;
  /** When it happened (ms since the epoch) */
  at: number;
  /** Since the page started (ms): right at start or after hours */
  uptime: number;
}

const MAX_MESSAGE = 300;
const MAX_FRAMES = 30;
const MAX_FRAME = 200;

/**
 * The problem banners (feedback.svelte.ts `warn`, by key stem) that ask: things that failed. Not
 * notices that only inform (plans, the sync limit, a revoked reset) or offers.
 */
export const REPORTED_BANNERS: readonly string[] = [
  'save',
  'task-not-saved',
  'read',
  'attach',
  'attachment',
  'picture',
  'drawing',
  'export',
  'copy',
  'duplicate',
  'move',
  'restore-files',
  'local-backup',
  'shared-file',
];

/** Whether a banner with this key asks for a report */
export const reportedBanner = (key: string) => REPORTED_BANNERS.includes(bannerWhere(key));

/** A name of ours: only `[a-z0-9 :._-]`, so nothing a person typed can pass whole */
function ourName(text: string, max = 60): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9 :._-]/g, '')
      .slice(0, max) || '-'
  );
}

/**
 * A banner's key as sent: its stem before any `:` (`attach:<file name>` → `attach`), so a key
 * built from what a person named never goes out.
 */
export function bannerWhere(key: string): string {
  return ourName(key.split(':')[0]!);
}

/**
 * The screen's shape, from an allowlist: the views, `/settings/<page>`, and `/l`, `/f`, `/t`
 * with their code as `:id`. Tags (`/tag/<name>`, typed by the person), search and anything
 * else become `/tag`, `/search`, `/other`. Never a query or fragment.
 */
export function screenOf(pathname: string): string {
  const [first = '', second = ''] = pathname.split(/[?#]/)[0]!.split('/').filter(Boolean);
  if (!first) return '/';
  if (viewAtSegment(first)) return `/${first}`;
  if (first === 'l' || first === 'f' || first === 't') return `/${first}/:id`;
  if (first === 'settings')
    return /^[a-z-]{1,30}$/.test(second) ? `/settings/${second}` : '/settings';
  if (first === 'tag' || first === 'search' || first === 'dev') return `/${first}`;
  return '/other';
}

/**
 * Message text as sent: redacted (URLs to their path, emails, IDs, tokens), then every quoted
 * value and every braced value replaced, whatever its length (a title in an error message is
 * almost always quoted: `Cannot read "Buy milk"`; an object printed as JSON is braced), then cut
 * short.
 */
export function cleanMessage(text: string): string {
  return (
    redact(text)
      // A quote opens after a non-letter and closes before one, so "can't" stays a word.
      .replace(/(^|[^\p{L}\p{N}])(["'`“‘«„])[^\n]*?(["'`”’»“])(?![\p{L}\p{N}])/gu, '$1$2…$3')
      .replace(/\{[^{}\n]*\}/g, '{…}')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_MESSAGE)
  );
}

/**
 * A stack's frames: only lines that look like one (`at fn (file:1:2)`, `fn@file:1:2`), each
 * redacted and cut short, quoted values out. The `Error: message` line is dropped (the message
 * goes on its own, cleaned).
 */
export function cleanStack(stack: string | undefined): string[] {
  if (!stack) return [];
  return stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^at\s/.test(line) || /^[^\s@]*@\S+:\d+(:\d+)?$/.test(line))
    .slice(0, MAX_FRAMES)
    .map((line) => cleanMessage(line).slice(0, MAX_FRAME));
}

/** An error's first frame without its column: where in our code, the same across messages */
function firstFrame(frames: string[]): string {
  const frame = frames[0] ?? '';
  // `…/chunks/abc.js:12:345` → `abc.js:12`
  const at = /([\w.-]+\.\w+):(\d+)(?::\d+)?\)?$/.exec(frame);
  return at ? `${at[1]}:${at[2]}` : '';
}

/**
 * The kind of an error, for "once per kind and session": where it showed, the error's name and
 * its first frame. The same bug thrown again with another value is the same kind; another
 * bug is another, even on the same screen.
 */
export function reportKind(source: ReportSource, where: string, name: string, frames: string[]) {
  return [source, where, ourName(name, 40), ourName(firstFrame(frames), 80)]
    .filter((part) => part && part !== '-')
    .join(' ')
    .slice(0, 200);
}

function errorParts(err: unknown): { name: string; message: string; stack?: string } {
  if (err instanceof Error) return { name: err.name, message: err.message, stack: err.stack };
  // Anything else thrown (a string, an object): its type only. An object can hold a task.
  // A string's text too: it can echo what a person typed, unquoted.
  if (typeof err === 'string') return { name: 'string', message: '' };
  return { name: err === null ? 'null' : typeof err, message: '' };
}

export interface ReportContext {
  version: string;
  platform: AskedReport['platform'];
  /** `location.pathname`: only its shape is kept (`screenOf`) */
  pathname: string;
  now: number;
  /** `performance.now()` when it happened */
  uptime: number;
}

/**
 * The report for one error: only the fields of `AskedReport`, each cleaned. `err` is what was
 * thrown (none for a banner: its key stem says what failed).
 */
export function buildReport(
  source: ReportSource,
  where: string,
  err: unknown,
  ctx: ReportContext,
): AskedReport {
  const place = source === 'banner' ? bannerWhere(where) : ourName(where);
  const parts = err === undefined ? { name: '', message: '' } : errorParts(err);
  const stack = cleanStack(parts.stack);
  const named = parts.message ? `${parts.name}: ${parts.message}` : parts.name;
  return {
    kind: reportKind(source, place, parts.name, stack),
    source,
    where: place,
    message: cleanMessage(named),
    stack,
    version: ourName(ctx.version, 40),
    platform: ctx.platform,
    screen: screenOf(ctx.pathname),
    at: Math.round(ctx.now),
    uptime: Math.max(0, Math.round(ctx.uptime)),
  };
}

/**
 * What "What's in it" lists: every field of the report, in the order they're sent, as label
 * and text. The labels are the field names; the sheet translates them.
 */
export function reportRows(report: AskedReport): { field: keyof AskedReport; text: string }[] {
  return [
    { field: 'message', text: report.message || '-' },
    { field: 'where', text: `${report.source} · ${report.where}` },
    { field: 'screen', text: report.screen },
    { field: 'version', text: `${report.version} · ${report.platform}` },
    { field: 'at', text: new Date(report.at).toISOString() },
    { field: 'uptime', text: `${Math.round(report.uptime / 1000)} s` },
    { field: 'stack', text: report.stack.join('\n') || '-' },
  ];
}
