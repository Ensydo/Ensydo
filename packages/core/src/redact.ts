/**
 * Takes what could identify someone or hold their content out of diagnostic text (error
 * messages, stacks, console output) before it leaves the device. Used by the web app before it
 * reports, and again by the server before it logs. Kept small and dependency-free: the web app
 * loads it at start.
 */

type Rule = [RegExp, string | ((match: string) => string)];

/** A UUID: a record's, a list's (its space's), a user's, a file's ID */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * IDs, and what tells who is in which list or works on which task (HS7FANsw: a leaked log shows
 * no history of that): UUIDs, the app's codes in its paths (`/l/<list>`, `/f/<filter>`,
 * `/t/<task>`: 8 characters of the Base62 ID, or all 22; the web app's routes.ts) and tag names
 * in its paths (`/tag/<name>`, typed by the user).
 */
const ID_RULES: Rule[] = [
  [new RegExp(`\\b${UUID.source}\\b`, 'gi'), '<id>'],
  [/(\/[lft]\/)[0-9A-Za-z]{8,22}(?![\w-])/g, '$1<id>'],
  [/\/tag\/[^\s/?#'"`<>)]+/g, '/tag/-'],
];

const RULES: Rule[] = [
  // URLs: origin and path only. Queries and fragments can hold content (share target), one-time
  // login codes and keys.
  [/\b((?:https?|wss?|capacitor|com\.ensydo\.app):\/\/[^\s?#'"`<>)]*)[?#][^\s'"`<>)]*/gi, '$1'],
  [/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, '<email>'],
  ...ID_RULES,
  // Tokens, keys and record IDs: long runs of letters and digits (both), base64url or hex. No
  // `/`, so paths in stacks stay.
  [
    /[A-Za-z0-9_\-+=]{20,}/g,
    (match) => (/[0-9]/.test(match) && /[A-Za-z]/.test(match) ? '<token>' : match),
  ],
  // Long quoted strings are likely values (a title, a note), not part of a message.
  [/(["'`])[^"'`\n]{24,}\1/g, '$1…$1'],
];

function apply(rules: Rule[], text: string): string {
  let out = text;
  for (const [pattern, replacement] of rules)
    out =
      typeof replacement === 'string'
        ? out.replace(pattern, replacement)
        : out.replace(pattern, replacement);
  return out;
}

/** `text` with URLs cut to their path and emails, IDs, tokens and long quoted values replaced. */
export function redact(text: string): string {
  return apply(RULES, text);
}

/**
 * `text` with only its IDs replaced (`ID_RULES`): UUIDs, list, filter and task codes and tag
 * names in the app's paths. For our own lines (the server's log), which say nothing else a user
 * typed; `redact` for what comes from elsewhere.
 */
export function redactIds(text: string): string {
  return apply(ID_RULES, text);
}

/** What an ID in a path becomes for telemetry: routes still group (`/api/spaces/:id/members`). */
export const PATH_ID = ':id';
/** Span and metric attributes that hold a URL or a path (OpenTelemetry's names, old and new) */
export const URL_ATTRIBUTES: readonly string[] = [
  'url.full',
  'url.path',
  'http.url',
  'http.target',
  'http.route',
];
/**
 * Segments after these are a list's, a saved filter's or a task's code (the web app's routes.ts),
 * or a read-only link's token (`/s/<token>`, the older `/v/<token>`, `/api/view/<token>`: always
 * cut, whatever it looks like)
 */
const CODED = new Set(['l', 'f', 't', 's', 'v', 'view']);
/**
 * A segment that is an ID or a secret, not one of our words (those are lowercase, with dashes):
 * 16 or more letters, digits, `-` and `_`, with a digit or a capital among them. Base62 IDs,
 * device link IDs, passkey credential IDs, UUIDs.
 */
const ID_SEGMENT = /^(?=[\w-]*[\dA-Z])[\w-]{16,}$/;
const ORIGIN = /^[a-z][a-z\d+.-]*:\/\/[^/]*/i;

/**
 * A path (or URL) for telemetry: query and fragment cut, tag names (`/tag/<name>`, typed by the
 * user) as `/tag/-`, and every ID as `:id` (`PATH_ID`): list, filter and task codes (`/l/<code>`,
 * `/t/<code>`), UUIDs (`/api/spaces/<id>/members`) and other ID-like segments. Spans carry the
 * user's ID, so an ID in their path would say who opened which list or task, and when
 * (HS7FANsw). The rest of the path stays: our own words (`/today`, `/settings/sharing`, `/dev/…`).
 */
export function telemetryPath(path: string): string {
  const cut = path.split(/[?#]/, 1)[0]!;
  const origin = ORIGIN.exec(cut)?.[0] ?? '';
  const segments = cut.slice(origin.length).split('/');
  for (let i = 1; i < segments.length; i++) {
    const before = segments[i - 1]!;
    const segment = segments[i]!;
    segments[i] =
      before === 'tag'
        ? '-'
        : (CODED.has(before) && segment) || ID_SEGMENT.test(segment)
          ? PATH_ID
          : segment.replace(UUID, PATH_ID);
  }
  return origin + segments.join('/');
}

/**
 * A URL for telemetry: on one of `own` origins (the app's, its server's) its path as
 * `telemetryPath` leaves it; anywhere else (a calendar feed, an image in a description) only
 * the origin, as its path can be someone's content or a secret link.
 */
export function telemetryUrl(url: string, own: readonly string[]): string {
  const absolute = /^([a-z][a-z\d+.-]*:\/\/[^/?#]*)(.*)$/i.exec(url);
  if (absolute) {
    const [, origin = '', rest = ''] = absolute;
    return own.includes(origin) ? origin + telemetryPath(rest) : origin;
  }
  // data:, blob: and the like: the scheme only. Anything else is relative, the app's own.
  const scheme = /^[a-z][a-z\d+.-]*:/i.exec(url);
  return scheme ? scheme[0] : telemetryPath(url);
}
