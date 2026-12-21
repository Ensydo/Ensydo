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
