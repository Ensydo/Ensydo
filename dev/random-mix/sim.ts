// Mixed versions on shared lists: people on 0.707's core (o) and on the kernel (n) on one server.
// node … sim.ts <seed> [steps] [versions e.g. on,o,n] ; env BASE
const HERE = new URL('../../packages', import.meta.url).pathname;
const W = process.env.OLDTREE ? `${process.env.OLDTREE}/packages` : HERE;
const R = process.env.NEWTREE ? `${process.env.NEWTREE}/packages` : HERE;
const cores: any = { ...(process.env.OLD !== '0' ? { o: await import(`${W}/kernel/src/index.ts`) } : {}), n: await import(`${R}/kernel/src/index.ts`) };
const clients: any = { ...(process.env.OLD !== '0' ? { o: await import(`${W}/client/src/index.ts`) } : {}), n: await import(`${R}/client/src/index.ts`) };
const BASE = process.env.BASE ?? 'http://127.0.0.1:8890';
const seed = Number(process.argv[2] ?? 1), STEPS = Number(process.argv[3] ?? 150);
let a = seed >>> 0;
const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (n: number) => Math.floor(next() * n);
const pick = <T,>(x: readonly T[]): T | undefined => x.length ? x[int(x.length)] : undefined;
const vers = (process.argv[4] ?? [pick(['on', 'no', 'o', 'n'])!, pick(['o', 'n'])!, pick(['o', 'n', 'on'])!].join(',')).split(',');
const NOGOV = process.env.NOGOV === '1';

const trace: string[] = [];
const t0 = Date.now();
interface Person { name: string; id: string; email: string; mk: Uint8Array; devices: Device[] }
interface Device { name: string; v: string; core: any; client: any; engine: any; storage: any; api: any; account: any; sharer: any; p: Person; online: boolean; seen: any; syncing: Promise<void> | null; fetch: any }
const people: Person[] = [], devices: Device[] = [];
const log = (d: Device | null, s: string) => trace.push(`${Date.now() - t0} ${d ? d.name : '-'} ${s}`);
const sh = (id: string) => id.slice(0, 6);
const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? '?';

