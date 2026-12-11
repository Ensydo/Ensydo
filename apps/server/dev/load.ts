/**
 * Load test of the sync API: how many users at once, and how many members writing one list at
 * once, before latency or errors go up. Talks HTTP to a running server (the e2e server is a good
 * target: `TEST_INSTANCE=n tsx dev/e2e-server.ts`, password signup on). The server never looks
 * inside records, so the clients push random bytes as ciphertext and skip all crypto: this
 * measures the server and Postgres, not the clients.
 *
 *   tsx dev/load.ts <base url> [scenario] [n] [seconds]
 *   scenario users:  n users, each writing and pulling its own list in a loop
 *   scenario shared: n members of one list, all editing the same 50 tasks (base_seq conflicts),
 *                    each also listening on /api/sync/events; reports how long others take to hear
 *
 * Results: docs/performance.md.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { SYNC_PROTOCOL } from '@ensydo/core/protocol';

const [base = 'http://127.0.0.1:8787', scenario = 'users', nArg = '20', secArg = '20'] =
  process.argv.slice(2);
const N = Number(nArg);
const SECONDS = Number(secArg);
const API = `${base}/api`;

interface User {
  id: string;
  token: string;
  ip: string;
}

/** A record's ciphertext: format byte, nonce, ~300 bytes like a small task, tag. */
const ciphertext = () =>
  Buffer.concat([Buffer.from([2]), randomBytes(24 + 300 + 16)]).toString('base64');

