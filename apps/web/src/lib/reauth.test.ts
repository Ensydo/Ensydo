import { ReauthRequiredError } from '@ensydo/client';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./native/platform', () => ({ apiFetch: vi.fn(), isBundled: false }));

const { reauth, ReauthCancelled, withReauth } = await import('./reauth.svelte');

describe('withReauth', () => {
  it('runs the change once when the server takes it', async () => {
    const run = vi.fn(async () => 'saved');
    expect(await withReauth(run)).toBe('saved');
    expect(run).toHaveBeenCalledTimes(1);
    expect(reauth.asking).toBe(false);
  });

  it('asks, then runs it again once the user confirmed', async () => {
    const run = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ReauthRequiredError())
      .mockResolvedValueOnce('saved');
    const done = withReauth(run);
    await vi.waitFor(() => expect(reauth.asking).toBe(true));
    reauth.done(true);
    expect(await done).toBe('saved');
    expect(run).toHaveBeenCalledTimes(2);
    expect(reauth.asking).toBe(false);
  });

  it('changes nothing when the dialog is closed', async () => {
    const run = vi.fn(async () => {
      throw new ReauthRequiredError();
    });
    const done = withReauth(run);
    await vi.waitFor(() => expect(reauth.asking).toBe(true));
    reauth.done(false);
    await expect(done).rejects.toBeInstanceOf(ReauthCancelled);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('answers every change waiting on the same dialog', async () => {
    const fail = () => Promise.reject(new ReauthRequiredError());
    const a = vi.fn<() => Promise<number>>().mockImplementationOnce(fail).mockResolvedValue(1);
    const b = vi.fn<() => Promise<number>>().mockImplementationOnce(fail).mockResolvedValue(2);
    const both = Promise.all([withReauth(a), withReauth(b)]);
    await vi.waitFor(() => expect(reauth.asking).toBe(true));
    reauth.done(true);
    expect(await both).toEqual([1, 2]);
  });

  it('asks where the change says, not in the dialog', async () => {
    const run = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ReauthRequiredError())
      .mockResolvedValueOnce('saved');
    expect(await withReauth(run, async () => !reauth.asking)).toBe('saved');
    await expect(
      withReauth(
        () => Promise.reject(new ReauthRequiredError()),
        async () => false,
      ),
    ).rejects.toBeInstanceOf(ReauthCancelled);
    expect(reauth.asking).toBe(false);
  });

  it('passes other errors on without asking', async () => {
    await expect(withReauth(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect(reauth.asking).toBe(false);
  });
});
