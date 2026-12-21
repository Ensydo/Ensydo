import { homedir } from 'node:os';
import { join } from 'node:path';
import { ENV_PREFIX } from '@ensydo/kernel';
import { CliError, run } from './cli';

/** A secret from ENSYDO_<name> (ENV_PREFIX), a pipe, or typed without echo. */
async function secret(name: string, prompt: string): Promise<string> {
  const fromEnv = process.env[`${ENV_PREFIX}${name}`];
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks)
      .toString('utf8')
      .replace(/\r?\n$/, '');
  }
  return promptHidden(prompt);
}

/** Reads a line from the terminal without echo: raw mode, characters until Enter. */
function promptHidden(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  stderr.write(prompt);
  return new Promise((resolve) => {
    let typed = '';
    const finish = (done: () => void) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write('\n');
      done();
    };
    const onData = (chunk: Buffer) => {
      for (const ch of chunk.toString('utf8')) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish(() => resolve(typed));
        if (ch === '\u0003') return finish(() => process.exit(130));
        if (ch === '\u007f' || ch === '\b') typed = typed.slice(0, -1);
        else if (ch >= ' ') typed += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

// Output piped into `head` and the like: stop quietly when the reader goes away.
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

// The local database holds decrypted tasks: keep everything we create private.
process.umask(0o077);

const home =
  process.env[`${ENV_PREFIX}HOME`] ??
  join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'ensydo');
const argv = process.argv.slice(2);
// `ensydo mcp`: an MCP server on stdin/stdout (mcp.ts) until the client goes away.
if (argv[0] === 'mcp' && argv.length === 1) {
  const { serveStdio } = await import('./mcp');
  await serveStdio({ home, fetch });
  process.exit(0);
}
const code = await run(argv, {
  home,
  fetch,
  out: (line) => process.stdout.write(line + '\n'),
  err: (line) => process.stderr.write(line + '\n'),
  password: () => secret('PASSWORD', 'Password: '),
  apiKey: () => secret('API_KEY', 'API key: '),
  // (Stdin is read to its end: with the password piped too, the code has to come from the env.)
  code: () =>
    !process.env[`${ENV_PREFIX}PASSWORD`] &&
    !process.stdin.isTTY &&
    !process.env[`${ENV_PREFIX}CODE`]
      ? Promise.reject(
          new CliError(`The password came from stdin: set ${ENV_PREFIX}CODE for the code`),
        )
      : secret('CODE', 'Code from the email: '),
});
process.exitCode = code;
