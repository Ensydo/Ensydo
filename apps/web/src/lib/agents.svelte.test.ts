import { generateKey, MemoryStorage, SyncEngine, type AgentInfo } from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const me = '00000000-0000-4000-8000-000000000001';
/** The server's side of agents, in memory, and the app around them */
const t = vi.hoisted(() => ({
  agents: [] as AgentInfo[],
  ended: [] as string[],
  app: { engine: null as unknown, me: { id: '', email: 'me@example.test' }, changed: () => {} },
}));
vi.mock('./api', () => ({
  agents: {
    list: async () => t.agents.map((a) => ({ ...a })),
    create: async ({ publicKey }: { publicKey: string; kemPublicKey: string }) => {
      const id = `00000000-0000-4000-8000-00000000010${t.agents.length}`;
      t.agents.push({ id, publicKey, createdAt: '', sessions: [], pairingExpiresAt: null });
      return id;
    },
    pair: async (id: string) => {
      const expires = '2026-11-01T12:00:00.000Z';
      t.agents.find((a) => a.id === id)!.pairingExpiresAt = expires;
      return expires;
    },
    cancelPairing: async (id: string) => {
      t.agents.find((a) => a.id === id)!.pairingExpiresAt = null;
    },
    signOut: async (id: string, session?: string) => void t.ended.push(`${id}:${session ?? '*'}`),
    remove: async (id: string) => {
      t.agents = t.agents.filter((a) => a.id !== id);
    },
  },
  sharing: {},
}));
vi.mock('./app.svelte', () => ({ app: t.app }));
vi.mock('./native/platform', () => ({ isBundled: false, serverUrl: () => '' }));
vi.stubGlobal('location', new URL('https://ensydo.example/settings'));
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});
const { agents } = await import('./agents.svelte');
const { agentNames } = await import('./agent-names.svelte');

beforeEach(async () => {
  t.agents = [];
  t.ended = [];
  t.app.me.id = me;
  t.app.engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
    },
    userId: me,
    masterKey: await generateKey(),
  });
});

describe('agents', () => {
  it('adds an agent with its name kept in the personal space, and renames it', async () => {
    const id = await agents.add('Claude');
    expect(agents.list).toMatchObject([{ id, name: 'Claude' }]);
    expect(agentNames.byId).toEqual({ [id]: 'Claude' });
    await agents.rename(id, 'Claude Code');
    expect(agents.list![0]!.name).toBe('Claude Code');
  });

  it('pairs with a one-time code and cancels it', async () => {
    const id = await agents.add('Claude');
    const { code, expiresAt } = await agents.connect(id);
    expect(code).toBeTruthy();
    expect(agents.list![0]!.pairingExpiresAt).toBe(expiresAt);
    expect(agents.command(code)).toBe(`ensydo login https://ensydo.example --agent ${code}`);
    await agents.cancel(id);
    expect(agents.list![0]!.pairingExpiresAt).toBeNull();
  });

  it('signs an agent out and removes it', async () => {
    const id = await agents.add('Claude');
    await agents.signOut(id, 'session-1');
    await agents.signOut(id);
    expect(t.ended).toEqual([`${id}:session-1`, `${id}:*`]);
    await agents.remove(id);
    expect(agents.list).toEqual([]);
  });

  it('shows an agent as a user to share with only when its key is the one kept here', async () => {
    const id = await agents.add('Claude');
    expect(await agents.asUser(id)).toEqual({
      id,
      email: null,
      publicKey: t.agents[0]!.publicKey,
      // As derived here from the agent's master key, not as the server says.
      kemPublicKey: expect.stringMatching(/^[A-Za-z0-9+/]{1622}==$/),
      agentOf: me,
    });
    expect(await agents.asUser('someone-else')).toBeNull();
    // The server hands out another key: refused.
    t.agents[0]!.publicKey = 'swapped';
    await agents.load();
    expect(await agents.asUser(id)).toBeNull();
  });

  it('lists an agent this device has no record of without a name', async () => {
    t.agents.push({
      id: '00000000-0000-4000-8000-000000000199',
      publicKey: 'x',
      createdAt: '',
      sessions: [],
      pairingExpiresAt: null,
    });
    expect((await agents.load())[0]!.name).toBe('');
  });
});
