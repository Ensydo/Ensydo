import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '../src/db';
import { ChangeFeed } from '../src/events';
import { testConfig } from './env';

describe('ChangeFeed', () => {
  it('notifies the user’s listeners except the session that made the change', () => {
    const feed = new ChangeFeed();
    const a = vi.fn();
    const b = vi.fn();
    feed.subscribe('u', 's1', a);
    feed.subscribe('u', 's2', b);
    feed.notify(['u'], 's1');
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledOnce();
  });

  it('keeps a newer stream when an old one unsubscribes twice', () => {
    const feed = new ChangeFeed();
    const unsubA = feed.subscribe('u', 's', () => {});
    unsubA(); // onAbort
    const b = vi.fn();
    feed.subscribe('u', 's', b);
    unsubA(); // the old stream's finally
    feed.notify(['u']);
    expect(b).toHaveBeenCalledOnce();
  });

  it('stops notifying after unsubscribe', () => {
    const feed = new ChangeFeed();
    const a = vi.fn();
    feed.subscribe('u', 's', a)();
    feed.notify(['u']);
    expect(a).not.toHaveBeenCalled();
  });

  describe('across processes (LISTEN/NOTIFY)', () => {
    const sqlA = connect(testConfig.databaseUrl);
    const sqlB = connect(testConfig.databaseUrl);
    afterAll(() => Promise.all([sqlA.end(), sqlB.end()]));

    it('reaches streams held by another process, once, and wakes only from the sender', async () => {
      const a = new ChangeFeed();
      const b = new ChangeFeed();
      const stops = await Promise.all([a.listen(sqlA), b.listen(sqlB)]);
      // A NOTIFY goes out on its pool's own connection: open those first, so the waits below are
      // for the notifications, not for a busy runner's connection setup (3t24MfyZ: it took longer
      // than vi.waitFor's default second there).
      await Promise.all([sqlA`select 1`, sqlB`select 1`]);
      const wakesB = vi.fn();
      b.onChange = wakesB;
      const onA = vi.fn();
      const onB = vi.fn();
      const own = vi.fn();
      a.subscribe('u', 's2', onA);
      b.subscribe('u', 's3', onB);
      b.subscribe('u', 's1', own);
      a.notify(['u', 'v'], 's1', 'u');
      await vi.waitFor(() => expect(onB).toHaveBeenCalledOnce(), { timeout: 10_000 });
      // Listeners hear the notifications in the order they were sent: once A has heard a later
      // one, its own has come back to it too (and was skipped).
      const c = new ChangeFeed();
      stops.push(await c.listen(sqlB));
      const later = vi.fn();
      a.subscribe('w', 's4', later);
      c.notify(['w']);
      await vi.waitFor(() => expect(later).toHaveBeenCalledOnce(), { timeout: 10_000 });
      expect(onA).toHaveBeenCalledOnce();
      expect(own).not.toHaveBeenCalled();
      expect(wakesB).not.toHaveBeenCalled();
      await Promise.all(stops.map((stop) => stop()));
      a.notify(['u']);
      await sleep(100);
      expect(onB).toHaveBeenCalledOnce();
    });
  });
});
