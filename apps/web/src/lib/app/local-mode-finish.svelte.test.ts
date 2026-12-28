import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The move as move.ts notes it, and whether its local profile was deleted */
let move: { me: { id: string }; adding?: string; filesInto?: string } | null;
let deleted: boolean;

vi.mock('@ensydo/kernel', async (actual) => ({
  ...(await actual<typeof import('@ensydo/kernel')>()),
  SyncEngine: { create: async () => ({ restoreBackup: async () => {} }) },
}));
vi.mock('../move', () => ({
  dropMoved: async () => {},
  forgetMove: async (done: boolean) => {
    move = null;
    deleted = done;
  },
  moveAdding: () => {},
  moveBackup: async () => (move ? new Blob() : null),
  moveFilesLeft: (into: string) => void (move = { ...move!, filesInto: into }),
  pendingMove: () => move,
}));
vi.mock('../backup', () => ({
  backupKey: async () => new Uint8Array(32),
  restoreFrom: async () => ({ synced: true, failedFiles: 0 }),
  uploadMissing: async () => ({ uploaded: 0, failed: 0 }),
}));
vi.mock('./sync-loop.svelte', () => ({ noServer: () => ({}), syncFetch: () => {} }));
vi.mock('./records', () => ({ keepMe: () => {}, keepLeftLocal: () => {}, leftLocal: () => null }));
vi.mock('../report', () => ({ reportError: () => {} }));
vi.mock('../local-card', () => ({ localStarted: () => {} }));
const { LocalMode } = await import('./local-mode.svelte');

const settle = () => new Promise((done) => setTimeout(done, 0));

/** The account `me`, whose changes not sent yet are what `unsynced` says */
function setUp(unsynced: () => Promise<number>) {
  const host = {
    me: { id: 'me' } as { id: string } | null,
    db: {} as object | null,
    engine: {} as object | null,
    local: false,
    moving: true,
    unsynced,
  };
  const account = {
    restoreNew: async (_key: unknown, _slot: unknown, fill: () => Promise<void>) => {
      await fill();
      return true;
    },
  };
  const local = new LocalMode(host as never, { account, boot: {}, stop: () => {} } as never);
  return { host, local };
}

describe('a move into an account ends only once the server has everything', () => {
  beforeEach(() => {
    move = { me: { id: 'profile' }, adding: 'me', filesInto: 'me' };
    deleted = false;
  });

  it('finishMove: nothing left to send, the local profile goes', async () => {
    setUp(async () => 0).local.finishMove();
    await settle();
    expect(deleted).toBe(true);
  });

  it('finishMove: an account closed while it counts ends nothing', async () => {
    const { host, local } = setUp(async () => {
      host.db = host.engine = null;
      return 0;
    });
    local.finishMove();
    await settle();
    expect([deleted, move?.filesInto]).toEqual([false, 'me']);
  });

  it.each([
    ['everything sent: the local profile goes', 0, true],
    ['a sync that left records out keeps it', 2, false],
  ])('into a new account, %s', async (_what, left, gone) => {
    delete move!.filesInto;
    const { local } = setUp(async () => left);
    await local.restoreNew(new Blob(), { manifest: {}, records: [] } as never, 'key');
    expect(deleted).toBe(gone);
    expect(move?.filesInto).toBe(gone ? undefined : 'me');
  });
});
