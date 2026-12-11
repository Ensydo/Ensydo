import { afterEach, describe, expect, it, vi } from 'vitest';
import { allSaved, saving } from './saving';

describe('saving', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('marks <html> while any local write is under way, failed ones too', async () => {
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal('document', { documentElement: root });
    let end!: () => void;
    let fail!: (err: Error) => void;
    const a = saving(new Promise<void>((r) => (end = r)));
    const b = saving(new Promise<void>((_, r) => (fail = r)));
    expect(root.dataset.saving).toBe('');
    end();
    await a;
    // (The other one still writes.)
    expect(root.dataset.saving).toBe('');
    fail(new Error('full disk'));
    await expect(b).rejects.toThrow('full disk');
    expect(root.dataset).not.toHaveProperty('saving');
  });

  it('works without a page (tests in node)', async () => {
    await expect(saving(Promise.resolve(3))).resolves.toBe(3);
  });

  it('allSaved resolves once no write is under way (at once with none)', async () => {
    await allSaved();
    let end!: () => void;
    void saving(new Promise<void>((r) => (end = r)));
    let done = false;
    const all = allSaved().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    end();
    await all;
    expect(done).toBe(true);
  });
});
