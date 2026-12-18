/**
 * In-app feedback (black box): the sender's side, open to anyone with the thread's reply key,
 * and the inbox's gate. The server in the stack takes feedback (ENSYDO_FEEDBACK=on). Reading
 * the inbox needs an admin, which only the database's first account is: what an admin sees stays
 * in the in-process feedback tests.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Client, loggedIn } from './client';

const replyKey = () => randomBytes(32).toString('base64url');

interface Thread {
  id: string;
  status: string;
  fixedIn: string | null;
  messages: { id: string; team: boolean; text: string; screenshot: boolean; error: boolean }[];
}

async function threadsOf(c: Client, key: string): Promise<Thread[]> {
  const res = await c.json('/api/feedback/replies', 'POST', { key });
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  return ((await res.json()) as { threads: Thread[] }).threads;
}

describe('feedback', () => {
  it('takes a thread from anyone, once per id, and shows it to its key only', async () => {
    const sender = new Client();
    const key = replyKey();
    const id = randomUUID();
    const thread = {
      id,
      key,
      text: '  The list jumps when I tick a task.  ',
      error: 'TypeError: x is undefined',
      screenshot: { type: 'image/png', data: Buffer.from('not really a png').toString('base64') },
      locale: 'en',
      mode: 'local',
      device: { version: '1.0', platform: 'web', language: 'en', errors: [] },
    };
    const sent = await sender.json('/api/feedback', 'POST', thread);
    expect(sent.status).toBe(201);
    expect(await sent.json()).toEqual({ id });
    // The outbox sending it again makes no second thread; another key can't take the id.
    expect((await sender.json('/api/feedback', 'POST', thread)).status).toBe(200);
    const taken = await sender.json('/api/feedback', 'POST', { ...thread, key: replyKey() });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: 'conflict' });

    const [mine, ...more] = await threadsOf(new Client(), key);
    expect(more).toEqual([]);
    expect(mine).toMatchObject({ id, status: 'sent', fixedIn: null });
    expect(mine!.messages).toEqual([
      expect.objectContaining({
        team: false,
        text: 'The list jumps when I tick a task.',
        screenshot: true,
        error: true,
      }),
    ]);
    expect(await threadsOf(new Client(), replyKey())).toEqual([]);

    const messageId = randomUUID();
    const answer = { key, messageId, text: 'It happens on Android too.' };
    expect((await sender.json(`/api/feedback/threads/${id}`, 'POST', answer)).status).toBe(204);
    // Someone else's key, an unknown thread, a path that isn't one: as if it weren't there.
    for (const [path, body] of [
      [`/api/feedback/threads/${id}`, { ...answer, key: replyKey(), messageId: randomUUID() }],
      [`/api/feedback/threads/${randomUUID()}`, answer],
      ['/api/feedback/threads/nope', answer],
    ] as const) {
      const res = await new Client().json(path, 'POST', body);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
    const [after] = await threadsOf(new Client(), key);
    expect(after!.messages.map((m) => m.text)).toEqual([
      'The list jumps when I tick a task.',
      'It happens on Android too.',
    ]);
  });

  it('refuses what its schema refuses', async () => {
    const c = new Client();
    const ok = { id: randomUUID(), key: replyKey(), text: 'Hi', locale: 'en', mode: 'synced' };
    for (const bad of [
      { ...ok, key: 'short' },
      { ...ok, text: '   ' },
      { ...ok, mode: 'other' },
      { ...ok, id: 'not-a-uuid' },
      { ...ok, email: 'not an address' },
      { ...ok, screenshot: { type: 'image/gif', data: 'QUJD' } },
      { ...ok, screenshot: { type: 'image/png', data: 'QUJ' } },
    ])
      expect((await c.json('/api/feedback', 'POST', bad)).status).toBe(400);
    expect((await c.json('/api/feedback/replies', 'POST', { key: 'x' })).status).toBe(400);
    // The path before the body: an unknown thread is a 404 whatever is sent.
    expect((await c.json('/api/feedback/threads/nope', 'POST', {})).status).toBe(404);
  });

  it('takes text cut in the middle of a character, as the app cuts it', async () => {
    // The app cuts errors and device info by UTF-16 units: half an emoji can be left over.
    const c = new Client();
    const key = replyKey();
    const half = '😀'.slice(0, 1);
    const res = await c.json('/api/feedback', 'POST', {
      id: randomUUID(),
      key,
      text: `It broke ${half}`,
      locale: 'en',
      mode: 'local',
      device: { version: '1.0', platform: 'web', language: 'en', errors: [`TypeError ${half}`] },
    });
    expect(res.status).toBe(201);
    const [thread] = await threadsOf(c, key);
    expect(thread!.messages[0]!.text).toBe('It broke \ufffd');
  });

  it('may be sent from any page', async () => {
    const res = await new Client().request('/api/feedback', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://another.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://another.example');
  });

  it('keeps the inbox to admins and the agents they allowed', async () => {
    expect((await new Client().request('/api/feedback/admin')).status).toBe(401);
    // Never the database's first account (setup.ts), so never its admin.
    const person = await loggedIn('feedback-reader');
    for (const path of ['/api/feedback/admin', `/api/feedback/admin/${randomUUID()}`]) {
      const res = await person.request(path);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'not_allowed' });
    }
    const draft = await person.json(`/api/feedback/admin/${randomUUID()}/draft`, 'PUT', {
      text: 'Thanks!',
    });
    expect(draft.status).toBe(403);
    // The gate before the body: a body the schema refuses gets the same answer.
    const empty = await person.json(`/api/feedback/admin/${randomUUID()}/draft`, 'PUT', {});
    expect(empty.status).toBe(403);
    expect(await empty.json()).toEqual({ error: 'not_allowed' });
    // Replying and closing are for admins themselves (the route's gate).
    const reply = await person.json(`/api/feedback/admin/${randomUUID()}/reply`, 'POST', {
      text: 'Thanks!',
    });
    expect(reply.status).toBe(403);
  });
});
