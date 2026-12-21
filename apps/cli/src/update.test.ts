/**
 * A server that no longer syncs with this build (SYNC_PROTOCOL, HTTP 426 `update`): the CLI says
 * to update it. The 426 comes through the real transport; the engine is a stand-in that pulls once.
 */
import { fetchTransport } from '@ensydo/kernel';
import { expect, test } from 'vitest';
import { sync, type Opened } from './session.js';

test('a 426 from the server says to update the CLI', async () => {
  const sent: unknown[] = [];
  const transport = fetchTransport('https://ensydo.test/api', async (_url, init) => {
    sent.push(init?.body);
    return new Response(JSON.stringify({ error: 'update' }), {
      status: 426,
      headers: { 'content-type': 'application/json' },
    });
  });
  const engine = { sync: () => transport.pull({}) } as unknown as Opened['engine'];
  await expect(sync({ engine } as Opened)).rejects.toThrow(
    'This version of the CLI no longer syncs with the server: update it',
  );
  expect(sent).toHaveLength(1);
});
