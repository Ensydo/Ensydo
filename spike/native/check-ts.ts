// Interop check: Ensydo's own TypeScript core reads what the Rust core wrote (and validates every
// payload with the app's schema), then writes a task the Rust side must read (e2e.rs
// `reads_ts_written`). Run after the Rust e2e test, from packages/core (its node_modules):
//   cd packages/core && npx tsx ../../spike/native/check-ts.ts <account.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { decode, encode } from '@msgpack/msgpack';
import { decryptJson, encryptJson } from '../../packages/core/src/record-crypto';
import { deriveLoginKeys, unwrapWithLoginKey } from '../../packages/core/src/keys';
import type { KdfParams } from '../../packages/core/src/protocol';
import { fromBase64 } from '../../packages/core/src/encoding';
import { parsePayload } from '../../packages/core/src/schema';
import { orderBetween } from '../../packages/core/src/order';
import { Hlc } from '../../packages/core/src/hlc';

type Rec = { space_id: string; id: string; key_id: string; seq: number; ciphertext: Uint8Array };
const file = process.argv[2]!;
const acct = JSON.parse(readFileSync(file, 'utf8')) as {
  server: string; email: string; password: string; list: string; task: string;
};
const call = async (path: string, init: RequestInit & { token?: string; pack?: unknown }) => {
  const headers: Record<string, string> = {};
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  let body = init.body;
  if (init.pack !== undefined) {
    headers['content-type'] = headers.accept = 'application/msgpack';
    body = encode(init.pack, { ignoreUndefined: true });
  } else if (body) headers['content-type'] = 'application/json';
  const res = await fetch(acct.server + path, { ...init, headers, body });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return init.pack !== undefined ? decode(new Uint8Array(await res.arrayBuffer())) : res.json();
};

const { kdf } = (await call('/api/auth/password/params', {
  method: 'POST', body: JSON.stringify({ email: acct.email }),
})) as { kdf: KdfParams };
const keys = await deriveLoginKeys(acct.email, acct.password, kdf);
const { token } = (await call('/api/auth/password/login', {
  method: 'POST', body: JSON.stringify({ email: acct.email, password: keys.authKey, app: true }),
})) as { token: string };
const me = (await call('/api/me', { token })) as { id: string };
const { blob } = (await call('/api/keys', { token })) as { blob: never };
const mk = await unwrapWithLoginKey(blob, keys.wrapKey);

const records: Rec[] = [];
let cursors: Record<string, number> = {};
for (;;) {
  const res = (await call('/api/sync/pull', { method: 'POST', token, pack: { protocol: 5, cursors } })) as {
    records: Rec[]; cursors: Record<string, number>; more: boolean;
  };
  records.push(...res.records);
  cursors = { ...cursors, ...res.cursors };
  if (!res.more) break;
}
const spaceKeys = new Map<string, Uint8Array>([['master', mk]]);
const open = (r: Rec, key: Uint8Array) => decryptJson({ spaceId: r.space_id, id: r.id, keyId: r.key_id }, key, r.ciphertext);
for (const r of records.filter((r) => r.key_id === 'master')) {
  const p = (await open(r, mk)) as { type: string; spaceId: string; version: number; key: string };
  if (p.type === 'key') spaceKeys.set(`${p.spaceId}:${p.version}`, await fromBase64(p.key));
}
const items: { title: string; completedAt?: string | null; deletedAt?: string }[] = [];
let lists = 0;
for (const r of records) {
  const key = spaceKeys.get(r.key_id);
  if (!key) throw new Error(`no key for ${r.key_id}`);
  const p = parsePayload(await open(r, key)); // throws on anything the app wouldn't accept
  if (p.type === 'list') lists++;
  if (p.type === 'item' && r.space_id === acct.list) items.push(p.fields as never);
}
const renamed = items.find((i) => i.title === 'Renamed on A');
if (lists !== 2 || !renamed?.completedAt) throw new Error(`unexpected: ${lists} lists, ${JSON.stringify(items)}`);
console.log(`TS read ${records.length} records written by Rust, all valid; ${lists} lists, ${items.length} tasks`);

// Now the other way: TS writes a task, the Rust test reads it.
const keyId = `${acct.list}:1`;
const hlc = new Hlc('tscheck0001');
const id = crypto.randomUUID();
const payload = { type: 'item', schema: 4, t: hlc.now(), fields: { title: 'Written in TypeScript', order: orderBetween(null, 'a0'), createdBy: me.id } };
const ciphertext = await encryptJson({ spaceId: acct.list, id, keyId }, spaceKeys.get(keyId)!, payload);
const push = (await call('/api/sync/push', {
  method: 'POST', token,
  pack: { protocol: 5, records: [{ space_id: acct.list, id, key_id: keyId, ciphertext, base_seq: 0 }], purges: [], delete_spaces: [] },
})) as { accepted: unknown[] };
if (push.accepted.length !== 1) throw new Error(`push: ${JSON.stringify(push)}`);
writeFileSync(file, JSON.stringify({ ...acct, tsTask: id }));
console.log('TS wrote a task for the Rust side');
