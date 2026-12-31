import type { APIRequestContext } from '@playwright/test';
import { accountApi, createClient, sharingApi } from '@ensydo/client';
import {
  checkKey,
  createItem,
  createList,
  createSection,
  ensurePersonalArea,
  ensureProfile,
  fetchTransport,
  inviteToList,
  joinList,
  linkCode,
  MemoryStorage,
  orderBetween,
  registerIdentity,
  SyncEngine,
  trustContact,
  updateList,
  updateProfile,
  type FetchLike,
  type ItemValues,
  type ListValues,
  type MemberRole,
  type UserInfo,
} from '@ensydo/kernel';

/** A task to seed: a title, or a title with fields (`section` by name). */
export type SeedTask = string | (Partial<ItemValues> & { title: string; section?: string });

export interface SeededList {
  id: string;
  name: string;
  /** The list's page, `/l/<link code>` */
  path: string;
  /** Section IDs by name */
  sections: Record<string, string>;
  /** Task IDs by title */
  tasks: Record<string, string>;
}

/**
 * Writes a test's starting data the way the CLI does: a sync engine in Node, logged in with the
 * page's cookies, instead of clicking it together in the app (seconds per test). What a test
 * checks, it still does in the app.
 */
export interface Seeder {
  /** The Inbox, made here so the app doesn't have to after its first sync */
  inbox: SeededList;
  /** A list of one's own, below the ones before it; sections and tasks top to bottom */
  list(
    name: string,
    opts?: {
      layout?: 'list' | 'board';
      description?: string;
      sections?: string[];
      tasks?: SeedTask[];
    },
  ): Promise<SeededList>;
  /** Changes a list's fields, e.g. the Inbox's layout */
  set(list: SeededList, changes: Partial<Omit<ListValues, 'inbox'>>): Promise<void>;
  /** Tasks at the bottom of a list (its sections by name) */
  tasks(list: SeededList, tasks: SeedTask[]): Promise<void>;
  /**
   * Shares a list with someone `setUp` made before (their page), through the same core flows as
   * the Share dialog and the invitation's Accept: their key from the server trusted on first use,
   * the list's key sealed for it (`inviteToList`), and on their side the key opened and the
   * membership accepted (`joinList`) by a device of theirs in Node. Their open app gets the list
   * on its next sync. `accept: false` leaves the invitation waiting in their sidebar; `role:
   * 'viewer'` lets them only look at the list.
   */
  share(
    list: SeededList,
    member: { request: APIRequestContext },
    opts?: { accept?: boolean; role?: MemberRole },
  ): Promise<void>;
  /** What the app shows once seeded: the Inbox by default, a list, or a path */
  open(to: SeededList | string): void;
  engine: SyncEngine;
  /** The user the data is seeded for, e.g. as a comment's author */
  userId: string;
}

/** Playwright's request context (the page's cookies) as a `fetch`, for the typed API client */
const fetchFor =
  (req: APIRequestContext): typeof fetch =>
  async (input, init) => {
    const r = new Request(input, init);
    const res = await req.fetch(r.url, {
      method: r.method,
      headers: Object.fromEntries(r.headers),
      data: r.body ? Buffer.from(await r.arrayBuffer()) : undefined,
    });
    const status = res.status();
    const empty = status === 204 || status === 205 || status === 304;
    const body = empty ? null : new Uint8Array(await res.body());
    return new Response(body, { status, headers: res.headers() });
  };

/** Playwright's request context (the page's cookies) as the engine's fetch */
const fetchOf =
  (req: APIRequestContext): FetchLike =>
  async (url, init) => {
    const res = await req.fetch(url, {
      method: init?.method ?? 'GET',
      headers: init?.headers,
      data: init?.body === undefined ? undefined : Buffer.from(init.body),
    });
    return {
      ok: res.ok(),
      status: res.status(),
      json: () => res.json(),
      arrayBuffer: async () => {
        const b = await res.body();
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
      },
    };
  };

/**
 * A device of a user's in Node, synced once, logged in with the request context's cookies (a
 * page's `request`). `before`: something to change on the engine before its first sync.
 */
export async function nodeDevice(
  req: APIRequestContext,
  baseURL: string,
  userId: string,
  masterKey: Uint8Array,
  before?: (e: SyncEngine) => void,
): Promise<SyncEngine> {
  const e = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: fetchTransport(new URL('/api', baseURL).href, fetchOf(req)),
    userId,
    masterKey,
    historyHoldMs: 0,
  });
  before?.(e);
  await e.sync();
  return e;
}

