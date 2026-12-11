/**
 * node:sqlite without its "SQLite is an experimental feature" warning on every run. A static
 * `import … from 'node:sqlite'` loads the module (and warns) before any of our code runs, so it's
 * loaded here at runtime, after a filter that drops that one warning. Other warnings still show.
 */
const emitWarning = process.emitWarning;
process.emitWarning = function (this: unknown, warning: string | Error, ...rest: unknown[]) {
  const options = rest[0] as string | { type?: string } | undefined;
  const type = typeof options === 'string' ? options : options?.type;
  const message = typeof warning === 'string' ? warning : warning.message;
  if (type === 'ExperimentalWarning' && message.startsWith('SQLite is an experimental feature'))
    return;
  return (emitWarning as (...args: unknown[]) => void).call(this, warning, ...rest);
} as typeof process.emitWarning;

export const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
export type { DatabaseSync as Database, StatementSync } from 'node:sqlite';