async function send(user: User | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (user) headers.authorization = `Bearer ${user.token}`;
  // Each user from its own (made-up, public) address: signups are limited per address.
  if (user) headers['x-forwarded-for'] = user.ip;
  return fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const api = (user: User | null, path: string, body?: unknown) =>
  send(user, body === undefined ? 'GET' : 'POST', path, body);

async function signup(i: number): Promise<User> {
  const ip = `203.0.${Math.floor(i / 250) % 250}.${(i % 250) + 1}`;
  const res = await fetch(`${API}/auth/password/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({
      email: `load-${Date.now()}-${i}@example.test`,
      password: randomBytes(24).toString('base64'),
      app: true,
    }),
  });
  if (!res.ok) throw new Error(`signup ${i}: HTTP ${res.status} ${await res.text()}`);
  const { token } = (await res.json()) as { token: string };
  const user = { id: '', token, ip };
  const me = (await (await api(user, '/me')).json()) as { id: string };
  return { ...user, id: me.id };
}

/** Latencies by operation, in ms. */
const timings = new Map<string, number[]>();
const errors = new Map<string, number>();
async function timed<T>(op: string, run: () => Promise<T>): Promise<T | undefined> {
  const t0 = performance.now();
  try {
    return await run();
  } catch (err) {
    errors.set(`${op}: ${(err as Error).message.slice(0, 80)}`, (errors.get(op) ?? 0) + 1);
    return undefined;
  } finally {
    const list = timings.get(op) ?? [];
    list.push(performance.now() - t0);
    timings.set(op, list);
  }
}
async function ok(res: Response) {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function report(extra: Record<string, string | number> = {}) {
  const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))]!;
  const rows = [...timings].map(([op, list]) => {
    const a = [...list].sort((x, y) => x - y);
    return {
      op,
      count: a.length,
      'per s': Math.round(a.length / SECONDS),
      p50: Math.round(pct(a, 0.5)),
      p95: Math.round(pct(a, 0.95)),
      p99: Math.round(pct(a, 0.99)),
      max: Math.round(a.at(-1)!),
    };
  });
  console.log(`\n${scenario}, n=${N}, ${SECONDS} s`);
  console.table(rows);
  for (const [k, v] of Object.entries(extra)) console.log(`${k}: ${v}`);
  if (errors.size) console.log('errors:', Object.fromEntries(errors));
}

const until = () => Date.now() + SECONDS * 1000;

async function usersScenario() {
  const users: User[] = [];
  for (let i = 0; i < N; i += 5)
    users.push(
      ...(await Promise.all(Array.from({ length: Math.min(5, N - i) }, (_, j) => signup(i + j)))),
    );
  const end = until();
  await Promise.all(
    users.map(async (u) => {
      const list = randomUUID();
      const seqs = new Map<string, number>();
      const cursors: Record<string, number> = {};
      while (Date.now() < end) {
        // A new task, or an edit of one of the last ones; then a pull, like a device after an edit.
        const id =
          seqs.size < 20 || Math.random() < 0.3
            ? randomUUID()
            : [...seqs.keys()][Math.floor(Math.random() * seqs.size)]!;
        const res = (await timed('push', async () =>
          ok(
            await api(u, '/sync/push', {
              records: [
                {
                  space_id: list,
                  id,
                  key_id: `${list}:1`,
                  base_seq: seqs.get(id) ?? 0,
                  ciphertext: ciphertext(),
                },
              ],
            }),
          ),
        )) as { accepted: { id: string; seq: number }[] } | undefined;
        for (const a of res?.accepted ?? []) seqs.set(a.id, a.seq);
        const pulled = (await timed('pull', async () =>
          ok(await api(u, '/sync/pull', { cursors })),
        )) as { cursors: Record<string, number> } | undefined;
        if (pulled) Object.assign(cursors, pulled.cursors);
      }
    }),
  );
  report();
}

async function sharedScenario() {
  const users: User[] = [];
  for (let i = 0; i < N; i += 5)
    users.push(
      ...(await Promise.all(
        Array.from({ length: Math.min(5, N - i) }, (_, j) => signup(1000 + i + j)),
      )),
    );
  const [owner, ...others] = users as [User, ...User[]];
  // Sharing needs a public key per user (the server doesn't look inside).
  for (const u of users) {
    const r = await send(u, 'PUT', '/identity', {
      publicKey: randomBytes(32).toString('base64'),
      protocol: SYNC_PROTOCOL,
    });
    if (r.status !== 204) throw new Error(`identity: HTTP ${r.status}`);
  }
  const list = randomUUID();
  const tasks = Array.from({ length: 50 }, () => randomUUID());
  await ok(
    await api(owner, '/sync/push', {
      records: [list, ...tasks].map((id) => ({
        space_id: list,
        id,
        key_id: `${list}:1`,
        base_seq: 0,
        ciphertext: ciphertext(),
      })),
    }),
  );
  // Invite and accept: everyone is a member.
  const sealed = randomBytes(80).toString('base64');
  for (const u of others) {
    const r = await api(owner, `/spaces/${list}/shares`, { to: u.id, kind: 'invite', sealed });
    if (r.status !== 204) throw new Error(`invite: HTTP ${r.status} ${await r.text()}`);
    const { shares } = (await (await api(u, '/shares')).json()) as { shares: { id: string }[] };
    const a = await send(u, 'POST', `/shares/${shares[0]!.id}/accept`);
    if (a.status !== 204) throw new Error(`accept: HTTP ${a.status}`);
  }

  // Everyone listens: how long after a push do the others hear about it?
  let lastPush = 0;
  const heard: number[] = [];
  const controllers = users.map(() => new AbortController());
  await Promise.all(
    users.map(async (u, i) => {
      const res = await fetch(`${API}/sync/events`, {
        headers: { authorization: `Bearer ${u.token}`, 'x-forwarded-for': u.ip },
        signal: controllers[i]!.signal,
      });
      void (async () => {
        const reader = res.body!.getReader();
        const text = new TextDecoder();
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (text.decode(value).includes('event: sync') && lastPush)
              heard.push(performance.now() - lastPush);
          }
        } catch {
          // Aborted at the end.
        }
      })();
    }),
  );

  const end = until();
  let conflicts = 0;
  let accepted = 0;
  await Promise.all(
    users.map(async (u) => {
      const seqs = new Map<string, number>();
      const cursors: Record<string, number> = {};
      while (Date.now() < end) {
        const pulled = (await timed('pull', async () =>
          ok(await api(u, '/sync/pull', { cursors })),
        )) as
          { records: { id: string; seq: number }[]; cursors: Record<string, number> } | undefined;
        for (const r of pulled?.records ?? []) seqs.set(r.id, r.seq);
        if (pulled) Object.assign(cursors, pulled.cursors);
        const id = tasks[Math.floor(Math.random() * tasks.length)]!;
        lastPush = performance.now();
        const res = (await timed('push', async () =>
          ok(
            await api(u, '/sync/push', {
              records: [
                {
                  space_id: list,
                  id,
                  key_id: `${list}:1`,
                  base_seq: seqs.get(id) ?? 0,
                  ciphertext: ciphertext(),
                },
              ],
            }),
          ),
        )) as { accepted: unknown[]; conflicts: { id: string; seq: number }[] } | undefined;
        accepted += res?.accepted.length ?? 0;
        conflicts += res?.conflicts.length ?? 0;
        for (const c of res?.conflicts ?? []) seqs.set(c.id, c.seq);
        // People don't type continuously: a short pause between edits.
        await new Promise((r) => setTimeout(r, 200 + Math.random() * 300));
      }
    }),
  );
  for (const c of controllers) c.abort();
  const h = heard.sort((a, b) => a - b);
  report({
    'pushes accepted': accepted,
    'conflicts (stale base_seq, merged and pushed again by real clients)': conflicts,
    'sync events heard': h.length,
    'event latency p50 / p95 (ms)': h.length
      ? `${Math.round(h[Math.floor(h.length / 2)]!)} / ${Math.round(h[Math.floor(h.length * 0.95)]!)}`
      : '-',
  });
}

await (scenario === 'shared' ? sharedScenario() : usersScenario());
process.exit(0);
