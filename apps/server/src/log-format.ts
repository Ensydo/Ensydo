import { format } from 'node:util';

const LEVELS = { debug: 'debug', log: 'info', info: 'info', warn: 'warn', error: 'error' } as const;

/** One console call as a logfmt line: `level=warn msg="push failed: …"` (newlines escaped) */
export function logfmtLine(level: string, args: unknown[]): string {
  return `level=${level} msg=${JSON.stringify(format(...args))}`;
}

/**
 * Writes the console as logfmt lines (`level=info msg="…"`), so Grafana/Loki, Datadog and
 * `docker logs | grep level=error` all find the level, which a bare line doesn't have
 * (F5nus2pE). `ENSYDO_LOG_FORMAT=text` keeps the plain lines.
 */
export function installLogFormat(
  env: NodeJS.ProcessEnv = process.env,
  target: Pick<Console, keyof typeof LEVELS> = console,
  write: (stream: 'stdout' | 'stderr', line: string) => void = (stream, line) => {
    process[stream].write(`${line}\n`);
  },
): void {
  if (env.ENSYDO_LOG_FORMAT === 'text') return;
  for (const method of Object.keys(LEVELS) as (keyof typeof LEVELS)[]) {
    target[method] = (...args: unknown[]) =>
      write(
        method === 'warn' || method === 'error' ? 'stderr' : 'stdout',
        logfmtLine(LEVELS[method], args),
      );
  }
}
