/**
 * The prefix of the app's own environment variables: the server's (`ENSYDO_APP_URL`,
 * `ENSYDO_SMTP_HOST`, ...), and the CLI's (`ENSYDO_HOME`, `ENSYDO_PASSWORD`).
 * Variables other tools define keep their names (`PORT`, `HOST`, `TZ`, `DATABASE_URL`, `PG*`,
 * `OTEL_*`, `NODE_ENV`). Renaming the app changes it here (and in the compose
 * files and the docs, which spell the names out).
 */
export const ENV_PREFIX = 'ENSYDO_';
