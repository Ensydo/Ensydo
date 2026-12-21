import { describe, expect, it, vi } from 'vitest';

/** What happened, in order */
const steps: string[] = [];
const engine = { restoreBackup: async () => {} };

vi.mock('@ensydo/kernel', async (actual) => ({
  ...(await actual<typeof import('@ensydo/kernel')>()),
  SyncEngine: { create: async () => engine },
}));
vi.mock('../backup', () => ({
  backupKey: async () => new Uint8Array(32),
  restoreFrom: async (_file: Blob, e: unknown) => {
    expect(e).toBe(engine);
    // (Like the real one: the records first, then each file.)
    await Promise.resolve();
    steps.push('records');
    await Promise.resolve();
    steps.push('files');
  },
}));
vi.mock('./sync-loop.svelte', () => ({ noServer: () => ({}), syncFetch: () => {} }));
vi.mock('./records', () => ({ keepMe: () => {}, keepLeftLocal: () => {}, leftLocal: () => null }));
vi.mock('../report', () => ({ reportError: () => {} }));
vi.mock('../local-card', () => ({ localStarted: () => {} }));
const { LocalMode } = await import('./local-mode.svelte');

describe('LocalMode.restoreLocal', () => {
  it('puts the backup’s attachments in before the app opens: there is no server to fetch them from (jk4yfafM)', async () => {
    const host = {
      me: null,
      db: {},
      engine,
      storage: {},
      start: async () => void steps.push('start'),
    };
    const local = new LocalMode(host as never, {
      account: { setupLocal: async () => new Uint8Array(32) } as never,
      boot: { openDb: () => {} } as never,
      stop: () => {},
    });
    await local.restoreLocal(new Blob(), { manifest: {}, records: [] } as never, 'key');
    expect(steps).toEqual(['records', 'files', 'start']);
  });
});