function jar(state: { cookie: string; down: boolean }) {
  const ip = `10.${int(250)}.${int(250)}.${1 + int(250)}`;
  return async (input: any, init: any = {}) => {
    if (state.down) throw new TypeError('offline');
    const r = input instanceof Request ? new Request(input, init) : null;
    const url = r ? r.url : new URL(String(input), BASE).href;
    const h = new Headers(r ? r.headers : init.headers);
    h.set('X-Forwarded-For', ip); h.set('Origin', BASE);
    if (state.cookie) h.set('Cookie', state.cookie);
    const body = r ? (r.body ? new Uint8Array(await r.arrayBuffer()) : undefined) : init.body;
    const res = await fetch(url, { method: r ? r.method : init.method ?? 'GET', headers: h, body });
    if (process.env.WATCH && /files/.test(url)) trace.push(`${Date.now() - t0} http ${res.status} ${r ? r.method : init.method ?? 'GET'} ${url.replace(BASE, '')} ${typeof body === 'string' ? body : body && body.length < 400 ? new TextDecoder().decode(body) : ''}`);
    for (const c of res.headers.getSetCookie()) {
      const kv = c.split(';')[0]!; const k = kv.split('=')[0]!;
      const m = new Map(state.cookie.split('; ').filter(Boolean).map((x) => [x.split('=')[0]!, x] as const));
      m.set(k, kv); state.cookie = [...m.values()].join('; ');
    }
    return res;
  };
}
async function addDevice(p: Person, v: string, pw: string): Promise<Device> {
  const st = { cookie: '', down: false };
  const f = jar(st);
  const core = cores[v], client = clients[v];
  const res = await f('/api/auth/password/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: p.email, password: pw }) });
  if (!res.ok) throw new Error(`login ${res.status} ${await res.text()}`);
  const storage = new core.MemoryStorage();
  const skew = devices.length ? (next() - 0.5) * 2 * Number(process.env.SKEW ?? 60_000) : 0;
  const engine = await core.SyncEngine.create({ storage, transport: core.fetchTransport(`${BASE}/api`, f), userId: p.id, masterKey: p.mk, historyHoldMs: 0, clock: () => Math.round(Date.now() + skew) });
  const c = client.createClient(BASE, f);
  const d: Device = { name: `${p.name}${p.devices.length}${v}`, v, core, client: c, engine, storage, api: client.sharingApi(c), account: client.accountApi(c), sharer: null, p, get online() { return !st.down; }, set online(x) { st.down = !x; }, seen: undefined, syncing: null, fetch: f } as any;
  const raw = d.api; const wrapped: any = { ...raw };
  for (const k of ['shareKey', 'rekeyed', 'makeOwner', 'removeMember']) if (typeof raw[k] === 'function') wrapped[k] = async (...x: any[]) => {
    const what = `${k} ${sh(String(x[0]))} ${typeof x[1] === 'string' ? sh(x[1]) : x[1]?.kind + ' to ' + nameOf(x[1]?.to)}`;
    try { const r = await raw[k](...x); log(d, `~ ${what} ok`); return r; } catch (e: any) { log(d, `~ ${what} REFUSED ${e?.message}`); throw e; }
  };
  d.api = wrapped;
  d.sharer = { engine, api: d.api, me: p.id };
  p.devices.push(d); devices.push(d);
  return d;
}
const all = async (d: Device): Promise<any[]> => d.storage.all();
const view = async (d: Device) => d.core.project(await all(d));
const errs = new Map<string, number>();
const soft = (d: Device, where: string, e: any) => { const m = `${where}: ${e?.name}: ${String(e?.message).slice(0, 160)}`; log(d, `! ${m}`); const k = `${d.v} ${m.replace(/[0-9a-f-]{20,}/g, '#')}`; errs.set(k, (errs.get(k) ?? 0) + 1); };

/** What the app does after a sync (web sharing.svelte.ts) */
async function cycle(d: Device) {
  const { core, engine, sharer, account } = d;
  await engine.sync();
  await core.registerIdentity(account, engine);
  await core.ensureOwners(sharer); await core.takeNewKeys(sharer);
  const rekeyed = await core.rekeyLists(sharer);
  const re = await core.resendInvites(sharer);
  const { received, seen } = await core.receiveChangedShares(account, engine, { profiles: true }, d.seen);
  d.seen = seen;
  if (received) (d as any).invitations = received.invitations;
  const c = await core.confirmKeyVersions(sharer), r = await core.reencryptLists(sharer);
  if (rekeyed || re || received?.gotKeys || c || r) await engine.sync();
  confirmEdits(d);
}
const start = (d: Device) => {
  if (!d.online || d.syncing) return;
  d.syncing = cycle(d).catch((e) => soft(d, 'cycle', e)).finally(() => { d.syncing = null; });
};

// What the user did; `ok` once it left the device while they could write there
interface Fact { tok: string; kind: string; d: Device; space: string; ok: boolean; task: string }
const facts: Fact[] = [];
const purged = new Set<string>();
let n = 0;
const token = (k: string) => `${k}-${++n}`;
function fact(d: Device, kind: string, tok: string, r: any, task: string) { facts.push({ tok, kind, d, space: r.spaceId, ok: false, task }); }
function confirmEdits(_d: Device) {}
const taskOf = (r: any) => /^T\d+/.exec(r.payload.fields.title)?.[0] ?? '?';
const rolesNow = async (d: Device, id: string) => (await d.engine.spaces()).find((s: any) => s.id === id)?.role;

async function act(d: Device) {
  const { core, engine } = d;
  const v = await view(d);
  const lists = v.lists.filter((l: any) => l.kind !== 'area');
  const areas = v.lists.filter((l: any) => l.kind === 'area');
  const recs = (await all(d)).filter((r) => r.payload?.type === 'item');
  const spaces = new Map<string, any>((await engine.spaces()).map((s: any) => [s.id, s]));
  const writable = (id: string) => (spaces.get(id)?.role ?? 'owner') !== 'viewer';
  const open = recs.filter((r) => !r.payload.fields.deletedAt && writable(r.spaceId) && v.lists.some((l: any) => l.id === r.spaceId));
  const own = (id: string) => (spaces.get(id)?.role ?? 'owner') === 'owner';
  const roll = int(100);
  const x = pick(open);
  const others = people.filter((p) => p !== d.p);
  if (roll < 14) {
    const l: any = pick(lists.filter((l: any) => writable(l.id))); if (!l) return;
    const t = `T${++n}`; const parent = next() < 0.3 ? pick(open.filter((r) => r.spaceId === l.id)) : undefined;
    const sec = pick(v.sections?.filter?.((s: any) => s.listId === l.id || s.list === l.id) ?? []) as any;
    const vals: any = { title: `${t} #0`, order: core.orderBetween(null, null) };
    if (parent) vals.parent = parent.id; else if (sec) vals.section = sec.id;
    if (next() < 0.3) { vals.due = { date: '2026-12-20', time: null }; vals.repeat = { freq: 'daily', interval: 1 }; }
    const id = await core.createItem(engine, l.id, vals); const r = await d.storage.get(id);
    fact(d, 'task', t, r, t); log(d, `create ${t} ${sh(id)} in ${l.name}${parent ? ' under ' + taskOf(parent) : ''}${vals.repeat ? ' daily' : ''}`);
  } else if (roll < 22) {
    if (!x) return; const t = taskOf(x); await core.updateItem(engine, x.id, { title: `${t} #${++n}` }); log(d, `title ${t} ${sh(x.id)} #${n}`);
  } else if (roll < 34) {
    if (!x) return; const tok = token('L'); const old = (x.payload.fields.body ?? '').split('\n').filter(Boolean);
    old.splice(int(old.length + 1), 0, tok);
    await core.updateItem(engine, x.id, { body: old.join('\n') }, old); fact(d, 'line', tok, x, taskOf(x)); log(d, `body ${taskOf(x)} ${sh(x.id)} + ${tok}`);
  } else if (roll < 39) {
    if (!x) return; const tok = token('E'); await core.updateChecklist(engine, x.id, { [await core.newId()]: { text: tok, order: 'a0' } });
    fact(d, 'entry', tok, x, taskOf(x)); log(d, `check ${taskOf(x)} ${sh(x.id)} + ${tok}`);
  } else if (roll < 46) {
    if (!x) return; const tok = token('C'); const m = pick(others)!;
    const files = next() < 0.25 && d.online ? [{ name: `${tok}.txt`, type: 'text/plain', data: new TextEncoder().encode(tok) }] : undefined;
    await core.createComment(engine, x.id, { body: `${tok} @[${m.name}](${m.id})`, author: d.p.id, ...(files ? { files } : {}) });
    fact(d, 'comment', tok, x, taskOf(x)); log(d, `comment ${taskOf(x)} ${sh(x.id)} + ${tok}${files ? ' file' : ''}`);
  } else if (roll < 49) {
    if (!x || !d.online) return; const tok = token('F');
    await core.addAttachment(engine, x.id, { name: `${tok}.txt`, type: 'text/plain', data: new TextEncoder().encode(tok) });
    fact(d, 'file', tok, x, taskOf(x)); log(d, `file ${taskOf(x)} ${sh(x.id)} + ${tok}`);
  } else if (roll < 54) {
    if (!x) return;
    if (x.payload.fields.completedAt) await core.updateItem(engine, x.id, { completedAt: null }); else await core.completeItem(engine, x.id);
    log(d, `${x.payload.fields.completedAt ? 'reopen' : 'complete'} ${taskOf(x)} ${sh(x.id)}`);
  } else if (roll < 57) {
    if (!x) return; const tr = pick(recs.filter((r) => r.payload.fields.deletedAt && writable(r.spaceId)));
    if (tr && next() < 0.5) { await core.updateItem(engine, tr.id, { deletedAt: null }); log(d, `restore ${taskOf(tr)} ${sh(tr.id)}`); }
    else { await core.trashTree(engine, x.id); log(d, `trash ${taskOf(x)} ${sh(x.id)}`); }
  } else if (roll < 58) {
    const tr = pick(recs.filter((r) => r.payload.fields.deletedAt && writable(r.spaceId))); if (!tr) return;
    await core.purgeItems(engine, [tr.id]); purged.add(taskOf(tr)); log(d, `purge ${taskOf(tr)} ${sh(tr.id)}`);
  } else if (roll < 66) {
    if (!x) return; const to: any = pick(lists.filter((l: any) => l.id !== x.spaceId && writable(l.id))); if (!to) return;
    const m: string[] = []; await core.moveTree(engine, x.id, to.id, null, (f: string, t: string) => { m.push(`${sh(f)}->${sh(t)}`); });
    log(d, `move ${taskOf(x)} to ${to.name} ${m.join(',')}`);
  } else if (roll < 69) {
    if (!x) return; const below = new Set(await core.descendantIds(engine, x.id));
    const p = next() < 0.4 ? null : pick(open.filter((r) => r.spaceId === x.spaceId && r !== x && !below.has(r.id)));
    if (p === undefined) return; await core.updateItem(engine, x.id, { parent: p ? p.id : null }); log(d, `nest ${taskOf(x)} under ${p ? taskOf(p) : '-'}`);
  } else if (roll < 71) {
    if (!x) return; const p = pick(people)!; await core.updateItem(engine, x.id, next() < 0.5 ? { assignee: p.id } : { due: { date: `2027-01-${10 + int(20)}`, time: null }, priority: int(4), tags: ['t' + int(5)] }); log(d, `assign/date ${taskOf(x)}`);
  } else if (roll < 73) {
    const l: any = pick(lists.filter((l: any) => writable(l.id))); if (!l) return;
    const s = await core.createSection(engine, l.id, { name: token('S'), order: 'a0' }); const y = pick(open.filter((r) => r.spaceId === l.id));
    if (y) await core.updateItem(engine, y.id, { section: s }); log(d, `section in ${l.name}`);
  } else if (roll < 74) {
    if (areas.length > 2) return; const nm = token('Area'); await core.createArea(engine, { name: nm, order: 'a0' }); log(d, `area ${nm}`);
  } else if (roll < 76) {
    const l: any = pick(lists.filter((l: any) => !l.inbox)), ar: any = next() < 0.3 ? null : pick(areas); if (!l || ar === undefined) return;
    await core.nestList(d.sharer, v.lists, l, ar ? ar.id : null); log(d, `nest list ${l.name} in ${ar ? ar.name : '-'}`);
  } else if (roll < 78) {
    d.online = !d.online; log(d, d.online ? 'online' : 'offline');
  } else if (roll < 86) {
    if (!d.online || NOGOV && facts.length > 40) return;
    const l: any = pick(v.lists.filter((l: any) => !l.inbox && own(l.id))); if (!l) return;
    const m = await d.api.members(l.id); const inIt = m.members.map((p: any) => p.id), inv = m.invited.map((p: any) => p.id);
    const g = int(10); const out = others.filter((p) => !inIt.includes(p.id) && !inv.includes(p.id)); const mem = others.filter((p) => inIt.includes(p.id));
    if (out.length && (g < 6 || !mem.length)) {
      const p = pick(out)!; const res = await d.client.api.users.$get({ query: { email: p.email } }); const user = await res.json();
      if ((await core.checkKey(engine, user)).status !== 'known') await core.trustContact(engine, user, false);
      const role = next() < 0.15 ? 'viewer' : undefined;
      await core.inviteToList(d.sharer, v.lists, l, user, role); log(d, `invite ${p.name} to ${l.name} ${role ?? ''}`);
    } else if (mem.length) {
      const p = pick(mem)!;
      if (g < 7) { const role = next() < 0.4 ? 'viewer' : 'editor'; await core.setRole(d.sharer, v.lists, l, p.id, role); log(d, `role ${p.name} ${role} in ${l.name}`); }
      else if (g < 8) { await core.removeFromList(d.sharer, v.lists, l, p.id); log(d, `remove ${p.name} from ${l.name}`); }
      else { await core.makeOwner(d.sharer, v.lists, l, p.id); log(d, `hand ${l.name} to ${p.name}`); }
    }
  } else if (roll < 87) {
    if (!d.online || NOGOV) return; const l: any = pick(v.lists.filter((l: any) => !own(l.id))); if (!l) return;
    await core.leaveList(d.sharer, v.lists, l); log(d, `leave ${l.name}`);
  } else if (roll < 90) {
    const i: any = pick((d as any).invitations ?? []); if (!i || !d.online) return;
    (d as any).invitations = (d as any).invitations.filter((y: any) => y !== i);
    await core.joinList(d.account, engine, i, false); log(d, `accept ${i.name}`);
  } else if (roll < 97) { start(d); log(d, 'sync started'); }
  else if (d.syncing) { await d.syncing; log(d, 'sync done'); }
}

const canon = (d: Device, p: any) => cores.n.canonicalJson(p);
async function snapshot(d: Device) { return new Map((await all(d)).filter((r) => r.payload && !['log'].includes(r.payload.type)).map((r) => [r.spaceId + '/' + r.id, r] as const)); }

// ---- set up
const KDF = cores.n.LOGIN_KDF, PW = 'e2e-password-123';
for (const [i, vs] of vers.entries()) {
  const email = `mix-${seed}-${Date.now()}-${i}@example.test`;
  const keys = await cores.n.deriveLoginKeys(email, PW, KDF);
  const f = jar({ cookie: '', down: false });
  const js = (b: any) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const asked = await f('/api/auth/signup/code', js({ email }));
  let code: string | undefined;
  if (asked.status === 204) for (let k = 0; k < 50 && !code; k++) {
    await new Promise((r) => setTimeout(r, 100));
    const s: any = await (await fetch(`http://127.0.0.1:8125/api/v1/search?query=${encodeURIComponent('to:' + email)}`)).json();
    if (s.messages?.[0]) code = /^(\d{6})$/m.exec(((await (await fetch(`http://127.0.0.1:8125/api/v1/message/${s.messages[0].ID}`)).json()) as any).Text)?.[1];
  }
  const res = await f('/api/auth/password/signup', js({ email, password: keys.authKey, kdf: KDF, ...(code ? { code } : {}) }));
  if (!res.ok) throw new Error(`signup ${res.status} ${await res.text()}`);
  const me: any = await (await f('/api/me')).json();
  const p: Person = { name: 'ABC'[i]!, id: me.id, email, mk: await cores.n.generateKey(), devices: [] };
  people.push(p);
  for (const v of vs) await addDevice(p, v, keys.authKey);
  const d = p.devices[0]!;
  await d.core.createList(d.engine, { name: `Inbox${p.name}`, order: 'a0', inbox: true });
  for (const k of [1, 2]) await d.core.createList(d.engine, { name: `${p.name}list${k}`, order: `a${k}` });
  for (const e of p.devices) await cycle(e);
}
for (const p of people) {
  const d = p.devices[0]!; const v = await view(d); const l = v.lists.find((l: any) => l.name === `${p.name}list1`);
  for (const q of people) if (q !== p) {
    const user = await (await d.client.api.users.$get({ query: { email: q.email } })).json();
    if ((await d.core.checkKey(d.engine, user)).status !== 'known') await d.core.trustContact(d.engine, user, false);
    await d.core.inviteToList(d.sharer, v.lists, l, user);
    const e = pick(q.devices)!; const i = (await e.account.getShares()).find((x: any) => x.kind === 'invite' && x.spaceId === l.id);
    await e.core.joinList(e.account, e.engine, i, false);
  }
}
for (const d of devices) await cycle(d);
console.log(`seed ${seed} versions ${vers.join(',')}`);
const watched = new Map<string, string>(); const WT = process.env.WATCH;
if (WT) setInterval(async () => { for (const d of devices) { try {
  const rs = (await all(d)).filter((r) => new RegExp(WT).test(JSON.stringify(r.payload ?? ""))).map((r) => `${r.payload.type}:${sh(r.id)}@${sh(r.spaceId)} seq${r.seq}${r.dirty ? ' dirty' : ''} former=${(r.payload.fields?.formerIds ?? []).map(sh)}`);
  const ks = (await d.engine.rescued()).filter((k: any) => new RegExp(WT).test(JSON.stringify(k))).map((k: any) => `KEPT ${k.payload?.type}:${sh(k.id)}@${sh(k.spaceId)}${k.partial ? ' partial' : ''}${k.local ? ' local' : ''}`);
  const now = [...rs, ...ks].join(' | '); if (watched.get(d.name) !== now) { watched.set(d.name, now); log(d, `WATCH ${now || '-'}`); }
} catch {} } }, 1).unref();
for (let i = 0; i < STEPS; i++) {
  const d = pick(devices)!;
  try { await act(d); } catch (e) { soft(d, 'act', e); }
}
// ---- settle
for (const d of devices) { d.online = true; await d.syncing; }
const sig = async () => JSON.stringify(await Promise.all(devices.map(async (d) => [...(await snapshot(d)).values()].map((r) => [r.id, r.seq, !!r.dirty, !!r.pending]).sort())));
let rounds = 0, before = '';
const problems: string[] = [];
for (; rounds < 14; rounds++) {
  for (const d of devices) await cycle(d).catch((e) => { soft(d, 'settle', e); });
  const s = await sig(); if (s === before) break; before = s;
}
if (rounds === 14) problems.push('still changing after 14 rounds');
const stuckErr = [...errs.keys()].filter((k) => k.includes('settle')).length;
if (process.env.UPDATE !== '0' && devices.some((d) => d.v === 'o')) {
  // Everyone updates: the same storage, opened by the new core
  const stuck: string[] = [];
  for (const d of devices) if (d.v === 'o') {
    const recs = await all(d); const waiting = recs.filter((r) => r.dirty).length, shut = recs.filter((r) => r.pending).length;
    if (waiting || shut) stuck.push(`${d.name} ${waiting} unsent ${shut} shut`);
    const st: any = new cores.n.MemoryStorage(), was: any = d.storage;
    st.records = was.records; st.meta = was.meta;
    d.storage = st; d.core = cores.n;
    d.engine = await cores.n.SyncEngine.create({ storage: st, transport: cores.n.fetchTransport(`${BASE}/api`, d.fetch), userId: d.p.id, masterKey: d.p.mk, historyHoldMs: 0, clock: () => Date.now() + 60_000 });
    d.client = clients.n.createClient(BASE, d.fetch); d.api = clients.n.sharingApi(d.client); d.account = clients.n.accountApi(d.client);
    d.sharer = { engine: d.engine, api: d.api, me: d.p.id }; d.seen = undefined; d.v = 'u';
  }
  console.log(`before the update: settle errors ${stuckErr}; ${stuck.join(', ') || 'nothing waiting'}`);
  before = '';
  for (rounds = 0; rounds < 14; rounds++) { for (const d of devices) await cycle(d).catch((e) => { soft(d, 'updated', e); }); const s = await sig(); if (s === before && rounds >= 5) break; before = s; }
  if (rounds === 14) problems.push('still changing after the update');
}
// ---- check
for (const d of devices) for (const r of await all(d)) if (r.payload?.type === 'key') log(d, `KEY ${JSON.stringify({ sp: sh(String(r.payload.fields?.space ?? r.payload.space ?? r.payload.spaceId ?? '?')), v: r.payload.fields?.version ?? r.payload.version, k: String(r.payload.fields?.key ?? r.payload.key).slice(0, 6), seq: r.seq, dirty: !!r.dirty })}`);
const snaps = new Map<Device, Map<string, any>>();
for (const d of devices) snaps.set(d, await snapshot(d));
const short = (r: any) => `${r.payload.type} ${sh(r.id)} ${r.payload.fields?.title ?? r.payload.fields?.name ?? r.payload.fields?.body ?? ''}`;
const viewerHeld = new Map<Device, Set<string>>(); let held = 0;
for (const d of devices) viewerHeld.set(d, new Set((await d.engine.spaces()).filter((s: any) => s.role === 'viewer').map((s: any) => s.id)));
for (const d of devices) for (const r of (await all(d))) if (r.dirty && viewerHeld.get(d)!.has(r.spaceId)) held++; else if (r.dirty || r.pending) problems.push(`${d.name} ${r.dirty ? 'dirty' : 'PENDING(cannot open)'} ${r.payload ? short(r) : sh(r.id)} in ${sh(r.spaceId)}`);
for (const d of devices) { const mine = new Map((await d.engine.spaces()).map((s: any) => [s.id, s.role])); const by = new Map<string, number>(); for (const r of await all(d)) if (r.dirty) by.set(r.spaceId, (by.get(r.spaceId) ?? 0) + 1); for (const [sp, n] of by) console.log(`waiting ${d.name} ${sh(sp)} ${n}, role ${mine.get(sp) ?? 'NOT IN SPACES'}`); }
for (const d of devices) for (const r of await all(d)) if (r.dirty && !viewerHeld.get(d)!.has(r.spaceId)) { const inn = devices.filter((e) => e !== d); const others = []; for (const e of inn) others.push(`${e.name}:${(await e.engine.spaces()).find((x: any) => x.id === r.spaceId)?.role ?? '-'}/${(await all(e)).some((x) => x.id === r.id) ? 'has' : 'no'}`); const { payload, base, ...rest } = r as any; console.log(`DIRTY ${d.name} ${others.join(' ')} spaceExists=${(await d.engine.spaces()).some((x: any) => x.id === r.spaceId)} ${JSON.stringify(rest)} :: ${JSON.stringify(payload).slice(0, 300)}`); }
const bySpace = new Map<string, Device[]>();
for (const d of devices) for (const s of await d.engine.spaces()) if (!(viewerHeld.get(d)!.has(s.id) && (await all(d)).some((r) => r.dirty && r.spaceId === s.id))) bySpace.set(s.id, [...(bySpace.get(s.id) ?? []), d]);
for (const p of problems.filter((x) => x.includes(' lacks '))) { const n = p.split(' ')[0], id = p.split(' ')[3]; void n; void id; }
const whereIs = async (d: Device, id: string) => { const rs = (await all(d)).filter((x: any) => x.id === id); return rs.map((x: any) => `${sh(x.spaceId)} seq ${x.seq} dirty ${!!x.dirty} pending ${!!x.pending} del ${!!(x.deleted ?? x.payload?.deleted)}`).join(' + ') || 'nowhere'; };
for (const [space, ds] of bySpace) {
  const of = (d: Device) => [...snaps.get(d)!.entries()].filter(([k]) => k.startsWith(space + '/'));
  const base = ds[0]!, bm = new Map(of(base));
  for (const d of ds.slice(1)) {
    const dm = new Map(of(d));
    for (const [k, r] of bm) { const o = dm.get(k); if (!o) console.log('WHERE', short(r), d.name, await whereIs(d, r.id), '|', base.name, await whereIs(base, r.id), '| cursors', JSON.stringify((await d.engine.spaces()).find((x: any) => x.id === space)), JSON.stringify((await base.engine.spaces()).find((x: any) => x.id === space))); if (!o) problems.push(`${d.name} lacks ${short(r)} (${base.name} has it) in ${sh(space)} seq ${r.seq}`); else if (canon(d, o.payload) !== canon(d, r.payload)) problems.push(`differs ${base.name}/${d.name}: ${short(r)}\n     ${canon(d, r.payload)}\n     ${canon(d, o.payload)}`); }
    for (const [k, r] of dm) if (!bm.has(k)) problems.push(`${base.name} lacks ${short(r)} (${d.name} has it) in ${sh(space)} seq ${r.seq} pending ${!!r.pending}`);
  }
}
const shown = await Promise.all(devices.map(async (d) => { const v = await view(d); const f = (r: any) => r.map((i: any) => i.id).sort().join(); return { d, v }; }));
const text = new Map<Device, string>(); for (const d of devices) text.set(d, [...snaps.get(d)!.values()].map((r) => JSON.stringify(r.payload)).join('\n'));
const resc = (await Promise.all(devices.map(async (d) => JSON.stringify(await d.engine.rescued())))).join('\n');
const every = [...text.values()].join('\n');
const logs = (await Promise.all(devices.map(async (d) => (await all(d)).filter((r) => r.payload?.type === 'log').map((r) => JSON.stringify(r.payload)).join('\n')))).join('\n');
const has = (hay: string, t: string) => new RegExp(`${t}(?![0-9])`).test(hay);
let kept = 0, lost = 0, inLog = 0;
for (const f of facts) { if (purged.has(f.task) || has(every, f.tok)) continue; if (has(resc, f.tok)) { kept++; continue; } if (has(logs, f.tok)) { inLog++; continue; } lost++; problems.push(`LOST ${f.kind} ${f.tok} of ${f.task} by ${f.d.name} in ${sh(f.space)}`); }
console.log(`rounds ${rounds}, facts ${facts.length}, kept aside ${kept}, in history only ${inLog}, lost ${lost}, held by viewers ${held}, spaces ${bySpace.size}, shared ${[...bySpace.values()].filter((x) => new Set(x.map((d) => d.p)).size > 1).length}, problems ${problems.length}`);
for (const p of problems.slice(0, 25)) console.log('  ' + p);
if (errs.size) for (const [k, c] of errs) console.log(`  err ${c}x ${k}`);
for (const d of devices) {
  for (const r of await all(d)) if (r.payload?.type === 'member') log(d, `ENDMEMBER list ${sh(r.spaceId)} user ${sh(r.payload.fields?.user ?? '')} removed ${r.payload.fields?.removed} kv ${r.payload.fields?.keyVersion} seq ${r.seq} rest ${JSON.stringify({ ...r.payload, fields: undefined })}`);
  try { for (const x of await d.account.getShares()) log(d, `ENDSHARE ${x.kind} ${sh(x.spaceId)} from ${sh(x.from?.id ?? x.sender?.id ?? '')} keys ${Object.keys(x)}`); } catch (e) { log(d, `ENDSHARE ${e}`); }
}
(await import('node:fs')).writeFileSync(`${process.env.TRACES ?? '.'}/trace-${process.env.TAG ?? ''}${seed}.txt`, trace.join('\n') + '\n' + problems.join('\n'));
process.exit(problems.length ? 1 : 0);

