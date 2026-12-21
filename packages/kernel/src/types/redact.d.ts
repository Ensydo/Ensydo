import { PATH_ID, URL_ATTRIBUTES } from '../data/redact';
export { PATH_ID, URL_ATTRIBUTES };
/**
 * Takes what could identify someone or hold their content out of diagnostic text (error
 * messages, stacks, console output) before it leaves the device. Used by the web app before it
 * reports, and again by the server before it logs. Kept small and dependency-free: the web app
 * loads it at start.
 */
/** `text` with URLs cut to their path and emails, IDs, tokens and long quoted values replaced. */
export declare function redact(text: string): string;
/**
 * `text` with only its IDs replaced (`ID_RULES`): UUIDs, list, filter and task codes and tag
 * names in the app's paths. For our own lines (the server's log), which say nothing else a user
 * typed; `redact` for what comes from elsewhere.
 */
export declare function redactIds(text: string): string;
/**
 * A path (or URL) for telemetry: query and fragment cut, tag names (`/tag/<name>`, typed by the
 * user) as `/tag/-`, and every ID as `:id` (`PATH_ID`): list, filter and task codes (`/l/<code>`,
 * `/t/<code>`), UUIDs (`/api/spaces/<id>/members`) and other ID-like segments. Spans carry the
 * user's ID, so an ID in their path would say who opened which list or task, and when
 * (HS7FANsw). The rest of the path stays: our own words (`/today`, `/settings/sharing`, `/dev/…`).
 */
export declare function telemetryPath(path: string): string;
/**
 * A URL for telemetry: on one of `own` origins (the app's, its server's) its path as
 * `telemetryPath` leaves it; anywhere else (a calendar feed, an image in a description) only
 * the origin, as its path can be someone's content or a secret link.
 */
export declare function telemetryUrl(url: string, own: readonly string[]): string;