/** The typed API client with the request context's cookies */
export const nodeClient = (req: APIRequestContext, baseURL: string) =>
  createClient(new URL('/', baseURL).origin, fetchFor(req));

/** The picture of `pictured…` users: one red pixel */
const PICTURE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

export async function seeding(
  req: APIRequestContext,
  baseURL: string,
  userId: string,
  masterKey: Uint8Array,
  fn: (s: Seeder) => Promise<void>,
  /** The name others see (the encrypted profile), as people give it in Settings › Profile */
  name?: string,
): Promise<string> {
  // A device of a user's in Node. setUp gives every user of a worker the same master key.
  const device = (r: APIRequestContext, id: string) => nodeDevice(r, baseURL, id, masterKey);
  const engine = await device(req, userId);
  const client = nodeClient(req, baseURL);
  let listOrder = orderBetween(null, null);
  const inbox: SeededList = {
    id: await createList(engine, { name: 'Inbox', order: listOrder, inbox: true }),
    name: 'Inbox',
    path: '/',
    sections: {},
    tasks: {},
  };
  const last = new Map<string, string | null>();
  const tasks = async (list: SeededList, items: SeedTask[]) => {
    for (const item of items) {
      const { section, ...values } = typeof item === 'string' ? { title: item } : item;
      const order = orderBetween(last.get(list.id) ?? null, null);
      last.set(list.id, order);
      list.tasks[values.title] = await createItem(engine, list.id, {
        ...values,
        order,
        ...(section ? { section: list.sections[section] } : {}),
      });
    }
  };
  if (name) {
    // The profile space the app asks for (made on first use), with the name in it.
    const res = await req.post(`${baseURL}/api/profile/space`);
    if (!res.ok()) throw new Error(`/api/profile/space: ${res.status()}`);
    const { id: space } = (await res.json()) as { id: string };
    await ensureProfile(engine, space);
    // Names starting with `pictured` have a picture too (as the mock single sign-on gave `pic…`).
    await updateProfile(engine, space, {
      name,
      ...(name.startsWith('pictured') ? { avatar: PICTURE } : {}),
    });
  }
  let path = '/';
  await fn({
    inbox,
    engine,
    userId,
    tasks,
    set: (list, changes) => updateList(engine, list.id, changes),
    open: (to) => (path = typeof to === 'string' ? to : to.path),
    async share(list, member, { accept = true, role } = {}) {
      const theirs = createClient(new URL('/', baseURL).origin, fetchFor(member.request));
      const me = await member.request.get('/api/me');
      if (!me.ok()) throw new Error(`/api/me: ${me.status()}`);
      const { id, email } = (await me.json()) as { id: string; email: string };
      const them = await device(member.request, id);
      // Both apps register their keys when they sync; theirs may not have yet, this user's hasn't
      // started (the server holds back an invitation from someone without a key).
      await registerIdentity(accountApi(theirs), them);
      await registerIdentity(accountApi(client), engine);
      // The Share dialog: the person by email, their key trusted on first use, then invited.
      const found = await client.api.users.$get({ query: { email } });
      if (!found.ok) throw new Error(`/api/users: ${found.status}`);
      const user = (await found.json()) as UserInfo;
      if ((await checkKey(engine, user)).status !== 'known')
        await trustContact(engine, user, false);
      await inviteToList({ engine, api: sharingApi(client), me: userId }, [], list, user, role);
      if (!accept) return;
      // Accept, on their side.
      const account = accountApi(theirs);
      const share = (await account.getShares()).find(
        (s) => s.kind === 'invite' && s.spaceId === list.id,
      );
      if (!share) throw new Error(`No invitation to ${list.name} for ${email}`);
      await joinList(account, them, share, false);
      await them.sync();
    },
    async list(name, opts = {}) {
      listOrder = orderBetween(listOrder, null);
      const id = await createList(engine, { name, order: listOrder });
      const list: SeededList = { id, name, path: `/l/${linkCode(id)}`, sections: {}, tasks: {} };
      const { layout, description } = opts;
      // Only the fields given: the kernel refuses an `undefined` change (removing a field).
      const changes = { ...(layout && { layout }), ...(description && { description }) };
      if (layout || description) await updateList(engine, id, changes);
      let order: string | null = null;
      for (const s of opts.sections ?? []) {
        order = orderBetween(order, null);
        list.sections[s] = await createSection(engine, list.id, { name: s, order });
      }
      await tasks(list, opts.tasks ?? []);
      return list;
    },
  });
  // Their "Personal" area, as the app makes it on its first sync when they have no area: made
  // here, so specs don't race the sidebar regrouping while they look at it.
  await ensurePersonalArea(engine, 'Personal');
  await engine.sync();
  return path;
}
