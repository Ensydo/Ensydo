/** The admin CLI's entry (node dist/cli.js <command>): the commands are in admin-cli.ts. */
import { runCli } from './admin-cli';

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) console.error('Password (then Enter and Ctrl-D):');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

process.exit(
  await runCli(process.argv.slice(2), {
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    password: readStdin,
  }),
);
