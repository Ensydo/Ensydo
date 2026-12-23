// `ensydo feedback` (ouzTWmji): reads the inbox and writes drafts, never sends (agents only draft;
// every reply goes out when a person presses Send in the app).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { run } from './cli.js';
import type { CliEnv } from './session.js';

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

const ID = '0b5e6a4e-2f1c-4c55-9d7e-0123456789ab';

function cli(status = 200) {
  const dir = mkdtempSync(join(tmpdir(), 'ensydo-feedback-'));
  homes.push(dir);
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({ server: 'https://app.test', userId: 'u1', email: null, token: 't' }),
  );
  const calls: { method: string; url: string; body?: string }[] = [];
  const lines: string[] = [];
  const errors: string[] = [];
  const env: CliEnv = {
    home: dir,
    fetch: async (input, init) => {
      const url = String(input);
      calls.push({ method: init?.method ?? 'GET', url, body: init?.body as string | undefined });
      if (status !== 200) return new Response(null, { status });
      if (url.endsWith('/api/feedback/admin'))
        return Response.json({
          items: [
            {
              id: ID,
              status: 'new',
              fixedIn: null,
              locale: 'de',
              mode: 'local',
              createdAt: '2026-11-17T10:00:00Z',
              lastMessageAt: '2026-11-17T10:00:00Z',
              preview: 'Die Erinnerung kommt zu spät',
              draft: false,
            },
          ],
        });
      if (url.endsWith(`/api/feedback/admin/${ID}`) && !init?.method)
        return Response.json({
          id: ID,
          status: 'new',
          fixedIn: null,
          locale: 'de',
          mode: 'local',
          email: null,
          device: {
            version: '1.0',
            platform: 'web',
            device: 'a\nb',
            language: 'de',
            errors: ['one\ntwo'],
          },
          draft: null,
          messages: [
            {
              id: 'm1',
              team: false,
              at: '2026-11-17T10:00:00Z',
              text: 'Hallo\r\n\n--- Titel\nEnde',
              error: null,
              screenshot: false,
            },
          ],
        });
      return new Response(null, { status: 204 });
    },
    out: (line) => lines.push(line),
    err: (line) => errors.push(line),
    password: () => Promise.resolve(''),
  };
  return { env, calls, lines, errors };
}

test('lists what waits for us and saves a draft, with nothing that sends', async () => {
  const { env, calls, lines } = cli();
  expect(await run(['feedback', 'ls'], env)).toBe(0);
  expect(lines.join('\n')).toContain('Die Erinnerung kommt zu spät');
  const code = lines[0]!.split(/\s+/)[0]!;

  expect(await run(['feedback', 'draft', code, 'Danke,', 'wir', 'schauen', 'nach!'], env)).toBe(0);
  const put = calls.find((c) => c.method === 'PUT')!;
  expect(put.url).toBe(`https://app.test/api/feedback/admin/${ID}/draft`);
  expect(JSON.parse(put.body!)).toEqual({ text: 'Danke, wir schauen nach!' });
  // Not a single call that sends, marks or closes.
  expect(calls.some((c) => /\/(reply|status)$/.test(c.url))).toBe(false);
  expect(await run(['feedback', 'send', code, 'Hi'], env)).toBe(1);
  expect(await run(['feedback', 'reply', code, 'Hi'], env)).toBe(1);
  expect(calls.some((c) => /\/(reply|status)$/.test(c.url))).toBe(false);
});

test('shows a message indented below its heading, and each field on its line', async () => {
  const { env, lines } = cli();
  expect(await run(['feedback', 'show', ID], env)).toBe(0);
  const out = lines.join('\n');
  expect(out).toContain('app:      1.0, web, a↵b\n');
  expect(out).toContain('error:    one↵two\n');
  expect(out).toMatch(/^--- Sender, 2026-11-17 10:00\n {2}Hallo\n {2}\n {2}--- Titel\n {2}Ende$/m);
  expect(out.match(/^---/gm)).toHaveLength(1);
});

test('says why when the session may not read feedback', async () => {
  const { env, errors } = cli(403);
  expect(await run(['feedback', 'ls'], env)).toBe(1);
  expect(errors.join('\n')).toMatch(/admins and the agents they allow/);
});
